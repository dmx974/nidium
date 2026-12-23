#!/usr/bin/env node
/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 *
 * nidium-ts: Ultra-fast tsgo-backed TypeScript type-checker for Nidium
 * Supports .ts, .mts, .nts, and .nml (extracting <script lang="ts"> / <script setup lang="ts">
 * blocks with exact line-number preservation).
 *
 * Usage:
 *   node tools/nidium-ts/check.js [dir-or-files...] [--json] [--watch] [--no-color]
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const { writeTemplate, propsOf } = require("./templates.js");

const TOOL_DIR = __dirname;
const REPO_ROOT = path.resolve(TOOL_DIR, "..", "..");
const NIDIUM_DTS = path.join(REPO_ROOT, "types", "nidium.d.ts");
const TEMPLATE_DTS = path.join(TOOL_DIR, "template.d.ts");
const BASE_TSCONFIG = path.join(REPO_ROOT, "tsconfig.base.json");

const IGNORED_DIRS = new Set([
    "node_modules",
    "build",
    ".git",
    ".nidium-cache",
    "dist",
    "out",
    ".vscode"
]);

const TS_EXTS = new Set([".ts", ".mts"]);
const SFC_EXTS = new Set([".nts", ".nml"]);

// ---------------------------------------------------------------------------
// ANSI Colors
// ---------------------------------------------------------------------------

function makeColors(enabled) {
    const wrap = (open, close) => (s) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
    return {
        red: wrap("31", "39"),
        green: wrap("32", "39"),
        yellow: wrap("33", "39"),
        cyan: wrap("36", "39"),
        gray: wrap("90", "39"),
        bold: wrap("1", "22"),
        dim: wrap("2", "22")
    };
}

// ---------------------------------------------------------------------------
// CLI Argument Parsing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
    const opts = {
        targets: [],
        json: false,
        watch: false,
        templates: true,
        color: process.stdout.isTTY && !process.env.NO_COLOR,
        help: false
    };

    for (const arg of argv) {
        if (arg === "--json") {
            opts.json = true;
            opts.color = false;
        } else if (arg === "--watch" || arg === "-w") {
            opts.watch = true;
        } else if (arg === "--no-templates") {
            opts.templates = false;
        } else if (arg === "--no-color") {
            opts.color = false;
        } else if (arg === "--color") {
            opts.color = true;
        } else if (arg === "--help" || arg === "-h") {
            opts.help = true;
        } else if (!arg.startsWith("-")) {
            opts.targets.push(arg);
        } else {
            process.stderr.write(`Unknown option: ${arg}\n`);
            process.exit(1);
        }
    }

    if (opts.targets.length === 0) {
        opts.targets.push(process.cwd());
    }

    return opts;
}

function printHelp() {
    process.stdout.write(
        [
            "nidium-ts - Ultra-fast tsgo-backed TypeScript checker for Nidium",
            "",
            "Usage:",
            "  node tools/nidium-ts/check.js [dir-or-files...] [options]",
            "",
            "Options:",
            "  --json       Output machine-readable JSON diagnostics",
            "  --watch, -w  Watch for file changes and re-check",
            "  --no-templates  Only check the scripts, not the templates nor the styles",
            "  --no-color   Disable ANSI colors",
            "  --help, -h   Show this help message",
            ""
        ].join("\n")
    );
}

// ---------------------------------------------------------------------------
// Engine Auto-Discovery (tsgo preferred -> tsc fallback)
// ---------------------------------------------------------------------------

function findOnPath(cmd) {
    const finder = process.platform === "win32" ? "where.exe" : "which";
    const res = spawnSync(finder, [cmd], { encoding: "utf8", windowsHide: true });
    if (res.status === 0 && res.stdout) {
        const first = res.stdout.trim().split(/\r?\n/)[0];
        if (first && fs.existsSync(first)) return first;
    }
    return null;
}

