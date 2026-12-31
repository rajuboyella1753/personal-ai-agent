# Closes or switches to app windows. Used by voice.js.
param([string]$Action, [string]$Title = '', [string]$Class = '', [switch]$Shell, [string]$Keys = '', [string]$Text = '')

$source = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Win {
  delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SystemParametersInfo(uint action, uint p, string value, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int data, UIntPtr e);
  public static IntPtr[] All() {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  public static string Text(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static string Kind(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
}
'@
# Compiling takes a second or two, so do it once and reuse the result
$dll = Join-Path $env:TEMP "manoj-win-$($source.Length).dll"
if (-not (Test-Path $dll)) { try { Add-Type -TypeDefinition $source -OutputAssembly $dll } catch {} }
if (Test-Path $dll) { Add-Type -Path $dll } else { Add-Type -TypeDefinition $source }

$terminals = 'WindowsTerminal', 'conhost', 'powershell', 'pwsh', 'cmd'

if ($Action -eq 'wallpaper') {
  if ([Win]::SystemParametersInfo(20, 0, $Text, 3)) { 'OK' }
  return
}

if ($Action -eq 'radio') {   # Bluetooth or Wi-Fi on/off, like the switches in Settings
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Await($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    [void]$task.Wait(10000)
    $task.Result
  }
  [void][Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
  [void](Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]))
  $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
  $radio = $radios | Where-Object { "$($_.Kind)" -eq $Keys } | Select-Object -First 1
  if (-not $radio) { 'NONE'; return }
  "$(Await ($radio.SetStateAsync($Text)) ([Windows.Devices.Radios.RadioAccessStatus]))"
  return
}

if ($Action -eq 'title') {   # which window is in front
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  [Win]::Text([Win]::GetForegroundWindow())
  return
}

if ($Action -eq 'wheel') {   # turn the mouse wheel over the front window: scrolls any app
  $rect = New-Object 'Win+Rect'; $old = New-Object 'Win+Point'
  [void][Win]::GetWindowRect([Win]::GetForegroundWindow(), [ref]$rect)
  [void][Win]::GetCursorPos([ref]$old)
  [void][Win]::SetCursorPos([int](($rect.Left + $rect.Right) / 2), [int](($rect.Top + $rect.Bottom) / 2))
  $way, $count = $Keys -split '\*'
  $delta = if ($way -eq 'up') { 120 } else { -120 }
  1..([int]$count) | ForEach-Object { [Win]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25 }
  [void][Win]::SetCursorPos($old.X, $old.Y)
  return
}

if ($Action -in 'keys', 'min', 'max', 'restore') {
  $front = [Win]::GetForegroundWindow()
  if ($Action -eq 'min') { [void][Win]::ShowWindow($front, 6); return }
  if ($Action -eq 'max') { [void][Win]::ShowWindow($front, 3); return }
  if ($Action -eq 'restore') { [void][Win]::ShowWindow($front, 9); return }

  if ($Title) {   # bring that window to the front first
    $target = [Win]::All() | Where-Object {
      $id = [uint32]0
      [void][Win]::GetWindowThreadProcessId($_, [ref]$id)
      [Win]::Text($_) -match $Title -and $terminals -notcontains (Get-Process -Id $id).ProcessName
    } | Select-Object -First 1
    if (-not $target) { Write-Host 'YouTube window not found.'; return }
    if ([Win]::IsIconic($target)) { [void][Win]::ShowWindow($target, 9) }
    [Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)   # Alt lets Windows change focus
    [void][Win]::SetForegroundWindow($target)
    [Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 300
    $front = [Win]::GetForegroundWindow()
    if ($front -ne $target) { Write-Host 'Windows did not allow switching.'; return }
    Write-Host "Sending keys to: $([Win]::Text($front))"
  }

  if ($Keys -eq 'search') {
    if (-not $Title) { return }
    $old = Get-Clipboard -Raw
    Set-Clipboard -Value $Text
    $wsh = New-Object -ComObject WScript.Shell
    foreach ($step in '/', '^a', '^v', '{ENTER}') {   # "/" jumps to YouTube's search bar
      $wsh.SendKeys($step)
      Start-Sleep -Milliseconds 350
    }
    if ($old) { Set-Clipboard -Value $old }
    return
  }

  if ($Keys -in 'tabsearch', 'type') {
    $old = Get-Clipboard -Raw
    Set-Clipboard -Value $Text
    $wsh = New-Object -ComObject WScript.Shell
    $steps = if ($Keys -eq 'type') { @('^v') } else { @('^+a', '^v', '{ENTER}') }   # Ctrl+Shift+A = tab search
    foreach ($step in $steps) { $wsh.SendKeys($step); Start-Sleep -Milliseconds 400 }
    if ($old) { Set-Clipboard -Value $old }
    return
  }

  # Ctrl+C or Enter in Manoj's own terminal would stop it or run something
  $owner = [uint32]0
  [void][Win]::GetWindowThreadProcessId($front, [ref]$owner)
  $inTerminal = $terminals -contains (Get-Process -Id $owner).ProcessName
  if (($inTerminal -or [Win]::Text($front) -eq 'Manoj') -and $Keys -match 'ctrl|enter') {
    Write-Host 'First switch to another window.'
    return
  }

  $codes = @{ ctrl = 0x11; shift = 0x10; alt = 0x12; win = 0x5B; tab = 0x09; enter = 0x0D; esc = 0x1B
    left = 0x25; up = 0x26; right = 0x27; down = 0x28; volumedown = 0xAE; volumeup = 0xAF; pageup = 0x21; pagedown = 0x22; home = 0x24; end = 0x23
    f4 = 0x73; f5 = 0x74; f11 = 0x7A; playpause = 0xB3; nexttrack = 0xB0; prevtrack = 0xB1 }
  $times = 1
  if ($Keys -match '^(.*)\*(\d+)$') { $Keys = $Matches[1]; $times = [int]$Matches[2] }
  $list = @($Keys -split '\+' | ForEach-Object {
    if ($codes.ContainsKey($_)) { $codes[$_] } else { [int][char]$_.ToUpper() }
  })
  $extended = 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x5B
  1..$times | ForEach-Object {
  foreach ($k in $list) {
    [Win]::keybd_event($k, 0, [int]($extended -contains $k), [UIntPtr]::Zero)
  }
  [array]::Reverse($list)
  foreach ($k in $list) {
    [Win]::keybd_event($k, 0, 2 -bor [int]($extended -contains $k), [UIntPtr]::Zero)
  }
  [array]::Reverse($list)
  }
  return
}

# Never touch the windows that are running Manoj
$mine = @()
$id = $PID
while ($id -and $mine -notcontains $id) {
  $mine += $id
  $id = (Get-CimInstance Win32_Process -Filter "ProcessId=$id").ParentProcessId
}
$keep = $terminals

$windows = foreach ($h in [Win]::All()) {
  $owner = [uint32]0
  [void][Win]::GetWindowThreadProcessId($h, [ref]$owner)
  $caption = [Win]::Text($h)
  $kind = [Win]::Kind($h)
  $name = (Get-Process -Id $owner).ProcessName
  if (-not $caption -or $caption -eq 'Manoj' -or $kind -in 'Progman', 'WorkerW', 'Shell_TrayWnd') { continue }
  # Switching is harmless, so only closing skips the terminal windows
  if ($Action -ne 'switch') {
    if ($mine -contains [int]$owner -and $name -ne 'explorer') { continue }
    if ($keep -contains $name) { continue }
  }
  [pscustomobject]@{ Handle = $h; Title = $caption; Kind = $kind; Name = $name }
}

function Focus($h) {
  if ([Win]::IsIconic($h)) { [void][Win]::ShowWindow($h, 9) }
  [Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)   # Alt lets Windows change focus
  [void][Win]::SetForegroundWindow($h)
  [Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
  return [Win]::GetForegroundWindow() -eq $h
}

# WM_CLOSE is like clicking X, so apps can still ask to save
function Close-It($h) { [void][Win]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }

if ($Action -eq 'closeall') {
  $windows | ForEach-Object { Close-It $_.Handle }
  return
}

$found = $windows | Where-Object {
  if ($Shell) { $_.Name -in 'WindowsTerminal', 'powershell', 'pwsh' }
  elseif ($Class) { $_.Kind -eq $Class } else { $_.Title -match $Title }
} | Select-Object -First 1

if (-not $found) { Write-Host "Window not found."; return }

if ($Action -eq 'switch') {
  if (-not (Focus $found.Handle)) { Write-Host "Windows did not allow switching." }
  return
}

# A website in a normal browser window: close only that tab
$browserTab = $found.Title -match ' - (Google Chrome|Brave|.*Edge)$' -and $Title -notmatch 'Chrome|Brave|Edge'
if ($browserTab) {
  if (Focus $found.Handle) { (New-Object -ComObject WScript.Shell).SendKeys('^w') }
} else {
  Close-It $found.Handle
}