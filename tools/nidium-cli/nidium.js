#!/usr/bin/env node
/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 *
 * Nidium CLI — Zero-dependency project manager, dev server, checker, test runner,
 * and multi-platform packager for Nidium TypeScript + .nts applications.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn, spawnSync } = require("child_process");

const CLI_VERSION = "0.2.0";
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const BIN_DIR = path.join(REPO_ROOT, "bin");
const EMBED_DIR = path.join(REPO_ROOT, "src", "Embed");
const BOILERPLATE_DIR = path.join(REPO_ROOT, "demos", "boilerplate");
const TS_CHECK_SCRIPT = path.join(REPO_ROOT, "tools", "nidium-ts", "check.js");
const TSCONFIG_BASE = path.join(REPO_ROOT, "tsconfig.base.json");

const IS_WIN = process.platform === "win32";
const ALL_TARGETS = ["win64", "macos", "linux", "ios", "android"];
const WATCH_EXTS = new Set([".ts", ".nts", ".nml", ".nss", ".js", ".nc"]);
const IGNORE_DIRS = new Set([".local", "build", "node_modules", ".nidium-cache", ".git", ".vscode"]);

const MIME_TYPES = {
    ".nml": "application/xml; charset=utf-8",
    ".nts": "text/plain; charset=utf-8",
    ".nc": "text/plain; charset=utf-8",
    ".ts": "text/typescript; charset=utf-8",
    ".tsx": "text/typescript; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".nss": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8"
};

/* {{{ Helpers */

function getNidiumBin() {
    if (process.platform === "darwin") {
        const app = path.join(BIN_DIR, "nidium.app", "Contents", "MacOS", "nidium");
        if (fs.existsSync(app)) return app;
    }
    return path.join(BIN_DIR, IS_WIN ? "nidium.exe" : "nidium");
}

function getNidiumServerBin() {
    return path.join(BIN_DIR, IS_WIN ? "nidium-server.exe" : "nidium-server");
}

function readJsonSafe(filePath) {
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (_e) {
        return null;
    }
}

function writeJsonPretty(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function readManifest(projectDir) {
    const manifestPath = path.join(projectDir, "nidium.json");
    const existing = readJsonSafe(manifestPath) || {};
    const folderName = path.basename(path.resolve(projectDir)) || "nidium-app";
    const safeName = sanitizeSlug(existing.name || folderName);
    return {
        manifestPath,
        data: Object.assign({
            name: safeName,
            version: "0.1.0",
            description: "",
            identifier: `com.nidium.${safeName.replace(/[^a-z0-9]/g, "") || "app"}`,
            entry: "index.nml",
            scripts: {},
            targets: ALL_TARGETS.slice(),
            dependencies: {}
        }, existing)
    };
}

function sanitizeSlug(name) {
    return String(name || "nidium-app")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "nidium-app";
}

function toDisplayName(slug) {
    return String(slug || "NidiumApp")
        .split(/[-_.\s]+/)
        .filter(Boolean)
        .map((part) => part[0].toUpperCase() + part.slice(1))
        .join("") || "NidiumApp";
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeXml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function dirStats(dir) {
    let files = 0;
    let bytes = 0;
    function walk(cur) {
        if (!fs.existsSync(cur)) return;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                files++;
                bytes += fs.statSync(full).size;
            }
        }
    }
    walk(dir);
    return { files, bytes };
}