function discoverEngine(rootDir) {
    const isWin = process.platform === "win32";
    const exeSuffix = isWin ? ".exe" : "";
    const binSuffix = isWin ? ".cmd" : "";

    // 1. Direct native tsgo binary from @typescript/native-preview (fastest: zero shell/node wrapper overhead)
    const nativePkg = path.join(
        TOOL_DIR,
        "node_modules",
        "@typescript",
        `native-preview-${process.platform}-${process.arch}`,
        "lib",
        `tsgo${exeSuffix}`
    );
    if (fs.existsSync(nativePkg)) {
        return { engine: "tsgo", command: nativePkg, shell: false };
    }

    // 2. Local tools/nidium-ts/node_modules/.bin/tsgo(.cmd)
    const localTsgo = path.join(TOOL_DIR, "node_modules", ".bin", `tsgo${binSuffix}`);
    if (fs.existsSync(localTsgo)) {
        return { engine: "tsgo", command: localTsgo, shell: isWin };
    }

    // 3. tsgo on PATH
    const pathTsgo = findOnPath(isWin ? "tsgo.exe" : "tsgo") || (isWin ? findOnPath("tsgo.cmd") : null);
    if (pathTsgo) {
        return { engine: "tsgo", command: pathTsgo, shell: pathTsgo.toLowerCase().endsWith(".cmd") };
    }

    // 4. Local tsc in tools/nidium-ts or target project
    for (const base of [TOOL_DIR, rootDir, REPO_ROOT]) {
        const localTscJs = path.join(base, "node_modules", "typescript", "bin", "tsc");
        if (fs.existsSync(localTscJs)) {
            return { engine: "tsc", command: process.execPath, prefixArgs: [localTscJs], shell: false };
        }
        const localTsc = path.join(base, "node_modules", ".bin", `tsc${binSuffix}`);
        if (fs.existsSync(localTsc)) {
            return { engine: "tsc", command: localTsc, shell: isWin };
        }
    }

    // 5. tsc on PATH
    const pathTsc = findOnPath(isWin ? "tsc.cmd" : "tsc") || findOnPath("tsc");
    if (pathTsc) {
        return { engine: "tsc", command: pathTsc, shell: pathTsc.toLowerCase().endsWith(".cmd") };
    }

    return null;
}

// ---------------------------------------------------------------------------
// File Discovery & Path Utilities
// ---------------------------------------------------------------------------

