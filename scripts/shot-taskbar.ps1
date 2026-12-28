# The Hebrew date in the taskbar (src-tauri/src/tray.rs, taskbar_text.rs) on a real Windows: the program's own file
# started with --tray, as Windows starts it, in each of its forms (icon, text on the right or the left of the
# taskbar, both), with a dark and a light taskbar; the corner of the screen is photographed each time, into
# target/taskbar-shots (uploaded by build.yml for a look; it checks only that the helper lives and draws).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  public static string Class(IntPtr h) { var s = new System.Text.StringBuilder(200); GetClassName(h, s, 200); return s.ToString(); }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
[W]::SetProcessDPIAware() | Out-Null

$exe = @('target\release\eshkolot.exe', 'target\release\ohalei-kedem-search.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { throw 'the program was not built' }
$exe = (Resolve-Path $exe).Path
$dir = Join-Path $env:APPDATA 'org.aholeikedem.search\calendar'
New-Item -ItemType Directory -Force $dir | Out-Null
$out = 'target\taskbar-shots'
New-Item -ItemType Directory -Force $out | Out-Null

# every icon of the notification area shown (not in the overflow), as most users see the date once they pin it
$adv = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer'
Set-ItemProperty $adv -Name EnableAutoTray -Value 0 -Type DWord
$pers = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
if (-not (Test-Path $pers)) { New-Item -Force $pers | Out-Null }

function Theme($light) {
  Set-ItemProperty $pers -Name SystemUsesLightTheme -Value $light -Type DWord
  Set-ItemProperty $pers -Name AppsUseLightTheme -Value $light -Type DWord
  $r = [UIntPtr]::Zero
  [W]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 3000, [ref]$r) | Out-Null
}

function Restart-Explorer {
  Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2
  if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
  for ($i = 0; $i -lt 30 -and [W]::FindWindow('Shell_TrayWnd', $null) -eq [IntPtr]::Zero; $i++) { Start-Sleep 1 }
  Start-Sleep 4
}

function Stop-Helper {
  $pidFile = Join-Path $dir 'tray.pid'
  if (Test-Path $pidFile) { Stop-Process -Id ([int](Get-Content $pidFile)) -Force -ErrorAction SilentlyContinue }
  Start-Sleep 1
}

function Shot($name) {
  $bar = [W]::FindWindow('Shell_TrayWnd', $null)
  $r = New-Object W+RECT
  [W]::GetWindowRect($bar, [ref]$r) | Out-Null
  # the whole taskbar (the text may stand on either side) and a strip above it
  $w = $r.Right - $r.Left; $h = ($r.Bottom - $r.Top) + 90
  $x = $r.Left; $y = $r.Bottom - $h
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "  $name.png"
}

