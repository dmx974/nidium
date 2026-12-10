# Builds (compiles and links) without waiting for the running nidium processes to end.
#
#   powershell -ExecutionPolicy Bypass -File tools\windows\link.ps1 [-Preset release] [-Target <ninja target>]
#
# The libraries are compiled first. Windows can't write an executable that runs, but it can rename
# it: then the executables of bin\ that are in use are renamed to <name>.old-<n>.exe (the running
# processes keep using them), and the link writes new ones. The old copies are removed by the next runs, once nothing uses them.

param(
    [string]$Preset = "release",
    [string]$Target = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$bin  = if ($Preset -eq "debug") { Join-Path $root "bin-debug" } else { Join-Path $root "bin" }

$devenv = Join-Path $root "tools\windows\devenv.cmd"

# Everything but the executables first: while it compiles (or if it fails) bin\ keeps its executables
if (-not $Target) {
    cmd /c "CALL `"$devenv`" >NUL 2>&1 && cd /d `"$root`" && ninja -C build\$Preset nidiumfrontend nidiumcore-frontend nidiumcore-server apenetwork"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# The old copies nobody uses anymore
Get-ChildItem $bin -Filter "*.old-*.exe" -ErrorAction SilentlyContinue | ForEach-Object {
    try { Remove-Item $_.FullName -Force -ErrorAction Stop } catch { }
}

# The executables in use: renamed out of the way
$renamed = @{}
foreach ($name in "nidium", "nidium-server") {
    $exe = Join-Path $bin "$name.exe"
    if (-not (Test-Path $exe)) { continue }
    $busy = $false
    try {
        $stream = [System.IO.File]::Open($exe, "Open", "ReadWrite", "None")
        $stream.Close()
    } catch {
        $busy = $true
    }
    if ($busy) {
        $n = 0
        while (Test-Path (Join-Path $bin "$name.old-$n.exe")) { $n++ }
        Rename-Item $exe "$name.old-$n.exe"
        $renamed[$exe] = Join-Path $bin "$name.old-$n.exe"
        # The debug information goes with it, the linker rewrites the .pdb too
        $pdb = Join-Path $bin "$name.pdb"
        if (Test-Path $pdb) {
            try { Rename-Item $pdb "$name.old-$n.pdb" -ErrorAction Stop } catch { }
        }
    }
}

if ($Target) {
    cmd /c "CALL `"$devenv`" >NUL 2>&1 && cd /d `"$root`" && ninja -C build\$Preset $Target"
} else {
    cmd /c "CALL `"$devenv`" >NUL 2>&1 && cd /d `"$root`" && cmake --build --preset $Preset"
}
$code = $LASTEXITCODE

# A build that failed leaves the previous executables in place
foreach ($exe in $renamed.Keys) {
    if (-not (Test-Path $exe)) { Copy-Item $renamed[$exe] $exe }
}
exit $code