function copyTree(srcDir, destDir, filterFn) {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (filterFn && !filterFn(entry.name, srcPath, entry.isDirectory())) {
            continue;
        }
        if (entry.isDirectory()) {
            copyTree(srcPath, destPath, filterFn);
        } else if (entry.isFile()) {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function copyAppFiles(projectDir, destDir) {
    const excludeTop = new Set(["tests", "test", ...IGNORE_DIRS]);
    const ignore = path.join(projectDir, ".gitignore");
    if (fs.existsSync(ignore) && /^\/?models\/(?:\*)?\s*$/m.test(fs.readFileSync(ignore, "utf8"))) {
        excludeTop.add("models");
    }
    const excludeExts = new Set([".log", ".pdb", ".map"]);
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
        if (excludeTop.has(entry.name)) continue;
        const srcPath = path.join(projectDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            copyTree(srcPath, destPath, (name, _p, isDir) => {
                if (isDir && IGNORE_DIRS.has(name)) return false;
                if (!isDir && excludeExts.has(path.extname(name).toLowerCase())) return false;
                return true;
            });
        } else if (entry.isFile()) {
            if (excludeExts.has(path.extname(entry.name).toLowerCase())) continue;
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function printTable(headers, rows) {
    const widths = headers.map((h, i) =>
        Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length))
    );
    const pad = (val, i) => String(val ?? "").padEnd(widths[i]);
    const sep = widths.map((w) => "-".repeat(w)).join("-+-");
    console.log(headers.map(pad).join(" | "));
    console.log(sep);
    for (const row of rows) {
        console.log(row.map(pad).join(" | "));
    }
}

function runNpm(projectDir, npmArgs) {
    const npmBin = IS_WIN ? "npm.cmd" : "npm";
    const res = spawnSync(npmBin, npmArgs, {
        cwd: projectDir,
        stdio: "inherit",
        shell: IS_WIN
    });
    if (res.error) {
        console.error(`[nidium] Failed to run ${npmBin}: ${res.error.message}`);
        return 1;
    }
    return res.status === null ? 1 : res.status;
}

function syncPackageJsonFromManifest(projectDir, manifest) {
    const pkgPath = path.join(projectDir, "package.json");
    const pkg = readJsonSafe(pkgPath) || {
        name: manifest.name,
        version: manifest.version || "0.1.0",
        private: true
    };
    pkg.name = manifest.name || pkg.name;
    pkg.version = manifest.version || pkg.version || "0.1.0";
    pkg.dependencies = Object.assign({}, manifest.dependencies || {});
    if (manifest.devDependencies && Object.keys(manifest.devDependencies).length > 0) {
        pkg.devDependencies = Object.assign({}, manifest.devDependencies);
    }
    writeJsonPretty(pkgPath, pkg);
    return pkgPath;
}

function runTypeCheckSync(projectDir, capture = false) {
    const start = Date.now();
    if (!fs.existsSync(TS_CHECK_SCRIPT)) {
        return {
            ok: false,
            missing: true,
            code: 1,
            durationMs: Date.now() - start,
            output: `Type checker not found at ${TS_CHECK_SCRIPT}`
        };
    }
    const res = spawnSync(process.execPath, [TS_CHECK_SCRIPT, projectDir], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: capture ? "pipe" : "inherit"
    });
    const durationMs = Date.now() - start;
    const output = capture ? ((res.stdout || "") + (res.stderr || "")).trim() : "";
    return {
        ok: res.status === 0,
        missing: false,
        code: res.status === null ? 1 : res.status,
        durationMs,
        output
    };
}

/* }}} */
/* {{{ Help */

function printHelp() {
    console.log(`Nidium CLI v${CLI_VERSION}

Usage:
  nidium index.nml [options]
  nidium-cli <command> [options]

Commands:
  init <dir> [--force]                Scaffold a new TypeScript + .nts Nidium project
  install [pkgs...] [-D]              Install packages and update nidium.json dependencies
  remove <pkgs...>                    Remove packages from nidium.json and node_modules
  run dev [dir] [options]             Start dev server (port 3650), watch + type-check, launch app
    --port <number>                   HTTP dev server & SSE port (default: 3650)
    --no-launch                       Run server and watcher without spawning nidium.exe
  run <script> [dir]                  Run a named script from nidium.json
  check [dir]                         Type-check .ts and .nts files via tools/nidium-ts/check.js
  test [dir] [--selftest]             Run tests/*.test.{ts,js} and optional --selftest verification
  build [dir] [options]               Build runnable & cross-platform target bundles
    --targets <list>                  Comma-separated targets (default: win64,macos,linux,ios,android)
    --no-check                        Skip TypeScript type-check before packaging

Options:
  -h, --help                          Show this help text
  -v, --version                       Show CLI version

Examples:
  nidium index.nml --dev
  nidium-cli init my-app
  nidium-cli run dev --port 3650 .
  nidium-cli check .
  nidium-cli test .
  nidium-cli build . --targets win64,macos,linux,ios,android`);
}

/* }}} */
/* {{{ Command: init */

function cmdInit(args) {
    let force = false;
    let targetArg = null;
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--force" || a === "-f") {
            force = true;
        } else if (!a.startsWith("-") && !targetArg) {
            targetArg = a;
        }
    }
    if (!targetArg) {
        console.error("[nidium init] Missing target directory. Usage: nidium init <dir>");
        process.exit(1);
    }

    const destDir = path.resolve(process.cwd(), targetArg);
    if (fs.existsSync(destDir)) {
        const existing = fs.readdirSync(destDir);
        if (existing.length > 0 && !force) {
            console.error(`[nidium init] Directory "${destDir}" is not empty. Use --force to overwrite.`);
            process.exit(1);
        }
    } else {
        fs.mkdirSync(destDir, { recursive: true });
    }

    const projectSlug = sanitizeSlug(path.basename(destDir));
    const displayTitle = toDisplayName(projectSlug);

    if (fs.existsSync(BOILERPLATE_DIR)) {
        copyTree(BOILERPLATE_DIR, destDir, (name, _p, isDir) => {
            if (isDir && IGNORE_DIRS.has(name)) return false;
            return true;
        });
    } else {
        // Minimal self-contained fallback scaffold
        fs.mkdirSync(path.join(destDir, "src", "pages"), { recursive: true });
        writeJsonPretty(path.join(destDir, "nidium.json"), {
            name: projectSlug,
            version: "0.1.0",
            entry: "index.nml",
            scripts: { dev: "nidium-cli run dev --port 3650", check: "nidium-cli check", test: "nidium-cli test", build: "nidium-cli build" },
            targets: ALL_TARGETS,
            dependencies: {}
        });
        fs.writeFileSync(path.join(destDir, "index.nml"), `<application>\n    <meta>\n        <title>${displayTitle}</title>\n        <viewport>960x640</viewport>\n        <resizable>true</resizable>\n    </meta>\n    <assets>\n        <script lang="ts" src="src/main.ts"></script>\n    </assets>\n    <component src="src/pages/home.nts" />\n    <layout>\n        <view class="flex flex-col w-full h-full bg-zinc-950 p-8">\n            <home />\n        </view>\n    </layout>\n</application>\n`, "utf8");
        fs.writeFileSync(path.join(destDir, "src", "main.ts"), `console.log("${displayTitle} ready");\n`, "utf8");
        fs.writeFileSync(path.join(destDir, "src", "pages", "home.nts"), `<template>\n    <section class="flex flex-col gap-2">\n        <span class="text-2xl font-semibold text-zinc-100 h-8">${displayTitle}</span>\n        <span class="text-sm text-zinc-400 h-5">Edit src/pages/home.nts to get started.</span>\n    </section>\n</template>\n<script setup lang="ts">\n    const title: string = "${displayTitle}";\n</script>\n<style>\n    ":host": { flexDirection: "column", width: "100%" }\n</style>\n`, "utf8");
    }

    // Update nidium.json with project name & identifier
    const manifestPath = path.join(destDir, "nidium.json");
    const manifest = readJsonSafe(manifestPath) || {};
    manifest.name = projectSlug;
    manifest.identifier = `com.nidium.${projectSlug.replace(/[^a-z0-9]/g, "") || "app"}`;
    writeJsonPretty(manifestPath, manifest);

    // Update tsconfig.json extends path relative to destDir (or standalone if outside repo)
    const tsconfigPath = path.join(destDir, "tsconfig.json");
    const relToBase = path.relative(destDir, TSCONFIG_BASE).replace(/\\/g, "/");
    const insideRepo = !path.relative(REPO_ROOT, destDir).startsWith("..") && fs.existsSync(TSCONFIG_BASE);
    if (insideRepo) {
        writeJsonPretty(tsconfigPath, {
            extends: relToBase,
            compilerOptions: { rootDir: ".", noEmit: true },
            include: ["src/**/*", "tests/**/*"]
        });
    } else {
        writeJsonPretty(tsconfigPath, {
            compilerOptions: {
                target: "ES2022",
                module: "CommonJS",
                moduleResolution: "Node",
                strict: true,
                noEmit: true,
                skipLibCheck: true,
                rootDir: "."
            },
            include: ["src/**/*", "tests/**/*"]
        });
    }

    const stats = dirStats(destDir);
    console.log(`[nidium init] Created "${projectSlug}" in ${destDir} (${stats.files} files)`);
    console.log("");
    console.log("Next steps:");
    console.log(`  cd ${targetArg}`);
    console.log("  nidium-cli run dev --port 3650");
    console.log("  nidium-cli check");
    console.log("  nidium-cli test");
    console.log("  nidium-cli build");
}