function normalizeKey(p) {
    const resolved = path.resolve(p).replace(/\\/g, "/");
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function toPosix(p) {
    return p.replace(/\\/g, "/");
}

function computeRootDir(resolvedTargets) {
    const dirs = resolvedTargets.map((t) => {
        try {
            return fs.statSync(t).isDirectory() ? t : path.dirname(t);
        } catch {
            return path.dirname(t);
        }
    });
    if (dirs.length === 1) return dirs[0];

    let common = dirs[0];
    for (let i = 1; i < dirs.length; i++) {
        while (common && !dirs[i].startsWith(common)) {
            const parent = path.dirname(common);
            if (parent === common) break;
            common = parent;
        }
    }
    return common || process.cwd();
}

function scanTargets(resolvedTargets) {
    const tsFiles = [];
    const sfcFiles = [];
    const seen = new Set();

    function walk(entry) {
        let stat;
        try {
            stat = fs.statSync(entry);
        } catch {
            return;
        }
        if (stat.isDirectory()) {
            const base = path.basename(entry);
            if (IGNORED_DIRS.has(base)) return;
            let entries;
            try {
                entries = fs.readdirSync(entry, { withFileTypes: true });
            } catch {
                return;
            }
            for (const dirent of entries) {
                if (dirent.isDirectory() && IGNORED_DIRS.has(dirent.name)) continue;
                walk(path.join(entry, dirent.name));
            }
            return;
        }

        const key = normalizeKey(entry);
        if (seen.has(key)) return;
        seen.add(key);

        if (entry.endsWith(".d.ts")) {
            tsFiles.push(entry);
            return;
        }
        const ext = path.extname(entry).toLowerCase();
        if (TS_EXTS.has(ext)) {
            tsFiles.push(entry);
        } else if (SFC_EXTS.has(ext)) {
            sfcFiles.push(entry);
        }
    }

    for (const t of resolvedTargets) {
        walk(t);
    }

    tsFiles.sort();
    sfcFiles.sort();
    return { tsFiles, sfcFiles };
}

// ---------------------------------------------------------------------------
// Script Extraction from .nts and .nml with Exact Line Number Preservation
// ---------------------------------------------------------------------------

/**
 * Extracts <script lang="ts"> / <script setup lang="ts"> blocks (and <script setup>
 * without lang="js" in .nts files) while preserving exact 1-based line numbers and
 * column offsets on the opening line.
 *
 * Returns null if the file contains no TypeScript script blocks.
 */
function extractTypeScriptFromMarkup(source, ext) {
    // Match <script ...>...</script> (case-insensitive)
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    const blocks = [];
    let m;

    while ((m = scriptRe.exec(source)) !== null) {
        const attrs = m[1] || "";
        const body = m[2] || "";

        // Skip external script tags (<script src="...">)
        if (/\bsrc\s*=/i.test(attrs)) continue;

        const langMatch = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
        const lang = langMatch ? (langMatch[1] || langMatch[2] || langMatch[3] || "").toLowerCase() : "";
        const isTsLang = lang === "ts" || lang === "typescript" || lang === "mts";
        const isJsLang = lang === "js" || lang === "javascript";

        // In .nml, require explicit lang="ts". In .nts, allow explicit lang="ts" or omitted lang (unless lang="js").
        const shouldExtract = ext === ".nts" ? (isTsLang || (!lang && !isJsLang)) : isTsLang;
        if (!shouldExtract) continue;

        // Calculate exact byte/char start of the script body in `source`
        const openTagEnd = m.index + m[0].indexOf(">") + 1;
        blocks.push({ start: openTagEnd, body });
    }

    if (blocks.length === 0) return null;

    // Build output preserving exact line numbers and first-line column alignment
    let out = "";
    let currentLine = 1; // 1-based line number of `out`
    let currentCol = 0;  // 0-based column offset on `currentLine`

    for (const block of blocks) {
        const prefix = source.slice(0, block.start);
        const nlMatches = prefix.match(/\n/g);
        const targetLine = (nlMatches ? nlMatches.length : 0) + 1;
        const lastNl = prefix.lastIndexOf("\n");
        const targetCol = lastNl === -1 ? prefix.length : prefix.length - lastNl - 1;

        if (targetLine > currentLine) {
            out += "\n".repeat(targetLine - currentLine);
            currentLine = targetLine;
            currentCol = 0;
        }
        if (targetCol > currentCol) {
            out += " ".repeat(targetCol - currentCol);
            currentCol = targetCol;
        }

        // Normalize CRLF -> LF inside body (same line count)
        const normalizedBody = block.body.replace(/\r\n/g, "\n");
        out += normalizedBody;

        const bodyNls = normalizedBody.match(/\n/g);
        if (bodyNls) {
            currentLine += bodyNls.length;
            const lastBodyNl = normalizedBody.lastIndexOf("\n");
            currentCol = normalizedBody.length - lastBodyNl - 1;
        } else {
            currentCol += normalizedBody.length;
        }
    }

    // Ensure isolated module scope AND valid default export for .nts/.nml imports resolved via rootDirs.
    // Appended AFTER all script lines so line numbers above are completely unaffected.
    const hasDefaultExport = /\bexport\s+default\b/.test(out);
    if (!hasDefaultExport) {
        if (ext === ".nts") {
            out += "\ndeclare const __nidiumComponent: new (attributes?: Record<string, any>) => NidiumElement;\nexport default __nidiumComponent;\n";
        } else {
            out += "\ndeclare const __nidiumNml: any;\nexport default __nidiumNml;\n";
        }
    } else {
        out += "\nexport {};\n";
    }
    return out;
}

/**
 * The directory the extracted scripts are mirrored from: the one that is checked, or the closest parent that
 * also has what they import out of it ("../../shared/console.js" of a component). A relative import of an
 * extracted script is looked for from its mirror, then from the same place under this directory (rootDirs).
 */
function mirrorRoot(rootDir, scripts) {
    let base = rootDir;

    for (const { file, code } of scripts) {
        for (const [, specifier] of code.matchAll(/\b(?:from|import)\s*\(?\s*["'](\.\.?\/[^"']*)["']/g)) {
            const imported = path.resolve(path.dirname(file), specifier);

            for (let parent; path.relative(base, imported).startsWith(".."); base = parent) {
                parent = path.dirname(base);
                if (parent === base) break;
            }
        }
    }

    return base;
}

function writeFileIfChanged(filePath, content) {
    try {
        if (fs.existsSync(filePath)) {
            const existing = fs.readFileSync(filePath, "utf8");
            if (existing === content) return;
        }
    } catch {
        // proceed to write
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, "utf8");
}

function pruneStaleCache(cacheTsDir, validKeys) {
    if (!fs.existsSync(cacheTsDir)) return;

    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const d of entries) {
            const full = path.join(dir, d.name);
            if (d.isDirectory()) {
                walk(full);
                try {
                    if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
                } catch {
                    // ignore
                }
            } else if (!validKeys.has(normalizeKey(full))) {
                try {
                    fs.unlinkSync(full);
                } catch {
                    // ignore
                }
            }
        }
    }

    walk(cacheTsDir);
}

