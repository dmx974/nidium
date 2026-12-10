# Runs every .nml demo under demos/ for a few seconds and reports the errors they print.
#
#   powershell -ExecutionPolicy Bypass -File tools\windows\demos-smoke.ps1 [-Seconds 4] [-Screens <dir>]
#
# Each demo is started from bin/ with its own process (its stdout and stderr go to files in a temp
# folder), left to run for -Seconds, then stopped by its PID. With -Screens, its window is captured
# (tools\windows\screenshot.ps1) just before it is stopped, as <dir>\<demo path>.png.
#
# Status per demo:
#   FAIL  it exited before the end of the run, or it was started but has no output file
#   WARN  it ran, but its stdout or stderr has a line matching Exception, Error, TypeError or
#         ReferenceError (the first lines are shown)
#   OK    it ran and printed none of them
#
# Files starting with "_" and files named test.nml are skipped. Exit code 1 when a demo is FAIL
# (WARN doesn't fail the run).

param(
    [int]$Seconds = 4,
    [string]$Screens = ''
)

$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bin = Join-Path $root 'bin'
$exe = Join-Path $bin 'nidium.exe'
$shot = Join-Path $PSScriptRoot 'screenshot.ps1'
if (-not (Test-Path $exe)) {
    Write-Error "nidium.exe not found in $bin (build the release preset first)"
    exit 2
}

# A copy of its own: a build (tools\windows\link.ps1) may replace nidium.exe during the run
$copy = Join-Path $bin ('nidium-smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.exe')
Copy-Item $exe $copy
$exe = $copy

if ($Screens -ne '') {
    $Screens = [System.IO.Path]::GetFullPath($Screens)
    New-Item -ItemType Directory -Path $Screens -Force | Out-Null
}

$pattern = 'Exception|Error|TypeError|ReferenceError'
$tmp = Join-Path $env:TEMP ('nidium-demos-smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null

$files = Get-ChildItem -Path (Join-Path $root 'demos') -Recurse -Filter '*.nml' -File |
    Where-Object { -not $_.Name.StartsWith('_') -and $_.Name -ne 'test.nml' } |
    Sort-Object FullName

# NIDIUM_BACKGROUND=1: each window is shown behind the windows of the user and never takes focus
# (inherited by the processes started below). Set it in this process only.
$env:NIDIUM_BACKGROUND = "1"

$results = @()
$index = 0

foreach ($file in $files) {
    $index++
    $name = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
    $outFile = Join-Path $tmp "$index.out.txt"
    $errFile = Join-Path $tmp "$index.err.txt"

    Write-Host "[$index/$($files.Count)] $name"
    # --no-intro: the launcher (demos/index.nml) shows its 3D intro otherwise, the other demos ignore it
    $proc = Start-Process -FilePath $exe -ArgumentList "`"$($file.FullName)`"", "--no-intro" -WorkingDirectory $bin `
        -PassThru -RedirectStandardOutput $outFile -RedirectStandardError $errFile

    Start-Sleep -Seconds $Seconds

    $earlyExit = $proc.HasExited
    $exitCode = $null
    $shotNote = ''
    if ($earlyExit) {
        $exitCode = $proc.ExitCode
    } else {
        if ($Screens -ne '') {
            $png = Join-Path $Screens (($name -replace '[\\/]', '__') -replace '\.nml$', '.png')
            try {
                & $shot -ProcessId $proc.Id -Out $png | Out-Null
                $shotNote = 'screenshot saved'
            } catch {
                $shotNote = "screenshot failed: $($_.Exception.Message)"
            }
        }
        # Stopped by its own PID only
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        $proc.WaitForExit(5000) | Out-Null
    }

    $hits = @()
    foreach ($f in @($outFile, $errFile)) {
        if (Test-Path $f) {
            $label = if ($f -eq $outFile) { 'stdout' } else { 'stderr' }
            foreach ($line in (Get-Content -Path $f -ErrorAction SilentlyContinue)) {
                if ($line -match $pattern) {
                    $hits += "${label}: $($line.Trim())"
                }
            }
        }
    }

    if ($earlyExit) {
        $status = 'FAIL'
        $first = @("exited early with code $exitCode")
    } elseif ($hits.Count -gt 0) {
        $status = 'WARN'
        $first = $hits | Select-Object -First 3
    } else {
        $status = 'OK'
        $first = @()
    }
    if ($shotNote -ne '') {
        $first += $shotNote
    }

    $results += [pscustomobject]@{
        Demo   = $name
        Status = $status
        First  = ($first -join ' | ')
    }
}

Write-Host ''
Write-Host 'Summary'
$results | Format-Table -AutoSize -Wrap Demo, Status, First | Out-String -Width 4096 | Write-Host

$ok = @($results | Where-Object { $_.Status -eq 'OK' }).Count
$warn = @($results | Where-Object { $_.Status -eq 'WARN' }).Count
$fail = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
Write-Host ("{0} demos: OK {1}, WARN {2}, FAIL {3}. Output in {4}" -f $results.Count, $ok, $warn, $fail, $tmp)
if ($Screens -ne '') {
    Write-Host "Screenshots in $Screens"
}

Start-Sleep -Milliseconds 500
Remove-Item $copy -Force -ErrorAction SilentlyContinue

if ($fail -gt 0) {
    exit 1
}
exit 0