/* }}} */
/* {{{ Command: install & remove */

function cmdInstall(args) {
    let dir = process.cwd();
    let saveDev = false;
    const pkgs = [];

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--dir" && args[i + 1]) {
            dir = path.resolve(args[++i]);
        } else if (a === "-D" || a === "--save-dev") {
            saveDev = true;
        } else if (!a.startsWith("-")) {
            pkgs.push(a);
        }
    }

    const { manifestPath, data: manifest } = readManifest(dir);
    manifest.dependencies = manifest.dependencies || {};
    if (saveDev) manifest.devDependencies = manifest.devDependencies || {};

    syncPackageJsonFromManifest(dir, manifest);

    const npmArgs = ["install"];
    if (pkgs.length > 0) {
        npmArgs.push(saveDev ? "--save-dev" : "--save", ...pkgs);
    }

    console.log(`[nidium install] Running npm ${npmArgs.join(" ")} in ${dir}`);
    const code = runNpm(dir, npmArgs);
    if (code !== 0) {
        process.exit(code);
    }

    const pkg = readJsonSafe(path.join(dir, "package.json")) || {};
    if (pkg.dependencies) {
        manifest.dependencies = Object.assign({}, manifest.dependencies, pkg.dependencies);
    }
    if (pkg.devDependencies) {
        manifest.devDependencies = Object.assign({}, manifest.devDependencies || {}, pkg.devDependencies);
    }
    writeJsonPretty(manifestPath, manifest);
    console.log(`[nidium install] Updated ${manifestPath}`);
}

function cmdRemove(args) {
    let dir = process.cwd();
    const pkgs = [];

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--dir" && args[i + 1]) {
            dir = path.resolve(args[++i]);
        } else if (!a.startsWith("-")) {
            pkgs.push(a);
        }
    }

    if (pkgs.length === 0) {
        console.error("[nidium remove] Specify at least one package name. Usage: nidium remove <pkgs...>");
        process.exit(1);
    }

    const { manifestPath, data: manifest } = readManifest(dir);
    manifest.dependencies = manifest.dependencies || {};
    for (const raw of pkgs) {
        const name = raw.replace(/@[^/]+$/, "");
        delete manifest.dependencies[name];
        if (manifest.devDependencies) {
            delete manifest.devDependencies[name];
        }
    }
    writeJsonPretty(manifestPath, manifest);

    if (fs.existsSync(path.join(dir, "package.json"))) {
        console.log(`[nidium remove] Running npm uninstall ${pkgs.join(" ")} in ${dir}`);
        const code = runNpm(dir, ["uninstall", ...pkgs]);
        if (code !== 0) {
            process.exit(code);
        }
    }

    console.log(`[nidium remove] Removed ${pkgs.join(", ")} from ${manifestPath}`);
}