// ---------------------------------------------------------------------------
// Diagnostic Parsing & Path Remapping
// ---------------------------------------------------------------------------

/* The parameters of a function a template gives (@change="(value) => ...") have the types of nothing */
const NOT_OF_TEMPLATES = new Set(["TS7006", "TS7031", "TS7019"]);

function displayName(file) {
    const relative = path.relative(process.cwd(), file);

    return toPosix(relative && !relative.startsWith("..") ? relative : file);
}

/*
    The components a template can use, by their tag: the name of a file of the project. Two files that have the same
    name (one per page) aren't told apart here: what they are given isn't checked.
*/
function componentsOf(scripts) {
    const byTag = new Map();

    for (const { file, code, ext } of scripts) {
        const tag = path.basename(file, ext).toLowerCase();

        if (ext === ".nts") byTag.set(tag, byTag.has(tag) ? null : { file, props: propsOf(code) });
    }

    return (user) => {
        const found = new Map();

        for (const [tag, component] of byTag) {
            if (component) {
                const from = toPosix(path.relative(path.dirname(user), component.file));
                found.set(tag, { from: from.startsWith(".") ? from : "./" + from, props: component.props });
            }
        }
        return found;
    };
}

/* { diagnostics, hidden }: what is told, and how many were left out (they are about the code templates.js wrote) */
function parseDiagnostics(output, cwd, extractedMap, placesMap) {
    const diagnostics = [];
    let hidden = 0, last = null;
    const lines = output.split(/\r?\n/);

    // Matches both:
    //   file.ts(12,5): error TS2322: Type ...
    //   file.ts:12:5 - error TS2322: Type ...
    const diagRe = /^(.+?)(?:\((\d+),(\d+)\)|:(\d+):(\d+)\s*-):\s*(error|warning)\s+(TS\d+):\s*(.*)$/;
    const diagReAlt = /^(.+?):(\d+):(\d+)\s*-\s*(error|warning)\s+(TS\d+):\s*(.*)$/;

    for (const rawLine of lines) {
        if (!rawLine) continue;
        let m = diagRe.exec(rawLine);
        let fileRaw, lineStr, colStr, code, message;

        if (m) {
            fileRaw = m[1];
            lineStr = m[2] || m[4];
            colStr = m[3] || m[5];
            code = m[7];
            message = m[8];
        } else if ((m = diagReAlt.exec(rawLine))) {
            fileRaw = m[1];
            lineStr = m[2];
            colStr = m[3];
            code = m[5];
            message = m[6];
        } else if (/^\s+/.test(rawLine) && diagnostics.length > 0) {
            // Indented continuation line of previous diagnostic
            if (last) last.message += "\n" + rawLine.trim();
            continue;
        } else {
            continue;
        }

        const absFile = path.isAbsolute(fileRaw) ? path.resolve(fileRaw) : path.resolve(cwd, fileRaw);
        const mappedAbs = extractedMap.get(normalizeKey(absFile)) || absFile;
        const template = placesMap.get(normalizeKey(absFile));
        let line = parseInt(lineStr, 10), col = parseInt(colStr, 10);

        if (template && line >= template.from) {
            const at = line - template.from, place = template.places[at];

            if (NOT_OF_TEMPLATES.has(code)) {
                hidden++;
                last = null;
                continue;
            }
            if (place) {
                line = place.line;
                col  = place.col + col - 1;
            } else {
                /*
                    About what templates.js wrote around the expressions: told where the closest one is. Never left
                    out : the compiler checks no type of the project while one file has a syntax it can't read
                */
                const near = template.places.slice(0, at).reverse().find(Boolean) || template.places.find(Boolean) || { line: 1, col: 1 };

                line = near.line;
                col  = near.col;
            }
        }

        last = { file: displayName(mappedAbs), line, col, code, message };
        diagnostics.push(last);
    }

    return { diagnostics, hidden };
}

