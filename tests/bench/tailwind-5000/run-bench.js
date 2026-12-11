#!/usr/bin/env node
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const BENCH_DIR = __dirname;
const REPO_ROOT = path.resolve(BENCH_DIR, "..", "..", "..");
const NIDIUM_EXE = path.join(REPO_ROOT, "bin", "nidium.exe");

function findChrome() {
    const candidates = [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe")
    ];
    for (const c of candidates) {
        if (c && fs.existsSync(c)) return c;
    }
    throw new Error("Google Chrome not found on this machine");
}

function runChrome(chromeExe) {
    return new Promise((resolve, reject) => {
        let chromeProc = null;
        let settled = false;
        const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nidium-chrome-bench-"));

        const server = http.createServer((req, res) => {
            if (req.method === "GET" && (req.url === "/" || req.url === "/chrome.html")) {
                console.log("[bench] Chrome requested /chrome.html");
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                res.end(fs.readFileSync(path.join(BENCH_DIR, "chrome.html")));
            } else if (req.method === "GET" && req.url === "/suite.js") {
                res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
                res.end(fs.readFileSync(path.join(BENCH_DIR, "suite.js")));
            } else if (req.method === "POST" && req.url === "/progress") {
                let body = "";
                req.on("data", (d) => (body += d));
                req.on("end", () => {
                    res.writeHead(200);
                    res.end("OK");
                    try {
                        const e = JSON.parse(body);
                        console.log(`[chrome ${e.id}/50] ${e.name}: ${e.ms} ${e.unit} (work=${e.workMs}ms, ${e.fps} FPS)`);
                    } catch (_) {}
                });
            } else if (req.method === "POST" && req.url === "/result") {
                let body = "";
                req.on("data", (d) => (body += d));
                req.on("end", () => {
                    res.writeHead(200, { "Content-Type": "text/plain" });
                    res.end("OK");
                    if (!settled) {
                        settled = true;
                        clearTimeout(timeout);
                        try { if (chromeProc) chromeProc.kill(); } catch (_) {}
                        server.close();
                        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
                        try {
                            resolve(JSON.parse(body));
                        } catch (e) {
                            reject(e);
                        }
                    }
                });
            } else {
                res.writeHead(404);
                res.end("Not found");
            }
        });

        const timeout = setTimeout(() => {
            if (!settled) {
                settled = true;
                try { if (chromeProc) chromeProc.kill(); } catch (_) {}
                server.close();
                reject(new Error("Chrome benchmark timed out after 300s"));
            }
        }, 300000);

        server.listen(0, "127.0.0.1", () => {
            const port = server.address().port;
            const url = `http://127.0.0.1:${port}/chrome.html`;
            console.log(`[bench] Launching Google Chrome on ${url} ...`);
            chromeProc = spawn(chromeExe, [
                `--user-data-dir=${userDataDir}`,
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-features=FirstRunDialog,ChromeWhatsNewUI",
                "--disable-sync",
                "--disable-extensions",
                "--disable-background-timer-throttling",
                "--disable-renderer-backgrounding",
                "--disable-backgrounding-occluded-windows",
                "--disable-frame-rate-limit",
                "--disable-gpu-vsync",
                "--window-size=1280,840",
                "--window-position=80,40",
                url
            ], { stdio: "ignore" });
        });
    });
}

function runNidium() {
    return new Promise((resolve, reject) => {
        const outPath = path.join(BENCH_DIR, "results-nidium.json");

        console.log(`[bench] Launching Nidium (${NIDIUM_EXE}) ...`);
        const env = Object.assign({}, process.env, { NIDIUM_MUTE: "1" });
        const child = spawn(NIDIUM_EXE, [path.join(BENCH_DIR, "nidium.nml")], {
            cwd: BENCH_DIR,
            env,
            stdio: ["ignore", "pipe", "pipe"]
        });

        let stdout = "", stderr = "";
        child.stdout.on("data", (d) => {
            const s = d.toString();
            stdout += s;
            for (const line of s.split(/\r?\n/)) {
                if (line.includes("[nidium-bench]") || line.includes("ERROR")) {
                    console.log(line);
                }
            }
        });
        child.stderr.on("data", (d) => (stderr += d.toString()));

        const timeout = setTimeout(() => {
            try { child.kill(); } catch (_) {}
            reject(new Error("Nidium benchmark timed out after 180s"));
        }, 180000);

        child.on("close", (code) => {
            clearTimeout(timeout);
            const marker = "NIDIUM_BENCH_JSON:";
            const idx = stdout.indexOf(marker);
            if (idx < 0) {
                return reject(new Error(`Nidium exited (${code}) without JSON marker:\n${stdout.slice(-1000)}\n${stderr}`));
            }
            const rest = stdout.slice(idx + marker.length);
            const nl = rest.search(/\r?\n/);
            const jsonStr = (nl >= 0 ? rest.slice(0, nl) : rest).trim();
            try {
                const parsed = JSON.parse(jsonStr);
                fs.writeFileSync(outPath, JSON.stringify(parsed, null, 2));
                resolve(parsed);
            } catch (e) {
                reject(e);
            }
        });
    });
}

