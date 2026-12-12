param([switch]$MetadataOnly)
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '../.cache/qwen'
$jobs = @(
  @{ owner = 'Qwen'; dir = 'upstream-tokenizer'; files = @('config.json','generation_config.json','tokenizer.json','tokenizer_config.json','LICENSE') },
  @{ owner = 'onnx-community'; dir = 'browser/models/qwen2.5-1.5b-instruct'; files = @('config.json','generation_config.json','tokenizer.json','tokenizer_config.json','quantize_config.json') }
)
if (!$MetadataOnly) { $jobs[1].files += 'onnx/model_q4f16.onnx' }
foreach ($job in $jobs) {
  $metadata = Get-Content (Join-Path $PSScriptRoot ($job.owner + '.hub.json')) -Raw | ConvertFrom-Json
  foreach ($file in $job.files) {
    $entry = $metadata.siblings | Where-Object rfilename -CEQ $file
    if (!$entry -or !$entry.size) { throw "Missing pinned metadata for $file" }
    $target = Join-Path (Join-Path $root $job.dir) $file
    New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
    if (!(Test-Path -LiteralPath $target) -or (Get-Item -LiteralPath $target).Length -ne $entry.size) {
      curl.exe -fSsL --retry 2 --max-time 1800 "https://huggingface.co/$($metadata.id)/resolve/$($metadata.sha)/$file" -o "$target.partial"
      if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath "$target.partial").Length -ne $entry.size) { throw "Download failed for $file" }
      Move-Item -LiteralPath "$target.partial" -Destination $target -Force
    }
    if ($entry.lfs.sha256 -and (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.lfs.sha256) {
      throw "SHA-256 mismatch for $file"
    }
    Write-Output "$($metadata.id) $file $($entry.size)"
  }
}
