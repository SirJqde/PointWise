param([Parameter(Mandatory=$true)][int]$BrowserId)
$ErrorActionPreference = 'Stop'
$processes = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "Name LIKE 'chrome%'" |
  Select-Object IDProcess, CreatingProcessID, PrivateBytes, WorkingSetPrivate)
$ids = [Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($BrowserId)
do {
  $before = $ids.Count
  foreach ($proc in $processes) {
    if ($ids.Contains([int]$proc.CreatingProcessID)) { [void]$ids.Add([int]$proc.IDProcess) }
  }
} while ($ids.Count -gt $before)
$tree = @($processes | Where-Object { $ids.Contains([int]$_.IDProcess) })
if (!$tree.Count) { throw 'Chrome process counters unavailable' }
$shared = $null
try {
  $gpu = @(Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUProcessMemory |
    Where-Object { $_.Name -match '^pid_(\d+)_' -and $ids.Contains([int]$Matches[1]) })
  if ($gpu.Count) { $shared = ($gpu | Measure-Object SharedUsage -Sum).Sum }
} catch { }
[ordered]@{
  sampledAt = [DateTime]::UtcNow.ToString('o')
  processCount = $tree.Count
  privateCommitBytes = ($tree | Measure-Object PrivateBytes -Sum).Sum
  privateResidentBytes = ($tree | Measure-Object WorkingSetPrivate -Sum).Sum
  sharedGpuBytes = $shared
} | ConvertTo-Json -Compress
