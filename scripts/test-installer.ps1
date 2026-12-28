# Checks on a Windows machine that the new installer takes over from older copies without losing anything:
#  1. installs version 2.0.0 ("Ohalei Kedem Search", another folder) and keeps a file in the settings folder;
#  2. installs the current release (the program's file then had a former name, app.json → formerBinaries),
#     which replaces 2.0.0, and pins a shortcut to that file to the taskbar the way Windows keeps pins;
#  3. installs the new version, and checks: the old copies and the old file are gone, the new file is there,
#     the Start menu entry and the pin open the new file, and the settings stayed.
# Usage (after tauri build):  powershell -File scripts/test-installer.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$app = Get-Content app.json -Raw -Encoding utf8 | ConvertFrom-Json
$conf = Get-Content src-tauri/tauri.conf.json -Raw -Encoding utf8 | ConvertFrom-Json
$exe = $conf.mainBinaryName + '.exe'
$formerExe = @($app.formerBinaries)
$uninst = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$oldName = 'Ohalei Kedem Search'
$data = Join-Path $env:APPDATA 'org.aholeikedem.search'
$shell = New-Object -ComObject WScript.Shell
# Shell.Application reads a shortcut whose name is Hebrew (WScript.Shell's CreateShortcut answers '' for it)
$shellApp = New-Object -ComObject Shell.Application
function Target($lnk) { $shellApp.NameSpace([IO.Path]::GetDirectoryName($lnk)).ParseName([IO.Path]::GetFileName($lnk)).GetLink.Path }

Write-Host "1. installing 2.0.0 ($oldName)"
$old = Join-Path $env:RUNNER_TEMP 'old-setup.exe'
Invoke-WebRequest 'https://github.com/YC-6699/Eshkolot/releases/download/v2.0.0/ohalei-kedem_2.0.0_x64-setup.exe' -OutFile $old
Start-Process -Wait -FilePath $old -ArgumentList '/S'
$oldDir = (Get-ItemProperty "$uninst\$oldName").InstallLocation.Trim('"')
if (-not (Test-Path (Join-Path $oldDir 'ohalei-kedem-search.exe'))) { throw "2.0.0 was not installed in $oldDir" }
New-Item -ItemType Directory -Force $data | Out-Null
Set-Content (Join-Path $data 'keep-me.txt') 'settings'

Write-Host '2. installing the current release'
# from the file the program's own update reads, never GitHub's API: without a key it is rationed by address, and the
# build machines share theirs (a build failed so, "API rate limit exceeded")
$latest = Join-Path $env:RUNNER_TEMP 'latest.json'
Invoke-WebRequest 'https://github.com/YC-6699/Eshkolot/releases/latest/download/latest.json' -OutFile $latest
$rel = Get-Content $latest -Raw -Encoding utf8 | ConvertFrom-Json
$cur = Join-Path $env:RUNNER_TEMP 'current-setup.exe'
Invoke-WebRequest $rel.platforms.'windows-x86_64'.url -OutFile $cur
Start-Process -Wait -FilePath $cur -ArgumentList '/S'
$curDir = (Get-ItemProperty "$uninst\$($app.nameEn)").InstallLocation.Trim('"')
$curExe = Get-ChildItem $curDir -Filter *.exe | Where-Object { $formerExe -contains $_.Name } | Select-Object -First 1
$pinDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
New-Item -ItemType Directory -Force $pinDir | Out-Null
$pin = Join-Path $pinDir ($app.nameEn + ' (test).lnk')
if ($curExe) {
  Write-Host "   $($rel.app_version) runs $($curExe.Name): pinning it to the taskbar"
  $s = $shell.CreateShortcut($pin); $s.TargetPath = $curExe.FullName; $s.Save()
} else { Write-Host "   $($rel.app_version) already runs the new file name: no pin to move" }

Write-Host "3. installing the new version ($($app.nameEn), $exe)"
$new = Get-ChildItem 'target\release\bundle\nsis\*-setup.exe' | Select-Object -First 1
Start-Process -Wait -FilePath $new.FullName -ArgumentList '/S'

Write-Host '4. checking'
$bad = @()
if (Test-Path "$uninst\$oldName") { $bad += "the entry '$oldName' is still in Apps" }
if (Test-Path (Join-Path $oldDir 'ohalei-kedem-search.exe')) { $bad += "the old program is still in $oldDir" }
if (-not (Test-Path "$uninst\$($app.nameEn)")) { $bad += "the entry '$($app.nameEn)' is missing" }
else {
  $newDir = (Get-ItemProperty "$uninst\$($app.nameEn)").InstallLocation.Trim('"')
  $newExe = Join-Path $newDir $exe
  if (-not (Test-Path $newExe)) { $bad += "the new program is not in $newDir" }
  foreach ($f in $formerExe) { if (Test-Path (Join-Path $newDir $f)) { $bad += "the former program file $f is still in $newDir" } }
  if (-not (Test-Path (Join-Path $newDir 'pdfium\pdfium.dll'))) { $bad += "the PDF engine (pdfium\pdfium.dll) is not in $newDir" }
  $lnk = Join-Path $env:APPDATA ("Microsoft\Windows\Start Menu\Programs\" + $app.name + ' - ' + $app.nameEn + '.lnk')
  if (-not (Test-Path -LiteralPath $lnk)) { $bad += "the Start menu shortcut '$lnk' is missing (Windows search in Hebrew and English)" }
  elseif ((Target $lnk) -ne $newExe) { $bad += "the Start menu shortcut opens '$(Target $lnk)', not $newExe" }
  if ($curExe) {
    if (-not (Test-Path -LiteralPath $pin)) { $bad += 'the taskbar pin was deleted' }
    elseif ((Target $pin) -ne $newExe) { $bad += "the taskbar pin opens '$(Target $pin)', not $newExe" }
  }
}
if (-not (Test-Path (Join-Path $data 'keep-me.txt'))) { $bad += 'the settings folder was deleted' }
if ($bad.Count) { $bad | ForEach-Object { Write-Host "FAILED: $_" -ForegroundColor Red }; exit 1 }
Write-Host 'OK: older copies and the old program file were replaced, shortcuts and pins moved, the settings were kept' -ForegroundColor Green
