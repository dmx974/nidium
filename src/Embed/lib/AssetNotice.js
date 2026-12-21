/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    AssetNotice : tells who runs an application that files it downloads apart
    (models, pictures, music : what its install.bat and install.sh fetch) aren't
    there, and how to get them, where it would otherwise show an empty window or
    less than it can without a word.

        const AssetNotice = require("AssetNotice");

        const ready = AssetNotice.check({
            name: "Neon Bay",
            // A path, or several places where the same file can be (one is enough)
            files: ["assets/polyhaven/hdris/sky.hdr", ["assets/car", "../shared/car"]],
            required: true
        });

    check() returns true when every file is there. Otherwise it writes what is
    missing on the console, shows a notice over the application and returns
    false : a panel over the whole window when the files are required (nothing
    can be shown without them), a card at the bottom of the window otherwise,
    which goes when it's clicked or after options.timeout seconds (20, 0 keeps
    it). A click copies the command to run to the clipboard.

    Options : name (of the application), files, required, folder (where the
    install scripts are : the directory of the application by default), detail
    (a line of text : what is shown instead, or what is missing), timeout.

    AssetNotice.missing(files) only lists what isn't there,
    AssetNotice.show(options) shows the notice for options.missing, and
    AssetNotice.command(options) is the line to run on this platform, which
    is what the notice shows first and what a click copies.
*/

const OS = require("OS");

/* OS.platform is "windows" there ("mac", "linux", "ios" elsewhere) */
const WINDOWS = OS.platform == "windows";

let current = null;

function exists(path) {
    try {
        return !!File.statSync(path);
    } catch (e) {
        return false;
    }
}

function missing(files) {
    const out = [];

    for (const entry of files || []) {
        const places = Array.isArray(entry) ? entry : [entry];

        if (!places.some(exists)) {
            out.push(places[0]);
        }
    }

    return out;
}

function folderOf(options) {
    let dir = options.folder || process.cwd() || ".";

    dir = String(dir);
    if (WINDOWS) {
        dir = dir.replace(/\//g, "\\");
    }

    return dir.length > 1 ? dir.replace(/[\\/]$/, "") : dir;
}

/* The command of this platform first : it's the one a click copies */
function commands(folder) {
    const windows = { system: "Windows (Command Prompt)", script: "install.bat", line: `cd /d "${folder}" && install.bat` };
    const posix = { system: "macOS, Linux", script: "sh install.sh", line: `cd "${folder}" && sh install.sh` };

    return WINDOWS ? [windows, posix] : [posix, windows];
}

/* The start and the end of a text that is too long for its place (a path), or its start alone (a sentence) */
function fit(ctx, text, width, sentence) {
    if (ctx.measureText(text).width <= width) {
        return text;
    }

    if (sentence) {
        let end = text.length;

        while (end > 8 && ctx.measureText(text.slice(0, end) + "...").width > width) {
            end--;
        }

        return text.slice(0, end).replace(/\s+\S*$/, "") + "...";
    }

    let keep = text.length - 2;

    while (keep > 8) {
        const head = Math.ceil(keep * 0.4), tail = keep - head;
        const cut = text.slice(0, head) + "..." + text.slice(text.length - tail);

        if (ctx.measureText(cut).width <= width) {
            return cut;
        }
        keep -= 2;
    }

    return text.slice(0, 8) + "...";
}

function close() {
    if (!current) {
        return;
    }

    const state = current;

    current = null;
    clearTimeout(state.timer);
    clearTimeout(state.redraw);
    clearInterval(state.front);
    state.canvas.removeFromParent();
}

function draw(state) {
    const { canvas, options } = state;
    // (the size the canvas was given : the one it reads is the one of its last layout)
    const W = state.width, H = state.height, ctx = canvas.getContext("2d");
    const required = !!options.required;
    const cmds = commands(state.folder);
    const sans = "system-ui, sans-serif", mono = "ui-monospace, monospace";

    ctx.clearRect(0, 0, W, H);

    let cardW, cardH, cardX, cardY;

    if (required) {
        ctx.fillStyle = "#0b0d12";
        ctx.fillRect(0, 0, W, H);
        cardW = Math.max(280, Math.min(680, W - 48));
        cardH = 318;
        cardX = Math.round((W - cardW) / 2);
        cardY = Math.max(12, Math.round((H - cardH) / 2));
    } else {
        cardW = W;
        cardH = H;
        cardX = 0;
        cardY = 0;
    }

    ctx.fillStyle = required ? "#141821" : "rgba(16, 19, 27, 0.94)";
    ctx.beginPath();
    ctx.roundRect(cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 12);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 190, 92, 0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const left = cardX + 24, inner = cardW - 48;
    let y = cardY + 34;

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = "#ffbe5c";
    ctx.font = "600 11px " + sans;
    ctx.fillText(required ? "ASSETS NOT INSTALLED" : "OPTIONAL ASSETS NOT INSTALLED", left, y);

    if (!required) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
        ctx.textAlign = "right";
        ctx.fillText("CLOSE", cardX + cardW - 24, y);
        ctx.textAlign = "left";
    }

    const count = state.missing.length;
    const name = options.name || "This application";
    const title = required ? `${name} can't start: its assets aren't installed`
                           : `${name} runs without its optional assets`;

    y += 28;
    ctx.fillStyle = "#f3f5f9";
    ctx.font = "600 17px " + sans;
    ctx.fillText(fit(ctx, title, inner, true), left, y);

    y += 22;
    ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
    ctx.font = "13px " + sans;
    ctx.fillText(fit(ctx, options.detail || ("Missing: " + state.missing.slice(0, 3).join(", ") + (count > 3 ? "..." : "")), inner, true), left, y);

    if (required) {
        y += 34;
        ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
        ctx.fillText("They are downloaded by the install script of this demo. In a terminal:", left, y);

        for (let i = 0; i < cmds.length; i++) {
            const cmd = cmds[i], mine = i == 0;

            y += mine ? 22 : 30;
            ctx.fillStyle = mine ? "rgba(255, 255, 255, 0.62)" : "rgba(255, 255, 255, 0.38)";
            ctx.font = "600 11px " + sans;
            ctx.fillText(cmd.system.toUpperCase(), left, y);

            y += 10;
            ctx.fillStyle = mine ? "rgba(255, 190, 92, 0.12)" : "rgba(255, 255, 255, 0.05)";
            ctx.beginPath();
            ctx.roundRect(left, y, inner, 34, 7);
            ctx.fill();
            ctx.fillStyle = mine ? "#ffd698" : "rgba(255, 255, 255, 0.5)";
            ctx.font = "13px " + mono;
            // (the folder is written as this system writes it : the other one only gets the name of its script)
            ctx.fillText(fit(ctx, mine ? cmd.line : cmd.script + "   (in the folder of the demo)", inner - 24), left + 12, y + 22);
            y += 34;
        }

        y += 30;
        ctx.fillStyle = state.copied ? "#8fe3a1" : "rgba(255, 255, 255, 0.62)";
        ctx.font = "13px " + sans;
        ctx.fillText(state.copied ? "Copied to the clipboard. Run it, then start the demo again."
                                  : "Click to copy the command, run it, then start the demo again.", left, y);
    } else {
        const cmd = cmds[0];

        y += 16;
        ctx.fillStyle = "rgba(255, 190, 92, 0.12)";
        ctx.beginPath();
        ctx.roundRect(left, y, inner, 32, 7);
        ctx.fill();
        ctx.fillStyle = "#ffd698";
        ctx.font = "13px " + mono;
        ctx.fillText(fit(ctx, cmd.line, inner - 24), left + 12, y + 21);

        y += 52;
        ctx.fillStyle = state.copied ? "#8fe3a1" : "rgba(255, 255, 255, 0.55)";
        ctx.font = "12px " + sans;
        ctx.fillText(fit(ctx, state.copied ? "Copied to the clipboard. Run it in a terminal, then start the demo again."
                                           : `Click to copy this command (${cmds[1].system}: ${cmds[1].script} in the same folder).`, inner, true),
                     left, y);
    }
}

