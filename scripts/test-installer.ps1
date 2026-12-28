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
# an update must not close the bridge the user's AI program runs (ai_bridge.rs): one is started, the installer runs
# again over it, and it still answers
$bridge = Join-Path $newDir 'ai-bridge.exe'
if (-not (Test-Path $bridge)) { $bad += "the bridge for AI programs (ai-bridge.exe) is not in $newDir" }
else {
  New-Item -ItemType Directory -Force (Join-Path $data 'ai') | Out-Null
  $si = New-Object Diagnostics.ProcessStartInfo $bridge, '--mcp'
  $si.UseShellExecute = $false; $si.RedirectStandardInput = $true; $si.RedirectStandardOutput = $true
  $p = [Diagnostics.Process]::Start($si)
  function Ping($n) {
    try { $p.StandardInput.WriteLine('{"jsonrpc":"2.0","id":' + $n + ',"method":"ping"}'); $p.StandardInput.Flush() } catch { return $false }
    $t = $p.StandardOutput.ReadLineAsync()
    if (-not $t.Wait(15000)) { Write-Host "   ping ${n}: no answer in 15 seconds"; return $false }
    if ($t.Result -match ('"id":' + $n)) { return $true }
    Write-Host "   ping ${n}: answered '$($t.Result)'"
    return $false
  }
  if (-not (Ping 1)) { $bad += 'the bridge for AI programs does not answer' }
  Start-Process -Wait -FilePath $new.FullName -ArgumentList '/S'
  if ($p.HasExited) { $bad += 'an installation closed the running bridge of the AI program' }
  elseif (-not (Ping 2)) { $bad += 'the bridge does not answer after an installation over it' }
  if (-not (Test-Path $bridge)) { $bad += 'the installation over a running bridge left no ai-bridge.exe' }
  if (Test-Path (Join-Path $data 'ai\updating')) { $bad += 'the installer left its note (ai\updating)' }
  if (-not $p.HasExited) { $p.StandardInput.Close(); if (-not $p.WaitForExit(10000)) { $bad += 'the bridge does not end when its AI program does' ; $p.Kill() } }
  Start-Process -Wait -FilePath $new.FullName -ArgumentList '/S'
  if (Get-ChildItem $newDir -Filter 'ai-bridge-*.old') { $bad += 'a file of the bridge that was moved aside was not deleted by the next installation' }
  # uninstalled for good, the program takes a running bridge with it: nothing is left to ask, and its file would
  # keep the folder (_?= makes the uninstaller wait until it is done; its own file then stays)
  $p = [Diagnostics.Process]::Start($si)
  if (-not (Ping 3)) { $bad += 'the bridge does not answer before the program is uninstalled' }
  Start-Process -Wait -FilePath (Join-Path $newDir 'uninstall.exe') -ArgumentList '/S', "_?=$newDir"
  if (-not $p.WaitForExit(10000)) { $bad += 'the bridge still runs after the program was uninstalled'; $p.Kill() }
  $left = @(Get-ChildItem $newDir -Filter 'ai-bridge*' -ErrorAction SilentlyContinue)
  if ($left) { $bad += "uninstalling left files of the bridge: $($left.Name -join ', ')" }
}
if (-not (Test-Path (Join-Path $data 'keep-me.txt'))) { $bad += 'the settings folder was deleted' }
if ($bad.Count) { $bad | ForEach-Object { Write-Host "FAILED: $_" -ForegroundColor Red }; exit 1 }
Write-Host 'OK: older copies and the old program file were replaced, shortcuts and pins moved, the settings were kept' -ForegroundColor Green