function geoMean(vals) {
    if (!vals.length) return 1;
    let sumLog = 0;
    for (const v of vals) sumLog += Math.log(Math.max(0.0001, v));
    return Math.exp(sumLog / vals.length);
}

function buildMarkdown(chromeData, nidiumData) {
    const cList = chromeData.results;
    const nList = nidiumData.results;
    const ratios = [];
    const renderRatios = [];
    const workRatios = [];
    const animRenderMs = [];
    let nidiumWins = 0;
    let chromeWins = 0;
    const byCat = new Map();

    const rows = [];
    for (let i = 0; i < cList.length; i++) {
        const c = cList[i];
        const n = nList[i];
        const ratio = c.ms / Math.max(0.01, n.ms);
        const wRatio = c.workMs / Math.max(0.01, n.workMs);
        ratios.push(ratio);
        workRatios.push(wRatio);
        const hasRender = typeof n.renderMs === "number" && n.renderMs > 0;
        if (hasRender) {
            renderRatios.push(c.ms / Math.max(0.01, n.renderMs));
            if (c.unit !== "ms") animRenderMs.push(n.renderMs);
        }
        if (ratio >= 1.0) nidiumWins++; else chromeWins++;

        if (!byCat.has(c.category)) byCat.set(c.category, []);
        byCat.get(c.category).push({ c, n, ratio, wRatio });

        const badge = ratio >= 1.0 ? `**${ratio.toFixed(2)}x**` : `${ratio.toFixed(2)}x`;
        const renderCell = hasRender
            ? `${n.renderMs.toFixed(2)} ms (${Math.round(1000 / n.renderMs)} FPS)`
            : `—`;
        rows.push(
            `| ${c.id} | ${c.category} | ${c.name} | ${c.ms.toFixed(2)} ms (${c.fps} FPS) | ${n.ms.toFixed(2)} ms (${n.fps} FPS) | ${renderCell} | ${badge} |`
        );
    }

    const sortedRatios = ratios.slice().sort((a, b) => a - b);
    const gm = geoMean(ratios);
    const med = sortedRatios[Math.floor(sortedRatios.length / 2)];
    const maxR = sortedRatios[sortedRatios.length - 1];
    const minR = sortedRatios[0];
    const gmWork = geoMean(workRatios);
    const gmRender = renderRatios.length ? geoMean(renderRatios) : null;
    const avgAnimRender = animRenderMs.length
        ? animRenderMs.reduce((s, x) => s + x, 0) / animRenderMs.length
        : null;

    const catRows = [];
    for (const [cat, items] of byCat.entries()) {
        const cAvg = items.reduce((s, x) => s + x.c.ms, 0) / items.length;
        const nAvg = items.reduce((s, x) => s + x.n.ms, 0) / items.length;
        const catGm = geoMean(items.map((x) => x.ratio));
        const catWorkGm = geoMean(items.map((x) => x.wRatio));
        catRows.push(
            `| ${cat} | ${items.length} | ${cAvg.toFixed(2)} ms | ${nAvg.toFixed(2)} ms | **${catGm.toFixed(2)}x** | **${catWorkGm.toFixed(2)}x** |`
        );
    }

    const tw = nidiumData.tailwindStats || {};
    const chromeVer = (chromeData.userAgent || "").match(/Chrome\/[\d.]+/)?.[0] || "Chrome";

    return [
        `# Benchmark: Google Chrome vs Nidium C++ Tailwind Engine (50 Tests x 5,000 Moving Elements)`,
        ``,
        `- **Machine**: Windows 10 x64, Intel i7-13700KF (24 threads), NVIDIA RTX 4090`,
        `- **Viewport**: \`1280x800\`, **5,000 live rendered & moving Tailwind v4 elements** per test`,
        `- **Google Chrome**: \`${chromeVer}\` (GPU accelerated, \`--disable-gpu-vsync --disable-frame-rate-limit\`, pre-compiled Tailwind v4 CSS stylesheet)`,
        `- **Nidium**: \`bin/nidium.exe\` (C++ \`TailwindEngine\` FNV-1a L1 cache + native \`CanvasHandler::Box\` + pure-translation & bordered \`drawPlainBox\` fast paths + OpenGL / Skia Ganesh)`,
        `- **Total suite wall time**: Chrome **${chromeData.totalSec}s** vs Nidium **${nidiumData.totalSec}s**`,
        `- **Nidium C++ TailwindEngine cache**: ${tw.l1Hits || 0} L1 hits, ${tw.l1Misses || 0} misses, ${tw.l1Entries || 0} entries, ${tw.tokensCompiled || 0} tokens compiled`,
        ``,
        `## Executive Summary`,
        ``,
        `| Metric | Value |`,
        `|---|---|`,
        `| Tests won by Nidium (end-to-end frame ms) | **${nidiumWins} / 50** (Chrome: ${chromeWins} / 50) |`,
        `| Geometric mean speedup (end-to-end frame ms, Nidium @ 165Hz VSync) | **${gm.toFixed(2)}x** |`,
        ...(gmRender !== null ? [
            `| Geometric mean speedup (active render loop, un-VSync'd) | **${gmRender.toFixed(2)}x** |`
        ] : []),
        ...(avgAnimRender !== null ? [
            `| Nidium avg active render loop (animated tests, excluding VSync) | **${avgAnimRender.toFixed(2)} ms** (~${Math.round(1000 / avgAnimRender)} FPS potential) |`
        ] : []),
        `| Median speedup (end-to-end frame ms) | **${med.toFixed(2)}x** |`,
        `| Peak speedup (single test) | **${maxR.toFixed(2)}x** (min: ${minR.toFixed(2)}x) |`,
        `| Geometric mean speedup (JS + Style + Layout work ms) | **${gmWork.toFixed(2)}x** |`,
        ``,
        `## Category Summary (10 Categories x 5 Tests)`,
        ``,
        `| Category | Tests | Chrome Avg | Nidium Avg | Frame Speedup (GeoMean) | CPU Work Speedup (GeoMean) |`,
        `|---|---:|---:|---:|---:|---:|`,
        ...catRows,
        ``,
        `## Full 50-Test Results Table (5,000 Moving Elements)`,
        ``,
        `| # | Category | Test (5,000 Elements) | Chrome Frame (no VSync) | Nidium Frame (165Hz VSync) | Nidium Render Loop (un-VSync'd) | Speedup (Frame) |`,
        `|---:|---|---|---:|---:|---:|---:|`,
        ...rows,
        ``
    ].join("\n");
}

