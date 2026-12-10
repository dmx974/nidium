#!/usr/bin/env node
/*
    An MCP server (stdio, JSON-RPC 2.0, protocol 2025-06-18) to drive nidium applications : a
    virtual mouse and keyboard, captures of the window, the tree of the elements, JS. No npm
    dependency : node tools/nidium-mcp/server.js

    The instances are shared by every server and ctl.js of the machine (see core.js) : an agent can
    attach to the instance of another. Each MCP session has its own virtual pointer (its name is the
    client name and a number), drawn over the window with show_pointers.
    The windows are started with NIDIUM_BACKGROUND=1 : behind the windows of the user, never active.
*/
"use strict";

const core = require("./core.js");

const PROTOCOL = "2025-06-18";
let s_Pointer = "agent-" + Math.random().toString(36).slice(2, 5);

const ID = { type: "string", description: "The instance id (nidium_launch, nidium_list) or its control port" };
const POINT = {
    x: { type: "number", description: "X in the window (CSS pixels)" },
    y: { type: "number", description: "Y in the window (CSS pixels)" },
    selector: {
        type: "string",
        description: 'Instead of x, y : the center of an element. "#id", "tag", ".class", "tag.class", '
            + '"text=Label" (an element whose text contains it), "ui-button:text=Save"'
    }
};

function pointOf(a) {
    if (a.selector) return { selector: a.selector };
    if (typeof a.x != "number" || typeof a.y != "number") throw new Error("x and y, or selector, are needed");
    return { x: a.x, y: a.y };
}

function text(t) {
    return { content: [{ type: "text", text: typeof t == "string" ? t : JSON.stringify(t, null, 2) }] };
}

async function shot(id, label) {
    const r = await core.call(id, "Nidium.capture", {});
    const content = [{ type: "image", data: r.data, mimeType: "image/png" }];
    if (label) content.unshift({ type: "text", text: label });
    return { content };
}

