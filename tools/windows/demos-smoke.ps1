# Runs every .nml demo under demos/ for a few seconds and reports the script errors they print.
#
#   powershell -ExecutionPolicy Bypass -File tools\windows\demos-smoke.ps1 [-Seconds 4]
#
# Each demo is started from bin/ with its own process (its stdout and stderr go to files in a temp
# folder), left to run for -Seconds, then stopped by its PID. A demo is OK when none of its output
# lines matches Error, Exception, TypeError or ReferenceError. Files starting with "_" and files
# named test.nml are skipped. Exit code 1 when a demo failed.

param(
    [int]$Seconds = 4
)

$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bin = Join-Path $root 'bin'
$exe = Join-Path $bin 'nidium.exe'
if (-not (Test-Path $exe)) {
    Write-Error "nidium.exe not found in $bin (build the release preset first)"
    exit 2
}

$pattern = 'Error|Exception|TypeError|ReferenceError'
$tmp = Join-Path $env:TEMP ('nidium-demos-smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null

$files = Get-ChildItem -Path (Join-Path $root 'demos') -Recurse -Filter '*.nml' -File |
    Where-Object { -not $_.Name.StartsWith('_') -and $_.Name -ne 'test.nml' } |
    Sort-Object FullName

$results = @()
$index = 0

foreach ($file in $files) {
    $index++
    $name = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
    $outFile = Join-Path $tmp "$index.out.txt"
    $errFile = Join-Path $tmp "$index.err.txt"

    Write-Host "[$index/$($files.Count)] $name"
    $proc = Start-Process -FilePath $exe -ArgumentList "`"$($file.FullName)`"" -WorkingDirectory $bin `
        -PassThru -RedirectStandardOutput $outFile -RedirectStandardError $errFile

    Start-Sleep -Seconds $Seconds

    $earlyExit = $proc.HasExited
    $exitCode = $null
    if ($earlyExit) {
        $exitCode = $proc.ExitCode
    } else {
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

    if ($hits.Count -gt 0) {
        $status = 'FAIL'
        $first = $hits | Select-Object -First 3
    } elseif ($earlyExit) {
        $status = 'FAIL'
        $first = @("exited early with code $exitCode")
    } else {
        $status = 'OK'
        $first = @()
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

$failed = @($results | Where-Object { $_.Status -ne 'OK' })
Write-Host ("{0} demos, {1} OK, {2} failed. Output in {3}" -f $results.Count, ($results.Count - $failed.Count), $failed.Count, $tmp)

if ($failed.Count -gt 0) {
    exit 1
}
exit 0
