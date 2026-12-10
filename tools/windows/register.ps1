# Opens the .nml files with nidium (double click in the Explorer, the desktop...), for the current user only: no
# administrator rights needed. -Unregister removes it.
#
#   powershell -ExecutionPolicy Bypass -File tools\windows\register.ps1 [-Bin C:\path\to\bin] [-Unregister]
#
# nidiumw.exe (the same program as nidium.exe, without console) opens them, with the icon of nidium.

param(
    [string]$Bin = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "bin"),
    [switch]$Unregister
)

$classes = "HKCU:\Software\Classes"
$progId  = "nidium.nml"

if ($Unregister) {
    Remove-Item -Recurse -Force "$classes\$progId" -ErrorAction SilentlyContinue
    $ext = Get-Item "$classes\.nml" -ErrorAction SilentlyContinue
    if ($ext -and $ext.GetValue("") -eq $progId) {
        Remove-Item -Recurse -Force "$classes\.nml"
    }
    Write-Output "The .nml files aren't opened by nidium anymore"
} else {
    $exe = Join-Path (Resolve-Path $Bin) "nidiumw.exe"
    if (-not (Test-Path $exe)) {
        throw "$exe doesn't exist: build the frontend first"
    }

    New-Item -Force "$classes\.nml" | Out-Null
    Set-ItemProperty "$classes\.nml" -Name "(default)" -Value $progId
    Set-ItemProperty "$classes\.nml" -Name "Content Type" -Value "application/xml"

    New-Item -Force "$classes\$progId" | Out-Null
    Set-ItemProperty "$classes\$progId" -Name "(default)" -Value "nidium application"
    New-Item -Force "$classes\$progId\DefaultIcon" | Out-Null
    Set-ItemProperty "$classes\$progId\DefaultIcon" -Name "(default)" -Value "`"$exe`",0"
    New-Item -Force "$classes\$progId\shell\open\command" | Out-Null
    Set-ItemProperty "$classes\$progId\shell\open\command" -Name "(default)" -Value "`"$exe`" `"%1`""

    Write-Output "The .nml files are opened by $exe"
}

# The Explorer shows the new icons at once
Add-Type -Namespace Nidium -Name Shell -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void SHChangeNotify(int eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
"@
[Nidium.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
