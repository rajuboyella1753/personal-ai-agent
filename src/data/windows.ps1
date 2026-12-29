# Closes or switches to app windows. Used by voice.js.
param([string]$Action, [string]$Title = '', [string]$Class = '', [switch]$Shell)

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Win {
  delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public static IntPtr[] All() {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  public static string Text(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static string Kind(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
}
'@

# Never touch the windows that are running Manoj
$mine = @()
$id = $PID
while ($id -and $mine -notcontains $id) {
  $mine += $id
  $id = (Get-CimInstance Win32_Process -Filter "ProcessId=$id").ParentProcessId
}
$keep = 'WindowsTerminal', 'conhost', 'powershell', 'pwsh', 'cmd'

$windows = foreach ($h in [Win]::All()) {
  $owner = [uint32]0
  [void][Win]::GetWindowThreadProcessId($h, [ref]$owner)
  $text = [Win]::Text($h)
  $kind = [Win]::Kind($h)
  $name = (Get-Process -Id $owner).ProcessName
  if (-not $text -or $text -eq 'Manoj' -or $kind -in 'Progman', 'WorkerW', 'Shell_TrayWnd') { continue }
  # Switching is harmless, so only closing skips the terminal windows
  if ($Action -ne 'switch') {
    if ($mine -contains [int]$owner -and $name -ne 'explorer') { continue }
    if ($keep -contains $name) { continue }
  }
  [pscustomobject]@{ Handle = $h; Title = $text; Kind = $kind; Name = $name }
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