function place(state) {
    const W = window.innerWidth, H = window.innerHeight, canvas = state.canvas;

    if (state.options.required) {
        state.width = W;
        state.height = H;
        canvas.left = 0;
        canvas.top = 0;
    } else {
        state.width = Math.max(280, Math.min(620, W - 32));
        state.height = 168;
        canvas.left = Math.round((W - state.width) / 2);
        canvas.top = Math.max(0, H - state.height - 20);
    }

    canvas.width = state.width;
    canvas.height = state.height;

    // Its surface gets that size with the next layout : drawn now, and once it has it
    draw(state);
    clearTimeout(state.redraw);
    state.redraw = setTimeout(() => { if (current === state) draw(state); }, 60);
}

function show(options = {}) {
    close();

    const list = options.missing || [];
    const cmd = commands(folderOf(options))[0];

    // Said on the console too : a window nobody looks at (a test, a terminal) tells the same
    console.log(`[assets] ${options.name || "this application"}: ${list.length} file(s) missing (${list.slice(0, 4).join(", ")}`
                + `${list.length > 4 ? ", ..." : ""}). Run: ${cmd.line}`);

    const canvas = new Canvas(16, 16);
    const state = {
        canvas, options, missing: list, folder: folderOf(options), copied: false,
        width: 16, height: 16, timer: null, front: null, redraw: null
    };

    canvas.position = "absolute";
    document.canvas.add(canvas);
    current = state;
    place(state);

    canvas.addEventListener("mousedown", (e) => {
        if (current !== state) {
            return;
        }

        // The corner that closes the card
        if (!options.required && e.layerY < 48 && e.layerX > state.width - 96) {
            close();
            return;
        }

        try {
            document.setPasteBuffer(commands(state.folder)[0].line);
            state.copied = true;
            draw(state);
        } catch (err) {}

        if (!options.required) {
            clearTimeout(state.timer);
            state.timer = setTimeout(() => { if (current === state) close(); }, 6000);
        }
    });

    window.addEventListener("resize", () => {
        if (current === state) {
            place(state);
        }
    });

    /*
        An application adds its canvases as its files come : the notice stays
        over them for the first seconds, then is left where it is
    */
    let rounds = 0;

    state.front = setInterval(() => {
        if (current !== state || ++rounds > 10) {
            clearInterval(state.front);
            return;
        }
        canvas.bringToFront();
    }, 500);

    const timeout = options.timeout === undefined ? 20 : options.timeout;

    if (!options.required && timeout > 0) {
        state.timer = setTimeout(() => { if (current === state) close(); }, timeout * 1000);
    }

    return canvas;
}

function command(options = {}) {
    return commands(folderOf(options))[0].line;
}

function check(options = {}) {
    const list = missing(options.files);

    if (!list.length) {
        return true;
    }

    try {
        show(Object.assign({}, options, { missing: list }));
    } catch (e) {
        console.log("[assets] the notice can't be shown: " + e.message);
    }

    return false;
}

module.exports = { check, missing, show, command, close, get shown() { return current !== null; } };