/* }}} */
/* {{{ Command: check */

function cmdCheck(args) {
    let dir = process.cwd();
    const extra = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (!a.startsWith("-") && dir === process.cwd()) {
            dir = path.resolve(a);
        } else {
            extra.push(a);
        }
    }

    if (!fs.existsSync(TS_CHECK_SCRIPT)) {
        console.error(`[nidium check] TypeScript checker not found at: ${TS_CHECK_SCRIPT}`);
        process.exit(1);
    }

    const start = Date.now();
    const res = spawnSync(process.execPath, [TS_CHECK_SCRIPT, dir, ...extra], {
        cwd: REPO_ROOT,
        stdio: "inherit"
    });
    const elapsed = Date.now() - start;
    const code = res.status === null ? 1 : res.status;
    if (code === 0) {
        console.log(`[nidium check] Passed in ${elapsed}ms`);
    } else {
        console.error(`[nidium check] Failed with exit code ${code} (${elapsed}ms)`);
    }
    process.exit(code);
}

/* }}} */
/* {{{ Command: test */

function discoverTestFiles(projectDir) {
    const testsDir = path.join(projectDir, "tests");
    const found = [];
    if (!fs.existsSync(testsDir)) return found;

    function walk(cur) {
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) {
                if (!IGNORE_DIRS.has(entry.name)) walk(full);
            } else if (entry.isFile() && /\.test\.(ts|js)$/i.test(entry.name)) {
                found.push(full);
            }
        }
    }
    walk(testsDir);
    return found.sort();
}

/* What stops a test that hangs : the self test of an application plays it, which can last a minute */
const UNIT_TEST_LIMIT = 30000;
const SELF_TEST_LIMIT = 180000;

/* "TIMEOUT" isn't "FAIL" : what it had checked until then may all be right */
function testStatus(res, ok) {
    return res.error && res.error.code === "ETIMEDOUT" ? "TIMEOUT" : ok ? "PASS" : "FAIL";
}

function cmdTest(args) {
    let dir = process.cwd();
    let runSelfTest = false;
    let unitOnly = false;

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--selftest") {
            runSelfTest = true;
        } else if (a === "--unit-only") {
            unitOnly = true;
        } else if (!a.startsWith("-")) {
            dir = path.resolve(a);
        }
    }

    const { data: manifest } = readManifest(dir);
    const testFiles = discoverTestFiles(dir);
    const entryPath = path.join(dir, manifest.entry || "index.nml");
    const serverBin = getNidiumServerBin();
    const guiBin = getNidiumBin();

    const results = [];
    let failed = 0;

    if (testFiles.length > 0) {
        if (!fs.existsSync(serverBin)) {
            console.error(`[nidium test] nidium-server binary not found at ${serverBin}`);
            process.exit(1);
        }
        for (const file of testFiles) {
            const rel = path.relative(dir, file).replace(/\\/g, "/");
            console.log(`[nidium test] Running ${rel} ...`);
            const start = Date.now();
            const res = spawnSync(serverBin, [file], {
                cwd: dir,
                stdio: "inherit",
                timeout: UNIT_TEST_LIMIT
            });
            const ms = Date.now() - start;
            const ok = res.status === 0;
            if (!ok) failed++;
            results.push([rel, testStatus(res, ok), `${ms}ms`]);
        }
    }

    const shouldSelfTest = !unitOnly && (runSelfTest || testFiles.length === 0) && fs.existsSync(entryPath);
    if (shouldSelfTest) {
        if (!fs.existsSync(guiBin)) {
            console.error(`[nidium test] nidium binary not found at ${guiBin}`);
            failed++;
            results.push([`${manifest.entry} --selftest`, "FAIL", "missing bin"]);
        } else {
            console.log(`[nidium test] Running ${manifest.entry} --selftest ...`);
            const start = Date.now();
            const res = spawnSync(guiBin, [entryPath, "--selftest"], {
                cwd: dir,
                encoding: "utf8",
                timeout: SELF_TEST_LIMIT
            });
            const ms = Date.now() - start;
            const out = ((res.stdout || "") + (res.stderr || "")).trim();
            if (out) console.log(out);
            const ok = res.status === 0 && !/\[boilerplate-test\]\s+FAIL/i.test(out);
            if (!ok) failed++;
            results.push([`${manifest.entry} --selftest`, testStatus(res, ok), `${ms}ms`]);
        }
    }

    if (results.length === 0) {
        console.log(`[nidium test] No test files found in ${path.join(dir, "tests")} and no ${manifest.entry} present.`);
        process.exit(0);
    }

    console.log("");
    printTable(["Test", "Status", "Time"], results);
    console.log("");
    console.log(`[nidium test] ${results.length - failed}/${results.length} passed`);
    process.exit(failed > 0 ? 1 : 0);
}

