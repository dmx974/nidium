/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    A client of the Chrome DevTools Protocol, over a WebSocket.

        const cdp = new CDPClient("ws://127.0.0.1:9223/");
        cdp.on("open", () => ...); cdp.on("close", ...); cdp.on("Runtime.consoleAPICalled", (params) => ...);
        cdp.send("Runtime.evaluate", { expression: "1 + 1" }).then((result) => ...);
        cdp.agent("tree").then((tree) => ...);       // a call of the agent (agent.js), its result parsed

    "ws://host:port/" is resolved with /json/list (the page of the server). It
    retries quickly across reloads, then backs off while the app is closed.
*/
class CDPClient {
    constructor(url, agentSource) {
        this.url = url;
        this.agentSource = agentSource;
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Map();
        this.connected = false;
        this.agentReady = false;
        this.closed = false;
        this.generation = 0;
        this.attempt = 0;
        this.port = Number(/^ws:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?$/.exec(url)?.[1]) || 0;
        this.stats = { sent: 0, received: 0, bytes: 0, rtt: 0 };
        window._inspectorSession?.("bind", this.port);
        this.connect();
    }

    on(name, fn) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(fn);
        return () => this.listeners.get(name).delete(fn);
    }

    emit(name, data) {
        const set = this.listeners.get(name);
        if (set) for (const fn of Array.from(set)) {
            try { fn(data); } catch (e) { console.error("[inspector] " + name + ": " + e + "\n" + e.stack); }
        }
    }

    /*
        The server only accepts the URL of its page (ws://host:port/devtools/page/<token>),
        given by http://host:port/json/list : a URL without path is resolved there.
    */
    connect() {
        if (this.closed) return;
        const generation = ++this.generation;
        // A disappearing target can leave HTTP or a WebSocket handshake
        // without a response. Ignore late events from superseded sessions.
        this.deadline = setTimeout(() => this.lost(generation), this.attached ? 900 : 3500);
        const bare = /^ws:\/\/([^/]+)\/?$/.exec(this.url);
        if (!bare) return this.open(this.url, generation);
        let h;
        try {
            h = new HTTP("http://" + bare[1] + "/json/list");
        } catch (e) {
            return this.lost(generation);
        }
        this.discovery = h;
        h.on("error", () => this.lost(generation));
        h.on("response", (ev) => {
            if (generation !== this.generation) return;
            this.discovery = null;
            let list = ev && ev.data;
            if (typeof list == "string") {
                try { list = JSON.parse(list); } catch (e) { list = null; }
            }
            const page = Array.isArray(list) && list.find(t => t.description === "nidium application" && t.webSocketDebuggerUrl);
            if (!page) return this.lost(generation);
            this.target = page;
            this.open("ws://" + bare[1] + "/devtools/page/" + encodeURIComponent(page.id), generation);
        });
        try { h.request({ method: "GET" }); } catch (e) { this.lost(generation); }
    }

    open(url, generation) {
        if (this.closed) return;
        let ws;
        try {
            ws = new WebSocket(url);
        } catch (e) {
            this.lost(generation);
            return;
        }
        this.ws = ws;
        ws.onopen = () => {
            if (generation !== this.generation) return;
            this.connected = true;
            this.agentReady = false;
            this.emit("open", {});
            this.send("Runtime.enable", {}).catch(() => {});
            this.send("Nidium.attachInspector").then(result => {
                if (generation !== this.generation) return;
                if (result.duplicate) {
                    this.close();
                    window.quit();
                    return;
                }
                this.installAgent(generation);
            }, () => this.lost(generation));
        };
        ws.onmessage = (e) => { if (generation === this.generation) this.receive(String(e.data)); };
        ws.onclose = ws.onerror = () => this.lost(generation);
    }

    lost(generation) {
        if (generation !== this.generation) return;
        ++this.generation;
        clearTimeout(this.deadline);
        this.discovery = null;
        const ws = this.ws;
        this.ws = null;
        try { ws?.close(); } catch (e) {}
        const was = this.connected;
        this.connected = false;
        this.agentReady = false;
        for (const [, p] of this.pending) p.reject(new Error("disconnected"));
        this.pending.clear();
        if (was) this.emit("close", {});
        if (!this.closed && this.attached && this.port) window._inspectorSession?.("offer", this.port);
        this.retry();
    }

    retry() {
        if (this.closed || this._retry) return;
        this._retry = setTimeout(() => {
            this._retry = null;
            if (!this.connected) this.connect();
        }, Math.min(500, 20 * (2 ** Math.min(this.attempt++, 5))));
    }

    close() {
        this.closed = true;
        clearTimeout(this._retry);
        this.lost(this.generation);
        window._inspectorSession?.("offer", 0);
        window._inspectorSession?.("bind", 0);
    }

    receive(text) {
        this.stats.received++;
        this.stats.bytes += text.length;
        let msg;
        try { msg = JSON.parse(text); } catch (e) { return; }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            this.stats.rtt = Date.now() - p.time;
            if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else p.resolve(msg.result || {});
        } else if (msg.method) {
            this.emit(msg.method, msg.params || {});
        }
    }

    send(method, params = {}) {
        if (!this.connected) return Promise.reject(new Error("not connected"));
        const id = this.nextId++;
        this.stats.sent++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject, time: Date.now() });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    /* The value of an expression (as JSON text when it's a string) */
    evaluate(expression) {
        return this.send("Runtime.evaluate", { expression, returnByValue: true }).then((r) => {
            if (r.wasThrown || r.exceptionDetails) throw new Error(r.result && (r.result.description || r.result.value) || "exception");
            return r.result ? r.result.value : undefined;
        });
    }

    installAgent(generation) {
        return this.evaluate(this.agentSource).then((v) => {
            if (generation !== this.generation) return;
            clearTimeout(this.deadline);
            this.attached = true;
            this.attempt = 0;
            window._inspectorSession?.("offer", 0);
            this.agentReady = true;
            this.emit("agent", { state: v });
        }, (e) => {
            if (generation !== this.generation) return;
            this.emit("agent-error", { error: String(e) });
            this.lost(generation);
        });
    }

    /* A function of the agent : agent("node", 12) */
    agent(name, ...args) {
        const expr = "__nidiumAgent.call(" + [JSON.stringify(name)].concat(args.map((a) => JSON.stringify(a === undefined ? null : a))).join(", ") + ")";
        return this.evaluate(expr).then((text) => {
            if (typeof text != "string") throw new Error("the agent isn't installed");
            const r = JSON.parse(text);
            if (r.error) throw new Error(r.error);
            return r.ok;
        });
    }
}
globalThis.CDPClient = CDPClient;