const TOOLS = [
    {
        name: "nidium_launch",
        description: "Starts nidium on an NML file, in the background (its window never takes the focus, the real "
            + "mouse and keyboard aren't used). Returns the instance id the other tools take.",
        inputSchema: {
            type: "object",
            properties: {
                nml: { type: "string", description: "Path of the .nml (absolute, or relative to the repository)" },
                width: { type: "number", description: "Width of the window (optional)" },
                height: { type: "number", description: "Height of the window (optional)" },
                show_pointers: { type: "boolean", description: "Draw the virtual pointers of the agents over the window" },
                dev: { type: "boolean", description: "Dev mode (hot reload of the files)" }
            },
            required: ["nml"]
        },
        run: async (a) => {
            const rec = await core.launch(a.nml, {
                cwd: core.ROOT, width: a.width, height: a.height, showPointers: a.show_pointers, dev: a.dev
            });
            return text(`${rec.id} : "${rec.title || ""}" ${rec.width}x${rec.height}, control port ${rec.port}, pid ${rec.pid}`);
        }
    },
    {
        name: "nidium_list",
        description: "The nidium instances running (launched by any agent, or attached).",
        inputSchema: { type: "object", properties: {} },
        run: async () => {
            const all = core.list();
            return text(all.length
                ? all.map(r => `${r.id}\tport ${r.port}\tpid ${r.pid}\t${r.width}x${r.height}\t${r.nml || "(attached)"}`).join("\n")
                : "No instance");
        }
    },
    {
        name: "nidium_attach",
        description: "Uses an instance started elsewhere with --control=PORT. Returns its id.",
        inputSchema: { type: "object", properties: { port: { type: "number" } }, required: ["port"] },
        run: async (a) => text((await core.attach(a.port)).id)
    },
    {
        name: "nidium_click",
        description: "Clicks (a press and a release) at x, y or on an element. button : left (default), middle, right; "
            + "count 2 : a double click.",
        inputSchema: {
            type: "object",
            properties: Object.assign({ id: ID }, POINT, {
                button: { type: "string", enum: ["left", "middle", "right"] },
                count: { type: "number" }
            }),
            required: ["id"]
        },
        run: async (a) => {
            const r = await core.call(a.id, "Nidium.click", Object.assign(pointOf(a), {
                button: a.button, count: a.count, pointer: s_Pointer
            }));
            return text(`Clicked at ${r.x}, ${r.y}`);
        }
    },
    {
        name: "nidium_move",
        description: "Moves the mouse to x, y or over an element (hover).",
        inputSchema: { type: "object", properties: Object.assign({ id: ID }, POINT), required: ["id"] },
        run: async (a) => {
            const r = await core.call(a.id, "Nidium.move", Object.assign(pointOf(a), { pointer: s_Pointer }));
            return text(`Moved to ${r.x}, ${r.y}`);
        }
    },
    {
        name: "nidium_drag",
        description: "Drags with the left button from (x0, y0) to (x1, y1), in steps (moves between a press and a release).",
        inputSchema: {
            type: "object",
            properties: {
                id: ID, x0: { type: "number" }, y0: { type: "number" }, x1: { type: "number" }, y1: { type: "number" },
                from_selector: { type: "string" }, to_selector: { type: "string" },
                steps: { type: "number", description: "Number of moves (10)" }
            },
            required: ["id"]
        },
        run: async (a) => {
            const r = await core.call(a.id, "Nidium.drag", {
                from: [a.x0, a.y0], to: [a.x1, a.y1], fromSelector: a.from_selector, toSelector: a.to_selector,
                steps: a.steps, pointer: s_Pointer
            });
            return text(`Dragged from ${r.from} to ${r.to}`);
        }
    },
    {
        name: "nidium_wheel",
        description: "Scrolls with the wheel at x, y : delta_y > 0 scrolls the content down (pixels).",
        inputSchema: {
            type: "object",
            properties: Object.assign({ id: ID }, POINT, { delta_x: { type: "number" }, delta_y: { type: "number" } }),
            required: ["id"]
        },
        run: async (a) => {
            await core.call(a.id, "Nidium.wheel", Object.assign(pointOf(a), {
                deltaX: a.delta_x || 0, deltaY: a.delta_y || 0, pointer: s_Pointer
            }));
            return text("Scrolled");
        }
    },
    {
        name: "nidium_key",
        description: 'Presses a key, with its modifiers : "Enter", "Escape", "Tab", "Backspace", "ArrowLeft", "F5", '
            + '"a", "Ctrl+A", "Ctrl+Shift+Z". type : press (default), down or up. Text is typed with nidium_type.',
        inputSchema: {
            type: "object",
            properties: { id: ID, key: { type: "string" }, type: { type: "string", enum: ["press", "down", "up"] } },
            required: ["id", "key"]
        },
        run: async (a) => {
            await core.call(a.id, "Nidium.key", { key: a.key, type: a.type || "press" });
            return text(`Key ${a.key}`);
        }
    },
    {
        name: "nidium_type",
        description: "Types text in what has the focus (click an input first). A newline presses Enter.",
        inputSchema: { type: "object", properties: { id: ID, text: { type: "string" } }, required: ["id", "text"] },
        run: async (a) => {
            await core.call(a.id, "Nidium.type", { text: a.text });
            return text(`Typed ${JSON.stringify(a.text)}`);
        }
    },
    {
        name: "nidium_screenshot",
        description: "What the window shows (a PNG read from its surface, the window can be behind others).",
        inputSchema: { type: "object", properties: { id: ID }, required: ["id"] },
        run: async (a) => shot(a.id)
    },
    {
        name: "nidium_eval",
        description: "Runs JS in the application (global scope) and returns its value as JSON (a promise is awaited).",
        inputSchema: { type: "object", properties: { id: ID, js: { type: "string" } }, required: ["id", "js"] },
        run: async (a) => {
            const r = await core.call(a.id, "Nidium.eval", { js: a.js });
            return text(r.value === undefined ? r.type : r.value);
        }
    },
    {
        name: "nidium_tree",
        description: "The tree of the elements : one line each, tag#id.class [x,y widthxheight] \"text\". Use the "
            + "rectangles or selectors with the mouse tools.",
        inputSchema: {
            type: "object",
            properties: {
                id: ID, selector: { type: "string", description: "Only this element and its children" },
                depth: { type: "number" }, all: { type: "boolean", description: "Include the hidden elements" }
            },
            required: ["id"]
        },
        run: async (a) => {
            const r = await core.call(a.id, "Nidium.tree", { selector: a.selector, depth: a.depth });
            return text(core.formatTree(r.tree, !!a.all) || "(hidden)");
        }
    },
    {
        name: "nidium_wait",
        description: "Waits until a selector matches a visible element, or a JS condition is true.",
        inputSchema: {
            type: "object",
            properties: {
                id: ID, selector: { type: "string" }, js: { type: "string" },
                timeout: { type: "number", description: "ms (5000)" }
            },
            required: ["id"]
        },
        run: async (a) => {
            const timeout = a.timeout || 5000;
            const r = await core.call(a.id, "Nidium.waitFor", { selector: a.selector, js: a.js, timeout }, timeout + 5000);
            return text(`OK after ${r.elapsed} ms`);
        }
    },
    {
        name: "nidium_logs",
        description: "The last lines of stdout and stderr of an instance launched by nidium_launch (console.log, errors).",
        inputSchema: { type: "object", properties: { id: ID, lines: { type: "number" } }, required: ["id"] },
        run: async (a) => text(core.logs(a.id, a.lines || 100))
    },
    {
        name: "nidium_quit",
        description: "Closes an instance.",
        inputSchema: { type: "object", properties: { id: ID }, required: ["id"] },
        run: async (a) => {
            const r = await core.quit(a.id);
            return text(`${r.id} closed`);
        }
    }
];

