/*
    What server.js (MCP) and ctl.js (command line) share : the nidium instances and their control
    channel (src/Embed/lib/RemoteInput.js, a WebSocket of JSON messages).

    Each instance has a file in the state directory (%TEMP%/nidium-mcp/<id>.json : pid, port, NML,
    log files), so that every MCP server and every ctl.js of the machine sees the same instances :
    several agents can drive one instance, or each its own. The logs of an instance launched here
    are files next to it (<id>.out.log, <id>.err.log).
*/
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const STATE_DIR = process.env.NIDIUM_MCP_STATE || path.join(os.tmpdir(), "nidium-mcp");

function executable() {
    if (process.env.NIDIUM_EXE) return process.env.NIDIUM_EXE;
    const win = process.platform == "win32";
    const candidates = win
        ? [path.join(ROOT, "bin", "nidium.exe")]
        : [path.join(ROOT, "bin", "nidium.app", "Contents", "MacOS", "nidium"), path.join(ROOT, "bin", "nidium")];
    return candidates.find(f => fs.existsSync(f)) || candidates[0];
}

function ensureStateDir() {
    fs.mkdirSync(STATE_DIR, { recursive: true });
}

function recordPath(id) {
    return path.join(STATE_DIR, id + ".json");
}

function isAlive(pid) {
    if (!pid) return true; /* attached : known by its port only */
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return e.code == "EPERM";
    }
}

function readRecord(id) {
    try {
        return JSON.parse(fs.readFileSync(recordPath(id), "utf8"));
    } catch (e) {
        return null;
    }
}

function writeRecord(rec) {
    ensureStateDir();
    fs.writeFileSync(recordPath(rec.id), JSON.stringify(rec, null, 2));
}

function removeRecord(id) {
    try {
        fs.unlinkSync(recordPath(id));
    } catch (e) {
        /* already gone */
    }
}

/* The instances that still run (the records of the others are removed) */
function list() {
    ensureStateDir();
    const out = [];
    for (const f of fs.readdirSync(STATE_DIR)) {
        if (!f.endsWith(".json")) continue;
        const rec = readRecord(f.slice(0, -5));
        if (!rec) continue;
        if (!isAlive(rec.pid)) {
            removeRecord(rec.id);
            continue;
        }
        out.push(rec);
    }
    return out.sort((a, b) => a.started - b.started);
}

function get(id) {
    const rec = readRecord(String(id));
    if (rec && isAlive(rec.pid)) return rec;
    /* A port : an instance started elsewhere */
    if (/^\d+$/.test(String(id))) {
        const byPort = list().find(r => String(r.port) == String(id));
        if (byPort) return byPort;
    }
    throw new Error(`No nidium instance "${id}" (see nidium_list / ctl.js list)`);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });
}

function newId(nml) {
    const base = path.basename(path.dirname(path.resolve(nml))).replace(/[^\w-]/g, "").slice(0, 16) || "app";
    return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

/* {{{ The control channel */

const s_Sockets = new Map();

function connect(port, timeout = 5000) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
        const timer = setTimeout(() => {
            try {
                ws.close();
            } catch (e) {
                /* nothing */
            }
            reject(new Error(`No control channel on port ${port}`));
        }, timeout);
        ws.pending = new Map();
        ws.nextId = 1;
        ws.onopen = () => {
            clearTimeout(timer);
            resolve(ws);
        };
        ws.onerror = () => {
            clearTimeout(timer);
            reject(new Error(`No control channel on port ${port}`));
        };
        ws.onmessage = (ev) => {
            let msg;
            try {
                msg = JSON.parse(ev.data);
            } catch (e) {
                return;
            }
            const p = ws.pending.get(msg.id);
            if (!p) return;
            ws.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new Error(msg.error.message || "error"));
            else p.resolve(msg.result);
        };
        ws.onclose = () => {
            for (const p of ws.pending.values()) {
                clearTimeout(p.timer);
                p.reject(new Error("The control channel closed (nidium quit?)"));
            }
            ws.pending.clear();
            for (const [k, v] of s_Sockets) if (v === ws) s_Sockets.delete(k);
        };
    });
}

async function socketOf(port) {
    let ws = s_Sockets.get(port);
    if (ws && ws.readyState == 1) return ws;
    ws = await connect(port);
    s_Sockets.set(port, ws);
    return ws;
}

/* Runs |method| in the instance |id| : its result */
async function call(id, method, params = {}, timeout = 30000) {
    const rec = typeof id == "object" ? id : get(id);
    const ws = await socketOf(rec.port);
    return new Promise((resolve, reject) => {
        const msgId = ws.nextId++;
        const timer = setTimeout(() => {
            ws.pending.delete(msgId);
            reject(new Error(`${method} : no answer after ${timeout} ms`));
        }, timeout);
        ws.pending.set(msgId, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: msgId, method, params }));
    });
}

function closeAll() {
    for (const ws of s_Sockets.values()) {
        try {
            ws.close();
        } catch (e) {
            /* nothing */
        }
    }
    s_Sockets.clear();
}

/* }}} */

