#!/usr/bin/env node
/*
    The tools of server.js from a shell (no MCP registration needed) :

        node ctl.js launch app.nml [--width W --height H] [--show-pointers]   prints the id
        node ctl.js list
        node ctl.js attach PORT
        node ctl.js click ID X Y | ID "selector" [--button right] [--count 2]
        node ctl.js move ID X Y | ID "selector"
        node ctl.js drag ID X0 Y0 X1 Y1 [--steps 10]
        node ctl.js wheel ID X Y DY [DX]
        node ctl.js key ID Enter | "Ctrl+A" | Backspace...
        node ctl.js type ID "some text"
        node ctl.js shot ID out.png
        node ctl.js eval ID "js expression"
        node ctl.js tree ID [selector] [--depth N] [--all] [--json]   --all : the hidden ones too
        node ctl.js find ID "selector"
        node ctl.js wait ID "selector" [--timeout ms]  |  wait ID --js "condition"
        node ctl.js logs ID [lines]
        node ctl.js quit ID | all
        node ctl.js call ID Method.name '{"json": "params"}'

    --pointer NAME names the virtual pointer (default : "ctl"). Selectors : "#id", "tag",
    ".class", "text=Save", "button:text=Save". Exit code 1 on error.
*/
"use strict";

const fs = require("fs");
const path = require("path");
const core = require("./core.js");

function parse(argv) {
    const pos = [], opt = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith("--")) {
            const [k, v] = a.slice(2).split("=");
            if (v !== undefined) opt[k] = v;
            else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) opt[k] = argv[++i];
            else opt[k] = true;
        } else {
            pos.push(a);
        }
    }
    return { pos, opt };
}

/* X Y or a selector, from pos[i] */
function where(pos, i) {
    if (pos[i] !== undefined && pos[i + 1] !== undefined && isFinite(pos[i]) && isFinite(pos[i + 1])) {
        return { x: Number(pos[i]), y: Number(pos[i + 1]) };
    }
    if (pos[i] === undefined) throw new Error("X Y or a selector needed");
    return { selector: pos[i] };
}

function print(v) {
    console.log(typeof v == "string" ? v : JSON.stringify(v, null, 2));
}

async function main() {
    const { pos, opt } = parse(process.argv.slice(2));
    const cmd = pos.shift();
    const pointer = opt.pointer || "ctl";
    const id = pos[0];

    switch (cmd) {
        case "launch": {
            const rec = await core.launch(pos[0], {
                width: opt.width, height: opt.height, showPointers: !!opt["show-pointers"], dev: !!opt.dev
            });
            console.log(rec.id);
            console.error(`port ${rec.port}, pid ${rec.pid}, ${rec.width}x${rec.height} "${rec.title || ""}"`);
            break;
        }
        case "list":
            for (const r of core.list()) {
                console.log(`${r.id}\tport ${r.port}\tpid ${r.pid}\t${r.nml || "(attached)"}`);
            }
            break;
        case "attach":
            console.log((await core.attach(pos[0])).id);
            break;
        case "click":
            print(await core.call(id, "Nidium.click", Object.assign(where(pos, 1), {
                pointer, button: opt.button, count: opt.count
            })));
            break;
        case "move":
            print(await core.call(id, "Nidium.move", Object.assign(where(pos, 1), { pointer })));
            break;
        case "drag":
            print(await core.call(id, "Nidium.drag", {
                from: [Number(pos[1]), Number(pos[2])], to: [Number(pos[3]), Number(pos[4])],
                steps: opt.steps, pointer
            }));
            break;
        case "wheel":
            print(await core.call(id, "Nidium.wheel", {
                x: Number(pos[1]), y: Number(pos[2]), deltaY: Number(pos[3]) || 0, deltaX: Number(pos[4]) || 0, pointer
            }));
            break;
        case "key":
            await core.call(id, "Nidium.key", { key: pos[1], type: opt.type || "press" });
            break;
        case "type":
            await core.call(id, "Nidium.type", { text: pos.slice(1).join(" ") });
            break;
        case "shot": {
            const out = path.resolve(pos[1] || `${id}.png`);
            const r = await core.call(id, "Nidium.capture", {});
            fs.writeFileSync(out, Buffer.from(r.data, "base64"));
            console.log(out);
            break;
        }
        case "eval": {
            const r = await core.call(id, "Nidium.eval", { js: pos.slice(1).join(" ") });
            print(r.value === undefined ? r.type : r.value);
            break;
        }
        case "tree":
            if (opt.json) print((await core.call(id, "Nidium.tree", { selector: pos[1], depth: opt.depth })).tree);
            else process.stdout.write(core.formatTree(
                (await core.call(id, "Nidium.tree", { selector: pos[1], depth: opt.depth })).tree, !!opt.all));
            break;
        case "find":
            print((await core.call(id, "Nidium.find", { selector: pos[1] })).elements);
            break;
        case "wait":
            print(await core.call(id, "Nidium.waitFor", {
                selector: opt.js ? undefined : pos[1], js: opt.js, timeout: Number(opt.timeout) || 5000
            }, (Number(opt.timeout) || 5000) + 5000));
            break;
        case "logs":
            process.stdout.write(core.logs(id, Number(pos[1]) || 100));
            break;
        case "quit":
            if (id == "all") {
                for (const r of core.list()) await core.quit(r.id);
            } else {
                await core.quit(id);
            }
            break;
        case "call":
            print(await core.call(id, pos[1], pos[2] ? JSON.parse(pos[2]) : {}));
            break;
        default:
            console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].replace(/^[\s\S]*?\/\*\n/, ""));
            process.exitCode = cmd ? 1 : 0;
    }
}

main().then(() => core.closeAll(), (e) => {
    console.error(String(e && e.message || e));
    core.closeAll();
    process.exitCode = 1;
});
