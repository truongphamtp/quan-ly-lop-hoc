# Đóng gói MSIX để nộp Microsoft Store. Gói không ký: Microsoft tự ký khi đăng.
param([string]$Exe, [string]$Out)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$store = Get-Content "$here\store.json" -Raw -Encoding utf8 | ConvertFrom-Json
$version = (Get-Content "$here\..\tauri.conf.json" -Raw -Encoding utf8 | ConvertFrom-Json).version
$kit = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1).DirectoryName

$pkg = Join-Path ([IO.Path]::GetTempPath()) "msix-$([guid]::NewGuid())"
New-Item -ItemType Directory $pkg | Out-Null
Copy-Item $Exe "$pkg\quan-ly-lop-hoc.exe"
Copy-Item "$here\Assets" "$pkg\Assets" -Recurse
$xml = Get-Content "$here\AppxManifest.xml" -Raw -Encoding utf8
foreach ($p in $store.PSObject.Properties) { $xml = $xml.Replace("{$($p.Name)}", [Security.SecurityElement]::Escape($p.Value)) }
[IO.File]::WriteAllText("$pkg\AppxManifest.xml", $xml.Replace('{version}', $version))

$config = "$pkg.priconfig.xml"
& "$kit\makepri.exe" createconfig /cf $config /dq vi-VN /o | Out-Null
& "$kit\makepri.exe" new /pr $pkg /cf $config /mn "$pkg\AppxManifest.xml" /of "$pkg\resources.pri" /o | Out-Null
if ($LASTEXITCODE) { throw 'makepri lỗi' }
& "$kit\makeappx.exe" pack /d $pkg /p $Out /o
if ($LASTEXITCODE) { throw 'makeappx lỗi' }
