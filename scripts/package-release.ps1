param(
  [string]$Destination = ''
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $Destination) { $Destination = Join-Path $root 'builds\release\ASRACS-source-release.zip' }
$destParent = Split-Path -Parent $Destination
New-Item -ItemType Directory -Force -Path $destParent | Out-Null
$required = @('firmware','dashboard','simulation','tests','scripts','docs','hardware','plan',
  'README.md','PRODUCT.md','package.json','builds\esp32\bin','builds\esp32\logs',
  'builds\esp32-single\bin','builds\esp32-single\logs',
  'builds\logs','builds\native\core_test.exe')
$optional = @('CHANGELOG.md','DESIGN.md','builds\validation')
$paths = foreach ($relative in $required) {
  $path = Join-Path $root $relative
  if (-not (Test-Path -LiteralPath $path)) { throw "Release input missing: $relative" }
  $path
}
$paths += foreach ($relative in $optional) {
  $path = Join-Path $root $relative
  if (Test-Path -LiteralPath $path) { $path }
}
if (-not (Get-ChildItem -LiteralPath (Join-Path $root 'builds\esp32\bin') -Filter '*.bin' -File)) {
  throw 'Release requires a compiled ESP32 .bin file'
}
$files = foreach ($path in $paths) {
  if (Test-Path -LiteralPath $path -PathType Leaf) { Get-Item -LiteralPath $path }
  else { Get-ChildItem -LiteralPath $path -Recurse -File | Where-Object {
    $relative = $_.FullName.Substring($root.Length + 1).Replace('\','/')
    $relative -notmatch '^firmware/(asracs|ASRACS_ESP32)/build/' -and
    $relative -notmatch '(^|/)__pycache__/' -and
    $relative -notmatch '^firmware/tests/.*\.exe$'
  } }
}
$tempZip = "$Destination.tmp"
if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip -Force }
$archive = [System.IO.Compression.ZipFile]::Open($tempZip,[System.IO.Compression.ZipArchiveMode]::Create)
try {
  $manifest = [System.Text.StringBuilder]::new()
  foreach ($file in ($files | Sort-Object FullName -Unique)) {
    $relative = $file.FullName.Substring($root.Length + 1).Replace('\','/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,$file.FullName,$relative,[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    [void]$manifest.AppendLine("$hash  $relative")
  }
  $entry = $archive.CreateEntry('MANIFEST.sha256')
  $writer = [System.IO.StreamWriter]::new($entry.Open(),[System.Text.UTF8Encoding]::new($false))
  try { $writer.Write($manifest.ToString()) } finally { $writer.Dispose() }
} finally { $archive.Dispose() }
$check = [System.IO.Compression.ZipFile]::OpenRead($tempZip)
try {
  $names = @($check.Entries | ForEach-Object FullName)
  foreach ($requiredEntry in @('MANIFEST.sha256','README.md','package.json',
      'firmware/ASRACS_ESP32/ASRACS_ESP32.ino',
      'builds/esp32-single/bin/ASRACS_ESP32.ino.bin','builds/esp32-single/logs/build.log',
      'builds/native/core_test.exe','builds/esp32/logs/build.log')) {
    if ($requiredEntry -notin $names) { throw "Archive missing $requiredEntry" }
  }
  if (-not ($names | Where-Object { $_ -like 'builds/esp32/bin/*.bin' })) {
    throw 'Archive missing compiled ESP32 binary'
  }
} finally { $check.Dispose() }
Move-Item -LiteralPath $tempZip -Destination $Destination -Force
Write-Output $Destination
