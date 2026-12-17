$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
  throw 'Cần Windows x64 để dùng script này.'
}

$studioRoot = Split-Path -Parent $PSScriptRoot
$openMotion = (Resolve-Path -LiteralPath (Join-Path $studioRoot '../openmotion')).Path
$base = (New-Item -ItemType Directory -Force -Path (Join-Path $studioRoot '.runtime')).FullName
$tools = (New-Item -ItemType Directory -Force -Path (Join-Path $base 'tools')).FullName
$runtime = (New-Item -ItemType Directory -Force -Path (Join-Path $base 'openmotion')).FullName
$target = (Get-Content -LiteralPath (Join-Path $openMotion 'scripts/runtime-lock.json') -Raw | ConvertFrom-Json).targets.'win-x64'

foreach ($name in @('node', 'browser', 'media')) {
  $tool = $target.$name
  $archive = Join-Path $tools "$name.zip"
  if (!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $tool.sha256) {
    curl.exe --fail --location --show-error --silent --retry 2 --output $archive $tool.url
    if ($LASTEXITCODE -ne 0) { throw "Tải $name thất bại." }
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $tool.sha256) { throw "SHA-256 sai cho $name." }
  Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $tools $name) -Force
}

Copy-Item -LiteralPath (Join-Path $openMotion 'package.json'),(Join-Path $openMotion 'package-lock.json') -Destination $runtime
$nodeDirectory = Join-Path (Join-Path $tools 'node') $target.node.directory
$npm = Join-Path $nodeDirectory 'npm.cmd'
$cache = Join-Path $base 'npm-cache'
& $npm --prefix $runtime ci --omit=dev --no-audit --no-fund --cache $cache
if ($LASTEXITCODE -ne 0) { throw 'Không cài được dependency theo lockfile.' }
& (Join-Path $nodeDirectory 'node.exe') --version
