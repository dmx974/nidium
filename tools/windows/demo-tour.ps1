<#
    A tour of the demos, for a person: each demo opens in a normal window,
    the next one opens when it's closed.

    powershell -ExecutionPolicy Bypass -File tools\windows\demo-tour.ps1
        [-From <text>]      start at the first demo whose path contains it
        [-Only <text>]      only the demos whose path contains it
        [-IncludeWip]       also the demos still being written

    Ctrl+C stops the tour. The logs of each demo (stdout and stderr) are in
    %TEMP%\nidium-demo-tour. It runs a copy of nidium.exe (bin\nidium-tour.exe),
    so a build can replace bin\nidium.exe meanwhile.
#>
param(
    [string]$From = "",
    [string]$Only = "",
    [switch]$IncludeWip
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..\..").Path

# name, path relative to demos/
$demos = @(
    @("Launcher", "index.nml"),
    # Showcase
    @("Physics lab", "showcase/physics-lab/index.nml"),
    @("Neon Bay (city)", "showcase/city/index.nml"),
    @("Helios Command", "showcase/command-3d/index.nml"),
    @("Meridian Exchange", "showcase/market-3d/index.nml"),
    @("Kessler Watch (orbits)", "showcase/orbit-3d/index.nml"),
    @("Orbital Foundry", "showcase/foundry-3d/index.nml"),
    @("Paper City", "showcase/paper-city/index.nml"),
    @("Reel", "showcase/reel/index.nml"),
    @("Imprint", "showcase/imprint/index.nml"),
    @("Photoreal: Showroom", "showcase/photoreal/showroom/index.nml"),
    @("Photoreal: Night City", "showcase/photoreal/night-city/index.nml"),
    @("Photoreal: Scan", "showcase/photoreal/scan/index.nml"),
    @("Photoreal: Forest", "showcase/photoreal/forest/index.nml"),
    @("Photoreal: Atelier", "showcase/photoreal/atelier/index.nml"),
    @("Photoreal: Cathedral", "showcase/photoreal/cathedral/index.nml"),
    @("Extrude", "showcase/extrude/index.nml"),
    @("WebGL 2 bench", "showcase/webgl2-bench/index.nml"),
    @("Mission control", "showcase/mission-control/index.nml"),
    @("Air traffic", "showcase/air-traffic/index.nml"),
    @("Grid operations", "showcase/grid-ops/index.nml"),
    @("Cyber ops (SENTINEL)", "showcase/cyber-ops/index.nml"),
    @("Situation wall", "showcase/situation-wall/index.nml"),
    @("Control room", "showcase/control-room/index.nml"),
    @("The Shape of Text (typeset)", "showcase/typeset/index.nml"),
    @("Vector editor", "showcase/vector/index.nml"),
    @("Infinite canvas", "showcase/canvas/index.nml"),
    @("Liquid glass", "showcase/liquid-glass/index.nml"),
    @("Morph", "showcase/morph/index.nml"),
    @("Gravity UI 3D (15 000 bodies)", "showcase/physics/index.nml"),
    @("Gravity UI 2D", "showcase/physics/index-2d.nml"),
    @("nidium OS desktop", "showcase/desktop/index.nml"),
    # Starters
    @("Analytics", "starters/analytics/index.nml"),
    @("Assistant", "starters/assistant/index.nml"),
    @("Calendar", "starters/calendar/index.nml"),
    @("Dashboard", "starters/dashboard/index.nml"),
    @("Fitness (Stride)", "starters/fitness/index.nml"),
    @("IDE", "starters/ide/index.nml"),
    @("Mail (Relay)", "starters/mail/index.nml"),
    @("Maps (Atlas)", "starters/maps/index.nml"),
    @("Meet (Huddle)", "starters/meet/index.nml"),
    @("Messenger", "starters/messenger/index.nml"),
    @("Music", "starters/music/index.nml"),
    @("Notes", "starters/notes/index.nml"),
    @("Photos", "starters/photos/index.nml"),
    @("Sheet", "starters/sheet/index.nml"),
    @("Shop", "starters/shop/index.nml"),
    @("Shorts", "starters/shorts/index.nml"),
    @("Social", "starters/social/index.nml"),
    @("Stream (Beam)", "starters/stream/index.nml"),
    @("Travel (Wander)", "starters/travel/index.nml"),
    @("Video", "starters/video/index.nml"),
    @("Wallet (Vault)", "starters/wallet/index.nml"),
    @("Weather (Skyline)", "starters/weather/index.nml"),
    # UI kit
    @("Kit: gallery", "kit/gallery.nml"),
    @("Kit: buttons", "kit/buttons.nml"),
    @("Kit: controls", "kit/controls.nml"),
    @("Kit: forms", "kit/forms.nml"),
    @("Kit: navigation", "kit/navigation.nml"),
    @("Kit: overlays", "kit/overlays.nml"),
    @("Kit: display", "kit/display.nml"),
    @("Kit: data", "kit/data.nml"),
    @("Kit: carousel", "kit/carousel.nml"),
    @("Kit: rich", "kit/rich.nml"),
    @("Kit: rich 2", "kit/rich2.nml"),
    @("Kit: advanced", "kit/advanced.nml"),
    # Performance
    @("Perf: boxes", "perf/boxes/index.nml"),
    @("Perf: list", "perf/list/index.nml"),
    @("Perf: text", "perf/text/index.nml"),
    # Basics
    @("Basics: hello world", "basics/hello-world/index.nml"),
    @("Basics: counter", "basics/counter/index.nml"),
    @("Basics: flexbox", "basics/flexbox/index.nml"),
    @("Basics: canvas 2D", "basics/canvas-2d/index.nml"),
    @("Basics: animation", "basics/animation/index.nml"),
    @("Basics: images", "basics/images/index.nml"),
    @("Basics: mouse", "basics/mouse/index.nml"),
    @("Basics: keyboard", "basics/keyboard/index.nml"),
    @("Basics: window", "basics/window/index.nml"),
    @("Basics: theme", "basics/theme/index.nml"),
    @("Basics: store", "basics/store/index.nml"),
    @("Basics: imports", "basics/imports/index.nml"),
    @("Basics: hot reload", "basics/hot-reload/index.nml"),
    @("Basics: audio graph", "basics/audio-graph/index.nml"),
    @("Basics: todo", "basics/todo/index.nml"),
    @("Basics: todo (NML 2)", "basics/todo-nml2/index.nml"),
    @("Basics: components (NML 2)", "basics/components-nml2/index.nml"),
    @("Basics: transform", "basics/transform.nml"),
    # Hello
    @("Hello", "hello/hello.nml"),
    @("Hello: button", "hello/hello-button.nml"),
    @("Hello: canvas", "hello/hello-canvas.nml"),
    @("Hello: clipboard", "hello/hello-clipboard.nml"),
    @("Hello: component", "hello/hello-component.nml"),
    @("Hello: DB", "hello/hello-db.nml"),
    @("Hello: file", "hello/hello-file.nml"),
    @("Hello: import", "hello/hello-import.nml"),
    @("Hello: NML 2", "hello/hello-nml2.nml"),
    @("Hello: requestAnimationFrame", "hello/hello-raf.nml"),
    @("Hello: shader", "hello/hello-shader.nml"),
    @("Hello: transform", "hello/hello-transform.nml"),
    @("Hello: transform hover", "hello/hello-transform-hover.nml"),
    @("Hello: WebGL", "hello/hello-webgl.nml")
)

$wip = @(
)

if ($IncludeWip) {
    $demos += $wip
}

if ($Only) {
    $demos = @($demos | Where-Object { $_[1] -like "*$Only*" -or $_[0] -like "*$Only*" })
}

if ($From) {
    $start = -1
    for ($i = 0; $i -lt $demos.Count; $i++) {
        if ($demos[$i][1] -like "*$From*" -or $demos[$i][0] -like "*$From*") {
            $start = $i
            break
        }
    }
    if ($start -lt 0) {
        Write-Host "No demo matches '$From'"
        exit 1
    }
    $demos = $demos[$start..($demos.Count - 1)]
}

$exe = Join-Path $root "bin\nidium-tour.exe"
Copy-Item (Join-Path $root "bin\nidium.exe") $exe -Force

$logs = Join-Path $env:TEMP "nidium-demo-tour"
New-Item -ItemType Directory -Force $logs | Out-Null

# A tour is for a person: the window is visible and has its sound
Remove-Item Env:NIDIUM_BACKGROUND -ErrorAction SilentlyContinue

try {
    $n = 0
    foreach ($d in $demos) {
        $n++
        $name = $d[0]
        $nml = Join-Path $root ("demos/" + $d[1])
        $log = Join-Path $logs (($d[1] -replace "[/\\]", "_") + ".log")

        Write-Host ""
        Write-Host ("[{0}/{1}] {2}" -f $n, $demos.Count, $name) -ForegroundColor Cyan
        Write-Host ("        demos/" + $d[1]) -ForegroundColor DarkGray

        $readme = Join-Path (Split-Path $nml) "README.md"
        if ((Split-Path $nml -Leaf) -eq "index.nml" -and (Test-Path $readme)) {
            $line = Get-Content $readme -Encoding UTF8 |
                Where-Object { $_ -and $_ -notmatch "^\s*#" } | Select-Object -First 1
            if ($line) {
                if ($line.Length -gt 150) { $line = $line.Substring(0, 147) + "..." }
                Write-Host ("        " + $line)
            }
        }
        Write-Host "        close the window for the next one, Ctrl+C here to stop" -ForegroundColor DarkGray

        $p = Start-Process -FilePath $exe -ArgumentList ('"' + $nml + '"') -WorkingDirectory (Join-Path $root "bin") `
            -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru
        $p.WaitForExit()

        $errors = @()
        if (Test-Path "$log.err") {
            $errors = @(Get-Content "$log.err" -Encoding UTF8 | Where-Object { $_ -match "error|exception|crash" })
        }
        if ($errors.Count -gt 0) {
            Write-Host ("        {0} error line(s) in {1}.err" -f $errors.Count, $log) -ForegroundColor Yellow
        }
    }
    Write-Host ""
    Write-Host "End of the tour." -ForegroundColor Green
} finally {
    Remove-Item $exe -ErrorAction SilentlyContinue
}
