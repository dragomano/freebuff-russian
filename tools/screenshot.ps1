# Снимает скриншот окна Freebuff — единственный способ проверить перевод.
# Приложение блокирует --remote-debugging-port (см. electron/debug-switches.cjs),
# поэтому DOM посмотреть нельзя, остаётся картинка окна.
#
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools\screenshot.ps1 [-Out путь]
param([string]$Out = "")

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class FreebuffWindow {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$proc = Get-Process -Name Freebuff -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { Write-Host "Окно Freebuff не найдено — приложение не запущено?"; exit 1 }

# Без этого при масштабировании экрана (125–150%) размеры окна виртуализируются
# и снимок обрезается.
[FreebuffWindow]::SetProcessDPIAware() | Out-Null

$hwnd = $proc.MainWindowHandle
Write-Host "заголовок: $($proc.MainWindowTitle)"

# Окно может быть перекрыто другими приложениями, а SetForegroundWindow из фона
# срабатывает не всегда — поднимаем его поверх всех на время снимка.
$TOPMOST = [IntPtr](-1)
$NOTOPMOST = [IntPtr](-2)
$SWP = 0x0003  # SWP_NOMOVE | SWP_NOSIZE
[FreebuffWindow]::ShowWindow($hwnd, 9) | Out-Null
[FreebuffWindow]::SetWindowPos($hwnd, $TOPMOST, 0, 0, 0, 0, $SWP) | Out-Null
[FreebuffWindow]::SetForegroundWindow($hwnd) | Out-Null
Start-Sleep -Seconds 2

$r = New-Object FreebuffWindow+RECT
[FreebuffWindow]::GetWindowRect($hwnd, [ref]$r) | Out-Null
$w = $r.Right - $r.Left
$h = $r.Bottom - $r.Top
if ($w -le 0 -or $h -le 0) { Write-Host "Некорректный размер окна: ${w}x${h}"; exit 1 }

if (-not $Out) {
  $Out = Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) ".work\window.png"
}
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Out) | Out-Null

$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()

[FreebuffWindow]::SetWindowPos($hwnd, $NOTOPMOST, 0, 0, 0, 0, $SWP) | Out-Null
Write-Host "сохранено: $Out (${w}x${h} at $($r.Left),$($r.Top))"
