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
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowVisible(System.IntPtr hwnd);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(System.IntPtr hwnd, out uint pid);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int GetClassName(System.IntPtr hwnd, System.Text.StringBuilder name, int size);
public delegate bool EnumProc(System.IntPtr hwnd, System.IntPtr param);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool EnumWindows(EnumProc proc, System.IntPtr param);

/* The biggest visible window of the process that isn't its console */
public static System.IntPtr Find(uint processId) {
    System.IntPtr best = System.IntPtr.Zero;
    long bestArea = 0;
    EnumWindows((hwnd, param) => {
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid != processId || !IsWindowVisible(hwnd)) {
            return true;
        }
        var name = new System.Text.StringBuilder(256);
        GetClassName(hwnd, name, 256);
        if (name.ToString() == "ConsoleWindowClass") {
            return true;
        }
        int[] r = new int[4];
        GetWindowRect(hwnd, r);
        long area = (long)(r[2] - r[0]) * (r[3] - r[1]);
        if (area > bestArea) {
            bestArea = area;
            best = hwnd;
        }
        return true;
    }, System.IntPtr.Zero);
    return best;
}
"@

[Nidium.Capture]::SetProcessDPIAware() | Out-Null

Get-Process -Id $ProcessId -ErrorAction Stop | Out-Null

# The window may not exist yet : wait for it up to 5 s
$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 50 -and $hwnd -eq [IntPtr]::Zero; $i++) {
    $hwnd = [Nidium.Capture]::Find([uint32]$ProcessId)
    if ($hwnd -eq [IntPtr]::Zero) {
        Start-Sleep -Milliseconds 100
    }
}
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