/* {{{ JSON-RPC over stdio (one message per line) */

function send(msg) {
    process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handle(msg) {
    const { id, method, params } = msg;
    const reply = (result) => id !== undefined && send({ jsonrpc: "2.0", id, result });
    const fail = (code, message) => id !== undefined && send({ jsonrpc: "2.0", id, error: { code, message } });

    switch (method) {
        case "initialize": {
            const client = params && params.clientInfo && params.clientInfo.name;
            if (client) s_Pointer = String(client).replace(/[^\w-]/g, "").slice(0, 20) + "-" + s_Pointer.slice(-3);
            return reply({
                protocolVersion: PROTOCOL,
                capabilities: { tools: {} },
                serverInfo: { name: "nidium", version: "1.0.0" },
                instructions: "Drive nidium applications : nidium_launch an .nml, then nidium_tree or nidium_screenshot "
                    + "to see it, nidium_click/nidium_type/nidium_key to use it. Windows stay in the background."
            });
        }
        case "notifications/initialized":
        case "notifications/cancelled":
            return;
        case "ping":
            return reply({});
        case "tools/list":
            return reply({
                tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
            });
        case "tools/call": {
            const tool = TOOLS.find(t => t.name == (params && params.name));
            if (!tool) return fail(-32602, `Unknown tool ${params && params.name}`);
            try {
                return reply(await tool.run((params && params.arguments) || {}));
            } catch (e) {
                return reply({ content: [{ type: "text", text: String(e && e.message || e) }], isError: true });
            }
        }
        default:
            if (method && method.startsWith("notifications/")) return;
            return fail(-32601, `Unknown method ${method}`);
    }
}

let s_Buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
    s_Buffer += chunk;
    let nl;
    while ((nl = s_Buffer.indexOf("\n")) >= 0) {
        const line = s_Buffer.slice(0, nl).trim();
        s_Buffer = s_Buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
            msg = JSON.parse(line);
        } catch (e) {
            send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
            continue;
        }
        handle(msg).catch((e) => process.stderr.write(`[nidium-mcp] ${e && e.stack || e}\n`));
    }
});
process.stdin.on("end", () => {
    core.closeAll();
    process.exit(0);
});

/* }}} */