// ---------------------------------------------------------------------------
// Core Type-Check Runner
// ---------------------------------------------------------------------------

function runCheck(opts) {
    const t0 = performance.now();
    const resolvedTargets = opts.targets.map((t) => path.resolve(t));
    const rootDir = computeRootDir(resolvedTargets);
    const engineInfo = discoverEngine(rootDir);

    if (!engineInfo) {
        const msg = "Could not find tsgo or tsc. Run `npm.cmd install` in tools/nidium-ts/.";
        if (opts.json) {
            process.stdout.write(
                JSON.stringify(
                    { ok: false, engine: "none", elapsedMs: 0, errorCount: 1, diagnostics: [{ file: "", line: 0, col: 0, code: "NIDIUM_TS", message: msg }] },
                    null,
                    2
                ) + "\n"
            );
        } else {
            process.stderr.write(`Error: ${msg}\n`);
        }
        return false;
    }

    const { tsFiles, sfcFiles } = scanTargets(resolvedTargets);

    const cacheDir = path.join(rootDir, ".nidium-cache");
    const cacheTsDir = path.join(cacheDir, "ts");
    const extractedMap = new Map(); // normalized extracted .ts -> original .nts/.nml
    const placesMap = new Map();    // normalized extracted .ts -> { from, places } of its template (templates.js)
    const problems = [];
    const extractedFiles = [];
    const validCacheKeys = new Set();
    const scripts = [];

    for (const sfcFile of sfcFiles) {
        let source;
        try {
            source = fs.readFileSync(sfcFile, "utf8");
        } catch {
            continue;
        }
        const ext = path.extname(sfcFile).toLowerCase();
        const extracted = extractTypeScriptFromMarkup(source, ext);
        if (extracted !== null) scripts.push({ file: sfcFile, code: extracted, source, ext });
    }

    const mirrored = mirrorRoot(rootDir, scripts);

    const components = componentsOf(scripts);

    for (const { file, code, source, ext } of scripts) {
        // Mirror directory structure under .nidium-cache/ts/<rel>.ts
        const outPath = path.join(cacheTsDir, path.relative(mirrored, file) + ".ts");
        const normOut = normalizeKey(outPath);
        const template = opts.templates ? writeTemplate(source, ext, code, components(file)) : { lines: [], places: [], problems: [] };

        writeFileIfChanged(outPath, code + template.lines.join("\n") + "\n");
        placesMap.set(normOut, { from: code.split("\n").length, places: template.places });
        for (const { line, col, message } of template.problems) {
            problems.push({ file, line, col, code: "NIDIUM", message });
        }

        validCacheKeys.add(normOut);
        extractedMap.set(normOut, file);
        extractedFiles.push(outPath);
    }

    pruneStaleCache(cacheTsDir, validCacheKeys);

    const allFiles = [];
    if (fs.existsSync(NIDIUM_DTS)) {
        allFiles.push(NIDIUM_DTS, TEMPLATE_DTS);
    }
    for (const f of tsFiles) allFiles.push(f);
    for (const f of extractedFiles) allFiles.push(f);

    if (tsFiles.length === 0 && extractedFiles.length === 0) {
        const elapsedMs = Math.round(performance.now() - t0);
        if (opts.json) {
            process.stdout.write(
                JSON.stringify({ ok: true, engine: engineInfo.engine, elapsedMs, errorCount: 0, diagnostics: [] }, null, 2) + "\n"
            );
        } else {
            const c = makeColors(opts.color);
            process.stdout.write(`${c.green("OK")} ${c.dim(`no TypeScript files found (${engineInfo.engine}, ${elapsedMs}ms)`)}\n`);
        }
        return true;
    }

    // Generate .nidium-cache/tsconfig.check.json
    fs.mkdirSync(cacheDir, { recursive: true });
    const checkConfigPath = path.join(cacheDir, "tsconfig.check.json");

    const projectTsConfig = path.join(rootDir, "tsconfig.json");
    const extendsTarget = fs.existsSync(projectTsConfig)
        ? toPosix(path.relative(cacheDir, projectTsConfig))
        : fs.existsSync(BASE_TSCONFIG)
          ? toPosix(path.relative(cacheDir, BASE_TSCONFIG))
          : undefined;

    // A document of src/Embed names its modules from the root of embed:// ("/default/src/store.ts":
    // where the runtime finds them when src/Embed is an image in the executable). They are the
    // files of the document: the ones of the directory that is checked, with what was extracted of
    // its components, and the rest of the document when a part of it is checked (the pre-commit
    // hook checks the directory of the file that changed).
    const embedRoot = path.join(REPO_ROOT, "src", "Embed");
    const inEmbed = toPosix(path.relative(embedRoot, path.resolve(rootDir)));
    const embedPaths = {};
    // Where the mirror of the directory that is checked is
    const mirror = "./" + path.posix.join("ts", toPosix(path.relative(mirrored, rootDir)));
    const rootDirs = [toPosix(path.relative(cacheDir, mirrored)), "./ts"];
    if (inEmbed && !inEmbed.startsWith("..") && !path.isAbsolute(inEmbed)) {
        const documentName = inEmbed.split("/")[0];
        embedPaths.paths = { ["/" + inEmbed + "/*"]: ["../*", mirror + "/*"] };
        if (documentName !== inEmbed) {
            const documentDir = toPosix(path.relative(cacheDir, path.join(embedRoot, documentName)));
            embedPaths.paths["/" + documentName + "/*"] = [documentDir + "/*"];
        }
    }

    const tsconfigObj = {
        ...(extendsTarget ? { extends: extendsTarget } : {}),
        compilerOptions: {
            ...embedPaths,
            strict: true,
            target: "ES2022",
            lib: ["ES2022"],
            module: "ESNext",
            moduleResolution: "bundler",
            noEmit: true,
            skipLibCheck: true,
            allowImportingTsExtensions: true,
            resolveJsonModule: true,
            isolatedModules: true,
            types: [],
            rootDirs
        },
        files: allFiles.map((f) => toPosix(path.relative(cacheDir, f)))
    };

    // If extending a project tsconfig.json, don't clobber its compilerOptions except essential check flags
    if (fs.existsSync(projectTsConfig)) {
        tsconfigObj.compilerOptions = {
            ...embedPaths,
            noEmit: true,
            skipLibCheck: true,
            allowImportingTsExtensions: true,
            rootDirs
        };
    }

    writeFileIfChanged(checkConfigPath, JSON.stringify(tsconfigObj, null, 2) + "\n");

    // Invoke tsgo / tsc
    const args = [...(engineInfo.prefixArgs || []), "--noEmit", "--pretty", "false", "-p", checkConfigPath];
    const res = spawnSync(engineInfo.command, args, {
        cwd: rootDir,
        encoding: "utf8",
        shell: Boolean(engineInfo.shell),
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024
    });

    const elapsedMs = Math.round(performance.now() - t0);
    const combinedOutput = [res.stdout || "", res.stderr || ""].filter(Boolean).join("\n");
    const { diagnostics, hidden } = parseDiagnostics(combinedOutput, rootDir, extractedMap, placesMap);

    for (const problem of problems) {
        diagnostics.push({ ...problem, file: displayName(problem.file) });
    }

    // If compiler exited non-zero but no structured diagnostics were parsed, report raw stderr/stdout
    if (res.status !== 0 && diagnostics.length === 0 && !hidden && combinedOutput.trim()) {
        diagnostics.push({
            file: "",
            line: 0,
            col: 0,
            code: "TS0000",
            message: combinedOutput.trim()
        });
    }

    const ok = (res.status === 0 || hidden > 0) && diagnostics.length === 0;
    const errorCount = diagnostics.length;

    if (opts.json) {
        process.stdout.write(
            JSON.stringify(
                {
                    ok,
                    engine: engineInfo.engine,
                    elapsedMs,
                    errorCount,
                    diagnostics
                },
                null,
                2
            ) + "\n"
        );
    } else {
        const c = makeColors(opts.color);
        const totalChecked = tsFiles.length + extractedFiles.length;
        if (ok) {
            process.stdout.write(
                `${c.green(c.bold("✓"))} ${c.green("0 errors")} ${c.dim(`(${totalChecked} file${totalChecked === 1 ? "" : "s"}, ${engineInfo.engine}, ${elapsedMs}ms)`)}\n`
            );
        } else {
            for (const d of diagnostics) {
                const loc = d.file ? `${c.cyan(d.file)}:${c.yellow(d.line)}:${c.yellow(d.col)}` : c.cyan("<global>");
                process.stdout.write(`${loc} ${c.red(c.bold("error"))} ${c.gray(d.code)}: ${d.message}\n`);
            }
            process.stdout.write(
                `\n${c.red(c.bold("✗"))} ${c.red(`${errorCount} error${errorCount === 1 ? "" : "s"}`)} ${c.dim(`(${totalChecked} file${totalChecked === 1 ? "" : "s"}, ${engineInfo.engine}, ${elapsedMs}ms)`)}\n`
            );
        }
    }

    return ok;
}

