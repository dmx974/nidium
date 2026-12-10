# Copies the starters that nidium OS runs as apps into apps/ (ignored by git).
# nidium confines File to the folder of the application that runs (here demos/showcase/desktop): the shell
# can't read demos/starters directly, so it reads this copy. Run it again after changing a starter.
$ErrorActionPreference = "Stop"
$src = Join-Path $PSScriptRoot "..\..\starters"
$dst = Join-Path $PSScriptRoot "apps"
foreach ($app in "mail", "music", "notes", "weather", "ide", "dashboard") {
    $to = Join-Path $dst $app
    if (Test-Path $to) { Remove-Item -Recurse -Force $to }
    New-Item -ItemType Directory -Force $to | Out-Null
    # The files of the app, not its data (the LevelDB folder of Inkwell)
    Get-ChildItem -File (Join-Path $src $app) | Where-Object { $_.Extension -in ".nml", ".js", ".nss", ".json" } |
        Copy-Item -Destination $to
}
Write-Output "copied to $dst"
