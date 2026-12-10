# Runs the checks of the Windows build, in order, and prints one summary line per step:
#   1. check-docs.ps1      the links and anchors of the Markdown, nidium.com and French text
#   2. the server tests    tests/jsunittest (unittests.js) with nidium-server.exe
#   3. demos-smoke.ps1     every demo for 4 seconds, errors printed by the demos
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\windows\check-all.ps1
#
# The server tests need the tests server on 127.0.0.1 (ports 8888 and 8443), see tests/tests-server/README.md.
# The full log of each step is kept in %TEMP% (check-all-<step>.log), its path is printed on failure.
# Exit code 1 when a step FAILs. A WARN (a demo printing an error, a French line...) doesn't fail the run.

$ErrorActionPreference = 'Stop'

# The windows of nidium are shown behind the windows of the user and never take the focus
$env:NIDIUM_BACKGROUND = '1'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$tools = Join-Path $root 'tools\windows'
$jsunit = Join-Path $root 'tests\jsunittest'
$server = Join-Path $root 'bin\nidium-server.exe'
# Windows of nidium (the demos, run by demos-smoke.ps1) are shown behind the windows of the user, never active
$env:NIDIUM_BACKGROUND = "1"

# Server tests that fail on Windows by design: symbolic links, and process.setOwner() which Windows doesn't have
$expectedFailures = @(
    'Global.load symlink',
    'Global.require',
    'process.setOwner(uid, gid)/getOwner',
    'process.setOwner(user, group)/getOwner'
)

$failed = $false

function Write-Step([string]$name, [string]$status, [string]$detail, [string]$log) {
    Write-Output ("{0,-14} {1,-5} {2}" -f $name, $status, $detail)
    if ($status -eq 'FAIL' -and $log) { Write-Output ("{0,-14} full log: {1}" -f '', $log) }
}

# Runs a command with its output in a log file, returns the output lines and the exit code
function Invoke-Logged([string]$file, [string[]]$arguments, [string]$log, [string]$workDir) {
    # Native programs write to stderr: with Stop, PowerShell would turn those lines into errors
    $ErrorActionPreference = 'Continue'
    Push-Location $workDir
    try {
        $ansi = [string][char]27 + '\[[0-9;]*m'
        $out = & $file @arguments 2>&1 | ForEach-Object { ("$_" -replace $ansi, '') }
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    $out | Set-Content -LiteralPath $log -Encoding UTF8
    return @{ Lines = @($out); Code = $code }
}

# 1. Links, anchors, nidium.com and French text
$log = Join-Path $env:TEMP 'check-all-docs.log'
$r = Invoke-Logged 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $tools 'check-docs.ps1')) $log $root
$m =[regex]::Match(($r.Lines -join "`n"), 'Checked (\d+) Markdown files, (\d+) relative links')
$broken = [regex]::Match(($r.Lines -join "`n"), 'Broken links and anchors: (\d+)')
$mentions = [regex]::Match(($r.Lines -join "`n"), 'nidium\.com mentions: (\d+)')
$french = [regex]::Match(($r.Lines -join "`n"), 'possible French: (\d+)')
if ($r.Code -eq 0) {
    $status = 'OK'
} else {
    $status = 'FAIL'; $failed = $true
}
$detail = "{0} files, {1} links, {2} broken; {3} nidium.com mentions, {4} French lines" -f `
    $m.Groups[1].Value, $m.Groups[2].Value, $broken.Groups[1].Value, $mentions.Groups[1].Value, $french.Groups[1].Value
Write-Step 'docs' $status $detail $(if ($status -eq 'FAIL') { $log })

# 2. Server tests
$log = Join-Path $env:TEMP 'check-all-server.log'
$listening = @(Get-NetTCPConnection -LocalPort 8888, 8443 -State Listen -ErrorAction SilentlyContinue).Count
if ($listening -eq 0) {
    Write-Output 'server tests: the tests server is not listening on 8888 and 8443 (see tests/tests-server/README.md)'
}
$r = Invoke-Logged $server @('unittests.js') $log $jsunit
$text = $r.Lines -join "`n"
$total = [regex]::Match($text, 'Tests\s*:\s*(\d+)').Groups[1].Value
$success = [regex]::Match($text, 'Success\s*:\s*(\d+)').Groups[1].Value
$names = @()
$inList = $false
foreach ($line in $r.Lines) {
    if ($line -match '^Failed tests\s*:') { $inList = $true; continue }
    if ($inList -and $line -match '^\s+- (.+)$') { $names += $matches[1].Trim() }
}
$unexpected = @($names | Where-Object { $expectedFailures -notcontains $_ })
$expected = @($names | Where-Object { $expectedFailures -contains $_ }).Count
$counted = [int]$total - [int]$success
if ($total -eq '') {
    $status = 'FAIL'; $failed = $true
    $detail = 'the run printed no summary (see the log)'
} elseif ($counted -ne $names.Count) {
    $status = 'FAIL'; $failed = $true
    $detail = "{0} of {1} passed, but {2} failures are named in the log (see the log)" -f $success, $total, $names.Count
} elseif ($unexpected.Count -eq 0) {
    $status = 'OK'
    $detail = "{0} of {1} passed, {2} expected failures on Windows" -f $success, $total, $expected
} else {
    $status = 'FAIL'; $failed = $true
    $detail = "{0} of {1} passed, {2} unexpected failures: {3}" -f $success, $total, $unexpected.Count, ($unexpected -join '; ')
}
Write-Step 'server tests' $status $detail $(if ($status -eq 'FAIL') { $log })

# 3. Demos
$log = Join-Path $env:TEMP 'check-all-demos.log'
$r = Invoke-Logged 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $tools 'demos-smoke.ps1'), '-Seconds', '4') $log $root
$text = $r.Lines -join "`n"
$d = [regex]::Match($text, '(\d+) demos: OK (\d+), WARN (\d+), FAIL (\d+)')
if (-not $d.Success) {
    $status = 'FAIL'; $failed = $true
    $detail = 'the run printed no summary (see the log)'
} elseif ([int]$d.Groups[4].Value -gt 0 -or $r.Code -ne 0) {
    $status = 'FAIL'; $failed = $true
    $detail = "{0} demos: OK {1}, WARN {2}, FAIL {3}" -f $d.Groups[1].Value, $d.Groups[2].Value, $d.Groups[3].Value, $d.Groups[4].Value
} else {
    $status = 'OK'
    $detail = "{0} demos: OK {1}, WARN {2}, FAIL {3}" -f $d.Groups[1].Value, $d.Groups[2].Value, $d.Groups[3].Value, $d.Groups[4].Value
}
Write-Step 'demos' $status $detail $(if ($status -eq 'FAIL') { $log })

if ($failed) { Write-Output 'Result: FAIL'; exit 1 }
Write-Output 'Result: OK'
exit 0
