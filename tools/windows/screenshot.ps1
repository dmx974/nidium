# Saves the window of a process as a PNG, even when other windows cover it (PrintWindow with
# PW_RENDERFULLCONTENT): several nidium can run side by side, each one is captured alone.
#
#   powershell -ExecutionPolicy Bypass -File tools\windows\screenshot.ps1 -ProcessId 1234 -Out shot.png
#
# Prints the size of the image, or fails if the process has no window (yet).

param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    [Parameter(Mandatory = $true)][string]$Out
)

Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Nidium -Name Capture -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetProcessDPIAware();
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool GetWindowRect(System.IntPtr hwnd, int[] rect);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool PrintWindow(System.IntPtr hwnd, System.IntPtr hdc, uint flags);
"@

[Nidium.Capture]::SetProcessDPIAware() | Out-Null

$process = Get-Process -Id $ProcessId -ErrorAction Stop
$hwnd = $process.MainWindowHandle
if ($hwnd -eq [IntPtr]::Zero) {
    throw "The process $ProcessId has no window"
}

$rect = New-Object int[] 4
[Nidium.Capture]::GetWindowRect($hwnd, $rect) | Out-Null
$width  = $rect[2] - $rect[0]
$height = $rect[3] - $rect[1]

$bitmap   = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$hdc      = $graphics.GetHdc()
# PW_RENDERFULLCONTENT : what DWM composes, OpenGL included
[Nidium.Capture]::PrintWindow($hwnd, $hdc, 2) | Out-Null
$graphics.ReleaseHdc($hdc)
$graphics.Dispose()

$bitmap.Save([System.IO.Path]::GetFullPath($Out), [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()

Write-Output "${width}x${height}"
