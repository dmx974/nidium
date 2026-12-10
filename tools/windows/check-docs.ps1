# Checks the Markdown of the docs for broken relative links and anchors, and flags
# "nidium.com" mentions and French text. Scans docs/en/guide, demos and the root README.md.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\windows\check-docs.ps1
#
# Exit code 1 when a link or an anchor is broken. The mentions and the French text are
# reported as warnings only (they need a look, not always a fix).

param(
    [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path,
    # Files or directories to check instead of the default set (directories are searched recursively)
    [string[]]$Paths
)

$ErrorActionPreference = "Stop"

# The Markdown files to check
$files = @()
if ($Paths) {
    foreach ($p in $Paths) {
        $item = Get-Item -LiteralPath $p
        if ($item.PSIsContainer) { $files += Get-ChildItem -LiteralPath $item.FullName -Recurse -Filter *.md -File }
        else { $files += $item }
    }
} else {
    $guide = Join-Path $Root "docs\en\guide"
    $demos = Join-Path $Root "demos"
    if (Test-Path $guide) { $files += Get-ChildItem -Path $guide -Recurse -Filter *.md -File }
    if (Test-Path $demos) { $files += Get-ChildItem -Path $demos -Recurse -Filter *.md -File }
    $readme = Join-Path $Root "README.md"
    if (Test-Path $readme) { $files += Get-Item $readme }
}

$linkPattern = '\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)'
$frenchPattern = '(?<![\p{L}])(le|la|les|des|est)(?![\p{L}])|[éè]'

$anchorCache = @{}

# A path shown relative to the root of the repository (or as it is, outside it)
function RelPath([string]$path) {
    if ($path.StartsWith($Root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        return $path.Substring($Root.Length + 1)
    }
    return $path
}

# The anchors of a Markdown file, as GitHub builds them from its headings
function Get-Anchors([string]$path) {
    if ($anchorCache.ContainsKey($path)) { return $anchorCache[$path] }
    $set = @{}
    $counts = @{}
    $fenced = $false
    foreach ($line in (Get-Content -LiteralPath $path -Encoding UTF8)) {
        if ($line -match '^\s*```') { $fenced = -not $fenced; continue }
        if ($fenced) { continue }
        if ($line -match '^#{1,6}\s+(.*?)\s*#*\s*$') {
            $text = $matches[1].ToLowerInvariant()
            # GitHub drops everything but letters, digits, spaces, hyphens and underscores
            $slug = ($text -replace '[^\p{L}\p{N} _-]', '') -replace ' ', '-'
            if ($counts.ContainsKey($slug)) {
                $n = $counts[$slug]; $counts[$slug] = $n + 1
                $set["$slug-$n"] = $true
            } else {
                $counts[$slug] = 1
                $set[$slug] = $true
            }
        }
    }
    $anchorCache[$path] = $set
    return $set
}

$broken = New-Object System.Collections.Generic.List[string]
$mentions = New-Object System.Collections.Generic.List[string]
$french = New-Object System.Collections.Generic.List[string]
$linkCount = 0

foreach ($file in $files) {
    $rel = RelPath $file.FullName
    $dir = Split-Path -Parent $file.FullName
    $fenced = $false
    $lineNo = 0
    foreach ($line in (Get-Content -LiteralPath $file.FullName -Encoding UTF8)) {
        $lineNo++
        if ($line -match 'nidium\.com') {
            $mentions.Add("${rel}:${lineNo}: $($line.Trim())")
        }
        if ($line -match '^\s*```') { $fenced = -not $fenced; continue }
        if ($fenced) { continue }

        if ($line -cmatch $frenchPattern) {
            $french.Add("${rel}:${lineNo}: $($line.Trim())")
        }

        foreach ($m in [regex]::Matches($line, $linkPattern)) {
            $target = $m.Groups[1].Value
            if ($target -match '^[a-zA-Z][a-zA-Z0-9+.-]*:') { continue }   # any URL scheme: http, mailto, irc...
            $linkCount++
            $parts = $target -split '#', 2
            $pathPart = [System.Uri]::UnescapeDataString($parts[0])
            $anchor = if ($parts.Count -gt 1) { [System.Uri]::UnescapeDataString($parts[1]).ToLowerInvariant() } else { $null }

            if ($pathPart -eq "") {
                $full = $file.FullName
            } else {
                try {
                    $full = [System.IO.Path]::GetFullPath((Join-Path $dir $pathPart))
                } catch {
                    $broken.Add("${rel}:${lineNo}: invalid path '$target'")
                    continue
                }
                if (-not (Test-Path -LiteralPath $full)) {
                    $broken.Add("${rel}:${lineNo}: missing file '$target'")
                    continue
                }
            }

            if ($anchor -and $full -like "*.md") {
                if (-not (Get-Anchors $full).ContainsKey($anchor)) {
                    $shown = RelPath $full
                    $broken.Add("${rel}:${lineNo}: no heading '#$anchor' in $shown")
                }
            }
        }
    }
}

Write-Output "Checked $($files.Count) Markdown files, $linkCount relative links."
Write-Output ""
Write-Output "Broken links and anchors: $($broken.Count)"
foreach ($b in $broken) { Write-Output "  $b" }
Write-Output ""
Write-Output "nidium.com mentions: $($mentions.Count)"
foreach ($x in $mentions) { Write-Output "  $x" }
Write-Output ""
Write-Output "Lines with possible French: $($french.Count)"
foreach ($f in $french) { Write-Output "  $f" }

if ($broken.Count -gt 0) { exit 1 }
exit 0