(async function main() {
    const argv = process.argv.slice(2);
    const chromeOnly = argv.includes("--chrome-only");
    const nidiumOnly = argv.includes("--nidium-only");
    const reportOnly = argv.includes("--report-only");
    const chromeFile = path.join(BENCH_DIR, "results-chrome.json");
    const nidiumFile = path.join(BENCH_DIR, "results-nidium.json");

    let chromeData = null;
    let nidiumData = null;

    if (!nidiumOnly && !reportOnly) {
        const chromeExe = findChrome();
        chromeData = await runChrome(chromeExe);
        if (chromeData.error) throw new Error("Chrome bench error: " + chromeData.error);
        fs.writeFileSync(chromeFile, JSON.stringify(chromeData, null, 2));
        console.log(`[bench] Chrome finished 50/50 tests in ${chromeData.totalSec}s`);
    } else if (fs.existsSync(chromeFile)) {
        chromeData = JSON.parse(fs.readFileSync(chromeFile, "utf8"));
    }

    if (!chromeOnly && !reportOnly) {
        nidiumData = await runNidium();
        if (nidiumData.error) throw new Error("Nidium bench error: " + nidiumData.error);
        console.log(`[bench] Nidium finished 50/50 tests in ${nidiumData.totalSec}s`);
    } else if (fs.existsSync(nidiumFile)) {
        nidiumData = JSON.parse(fs.readFileSync(nidiumFile, "utf8"));
    }

    if (chromeData && nidiumData) {
        const md = buildMarkdown(chromeData, nidiumData);
        const outMd = path.join(BENCH_DIR, "RESULTS.md");
        fs.writeFileSync(outMd, md, "utf8");
        console.log(`\n[bench] Report written to ${outMd}\n`);
        console.log(md);
    }
})().catch((err) => {
    console.error("[bench] FATAL:", err);
    process.exit(1);
});