/* }}} */
/* {{{ Command: run dev */

function cmdRunDev(args) {
    let port = 3650;
    let noLaunch = false;
    let dir = process.cwd();

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === "--port" || a === "-p") && args[i + 1]) {
            const parsed = parseInt(args[++i], 10);
            if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
                console.error(`[nidium dev] Invalid port: ${args[i]}`);
                process.exit(1);
            }
            port = parsed;
        } else if (a.startsWith("--port=")) {
            const parsed = parseInt(a.slice(7), 10);
            if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
                console.error(`[nidium dev] Invalid port: ${a.slice(7)}`);
                process.exit(1);
            }
            port = parsed;
        } else if (a === "--no-launch") {
            noLaunch = true;
        } else if (!a.startsWith("-")) {
            dir = path.resolve(a);
        }
    }

    if (!fs.existsSync(dir)) {
        console.error(`[nidium dev] Project directory not found: ${dir}`);
        process.exit(1);
    }

    const { data: manifest } = readManifest(dir);
    const entryFile = manifest.entry || "index.nml";
    const entryPath = path.join(dir, entryFile);
    const startedAt = new Date().toISOString();

    const sseClients = new Set();
    const state = {
        ok: true,
        app: manifest.name,
        version: manifest.version,
        dir,
        entry: entryFile,
        port,
        startedAt,
        lastChange: null,
        lastCheck: {
            ok: null,
            durationMs: 0,
            ranAt: null,
            output: ""
        }
    };

    function broadcast(event, payload) {
        const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
        for (const res of Array.from(sseClients)) {
            try {
                res.write(frame);
            } catch (_e) {
                sseClients.delete(res);
            }
        }
    }

    function runIncrementalCheck(triggerFile) {
        const res = runTypeCheckSync(dir, true);
        const ranAt = new Date().toISOString();
        state.lastCheck = {
            ok: res.missing ? null : res.ok,
            durationMs: res.durationMs,
            ranAt,
            output: res.output,
            trigger: triggerFile || "startup"
        };
        state.ok = res.missing ? true : res.ok;

        if (res.missing) {
            console.log(`[dev] type-check skipped (${TS_CHECK_SCRIPT} not found)`);
        } else if (res.ok) {
            console.log(`[dev] check passed in ${res.durationMs}ms${triggerFile ? ` (${triggerFile})` : ""}`);
        } else {
            console.error(`[dev] check failed in ${res.durationMs}ms${triggerFile ? ` (${triggerFile})` : ""}`);
            if (res.output) {
                console.error(res.output);
            }
        }

        broadcast("check", state.lastCheck);
        if (triggerFile) {
            broadcast("reload", { file: triggerFile, ok: state.ok, time: ranAt });
        }
    }

    const server = http.createServer((req, res) => {
        const urlObj = new URL(req.url || "/", `http://127.0.0.1:${port}`);
        const pathname = decodeURIComponent(urlObj.pathname);

        if (pathname === "/__nidium/status") {
            const body = JSON.stringify(Object.assign({}, state, {
                connectedClients: sseClients.size
            }), null, 2);
            res.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "Access-Control-Allow-Origin": "*"
            });
            res.end(body);
            return;
        }

        if (pathname === "/__nidium/events") {
            res.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                "Connection": "keep-alive",
                "Access-Control-Allow-Origin": "*"
            });
            res.write(`event: hello\ndata: ${JSON.stringify({ app: manifest.name, port, startedAt })}\n\n`);
            sseClients.add(res);
            req.on("close", () => {
                sseClients.delete(res);
            });
            return;
        }

        // Static file serving confined strictly to projectDir
        let relPath = pathname.replace(/^\/+/, "");
        if (!relPath) relPath = entryFile;
        const resolved = path.resolve(dir, relPath);
        const relCheck = path.relative(dir, resolved);
        if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
            res.writeHead(403, { "Content-Type": "text/plain" });
            res.end("Forbidden");
            return;
        }

        let target = resolved;
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
            target = path.join(target, entryFile);
        }
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
            res.writeHead(404, { "Content-Type": "text/plain" });
            res.end("Not Found");
            return;
        }

        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
            "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
            "Cache-Control": "no-store"
        });
        fs.createReadStream(target).pipe(res);
    });

    const heartbeat = setInterval(() => {
        for (const res of Array.from(sseClients)) {
            try {
                res.write(": heartbeat\n\n");
            } catch (_e) {
                sseClients.delete(res);
            }
        }
    }, 25000);
    heartbeat.unref();

    const watchers = [];
    const debounceTimers = new Map();

    function handleFileEvent(relName) {
        if (!relName) return;
        const normalized = String(relName).replace(/\\/g, "/");
        const segments = normalized.split("/");
        if (segments.some((s) => IGNORE_DIRS.has(s))) return;
        const ext = path.extname(normalized).toLowerCase();
        if (!WATCH_EXTS.has(ext)) return;

        const prev = debounceTimers.get(normalized);
        if (prev) clearTimeout(prev);
        debounceTimers.set(normalized, setTimeout(() => {
            debounceTimers.delete(normalized);
            state.lastChange = { file: normalized, time: new Date().toISOString() };
            console.log(`[dev] changed: ${normalized}`);
            broadcast("change", state.lastChange);
            runIncrementalCheck(normalized);
        }, 80));
    }

    function startWatchers() {
        try {
            const w = fs.watch(dir, { recursive: true }, (_event, filename) => {
                handleFileEvent(filename);
            });
            watchers.push(w);
        } catch (_err) {
            // Fallback for platforms where recursive fs.watch is unavailable
            const stack = [dir];
            while (stack.length) {
                const cur = stack.pop();
                try {
                    const w = fs.watch(cur, (_event, filename) => {
                        if (filename) {
                            const full = path.join(cur, String(filename));
                            handleFileEvent(path.relative(dir, full));
                        }
                    });
                    watchers.push(w);
                    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
                        if (entry.isDirectory() && !IGNORE_DIRS.has(entry.name)) {
                            stack.push(path.join(cur, entry.name));
                        }
                    }
                } catch (_e) {
                    // ignore unreadable dirs
                }
            }
        }
    }

    let appChild = null;
    let shuttingDown = false;

    function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\n[dev] Shutting down (${signal})...`);
        clearInterval(heartbeat);
        for (const t of debounceTimers.values()) clearTimeout(t);
        debounceTimers.clear();
        for (const w of watchers) {
            try { w.close(); } catch (_e) {}
        }
        for (const res of Array.from(sseClients)) {
            try { res.end(); } catch (_e) {}
        }
        sseClients.clear();
        if (appChild && !appChild.killed) {
            try { appChild.kill(); } catch (_e) {}
        }
        server.close(() => {
            process.exit(0);
        });
        setTimeout(() => process.exit(0), 1500).unref();
    }

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    server.on("error", (err) => {
        console.error(`[dev] HTTP server error on port ${port}: ${err.message}`);
        process.exit(1);
    });

    server.listen(port, "127.0.0.1", () => {
        console.log(`[dev] Nidium dev server running at http://127.0.0.1:${port}`);
        console.log(`[dev] Status : http://127.0.0.1:${port}/__nidium/status`);
        console.log(`[dev] Events : http://127.0.0.1:${port}/__nidium/events`);
        console.log(`[dev] Project: ${dir}`);

        runIncrementalCheck(null);
        startWatchers();

        if (!noLaunch) {
            const guiBin = getNidiumBin();
            if (!fs.existsSync(guiBin)) {
                console.warn(`[dev] Runtime binary not found at ${guiBin} (running server-only mode)`);
            } else if (!fs.existsSync(entryPath)) {
                console.warn(`[dev] Entry file not found: ${entryPath}`);
            } else {
                console.log(`[dev] Launching nidium ${entryFile} --dev`);
                appChild = spawn(guiBin, [entryPath, "--dev"], {
                    cwd: dir,
                    stdio: "inherit",
                    env: Object.assign({}, process.env, {
                        NIDIUM_DEV_PORT: String(port),
                        NIDIUM_DEV_SERVER: `http://127.0.0.1:${port}`
                    })
                });
                appChild.on("exit", (code) => {
                    if (!shuttingDown) {
                        console.log(`[dev] App exited with code ${code ?? 0}`);
                        shutdown("app-exit");
                    }
                });
            }
        }
    });
}

