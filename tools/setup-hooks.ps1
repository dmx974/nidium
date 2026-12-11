# Enables Nidium's opt-out Git hooks in this repository clone.
# Usage: .\tools\setup-hooks.ps1

$ErrorActionPreference = "Stop"

$repoRoot = (git rev-parse --show-toplevel 2>$null)
if (-not $repoRoot) {
    $repoRoot = Split-Path -Parent $PSScriptRoot
}

git -C $repoRoot config core.hooksPath .githooks
if ($LASTEXITCODE -ne 0) {
    throw "Failed to set git config core.hooksPath .githooks"
}

Write-Host "Git hooks enabled: core.hooksPath = .githooks"
Write-Host ""
Write-Host "Opt-out options:"
Write-Host '  Skip once (PowerShell):  $env:NIDIUM_NO_HOOKS="1"; git commit ...; Remove-Item Env:NIDIUM_NO_HOOKS'
Write-Host "  Skip once (git flag):    git commit --no-verify ..."
Write-Host '  Skip sanity tests only:  $env:NIDIUM_SKIP_TESTS="1"; git commit ...; Remove-Item Env:NIDIUM_SKIP_TESTS'
Write-Host "  Disable in this clone:   git config --unset core.hooksPath"
