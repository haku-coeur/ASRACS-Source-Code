param(
  [string]$ArduinoCli = '',
  [string]$ArduinoData = '',
  [string]$Libraries = '',
  [switch]$Modular
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $ArduinoCli) {
  $found = Get-Command arduino-cli -ErrorAction SilentlyContinue
  if ($found) { $ArduinoCli = $found.Source }
  else { $ArduinoCli = Join-Path $env:USERPROFILE 'AppData\Local\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe' }
}
if (-not $ArduinoData) { $ArduinoData = Join-Path $env:USERPROFILE 'AppData\Local\Arduino15' }
if (-not (Test-Path -LiteralPath $ArduinoCli)) { throw "arduino-cli not found: $ArduinoCli" }
# No extra libraries are needed (servo PWM uses the core's LEDC API).
if (-not $Libraries) { $Libraries = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Arduino\libraries' }
New-Item -ItemType Directory -Force -Path $Libraries | Out-Null
if ($Modular) {
  $target = Join-Path $root 'firmware\asracs'
  $buildRoot = Join-Path $root 'builds\esp32'
} else {
  $generator = Join-Path $root 'scripts\generate-single-sketch.py'
  & python $generator
  if ($LASTEXITCODE -ne 0) { throw 'Single-file sketch generation failed' }
  $target = Join-Path $root 'firmware\ASRACS_ESP32'
  $buildRoot = Join-Path $root 'builds\esp32-single'
}
$build = Join-Path $buildRoot 'work'
$bin = Join-Path $buildRoot 'bin'
$logs = Join-Path $buildRoot 'logs'
$config = Join-Path $root 'builds\arduino-cli.yaml'
New-Item -ItemType Directory -Force -Path $build,$bin,$logs | Out-Null
$normalizedData = $ArduinoData.Replace('\','/')
$normalizedDownloads = (Join-Path $root 'builds\downloads').Replace('\','/')
$normalizedUser = (Join-Path $root 'builds\arduino-user').Replace('\','/')
@"
directories:
  data: "$normalizedData"
  downloads: "$normalizedDownloads"
  user: "$normalizedUser"
"@ | Set-Content -Encoding utf8 $config
$log = Join-Path $logs 'build.log'
# Library warnings arrive on stderr; judge the build by the exit code only.
$ErrorActionPreference = 'Continue'
& $ArduinoCli compile --config-file $config --fqbn esp32:esp32:esp32 `
  --build-path $build --output-dir $bin --warnings all --libraries $Libraries `
  $target 2>&1 | Tee-Object -FilePath $log
exit $LASTEXITCODE
