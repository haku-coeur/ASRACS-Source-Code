param(
  [string]$Zig = (Join-Path $PSScriptRoot '..\.tools\python\ziglang\zig.exe')
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$out = Join-Path $root 'builds\native'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$env:ZIG_LOCAL_CACHE_DIR = Join-Path $root '.tools\zig-cache\local'
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $root '.tools\zig-cache\global'
New-Item -ItemType Directory -Force -Path $env:ZIG_LOCAL_CACHE_DIR,$env:ZIG_GLOBAL_CACHE_DIR | Out-Null
$exe = Join-Path $out 'core_test.exe'
& $Zig c++ -std=c++17 -Wall -Wextra -Werror -I (Join-Path $root 'firmware\asracs') `
  (Join-Path $root 'firmware\asracs\core.cpp') `
  (Join-Path $root 'firmware\asracs\protocol.cpp') `
  (Join-Path $root 'firmware\asracs\servo_drive.cpp') `
  (Join-Path $root 'firmware\asracs\flight_log.cpp') `
  (Join-Path $root 'firmware\tests\servo_test.cpp') `
  (Join-Path $root 'firmware\tests\core_test.cpp') -o $exe
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $exe
exit $LASTEXITCODE