/*
    Starts nidium on |nml| : always NIDIUM_BACKGROUND=1 (behind the windows of the user, never
    active) and --control. Resolves once its control channel answers.
*/
async function launch(nml, options = {}) {
    let file = String(nml);
    if (!/^\w+:\/\//.test(file) || /^[a-zA-Z]:/.test(file)) {
        file = path.resolve(options.cwd || process.cwd(), file);
        if (!fs.existsSync(file)) throw new Error(`${file} doesn't exist`);
    }
    ensureStateDir();
    const id = newId(file);
    const port = options.port || await freePort();
    const out = path.join(STATE_DIR, id + ".out.log");
    const err = path.join(STATE_DIR, id + ".err.log");
    const args = [file, `--control=${port}`];
    if (options.showPointers || process.env.NIDIUM_SHOW_POINTERS == "1") args.push("--show-pointers");
    if (options.dev) args.push("--dev");
    for (const a of options.args || []) args.push(String(a));
    const exe = executable();
    const child = spawn(exe, args, {
        cwd: path.dirname(exe),
        env: Object.assign({}, process.env, { NIDIUM_BACKGROUND: "1" }),
        detached: true,
        windowsHide: false,
        stdio: ["ignore", fs.openSync(out, "w"), fs.openSync(err, "w")]
    });
    const rec = { id, pid: child.pid, port, nml: file, out, err, started: Date.now() };
    let exited = null;
    child.on("exit", (code) => (exited = code));
    child.unref();
    writeRecord(rec);

    const deadline = Date.now() + (options.timeout || 30000);
    for (;;) {
        if (exited !== null) {
            removeRecord(id);
            throw new Error(`nidium exited (${exited}) :\n${tail(err, 20)}${tail(out, 20)}`);
        }
        try {
            await socketOf(port);
            break;
        } catch (e) {
            if (Date.now() > deadline) {
                throw new Error(`nidium didn't open its control channel (port ${port}) :\n${tail(err, 20)}`);
            }
            await new Promise(r => setTimeout(r, 250));
        }
    }
    if (options.width && options.height) {
        await call(rec, "Nidium.eval", { js: `window.setSize(${Number(options.width)}, ${Number(options.height)})` });
    }
    const info = await call(rec, "Nidium.info");
    rec.title = info.title;
    rec.width = info.width;
    rec.height = info.height;
    writeRecord(rec);
    return rec;
}

/* An instance started elsewhere with --control=PORT */
async function attach(port) {
    port = Number(port);
    const known = list().find(r => r.port == port);
    if (known) return known;
    const info = await call({ port }, "Nidium.info");
    const rec = { id: `port${port}`, pid: info.pid || 0, port, nml: null, out: null, err: null,
                  started: Date.now(), title: info.title, width: info.width, height: info.height };
    writeRecord(rec);
    return rec;
}

async function quit(id) {
    const rec = get(id);
    try {
        await call(rec, "Nidium.quit", {}, 3000);
    } catch (e) {
        /* already closing */
    }
    const deadline = Date.now() + 5000;
    while (rec.pid && isAlive(rec.pid) && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 100));
    }
    if (rec.pid && isAlive(rec.pid)) {
        /* Only this instance : the process this record started */
        try {
            process.kill(rec.pid);
        } catch (e) {
            /* gone */
        }
    }
    removeRecord(rec.id);
    return rec;
}

function tail(file, lines = 100) {
    if (!file) return "";
    try {
        const text = fs.readFileSync(file, "utf8");
        const all = text.split(/\r?\n/);
        if (all.length && all[all.length - 1] == "") all.pop();
        return all.slice(-lines).join("\n") + (all.length ? "\n" : "");
    } catch (e) {
        return "";
    }
}

function logs(id, lines = 100) {
    const rec = get(id);
    if (!rec.out) return "(attached instance : its logs are where it was started)";
    const out = tail(rec.out, lines), err = tail(rec.err, lines);
    return (out ? `--- stdout\n${out}` : "") + (err ? `--- stderr\n${err}` : "") || "(no output)";
}

/* "120,40", [120, 40], or { x, y } */
function pointArgs(args, prefix = "") {
    const p = {};
    if (args[prefix + "selector"]) p.selector = args[prefix + "selector"];
    else {
        p.x = Number(args[prefix + "x"]);
        p.y = Number(args[prefix + "y"]);
    }
    return p;
}

/*
    The tree as indented lines, what an agent reads best :
        ui-button#save.primary [278,65 48x32] "Add"
    Hidden elements are left out unless |all|.
*/
function formatTree(node, all = false, indent = "") {
    if (!all && (node.hidden || node.tag == "nss")) return "";
    let line = indent + node.tag + (node.id ? "#" + node.id : "")
        + (node.class ? "." + node.class.split(" ").join(".") : "");
    if (node.rect) line += ` [${node.rect.x},${node.rect.y} ${node.rect.width}x${node.rect.height}]`;
    if (node.hidden) line += " hidden";
    if (node.text) line += " " + JSON.stringify(node.text.length > 80 ? node.text.slice(0, 77) + "..." : node.text);
    let out = line + "\n";
    for (const c of node.children || []) out += formatTree(c, all, indent + "  ");
    return out;
}

module.exports = {
    formatTree,
    ROOT, STATE_DIR, executable, list, get, launch, attach, call, quit, logs, closeAll, pointArgs
};
