# The keys that open the program from any other (src-tauri/src/any_keys.rs, hotkey.rs) on a real Windows: the helper
# (`--tray`) holds the combinations chosen, says which of them another program holds and takes it when asked anew, and
# a press starts the program with the link of the place — a second one goes to the copy that runs.
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class K {
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint key);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
$exe = (Resolve-Path 'target\release\eshkolot.exe').Path
$data = Join-Path $env:APPDATA 'org.aholeikedem.search'
$file = Join-Path $data 'keys\any.json'
New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
$mods = 7  # Alt, Ctrl, Shift
function Stop-Ours { Get-Process eshkolot -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 1 }
function Put($o) { [IO.File]::WriteAllText($file, ($o | ConvertTo-Json -Compress -Depth 5), (New-Object Text.UTF8Encoding $false)) }
function Taken { @((Get-Content $file -Raw | ConvertFrom-Json).taken) }
function Wait-For($what, $test, $s = 20) {
  for ($i = 0; $i -lt $s * 5; $i++) { if (& $test) { Write-Host "ok: $what"; return }; Start-Sleep -Milliseconds 200 }
  Write-Host (Get-Content $file -Raw)
  throw "not so: $what"
}
function Press($key) {
  foreach ($k in 0x11, 0x12, 0x10, $key) { [K]::keybd_event($k, 0, 0, [UIntPtr]::Zero) }
  Start-Sleep -Milliseconds 80
  foreach ($k in $key, 0x10, 0x12, 0x11) { [K]::keybd_event($k, 0, 2, [UIntPtr]::Zero) }
}
function Front { $p = [uint32]0; [K]::GetWindowThreadProcessId([K]::GetForegroundWindow(), [ref]$p) | Out-Null; $p }

Stop-Ours
$keys = @{ library = 'Ctrl+Alt+Shift+KeyL'; search = 'Ctrl+Alt+Shift+KeyK' }
try {
  # another program (this one) holds the search's
  if (-not [K]::RegisterHotKey([IntPtr]::Zero, 7, $mods, 0x4B)) { throw 'the combination is held before the test' }
  Put @{ keys = $keys }
  $helper = Start-Process $exe -ArgumentList '--tray' -PassThru
  Wait-For 'the one held by another program is told' { (Taken) -contains 'search' -and (Taken) -notcontains 'library' }
  if ($helper.HasExited) { throw 'the helper did not stay for the keys' }
  if ([K]::RegisterHotKey([IntPtr]::Zero, 8, $mods, 0x4C)) { throw 'the library combination is not held' }

  # it is free again, and the program asks anew: the helper wakes at once
  [K]::UnregisterHotKey([IntPtr]::Zero, 7) | Out-Null
  Put @{ keys = $keys; taken = @('search'); again = $true }
  $ev = [Threading.EventWaitHandle]::OpenExisting('Local\EshkolotHelperWake')
  $ev.Set() | Out-Null
  Wait-For 'taken when it is free, at once' { (Taken) -notcontains 'search' -and -not [K]::RegisterHotKey([IntPtr]::Zero, 9, $mods, 0x4B) } 5

  # a press opens the program, which is closed, at the library
  Press 0x4C
  $main = $null
  Wait-For 'a press starts the program with the link' { $script:main = Get-CimInstance Win32_Process -Filter "Name='eshkolot.exe'" | Where-Object { $_.CommandLine -like '*://library*' } | Select-Object -First 1; $null -ne $script:main }
  Start-Sleep 10
  if (-not (Get-Process -Id $main.ProcessId -ErrorAction SilentlyContinue)) { throw 'the program did not stay open' }

  # the program that opened has no such keys in its own settings and says so to the helper: they are chosen anew, or
  # the next press would reach no one
  Wait-For 'the program told its own choice (none)' { -not (Get-Content $file -Raw | ConvertFrom-Json).keys.search } 60
  Put @{ keys = $keys }
  Start-Process $exe -ArgumentList '--tray'   # one that runs already keeps its place, and this one leaves
  Start-Sleep 2
  $ev = $null
  if ([Threading.EventWaitHandle]::TryOpenExisting('Local\EshkolotHelperWake', [ref]$ev)) { $ev.Set() | Out-Null }
  Wait-For 'the keys are held again' {
    $free = [K]::RegisterHotKey([IntPtr]::Zero, 10, $mods, 0x4B)
    if ($free) { [K]::UnregisterHotKey([IntPtr]::Zero, 10) | Out-Null }
    -not $free
  } 30

  # words marked in another program go with the press: the running copy gets them, comes forward, and no second one
  # is left; what the clipboard held is there afterwards
  $txt = Join-Path $env:TEMP 'marked.txt'
  [IO.File]::WriteAllText($txt, 'alpha beta', (New-Object Text.UTF8Encoding $true))
  # the start that carries the link lives for a moment only: caught as Windows starts it, and tried again when missed
  Register-CimIndicationEvent -Query "SELECT * FROM __InstanceCreationEvent WITHIN 0.05 WHERE TargetInstance ISA 'Win32_Process' AND TargetInstance.Name='eshkolot.exe'" -SourceIdentifier link
  $sent = $false; $came = $false
  for ($try = 1; $try -le 3 -and -not ($sent -and $came); $try++) {
    Get-Event -SourceIdentifier link -ErrorAction SilentlyContinue | Remove-Event
    Set-Clipboard 'kept'
    $np = Start-Process notepad $txt -PassThru
    Start-Sleep 5
    [K]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); [K]::keybd_event(0x41, 0, 0, [UIntPtr]::Zero)
    [K]::keybd_event(0x41, 0, 2, [UIntPtr]::Zero); [K]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
    Start-Sleep 1
    Write-Host "try ${try}, in front: $((Get-Process -Id (Front)).ProcessName)"
    Press 0x4B
    $e = Wait-Event -SourceIdentifier link -Timeout 15
    $line = "$($e.SourceEventArgs.NewEvent.TargetInstance.CommandLine)"
    Write-Host "the link: $line"
    if ($line -like '*://search*q=alpha%20beta*') { $sent = $true }
    for ($i = 0; $i -lt 50 -and (Front) -ne $main.ProcessId; $i++) { Start-Sleep -Milliseconds 200 }
    if ((Front) -eq $main.ProcessId) { $came = $true }
    Write-Host "in front after it: $((Get-Process -Id (Front)).ProcessName)"
    if ((Get-Clipboard) -ne 'kept') { throw "the clipboard was changed: $(Get-Clipboard)" }
    Stop-Process -Id $np.Id -Force -ErrorAction SilentlyContinue
  }
  if (-not $sent) { throw 'the marked words did not go with the press' }
  if (-not $came) { throw 'the running copy did not come to the front' }
  Write-Host 'ok: the marked words went with the press, and the running copy came to the front'
  Start-Sleep 2
  $two = @(Get-CimInstance Win32_Process -Filter "Name='eshkolot.exe'" | Where-Object { $_.CommandLine -like '*://*' })
  if ($two.Count -ne 1) { throw "copies of the program: $($two.Count)" }
} finally {
  Stop-Ours
  Remove-Item $file -ErrorAction SilentlyContinue
}
