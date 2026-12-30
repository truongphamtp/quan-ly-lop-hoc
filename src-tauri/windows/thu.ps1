# Chạy bằng Windows PowerShell 5.1 (lệnh Appx không chạy trong PowerShell 7), nên file này phải có BOM.
# Cài thử trên máy dựng: bộ cài .exe (-Setup) hoặc gói MSIX (-Msix, ký một bản sao bằng chứng chỉ tạm), rồi mở, bấm đúp file .qll, chụp màn hình.
param([string]$Msix, [string]$Setup, [string]$Shots)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory $Shots -Force | Out-Null
if ($Msix) {
  $store = Get-Content "$PSScriptRoot\store.json" -Raw -Encoding utf8 | ConvertFrom-Json
  $kit = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1).FullName
  $cert = New-SelfSignedCertificate -Type Custom -Subject $store.publisher -KeyUsage DigitalSignature -CertStoreLocation Cert:\CurrentUser\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  Export-Certificate -Cert $cert -FilePath "$env:TEMP\thu.cer" | Out-Null
  Import-Certificate -FilePath "$env:TEMP\thu.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  Copy-Item $Msix "$env:TEMP\thu.msix" -Force
  & $kit sign /fd SHA256 /sha1 $cert.Thumbprint "$env:TEMP\thu.msix"
  if ($LASTEXITCODE) { throw 'Không ký được gói thử' }
  Add-AppxPackage "$env:TEMP\thu.msix"
  $pkg = Get-AppxPackage $store.identityName
  $pkg | Format-List Name, Version, PackageFamilyName, Status
  $app = "shell:AppsFolder\$($pkg.PackageFamilyName)!App"
  $dataRoot = @("$env:LOCALAPPDATA\Packages\$($pkg.PackageFamilyName)")
} else {
  $done = Start-Process $Setup -ArgumentList '/S' -Wait -PassThru
  if ($done.ExitCode) { throw "Bộ cài báo lỗi $($done.ExitCode)" }
  $app = (Get-ChildItem $env:LOCALAPPDATA, $env:ProgramFiles -Recurse -Filter quan-ly-lop-hoc.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
  if (-not $app) { throw 'Cài xong nhưng không thấy ứng dụng' }
  "Đã cài: $app"
  $dataRoot = @("$env:APPDATA\vn.quanlylophoc.app", "$env:LOCALAPPDATA\vn.quanlylophoc.app")
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($name) {
  $b = [Windows.Forms.SystemInformation]::VirtualScreen
  $img = New-Object Drawing.Bitmap $b.Width, $b.Height
  [Drawing.Graphics]::FromImage($img).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $img.Save("$Shots\$name.png")
}
function Running { @(Get-Process quan-ly-lop-hoc -ErrorAction SilentlyContinue) }
Start-Process $app
Start-Sleep 15
Shot '1-mo-ung-dung'
$p = Running
if ($p.Count -ne 1) { throw "Ứng dụng không chạy (số tiến trình: $($p.Count))" }
"Tiêu đề cửa sổ: $($p[0].MainWindowTitle)"
if ($p[0].MainWindowTitle -ne 'Quản lý lớp học') { throw 'Cửa sổ không hiện' }

# Mở file .qll lúc ứng dụng đang chạy: vẫn chỉ một cửa sổ, lớp trong file được thêm vào.
Copy-Item "$PSScriptRoot\thu.qll" "$env:USERPROFILE\Documents\thu.qll" -Force
Start-Process "$env:USERPROFILE\Documents\thu.qll"
Start-Sleep 8
Shot '2-mo-file-qll'
if ((Running).Count -ne 1) { throw 'Mở file .qll sinh ra hai cửa sổ' }
$data = Get-ChildItem $dataRoot -Recurse -Filter *.json -ErrorAction SilentlyContinue | Where-Object { $_.Directory.Name -eq 'classes' }
$data | ForEach-Object FullName
if (@($data).Count -ne 1) { throw 'Lớp trong file .qll chưa được lưu' }

# Mở bằng file khi ứng dụng đang tắt.
Running | Stop-Process
Start-Sleep 2
Start-Process "$env:USERPROFILE\Documents\thu.qll"
Start-Sleep 10
Shot '3-mo-lai-bang-file'
if ((Running).Count -ne 1) { throw 'Không mở lại được bằng file .qll' }
Running | Stop-Process