// ---------------------------------------------------------------------------
// Watch Mode
// ---------------------------------------------------------------------------

function startWatch(opts) {
    const resolvedTargets = opts.targets.map((t) => path.resolve(t));
    const rootDir = computeRootDir(resolvedTargets);
    const c = makeColors(opts.color);

    if (!opts.json) {
        process.stdout.write(`${c.cyan("nidium-ts")} watching ${c.dim(rootDir)} ...\n`);
    }

    runCheck(opts);

    let timer = null;
    const trigger = (filename) => {
        if (filename) {
            const norm = toPosix(String(filename));
            for (const ignored of IGNORED_DIRS) {
                if (norm === ignored || norm.startsWith(ignored + "/") || norm.includes("/" + ignored + "/")) {
                    return;
                }
            }
            const ext = path.extname(norm).toLowerCase();
            if (!TS_EXTS.has(ext) && !SFC_EXTS.has(ext) && norm !== "tsconfig.json") {
                return;
            }
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            if (!opts.json && process.stdout.isTTY) {
                process.stdout.write("\n");
            }
            runCheck(opts);
        }, 80);
    };

    try {
        fs.watch(rootDir, { recursive: true }, (_eventType, filename) => trigger(filename));
    } catch {
        // Fallback for platforms without recursive fs.watch
        fs.watch(rootDir, (_eventType, filename) => trigger(filename));
    }
}

// ---------------------------------------------------------------------------
// Entry Point
// ---------------------------------------------------------------------------

function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        printHelp();
        process.exit(0);
    }

    if (opts.watch) {
        startWatch(opts);
    } else {
        const ok = runCheck(opts);
        process.exit(ok ? 0 : 1);
    }
}

main();