function cmdRun(args) {
    if (args.length === 0) {
        console.error("[nidium run] Missing script name. Usage: nidium run dev [--port 3650] [dir]");
        process.exit(1);
    }
    const scriptName = args[0];
    const rest = args.slice(1);
    if (scriptName === "dev") {
        cmdRunDev(rest);
        return;
    }

    const dir = rest[0] && !rest[0].startsWith("-") ? path.resolve(rest[0]) : process.cwd();
    const { data: manifest } = readManifest(dir);
    const scriptCmd = manifest.scripts && manifest.scripts[scriptName];
    if (!scriptCmd) {
        console.error(`[nidium run] Unknown script "${scriptName}" in ${path.join(dir, "nidium.json")}`);
        process.exit(1);
    }

    console.log(`[nidium run] > ${scriptCmd}`);
    const res = spawnSync(scriptCmd, {
        cwd: dir,
        stdio: "inherit",
        shell: true
    });
    process.exit(res.status === null ? 1 : res.status);
}

/* }}} */
/* {{{ Command: build */

function buildWin64(projectDir, targetDir, manifest) {
    const appDir = path.join(targetDir, "app");
    copyAppFiles(projectDir, appDir);

    const winBinSrc = path.join(BIN_DIR, "nidium.exe");
    let hasBinary = false;
    if (fs.existsSync(winBinSrc)) {
        const binDestDir = path.join(targetDir, "bin");
        fs.mkdirSync(binDestDir, { recursive: true });
        fs.copyFileSync(winBinSrc, path.join(binDestDir, "nidium.exe"));
        hasBinary = true;
    }

    if (fs.existsSync(EMBED_DIR)) {
        copyTree(EMBED_DIR, path.join(targetDir, "src", "Embed"));
    }

    const slug = sanitizeSlug(manifest.name);
    const entryWin = String(manifest.entry || "index.nml").replace(/\//g, "\\");
    const launcher = [
        "@echo off",
        "setlocal",
        `"%~dp0bin\\nidium.exe" "%~dp0app\\${entryWin}" %*`,
        ""
    ].join("\r\n");
    fs.writeFileSync(path.join(targetDir, `${slug}.cmd`), launcher, "utf8");

    return { status: hasBinary ? "executable" : "staged-bundle" };
}

function buildMacOS(projectDir, targetDir, manifest) {
    const appTitle = toDisplayName(manifest.name);
    const slug = sanitizeSlug(manifest.name);
    const bundleRoot = path.join(targetDir, `${appTitle}.app`);
    const contentsDir = path.join(bundleRoot, "Contents");
    const macosDir = path.join(contentsDir, "MacOS");
    const resourcesAppDir = path.join(contentsDir, "Resources", "app");

    fs.mkdirSync(macosDir, { recursive: true });
    copyAppFiles(projectDir, resourcesAppDir);

    const macAppSrc = path.join(BIN_DIR, "nidium.app", "Contents", "MacOS", "nidium");
    let hasBinary = false;
    if (fs.existsSync(macAppSrc)) {
        fs.copyFileSync(macAppSrc, path.join(macosDir, slug));
        hasBinary = true;
    } else {
        const launcher = [
            "#!/usr/bin/env sh",
            'DIR="$(cd "$(dirname "$0")" && pwd)"',
            `exec nidium "$DIR/../Resources/app/${manifest.entry || "index.nml"}" "$@"`,
            ""
        ].join("\n");
        const execPath = path.join(macosDir, slug);
        fs.writeFileSync(execPath, launcher, "utf8");
        try { fs.chmodSync(execPath, 0o755); } catch (_e) {}
    }

    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleExecutable</key>
    <string>${escapeXml(slug)}</string>
    <key>CFBundleIdentifier</key>
    <string>${escapeXml(manifest.identifier)}</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>${escapeXml(appTitle)}</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>${escapeXml(manifest.version)}</string>
    <key>CFBundleVersion</key>
    <string>${escapeXml(manifest.version)}</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
`;
    fs.writeFileSync(path.join(contentsDir, "Info.plist"), plist, "utf8");

    return { status: hasBinary ? "executable" : "staged-bundle" };
}

function buildLinux(projectDir, targetDir, manifest) {
    const appTitle = toDisplayName(manifest.name);
    const slug = sanitizeSlug(manifest.name);
    const appDir = path.join(targetDir, `${appTitle}.AppDir`);
    const usrBinDir = path.join(appDir, "usr", "bin");
    const shareAppDir = path.join(appDir, "usr", "share", "app");

    fs.mkdirSync(usrBinDir, { recursive: true });
    copyAppFiles(projectDir, shareAppDir);

    const linuxBinSrc = path.join(BIN_DIR, "nidium");
    let hasBinary = false;
    if (fs.existsSync(linuxBinSrc)) {
        fs.copyFileSync(linuxBinSrc, path.join(usrBinDir, "nidium"));
        hasBinary = true;
    }

    const appRun = [
        "#!/usr/bin/env sh",
        'HERE="$(dirname "$(readlink -f "$0")")"',
        'if [ -x "$HERE/usr/bin/nidium" ]; then',
        `  exec "$HERE/usr/bin/nidium" "$HERE/usr/share/app/${manifest.entry || "index.nml"}" "$@"`,
        "else",
        `  exec nidium "$HERE/usr/share/app/${manifest.entry || "index.nml"}" "$@"`,
        "fi",
        ""
    ].join("\n");
    const appRunPath = path.join(appDir, "AppRun");
    fs.writeFileSync(appRunPath, appRun, "utf8");
    try { fs.chmodSync(appRunPath, 0o755); } catch (_e) {}

    const desktop = `[Desktop Entry]
Type=Application
Name=${appTitle}
Comment=${manifest.description || "Nidium Application"}
Exec=AppRun
Terminal=false
Categories=Development;Utility;
`;
    fs.writeFileSync(path.join(appDir, `${slug}.desktop`), desktop, "utf8");

    return { status: hasBinary ? "executable" : "staged-bundle" };
}

function buildIOS(projectDir, targetDir, manifest) {
    const appTitle = toDisplayName(manifest.name);
    const slug = sanitizeSlug(manifest.name);
    const appBundle = path.join(targetDir, `${appTitle}.ipa-stage`, "Payload", `${appTitle}.app`);
    copyAppFiles(projectDir, path.join(appBundle, "app"));

    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>${escapeXml(slug)}</string>
    <key>CFBundleIdentifier</key>
    <string>${escapeXml(manifest.identifier)}</string>
    <key>CFBundleName</key>
    <string>${escapeXml(appTitle)}</string>
    <key>CFBundleShortVersionString</key>
    <string>${escapeXml(manifest.version)}</string>
    <key>CFBundleVersion</key>
    <string>${escapeXml(manifest.version)}</string>
    <key>LSRequiresIPhoneOS</key>
    <true/>
    <key>UIRequiredDeviceCapabilities</key>
    <array>
        <string>arm64</string>
    </array>
</dict>
</plist>
`;
    fs.writeFileSync(path.join(appBundle, "Info.plist"), plist, "utf8");

    return { status: "staged-bundle" };
}

function buildAndroid(projectDir, targetDir, manifest) {
    const appTitle = toDisplayName(manifest.name);
    const stageDir = path.join(targetDir, "android-stage");
    copyAppFiles(projectDir, path.join(stageDir, "assets", "app"));

    const androidManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${escapeXml(manifest.identifier)}">
    <application
        android:label="${escapeXml(appTitle)}"
        android:hardwareAccelerated="true">
        <activity
            android:name="com.nidium.NidiumActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <meta-data android:name="nidium.entry" android:value="${escapeXml(manifest.entry || "index.nml")}" />
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
    fs.writeFileSync(path.join(stageDir, "AndroidManifest.xml"), androidManifest, "utf8");

    return { status: "staged-bundle" };
}

function cmdBuild(args) {
    let dir = process.cwd();
    let targetsArg = null;
    let noCheck = false;

    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--no-check") {
            noCheck = true;
        } else if (a === "--targets" && args[i + 1]) {
            targetsArg = args[++i];
        } else if (a.startsWith("--targets=")) {
            targetsArg = a.slice(10);
        } else if (!a.startsWith("-")) {
            dir = path.resolve(a);
        }
    }

    if (!fs.existsSync(dir)) {
        console.error(`[nidium build] Project directory not found: ${dir}`);
        process.exit(1);
    }

    const { data: manifest } = readManifest(dir);

    let targets = Array.isArray(manifest.targets) && manifest.targets.length
        ? manifest.targets.slice()
        : ALL_TARGETS.slice();
    if (targetsArg) {
        targets = targetsArg.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    }

    for (const t of targets) {
        if (!ALL_TARGETS.includes(t)) {
            console.error(`[nidium build] Unknown target "${t}". Valid targets: ${ALL_TARGETS.join(", ")}`);
            process.exit(1);
        }
    }

    if (!noCheck) {
        console.log(`[nidium build] Type-checking ${dir} ...`);
        const checkRes = runTypeCheckSync(dir, false);
        if (!checkRes.ok) {
            if (checkRes.missing) {
                console.warn(`[nidium build] Warning: ${checkRes.output} (pass --no-check to skip)`);
            }
            console.error(`[nidium build] Aborted due to type-check errors (${checkRes.durationMs}ms)`);
            process.exit(checkRes.code || 1);
        }
        console.log(`[nidium build] Type-check passed (${checkRes.durationMs}ms)`);
    }

    const buildStart = Date.now();
    const targetsRoot = path.join(dir, "build", "targets");
    fs.mkdirSync(targetsRoot, { recursive: true });

    const builders = {
        win64: buildWin64,
        macos: buildMacOS,
        linux: buildLinux,
        ios: buildIOS,
        android: buildAndroid
    };

    const rows = [];
    for (const target of targets) {
        const targetDir = path.join(targetsRoot, target);
        fs.rmSync(targetDir, { recursive: true, force: true });
        fs.mkdirSync(targetDir, { recursive: true });

        const info = builders[target](dir, targetDir, manifest);
        const stats = dirStats(targetDir);
        const relOut = path.relative(dir, targetDir).replace(/\\/g, "/");
        rows.push([
            target,
            info.status,
            String(stats.files),
            formatBytes(stats.bytes),
            relOut
        ]);
    }

    const elapsed = Date.now() - buildStart;
    console.log("");
    console.log(`Nidium Build — ${manifest.name} v${manifest.version} (${elapsed}ms)`);
    console.log("");
    printTable(["Target", "Status", "Files", "Size", "Output"], rows);
    console.log("");
}

/* }}} */
/* {{{ Main Dispatch */

function main() {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
        printHelp();
        return;
    }
    if (argv[0] === "-v" || argv[0] === "--version") {
        console.log(`nidium-cli v${CLI_VERSION}`);
        return;
    }

    const cmd = argv[0];
    const rest = argv.slice(1);

    if (/\.nml$/i.test(cmd)) {
        const result = spawnSync(getNidiumBin(), argv, { stdio: "inherit" });
        if (result.error) console.error(result.error.message);
        process.exitCode = result.status ?? 1;
        return;
    }

    switch (cmd) {
        case "init":
            cmdInit(rest);
            break;
        case "install":
        case "i":
            cmdInstall(rest);
            break;
        case "remove":
        case "rm":
        case "uninstall":
            cmdRemove(rest);
            break;
        case "run":
            cmdRun(rest);
            break;
        case "dev":
            cmdRunDev(rest);
            break;
        case "check":
            cmdCheck(rest);
            break;
        case "test":
            cmdTest(rest);
            break;
        case "build":
            cmdBuild(rest);
            break;
        default:
            console.error(`[nidium] Unknown command "${cmd}". Run "nidium --help" for usage.`);
            process.exit(1);
    }
}

main();