Restart-Explorer
# Jerusalem, so the day turns at sunset as in the setting
$base = @{ on = $true; israel = $true; sunset = $false; lat = 31.778; lon = 35.235; elev = 754 }
$bad = @()
foreach ($light in 0, 1) {
  Theme $light
  Start-Sleep 3
  foreach ($f in @(@('icon', 'right'), @('text', 'right'), @('text', 'left'), @('both', 'right'), @('both', 'left'))) {
    Stop-Helper
    $c = $base.Clone(); $c.style = $f[0]; $c.pos = $f[1]
    [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
    $p = Start-Process $exe -ArgumentList '--tray' -PassThru
    # Windows 11 lists a new icon a few seconds after it appears, and only then can the helper bring it out of the overflow
    Start-Sleep $(if ($f[0] -eq 'text') { 5 } else { 12 })
    if ($p.HasExited) { $bad += "the helper closed by itself ($($f -join ' '), exit $($p.ExitCode))" }
    Shot ("{0}-{1}-{2}" -f ($(if ($light) { 'light' } else { 'dark' })), $f[0], $f[1])
  }
}
# the runner's screen is narrow (1024): with the buttons in the middle there is no room beside the clock, so the
# text goes to the far corner. With the buttons at the start of the taskbar, the clock's side has room.
$adv2 = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
Set-ItemProperty $adv2 -Name TaskbarAl -Value 0 -Type DWord
Restart-Explorer
Theme 0
Start-Sleep 3
foreach ($f in @(@('text', 'right'), @('both', 'right'), @('text', 'left'))) {
  Stop-Helper
  $c = $base.Clone(); $c.style = $f[0]; $c.pos = $f[1]
  [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  $p = Start-Process $exe -ArgumentList '--tray' -PassThru
  Start-Sleep $(if ($f[0] -eq 'text') { 5 } else { 12 })
  if ($p.HasExited) { $bad += "the helper closed by itself ($($f -join ' '), buttons at the start, exit $($p.ExitCode))" }
  Shot ("start-{0}-{1}" -f $f[0], $f[1])
}
# the hour and the civil date beside the Hebrew date, the sizes, the seconds and the day without its marks; and in place of Windows' own clock
# (win_clock.rs), which has to come back when the date is turned off
$room = Join-Path $dir 'taskbar-room.txt'
$clk = { (Get-ItemProperty $adv2 -ErrorAction SilentlyContinue).ShowSystrayDateTimeValueName }
foreach ($f in @(@('hour', 'normal', 'auto', $false), @('gold', 'small', 'gold', $false), @('clock', 'normal', 'auto', $true), @('clock-large', 'large', 'teal', $true))) {
  foreach ($light in 0, 1) {
    Theme $light
    Stop-Helper
    $c = $base.Clone(); $c.style = 'text'; $c.pos = 'right'; $c.parts = @('weekday', 'event', 'hour', 'civil'); $c.size = $f[1]; $c.secs = ($f[2] -ne 'auto'); $c.day_plain = ($f[2] -eq 'teal'); $c.clock = $f[3]
    [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
    Start-Process $exe -ArgumentList '--tray' | Out-Null
    Start-Sleep 7
    Shot ("parts-{0}-{1}" -f $f[0], $(if ($light) { 'light' } else { 'dark' }))
    if ($f[3]) { Write-Host "  Windows' clock switch: $(& $clk)" }
  }
}
$c.on = $false
[IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
Start-Sleep 23
if ((& $clk) -eq 0) { $bad += "Windows' own clock did not come back" }
Shot 'clock-back'
# the text exactly where Windows' clock stands, over it (win_clock.rs `space_reserve`): the clock is made as wide as
# the text by invisible letters in the long time format, which has to be as it was once the date is turned off
$intl = { (Get-ItemProperty 'HKCU:\Control Panel\International').sTimeFormat }
$fmt0 = & $intl
$sec0 = (Get-ItemProperty $adv2 -ErrorAction SilentlyContinue).ShowSecondsInSystemClock
foreach ($light in 0, 1) {
  Theme $light
  Stop-Helper
  $c = $base.Clone(); $c.style = 'text'; $c.pos = 'right'; $c.parts = @('weekday', 'event', 'hour', 'civil'); $c.over = $true
  [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  Start-Process $exe -ArgumentList '--tray' | Out-Null
  # the clock grows in steps, each a few seconds
  Start-Sleep 20
  Shot ("over-{0}" -f $(if ($light) { 'light' } else { 'dark' }))
  $f1 = & $intl
  Write-Host "  time format: $($f1.Length) letters, $(($f1.ToCharArray() | Where-Object { [int]$_ -eq 0x2800 }).Count) fillers; seconds: $((Get-ItemProperty $adv2).ShowSecondsInSystemClock)"
  if (Test-Path $room) { Get-Content $room | Where-Object { $_ -match 'clock|Omni' } | ForEach-Object { Write-Host "  ROOM $_" } }
}
if ((& $intl) -notmatch [char]0x2800) { $bad += "Windows' clock was not made wider for the text over it" }
$c.on = $false
[IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
Start-Sleep 23
if ((& $intl) -ne $fmt0) { $bad += "the time format did not come back: '$(& $intl)' and not '$fmt0'" }
if ((Get-ItemProperty $adv2 -ErrorAction SilentlyContinue).ShowSecondsInSystemClock -ne $sec0) { $bad += "the clock's seconds did not come back" }
Shot 'over-back'
# what Windows said of the taskbar's parts (taskbar_text.rs notes it): where the notification area was found
if (Test-Path $room) { Get-Content $room | ForEach-Object { Write-Host "  ROOM $_" } } else { Write-Host '  ROOM no note' }
# the small calendar that comes up from the date (cal_flyout.rs): the text clicked, the window photographed; then
# the next month (PageDown) and a day chosen in it (the arrow keys)
function Flyout($name, $class = 'EshkolotHebrewCalendarFlyout') {
  $f = [W]::FindWindow($class, [NullString]::Value)
  if ($f -eq [IntPtr]::Zero) { return $false }
  $r = New-Object W+RECT
  [W]::GetWindowRect($f, [ref]$r) | Out-Null
  $m = 24
  $bmp = New-Object System.Drawing.Bitmap ($r.Right - $r.Left + 2 * $m), ($r.Bottom - $r.Top + 2 * $m)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left - $m, $r.Top - $m, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "  $name.png"
  return $true
}
# a click in the small calendar at a place of it, in its own pixels from its left edge, and from its top (y > 0) or bottom (y < 0)
function FlyClick($x, $y) {
  $f = [W]::FindWindow('EshkolotHebrewCalendarFlyout', [NullString]::Value)
  if ($f -eq [IntPtr]::Zero) { return }
  $r = New-Object W+RECT
  [W]::GetWindowRect($f, [ref]$r) | Out-Null
  $py = $(if ($y -ge 0) { $r.Top + $y } else { $r.Bottom + $y })
  [W]::SetCursorPos($r.Left + $x, $py) | Out-Null
  [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 700
  [W]::SetCursorPos(5, 5) | Out-Null
  Start-Sleep -Milliseconds 300
}
function Key($vk) { [W]::keybd_event($vk, 0, 0, [UIntPtr]::Zero); [W]::keybd_event($vk, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 600 }
foreach ($light in 0, 1) {
  Theme $light
  Start-Sleep 3
  Stop-Helper
  $c = $base.Clone(); $c.style = 'text'; $c.pos = 'right'; $c.place_name = -join [char[]](0x05D9, 0x05E8, 0x05D5, 0x05E9, 0x05DC, 0x05D9, 0x05DD); $c.candles = 40
  $c.zm = @('alot72', 'misheyakir115', 'netz', 'shma_mga', 'shma_gra', 'tfila_gra', 'chatzot', 'mincha_g', 'plag', 'shkia', 'tzeit85', 'rt72')
  [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  $err = Join-Path $out 'helper-err.txt'
  $p = Start-Process $exe -ArgumentList '--tray' -PassThru -RedirectStandardError $err
  $tag = $(if ($light) { 'light' } else { 'dark' })
  $t = [IntPtr]::Zero
  for ($i = 0; $i -lt 20 -and $t -eq [IntPtr]::Zero; $i++) { Start-Sleep 1; $t = [W]::FindWindow('EshkolotHebrewDateText', [NullString]::Value) }
  if ($t -eq [IntPtr]::Zero) {
    $why = $(if ($p.HasExited) { "the helper closed, exit $($p.ExitCode)" } else { 'the helper runs' })
    $bad += "no text to click ($tag): $why"
    if (Test-Path $err) { Get-Content $err | Select-Object -First 30 | ForEach-Object { Write-Host "  helper: $_" } }
    Write-Host ("  tray.json: " + (Get-Content (Join-Path $dir 'tray.json') -Raw))
    continue
  }
  # the window is made before its text is drawn and placed (a dot at the corner of the screen until then)
  $r = New-Object W+RECT
  for ($i = 0; $i -lt 40; $i++) {
    [W]::GetWindowRect($t, [ref]$r) | Out-Null
    if ([W]::IsWindowVisible($t) -and ($r.Right - $r.Left) -gt 20) { break }
    Start-Sleep -Milliseconds 500
  }
  Start-Sleep 1
  [W]::GetWindowRect($t, [ref]$r) | Out-Null
  $at = New-Object W+POINT
  $at.X = [int](($r.Left + $r.Right) / 2); $at.Y = [int](($r.Top + $r.Bottom) / 2)
  [W]::SetCursorPos($at.X, $at.Y) | Out-Null
  $under = [W]::Class([W]::WindowFromPoint($at))
  [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
  $soon = [W]::FindWindow('EshkolotHebrewCalendarFlyout', [NullString]::Value) -ne [IntPtr]::Zero
  Start-Sleep 2
  if (-not (Flyout "flyout-$tag")) {
    Write-Host "  the text at $($r.Left),$($r.Top)-$($r.Right),$($r.Bottom); under the click: $under; open right after it: $soon; in front now: $([W]::Class([W]::GetForegroundWindow())); the helper closed: $($p.HasExited)"
    if (Test-Path $err) { Get-Content $err | Select-Object -First 30 | ForEach-Object { Write-Host "  helper: $_" } }
    $bad += "the small calendar did not open ($tag)"
    # the whole screen, to see what the click did
    Add-Type -AssemblyName System.Windows.Forms
    $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $s.Width, $s.Height
    [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen(0, 0, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $out "noflyout-$tag.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    continue
  }
  # the cursor away from the window, so no day is under it
  [W]::SetCursorPos(5, 5) | Out-Null
  Key 0x22; Key 0x25; Key 0x25
  Flyout "flyout-$tag-next" | Out-Null
  # the line of the next time (all the times), and the month's name (the year), by their places in the window (flyview.rs)
  FlyClick 172 124; Flyout "flyout-$tag-times" | Out-Null
  FlyClick 172 124
  FlyClick 280 176; Flyout "flyout-$tag-year" | Out-Null
  FlyClick 280 176
  Key 0x1B
  Start-Sleep 1
  if ([W]::FindWindow('EshkolotHebrewCalendarFlyout', [NullString]::Value) -ne [IntPtr]::Zero) { $bad += "Esc did not close the small calendar ($tag)" }
}
# a reminder's card (alert_win.rs): a place whose midday is in about an hour, and a reminder at every minute before it,
# so one comes within a minute; nothing rings on Shabbat, so there is nothing to photograph then
if ((Get-Date).DayOfWeek -ne 'Saturday') {
  Stop-Helper
  $c = $base.Clone(); $c.style = 'text'; $c.pos = 'right'
  $c.lat = 10; $c.elev = 0
  $c.lon = [Math]::Max(-179, [Math]::Min(179, (12 - ([DateTime]::UtcNow.TimeOfDay.TotalHours + 1)) * 15))
  $c.alerts = @(25..95 | ForEach-Object { @{ id = 'chatzot'; before = $_; sound = $true } })
  [IO.File]::WriteAllText((Join-Path $dir 'tray.json'), ($c | ConvertTo-Json -Compress -Depth 5), (New-Object Text.UTF8Encoding $false))
  Start-Process $exe -ArgumentList '--tray' | Out-Null
  $a = [IntPtr]::Zero
  for ($i = 0; $i -lt 100 -and $a -eq [IntPtr]::Zero; $i++) { Start-Sleep 1; $a = [W]::FindWindow('EshkolotHebrewCalendarAlert', [NullString]::Value) }
  Start-Sleep 1
  if (-not (Flyout 'alert' 'EshkolotHebrewCalendarAlert')) { $bad += 'no reminder came' }
}
Set-ItemProperty $adv2 -Name TaskbarAl -Value 1 -Type DWord
Stop-Helper
# the whole screen once, to see where the corner is
Add-Type -AssemblyName System.Windows.Forms
$s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $s.Width, $s.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen(0, 0, 0, 0, $bmp.Size)
$bmp.Save((Join-Path $out 'screen.png'), [System.Drawing.Imaging.ImageFormat]::Png)
Remove-Item (Join-Path $dir 'tray.json') -ErrorAction SilentlyContinue
# the corner pictures in the log too, in base64 lines (`SHOT <name> <part>`), for a reader that cannot fetch artifacts
Get-ChildItem $out -Filter '*.png' | Where-Object { $_.Name -ne 'screen.png' } | ForEach-Object {
  $b = [Convert]::ToBase64String([IO.File]::ReadAllBytes($_.FullName))
  for ($i = 0; $i -lt $b.Length; $i += 4000) { Write-Host ("SHOT {0} {1}" -f $_.BaseName, $b.Substring($i, [Math]::Min(4000, $b.Length - $i))) }
}
if ($bad.Count) { $bad | ForEach-Object { Write-Host "::error::$_" }; exit 1 }
Write-Host 'the date helper drew every form'
