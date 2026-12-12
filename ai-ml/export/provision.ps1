param([ValidateSet("model", "runtime")][string]$Part)
$ErrorActionPreference = 'Stop'
$browser = Join-Path $PSScriptRoot 'browser'
if ($Part -eq 'model') {
    $root = Join-Path $browser 'models/gemma-4-E2B-it-ONNX'
    $base = 'https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/6f21c99d7e18237f8d2ce92aadfdbfeba877f63a'
    $files = @('config.json','generation_config.json','tokenizer.json','tokenizer_config.json',
        'chat_template.jinja','preprocessor_config.json','processor_config.json',
        'onnx/embed_tokens_q4f16.onnx','onnx/decoder_model_merged_q4f16.onnx',
        'onnx/embed_tokens_q4f16.onnx_data','onnx/decoder_model_merged_q4f16.onnx_data')
    New-Item -Type Directory -Force (Join-Path $root 'onnx') | Out-Null
    foreach ($file in $files) {
        $target = Join-Path $root $file
        if (Test-Path -LiteralPath $target) { continue }
        curl.exe --fail --location --retry 2 --connect-timeout 20 --silent --show-error -o "$target.part" "$base/$file"
        if ($LASTEXITCODE) { throw "Download failed: $file" }
        Move-Item -LiteralPath "$target.part" -Destination $target
        Get-Item -LiteralPath $target | Select-Object Name,Length
    }
    exit
}
$root = Join-Path $browser 'runtime'
New-Item -Type Directory -Force $root | Out-Null
$cache = Join-Path $PSScriptRoot '../.cache/browser-runtime'
New-Item -Type Directory -Force $cache | Out-Null
$packages = @{
    transformers = 'https://registry.npmjs.org/@huggingface/transformers/-/transformers-4.2.0.tgz'
    ort = 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.26.0-dev.20260416-b7804b056c.tgz'
}
foreach ($name in $packages.Keys) {
    $archive = Join-Path $cache "$name.tgz"
    $unpack = Join-Path $cache "package-$name"
    New-Item -Type Directory -Force $unpack | Out-Null
    if (!(Test-Path -LiteralPath $archive)) {
        curl.exe --fail --location --retry 2 --connect-timeout 20 --silent --show-error -o "$archive.part" $packages[$name]
        if ($LASTEXITCODE) { throw "Unable to download $name executable assets" }
        Move-Item -LiteralPath "$archive.part" -Destination $archive
    }
    tar.exe -xf $archive -C $unpack
    if ($LASTEXITCODE) { throw "Unable to extract $name executable assets" }
    $dist = Join-Path $unpack 'package/dist'
    if ($name -eq 'transformers') {
        node (Join-Path $PSScriptRoot 'build-transformers-runtime.mjs')
        if ($LASTEXITCODE) { throw 'Unable to build pinned local Transformers.js runtime' }
    } else {
        foreach ($asset in @('ort.webgpu.mjs','ort-wasm-simd-threaded.asyncify.mjs','ort-wasm-simd-threaded.asyncify.wasm')) {
            Copy-Item -LiteralPath (Join-Path $dist $asset) -Destination $root
        }
    }
}
