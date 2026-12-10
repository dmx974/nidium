/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The inspector : a command center connected to an application (CDP over a
    WebSocket, then the agent of agent.js evaluated in it).

    Panels : the element tree, the node (box model, NSS editable), the
    hologram of the canvases, the stream of the frames (time of each step),
    the telemetry, the stream of the events, the time travel of the stores
    and the console. Ctrl+K or a right click : the radial menu. Ctrl+P : find
    an element.
*/
(function() {
    const { C, STEPS, text, hexA, clamp } = HUD;
    const AGENT = File.readSync("agent.js", { encoding: "utf8" });
    UI.setTheme(Object.assign({}, UI.themes.dark, HUD.theme));

    const Insp = window.Inspector = {
        cdp: null, tree: null, selected: 0, hovered: 0, layers: null, log: [], frames: [], events: [],
        store: { stores: [], history: [] }, heat: false, recording: true, pick: false, offset: null,
        memory: [], info: null, paused: false, url: "ws://127.0.0.1:9223/", panels: {}, started: Date.now()
    };
    const P = Insp.panels;
    let root = null;

    /* {{{ Connection */

    function connect(url) {
        Insp.url = url;
        if (Insp.cdp) Insp.cdp.close();
        const cdp = Insp.cdp = new CDPClient(url, AGENT);
        Insp.link = "CONNECTING";
        cdp.on("open", () => { Insp.link = "AGENT"; });
        cdp.on("agent", () => {
            Insp.link = "LIVE";
            Insp.linkSince = Date.now();
            Insp.offset = null;
            cdp.agent("info").then((info) => { Insp.info = info; }).catch(() => {});
            cdp.agent("record", Insp.recording).catch(() => {});
            if (Insp.heat) cdp.agent("setHeat", true).catch(() => {});
            refreshTree(true);
            refreshStores();
            if (P.holo && P.holo.sound) P.holo.sound.reset();
            if (P.holo && P.holo.gpu) P.holo.gpu.reset();
            if (P.holo && P.holo.memory) P.holo.memory.reset();
            if (P.holo && P.holo.profile) P.holo.profile.reset();
        });
        cdp.on("agent-error", (e) => { Insp.link = "AGENT FAILED"; addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: e.error }] }); });
        cdp.on("close", () => { Insp.link = "LOST"; });
        cdp.on("Runtime.consoleAPICalled", (p) => !cdp.agentReady && addLog({ level: p.type || "log", time: Date.now(),
            args: (p.args || []).map((a) => ({ type: a.type, text: a.value !== undefined ? String(a.value) : a.description || "" })) }));
    }
    const ready = () => Insp.cdp && Insp.cdp.agentReady;
    const agent = (...args) => ready() ? Insp.cdp.agent(...args) : Promise.reject(new Error("not connected"));

    /* The time of the application (its performance.now()) as seen from here */
    const targetNow = () => Insp.offset === null ? 0 : Date.now() - Insp.offset;

    /* What happened in the application, every 50 ms */
    setInterval(() => {
        if (!ready() || Insp.draining) return;
        Insp.draining = true;
        const sent = Date.now();
        agent("drain").then((d) => {
            Insp.draining = false;
            const rtt = Date.now() - sent;
            const off = Date.now() - rtt / 2 - d.now;
            Insp.offset = Insp.offset === null ? off : Insp.offset * 0.9 + off * 0.1;
            Insp.native = d.native;
            for (const l of d.logs) addLog(l);
            if (d.frames.length) {
                for (let i = d.frames.length - 1; i >= 0; i--) {
                    const f = d.frames[i];
                    if (f.drawn && f.damage) {
                        P.holo.holo.damage(f.damage, Date.now(), f.partial);
                        break;
                    }
                }
                Insp.frames.push(...d.frames);
                if (Insp.frames.length > 3000) Insp.frames.splice(0, Insp.frames.length - 3000);
            }
            if (d.events.length) {
                Insp.events.push(...d.events);
                if (Insp.events.length > 600) Insp.events.splice(0, Insp.events.length - 600);
            }
            if (d.repaints.length) P.holo.holo.repainted(d.repaints.map((r) => r[0]), Date.now());
            if (d.store.length) refreshStores();
            if (d.picked) {
                Insp.pick = false;
                selectElement(d.picked);
                refreshTree();
            }
        }, () => { Insp.draining = false; });
    }, 50);

    /* The view shown in the panel of the hologram : what it needs, every 100 ms */
    let viewTick = 0;
    setInterval(() => {
        viewTick++;
        if (!ready() || !P.holo || P.holo.xray.open) return;
        if (Insp.view == "sound") P.holo.sound.poll(agent);
        if (Insp.view == "gpu" && viewTick % 3 == 0) P.holo.gpu.poll(agent);
        if (Insp.view == "memory" && viewTick % 5 == 0) P.holo.memory.poll(agent);
        if (Insp.view == "profile" && viewTick % 3 == 0) P.holo.profile.poll(Insp.cdp);
    }, 100);

    /* The layers (the hologram), the selected node, the memory : slower */
    setInterval(() => {
        if (!ready()) return;
        agent("layers").then((l) => {
            Insp.layers = l;
            P.holo.holo.setData(l);
        }).catch(() => {});
    }, 400);
    setInterval(() => {
        if (!ready()) return;
        refreshTree();
        if (Insp.selected && !UI.focused()) showDetails();
        agent("memory").then((m) => {
            Insp.memory.push({ t: Date.now(), m });
            if (Insp.memory.length > 120) Insp.memory.shift();
        }).catch(() => {});
    }, 1500);

    /* }}} */
    /* {{{ Elements */

    const openIds = new Set();
    let byId = new Map(), lastTreeJSON = "";

    function label(n) {
        if (n.tag == "textnode") return "“" + n.text.trim().slice(0, 60) + "”";
        return n.tag + (n.name ? "#" + n.name : "") + (n.cls ? "." + n.cls.split(/\s+/).join(".") : "");
    }

    function toNode(n) {
        const node = {
            id: n.id, label: label(n), detail: n.w + "×" + n.h, data: n,
            color: n.tag == "textnode" ? "rgba(185,236,248,0.75)" : n.tag.startsWith("ui-") ? C.amber : C.cyan,
            detailColor: "rgba(79,227,255,0.35)",
            open: openIds.has(n.id) || n.tag == "document" || n.tag == "layout"
        };
        if (n.hidden) node.color = "rgba(255,77,94,0.6)";
        if (n.children.length) node.children = n.children.map(toNode);
        byId.set(n.id, node);
        return node;
    }

    function refreshTree(force) {
        if (!ready()) return Promise.resolve();
        return agent("tree").then((t) => {
            const json = JSON.stringify(t);
            if (!force && json === lastTreeJSON) return;
            lastTreeJSON = json;
            byId = new Map();
            const tree = P.tree.el;
            const scroll = tree.scrollPosition;
            Insp.tree = t;
            tree.items = [toNode(t)];
            tree.scrollPosition = scroll;
            const sel = byId.get(Insp.selected);
            if (sel) tree.select(sel, false);
        }).catch((e) => console.error("[inspector] tree: " + e));
    }

    function selectElement(id, fromTree) {
        Insp.selected = id;
        P.holo.holo.selected = id;
        const node = byId.get(id);
        if (node && !fromTree) {
            P.tree.el.reveal && P.tree.el.reveal(node);
            P.tree.el.select(node, false);
        }
        showDetails();
    }

    function showDetails() {
        const id = Insp.selected;
        if (!id || !ready()) return;
        agent("node", id).then((info) => {
            if (!info) return;
            Insp.node = info;
            P.node.box.setInfo(info);
            const rows = (obj, editable) => Object.keys(obj).map((k) => ({ key: k, value: obj[k], editable }));
            const sections = [
                { title: "Layout (Yoga)", rows: rows(info.style, true), add: true },
                { title: "Paint", rows: rows(info.paint, true), add: true }
            ];
            if (Object.keys(info.props).length) sections.push({ title: "Props", rows: rows(info.props, true) });
            sections.push({ title: "Canvas", rows: rows(info.canvas, true) });
            if (Object.keys(info.attrs).length) sections.push({ title: "Attributes", rows: rows(info.attrs, false) });
            P.node.props.setSections(sections);
        }).catch((e) => console.error("[inspector] node: " + e));
    }

    function highlight(id) {
        Insp.hovered = id;
        P.holo.holo.hover = id;
        if (!ready()) return;
        if (id) agent("highlight", id).catch(() => {});
        else agent("hideHighlight").catch(() => {});
    }

    function edit(e) {
        const id = Insp.selected;
        if (!id) return;
        let p;
        if (e.section == "Props" || e.section == "Canvas") {
            const v = e.value === "true" ? true : e.value === "false" ? false : isNaN(Number(e.value)) || e.value === "" ? e.value : Number(e.value);
            p = agent("setProp", id, e.key, v);
        } else {
            p = agent("setStyle", id, e.key, e.value);
        }
        p.then(() => {
            showDetails();
            highlight(id);
            if (!e.live) setTimeout(refreshTree, 50);
            addLog({ level: "info", time: Date.now(), args: [{ type: "string", text: "NSS  " + label(byId.get(id) ? byId.get(id).data : { tag: "?", name: "", cls: "" }) + "  " + e.key + ": " + e.value }] });
        }).catch((err) => addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: "Edit failed: " + err }] }));
    }

    /* }}} */
    /* {{{ Console */

    const LEVELS = {
        log: { icon: "›", color: "rgba(185,236,248,0.9)", iconColor: "rgba(79,227,255,0.4)" },
        info: { icon: "i", color: C.cyan, iconColor: C.cyan },
        debug: { icon: "·", color: C.dim, iconColor: C.dim },
        warn: { icon: "!", color: C.amber, iconColor: C.amber },
        error: { icon: "×", color: "#ff8a95", iconColor: C.red },
        input: { icon: ">", color: C.hi, iconColor: C.amber },
        result: { icon: "←", color: "rgba(185,236,248,0.9)", iconColor: "rgba(79,227,255,0.4)" }
    };

    function previewText(d) {
        if (d.type == "string") return d.text;
        if (d.type != "object" || !d.cls) return d.text;
        if (!d.preview || !d.preview.length) return d.cls;
        const inner = d.preview.map((p) => (d.cls.startsWith("Array") ? "" : p.key + ": ") +
            (p.type == "string" ? JSON.stringify(p.text.length > 40 ? p.text.slice(0, 40) + "…" : p.text) : p.text)).join(", ");
        const more = d.size > d.preview.length ? ", …" : "";
        return d.cls.startsWith("Array") ? d.cls + " [" + inner + more + "]" : d.cls + " {" + inner + more + "}";
    }

    function valueNode(key, d) {
        const t = (key !== null ? key + ": " : "") + (d.type == "string" && key !== null ? JSON.stringify(d.text) : previewText(d));
        const n = { label: t.split("\n")[0], color: d.type == "number" ? C.amber : d.type == "string" && key !== null ? C.green :
            d.type == "error" ? "#ff8a95" : d.type == "function" ? C.violet : undefined, _ref: d.ref };
        if (d.ref && d.type != "error") n.children = true;
        const lines = String(d.text || "").split("\n");
        if (lines.length > 1) n.children = lines.slice(1).filter((l) => l.trim()).map((l) => ({ label: "  " + l, color: C.dim }));
        return n;
    }

    function clock(t) {
        const d = new Date(t), p = HUD.pad;
        return p(d.getHours(), 2) + ":" + p(d.getMinutes(), 2) + ":" + p(d.getSeconds(), 2) + "." + p(d.getMilliseconds(), 3);
    }

    const counts = { log: 0, warn: 0, error: 0 };
    function addLog(l) {
        const lv = LEVELS[l.level] || LEVELS.log;
        const args = l.args || [];
        let node;
        if (args.length == 1 && args[0].ref && args[0].type != "error") {
            node = valueNode(null, args[0]);
        } else {
            const t = args.map((a) => previewText(a)).join(" ");
            node = { label: t.split("\n")[0] };
            const objects = args.filter((a) => a.ref && a.type == "object");
            const lines = t.split("\n").slice(1).filter((x) => x.trim());
            if (objects.length || lines.length) {
                node.children = lines.map((x) => ({ label: "  " + x, color: C.dim })).concat(objects.map((o, i) => valueNode("[" + i + "]", o)));
            }
        }
        node.icon = lv.icon;
        node.iconColor = lv.iconColor;
        node.color = node.color || lv.color;
        node.detail = clock(l.time || Date.now());
        node.detailColor = "rgba(79,227,255,0.3)";
        counts[l.level == "warn" ? "warn" : l.level == "error" ? "error" : "log"]++;
        Insp.log.push(node);
        if (Insp.log.length > 2000) Insp.log.splice(0, Insp.log.length - 2000);
        scheduleConsole();
    }

    let consoleTimer = null;
    function scheduleConsole() {
        if (consoleTimer) return;
        consoleTimer = setTimeout(() => {
            consoleTimer = null;
            const c = P.console.el;
            const atEnd = c.scrollPosition >= c.maxScroll - 4;
            c._items = Insp.log;
            c.refresh();
            if (atEnd) c.scrollPosition = c.maxScroll;
        }, 30);
    }

    const history = [];
    let hpos = 0;
    function run(code) {
        if (!code.trim()) return;
        history.push(code);
        hpos = history.length;
        addLog({ level: "input", time: Date.now(), args: [{ type: "string", text: code }] });
        agent("evalRepl", code).then((d) => {
            addLog({ level: d.type == "error" ? "error" : "result", time: Date.now(), args: [d] });
            setTimeout(refreshTree, 100);
        }).catch((e) => addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: String(e) }] }));
    }

    function setupRepl(repl, suggest) {
        suggest.onChoose = (item) => {
            const v = repl.value;
            const m = /[A-Za-z_$][\w$]*$/.exec(v);
            repl.value = (m ? v.slice(0, m.index) : v) + item.name;
            suggest.hide_();
        };
        let seq = 0;
        const update = () => {
            const m = /([A-Za-z_$][\w$.]*)$/.exec(repl.value);
            if (!m || !ready()) return suggest.hide_();
            const s = ++seq;
            agent("complete", m[1]).then((r) => {
                if (s !== seq) return;
                const items = r.items.filter((i) => i.name !== r.prefix);
                if (!items.length || (!r.prefix && !m[1].endsWith("."))) return suggest.hide_();
                const b = UI.bounds(repl);
                suggest.show_(items, r.prefix, b.left + 8, b.top);
            }).catch(() => suggest.hide_());
        };
        repl.on("input", update);
        repl.on("submit", (e) => {
            if (suggest.isShown()) return;
            run(e.value);
            repl.value = "";
            suggest.hide_();
        });
        const key = repl.onKeyDown;
        repl.onKeyDown = function(e) {
            if (suggest.isShown()) {
                if (e.keyCode == 38 || e.keyCode == 40) return suggest.move(e.keyCode == 38 ? -1 : 1);
                if (e.keyCode == 9 || e.keyCode == 13) return suggest.choose();
                if (e.keyCode == 27) return suggest.hide_();
            }
            if (e.keyCode == 38 && history.length) {
                hpos = Math.max(0, hpos - 1);
                repl.value = history[hpos];
                return;
            }
            if (e.keyCode == 40 && history.length) {
                hpos = Math.min(history.length, hpos + 1);
                repl.value = history[hpos] || "";
                return;
            }
            if (e.keyCode == 9) return update();
            return key.call(this, e);
        };
        Object.defineProperty(repl, "wantsTab", { get: () => true });
        Insp.update = update;
    }

    /* }}} */
    /* {{{ Stores : the history, scrubbed */

    function refreshStores() {
        if (!ready()) return;
        agent("stores").then((s) => {
            Insp.store = s;
            if (Insp.store.cursor === undefined || Insp.store.live !== false) Insp.storeCursor = s.history.length - 1;
        }).catch(() => {});
    }
    Insp.storeLive = true;

    function travel(index) {
        if (Insp.travelling || index === Insp.storeCursor) return;
        Insp.storeCursor = index;
        Insp.storeLive = index >= Insp.store.history.length - 1;
        Insp.travelling = true;
        agent("restore", Insp.store.history[index].index).then(() => {
            Insp.travelling = false;
            return agent("stateAt", Insp.store.history[index].index);
        }).then((st) => { Insp.storeState = st; }).catch(() => { Insp.travelling = false; });
    }

    /* }}} */
    /* {{{ Panels : drawing */

    const STREAM_WINDOW = 4000, STREAM_DELAY = 140;

    function frameWork(f) {
        if (f.native) return STEPS.reduce((s, st) => s + (st.key == "paint" ? 0 : f[st.key] || 0), 0);
        return (f.js || 0) + (f.paint || 0);
    }

    /* The frames of the last second */
    function stats() {
        const now = targetNow(), list = [];
        for (let i = Insp.frames.length - 1; i >= 0; i--) {
            const f = Insp.frames[i];
            if (f.t < now - STREAM_DELAY - 1000) break;
            if (f.t <= now - STREAM_DELAY) list.push(f);
        }
        const n = list.length;
        const avg = (fn) => n ? list.reduce((s, f) => s + fn(f), 0) / n : 0;
        const W = Insp.layers ? Insp.layers.width * Insp.layers.height : 1;
        const drawnList = list.filter((f) => f.drawn);
        return {
            fps: n, work: avg(frameWork), js: avg((f) => f.js || 0), paint: avg((f) => f.paint || 0),
            dt: avg((f) => f.dt || 0), drawn: n ? drawnList.length / n : 0, partial: n ? list.filter((f) => f.partial).length / n : 0,
            damage: drawnList.length ? drawnList.reduce((s, f) => s + (f.pixels || 0), 0) / drawnList.length / W : 0,
            repaints: avg((f) => f.repaints || 0), max: list.reduce((m, f) => Math.max(m, frameWork(f)), 0)
        };
    }

    function drawTop(p, now) {
        const ctx = p.ctx, w = p.w, h = p.h;
        HUD.frame(p, null, now);
        /* The name, glowing */
        ctx.shadowColor = C.cyan;
        ctx.shadowBlur = 12;
        text(ctx, "NIDIUM", 22, h / 2, 22, C.hi);
        ctx.shadowBlur = 0;
        ctx.shadowColor = "rgba(0,0,0,0)";
        text(ctx, "// INSPECTOR", 112, h / 2 + 1, 13, C.cyan);
        /* The link */
        let x = 240;
        const live = Insp.link == "LIVE", col = live ? C.green : Insp.link == "LOST" || Insp.link == "AGENT FAILED" ? C.red : C.amber;
        const pulse = 0.5 + 0.5 * Math.sin(now / 180);
        ctx.fillStyle = hexA(col, live ? 0.25 + 0.5 * pulse : 0.9 * pulse);
        ctx.beginPath();
        ctx.arc(x + 6, h / 2, 5 + (live ? pulse * 2 : 0), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(x + 6, h / 2, 3, 0, Math.PI * 2);
        ctx.fill();
        text(ctx, "LINK " + (Insp.link || "IDLE"), x + 18, h / 2 - 7, 11, col);
        text(ctx, Insp.url.replace(/^ws:\/\//, "").replace(/\/.*$/, ""), x + 18, h / 2 + 8, 10, C.dim);
        P.top.linkRect = { x: x - 4, y: 6, w: 200, h: h - 12, fn: () => chooseTarget() };
        if (P.top.hot === "link") {
            ctx.strokeStyle = C.line;
            ctx.strokeRect(x - 3.5, 6.5, 199, h - 13);
        }
        x += 210;
        const info = Insp.info;
        text(ctx, "TARGET", x, h / 2 - 7, 10, C.dim);
        text(ctx, info ? (info.title || "application").toUpperCase().slice(0, 30) + "  " + info.width + "×" + info.height : "--", x, h / 2 + 8, 12, C.text);
        x += 300;
        /* The frames per second, large */
        const s = Insp.stats || {};
        text(ctx, "FPS", x, h / 2 - 7, 10, C.dim);
        ctx.shadowColor = C.amber;
        ctx.shadowBlur = 10;
        text(ctx, HUD.pad(s.fps || 0, 3), x + 30, h / 2 + 1, 24, C.amber);
        ctx.shadowBlur = 0;
        ctx.shadowColor = "rgba(0,0,0,0)";
        x += 100;
        text(ctx, "WORK/FRAME", x, h / 2 - 7, 10, C.dim);
        text(ctx, (s.work || 0).toFixed(2) + " ms", x, h / 2 + 8, 13, C.text);
        x += 100;
        text(ctx, "UPLINK", x, h / 2 - 7, 10, C.dim);
        text(ctx, Insp.linkSince && live ? clockSpan(Date.now() - Insp.linkSince) : "--:--:--", x, h / 2 + 8, 13, C.text);
        /* The modes */
        let bx = w - 16;
        P.top.buttons = [];
        const add = (label, on, fn, color) => {
            const bw = HUD.textWidth(ctx, label, 11) + 18;
            bx -= bw + 6;
            P.top.buttons.push(Object.assign(HUD.button(ctx, bx, h / 2 - 10, label, on, color), { fn }));
        };
        /* The controls of the window (the bar is the title bar of the window) */
        const ctl = [["close", () => window.quit()], ["maximize", () => window.maximized ? window.restore() : window.maximize()], ["minimize", () => window.minimize()]];
        for (const [name, fn] of ctl) {
            bx -= 30;
            const r = { x: bx, y: h / 2 - 11, w: 26, h: 22, fn };
            const hot = P.top.hot === name;
            ctx.strokeStyle = hot ? (name == "close" ? C.red : C.hi) : C.line;
            ctx.lineWidth = 1;
            ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
            ctx.strokeStyle = hot && name == "close" ? C.red : C.text;
            ctx.beginPath();
            const mx = r.x + 13, my = r.y + 11;
            if (name == "close") { ctx.moveTo(mx - 4, my - 4); ctx.lineTo(mx + 4, my + 4); ctx.moveTo(mx + 4, my - 4); ctx.lineTo(mx - 4, my + 4); }
            else if (name == "maximize") ctx.rect(mx - 4.5, my - 4.5, 9, 9);
            else { ctx.moveTo(mx - 5, my + 3.5); ctx.lineTo(mx + 5, my + 3.5); }
            ctx.stroke();
            r.name = name;
            P.top.buttons.push(r);
        }
        bx -= 10;
        P.top.buttons.push(Object.assign({ name: "link" }, P.top.linkRect));
        add("MENU  CTRL+K", false, () => openRadial(window.innerWidth / 2, window.innerHeight / 2));
        add("PICK", Insp.pick, () => setPick(!Insp.pick), C.green);
        add("HEAT", Insp.heat, () => setHeat(!Insp.heat), C.red);
        add(Insp.recording ? "REC" : "PAUSED", Insp.recording, () => setRecording(!Insp.recording), C.amber);
        /* The rest of the bar drags the window */
        if (window.setTitleBarArea) {
            const rects = P.top.buttons.map((b) => ({ left: P.top.x + b.x, top: P.top.y + b.y, width: b.w, height: b.h }));
            const key = JSON.stringify(rects);
            if (key != P.top.areaKey) {
                P.top.areaKey = key;
                window.setTitleBarArea(P.top.y + P.top.h, rects);
            }
        }
    }

    function clockSpan(ms) {
        const s = Math.floor(ms / 1000);
        return HUD.pad(s / 3600, 2) + ":" + HUD.pad((s / 60) % 60, 2) + ":" + HUD.pad(s % 60, 2);
    }

    /*
        Pausing the stream also keeps what JS ran in its 4 seconds (the agent
        only keeps 6 seconds of it) : the x-ray of any frame shown stays possible.
    */
    function setPaused(on) {
        if (on && !Insp.paused) {
            Insp.paused = true;
            Insp.pausedAt = targetNow() - STREAM_DELAY;
            const a = Insp.pausedAt - STREAM_WINDOW - 100;
            Insp.spanCache = agent("spans", a, Insp.pausedAt + STREAM_DELAY).catch(() => null);
        } else if (!on) {
            Insp.paused = false;
            Insp.spanCache = null;
            if (P.holo.xray.open) P.holo.xray.frame = null;
        }
    }

    function spansBetween(a, b) {
        if (Insp.spanCache) {
            return Insp.spanCache.then((list) => list ? list.filter((s) => s[3] + s[4] >= a && s[3] <= b) : agent("spans", a, b));
        }
        return agent("spans", a, b);
    }

    function frameAtCursor() {
        const p = P.stream, cx = p.cursor, geom = p.geom;
        if (cx === undefined || !geom || cx < geom.gx || cx > geom.gx + geom.gw) return null;
        const t = geom.t0 + (cx - geom.gx) / geom.gw * STREAM_WINDOW;
        let best = null;
        for (let i = Insp.frames.length - 1; i >= 0; i--) {
            const f = Insp.frames[i];
            if (f.t < t - 40) break;
            if (f.t >= t && f.t <= geom.t0 + STREAM_WINDOW && (!best || f.t < best.t)) best = f;
        }
        return best;
    }

    function openXRay(f) {
        setPaused(true);
        const i = Insp.frames.indexOf(f);
        P.holo.xray.show(f, i > 0 ? Insp.frames[i - 1] : null, spansBetween);
    }

    /* The stream of the frames : the time of each step, a bar per frame */
    function drawStream(p, now) {
        const ctx = p.ctx, w = p.w, h = p.h;
        HUD.frame(p, null, now);
        const gx = 56, gy = 40, gw = w - gx - 150, gh = h - gy - 44;
        const tNow = Insp.paused ? Insp.pausedAt : targetNow() - STREAM_DELAY;
        const t0 = tNow - STREAM_WINDOW;
        const frames = [];
        for (let i = Insp.frames.length - 1; i >= 0; i--) {
            const f = Insp.frames[i];
            if (f.t < t0 - 50) break;
            if (f.t <= tNow) frames.push(f);
        }
        const peak = frames.reduce((m, f) => Math.max(m, frameWork(f)), 0);
        /* The scale follows the frames : from half a millisecond to four frames at 60 Hz */
        const SCALES = [0.5, 1, 2, 4.17, 8.33, 16.67, 33.3, 66.7];
        const max = SCALES.find((v) => v >= peak * 1.15) || 66.7;
        const X = (t) => gx + (t - t0) / STREAM_WINDOW * gw, Y = (ms) => gy + gh - clamp(ms / max, 0, 1) * gh;
        p.geom = { gx, gw, t0 };
        /* The frame in the x-ray */
        const xf = P.holo.xray.open && P.holo.xray.frame;
        if (xf && xf.t >= t0 && xf.t <= tNow) {
            const x0 = X(xf.t);
            ctx.fillStyle = hexA(C.amber, 0.16);
            ctx.fillRect(x0 - 3, gy, 7, gh);
            ctx.fillStyle = C.amber;
            ctx.fillRect(x0 - 3, gy - 4, 7, 3);
            ctx.fillRect(x0, gy, 1, gh);
        }
        const HZ = { 4.17: "240 HZ", 8.33: "120 HZ", 16.67: "60 HZ", 33.3: "30 HZ" };
        for (const ms of [max / 4, max / 2, max * 3 / 4, max]) {
            ctx.fillStyle = "rgba(79,227,255,0.10)";
            for (let x = gx; x < gx + gw; x += 6) ctx.fillRect(x, Math.round(Y(ms)), 3, 1);
            text(ctx, (ms < 1 ? ms.toFixed(2) : ms.toFixed(1)) + " ms", gx - 6, Y(ms), 9, C.dim, "right");
        }
        if (HZ[max]) text(ctx, "BUDGET " + HZ[max], gx + gw - 4, gy + 8, 9, C.amber, "right");
        text(ctx, "PEAK " + peak.toFixed(3) + " ms", gx + 6, gy + 8, 9, C.text);
        text(ctx, "0", gx - 6, gy + gh, 9, C.dim, "right");
        ctx.fillStyle = C.dimLine;
        ctx.fillRect(gx, gy + gh, gw, 1);
        /*
            The bars : the steps stacked (what JS can measure when nidium gives
            no record). The frames are gathered in columns of 2 pixels (the
            slowest of each is drawn), the lanes in runs of the same state :
            a few hundred calls instead of thousands.
        */
        const steps = Insp.native ? STEPS : STEPS.filter((s) => s.key == "js" || s.key == "paint");
        const COL = 2, cols = new Map();
        for (const f of frames) {
            const c = Math.floor((X(f.t) - gx) / COL);
            const prev = cols.get(c);
            if (!prev || frameWork(f) > frameWork(prev.f)) cols.set(c, { f, drawn: f.drawn || (prev && prev.drawn), partial: f.partial || (prev && prev.partial), pixels: Math.max(f.pixels || 0, prev ? prev.pixels : 0), repaints: (f.repaints || 0) + (prev ? prev.repaints : 0) });
            else {
                prev.drawn = prev.drawn || f.drawn;
                prev.pixels = Math.max(prev.pixels, f.pixels || 0);
                prev.repaints += f.repaints || 0;
            }
        }
        const W = Insp.layers ? Insp.layers.width * Insp.layers.height : 1;
        for (const st of steps) {
            ctx.fillStyle = st.color;
            for (const [c, col] of cols) {
                let y = gy + gh;
                for (const s2 of steps) {
                    const hh = (col.f[s2.key] || 0) / max * gh;
                    if (s2 === st) {
                        if (hh >= 0.4) ctx.fillRect(gx + c * COL, Math.max(gy, y - hh), COL - 0.5, Math.max(1, hh));
                        break;
                    }
                    y -= hh;
                }
            }
        }
        /* The lanes, in runs : drawn / partial / skipped, the damage, the repaints */
        const order = Array.from(cols.keys()).sort((p, q) => p - q);
        let run = null;
        const flush = () => {
            if (!run) return;
            ctx.fillStyle = run.state == 2 ? C.cyan : run.state == 1 ? "rgba(79,227,255,0.55)" : "rgba(79,227,255,0.12)";
            ctx.fillRect(gx + run.from * COL, gy + gh + 4, (run.to - run.from + 1) * COL - 0.5, 3);
            run = null;
        };
        for (const c of order) {
            const col = cols.get(c), state = col.drawn ? (col.partial ? 1 : 2) : 0;
            if (run && run.state === state && run.to === c - 1) run.to = c;
            else {
                flush();
                run = { state, from: c, to: c };
            }
        }
        flush();
        /* The damage and the repaints, also in runs of the same height */
        const lane = (color, y0, value) => {
            ctx.fillStyle = color;
            let r = null;
            const out = () => r && r.h > 0 && ctx.fillRect(gx + r.from * COL, y0 - r.h, (r.to - r.from + 1) * COL - 0.5, r.h);
            for (const c of order) {
                const h = Math.round(value(cols.get(c)));
                if (r && r.h === h && r.to === c - 1) r.to = c;
                else {
                    out();
                    r = { h, from: c, to: c };
                }
            }
            out();
        };
        lane("rgba(255,106,213,0.45)", gy + gh + 24, (col) => clamp(col.pixels / W, 0, 1) * 14);
        lane(C.amber, gy + gh + 38, (col) => Math.min(10, col.repaints));
        text(ctx, "DRAWN", gx - 6, gy + gh + 6, 8, C.dim, "right");
        text(ctx, "DAMAGE", gx - 6, gy + gh + 18, 8, C.dim, "right");
        text(ctx, "REPAINT", gx - 6, gy + gh + 32, 8, C.dim, "right");
        /* The cursor */
        if (P.stream.cursor !== undefined && P.stream.cursor >= gx && P.stream.cursor <= gx + gw) {
            const cx = P.stream.cursor, t = t0 + (cx - gx) / gw * STREAM_WINDOW;
            let best = null;
            for (const f of frames) if (f.t >= t && (!best || f.t < best.t)) best = f;
            ctx.fillStyle = hexA(C.hi, 0.6);
            ctx.fillRect(cx, gy, 1, gh);
            if (best) {
                const lines = [["FRAME", (best.frame !== undefined ? "#" + best.frame : "") + "  " + (best.dt || 0).toFixed(2) + " ms apart"]];
                for (const st of steps) lines.push([st.label, (best[st.key] || 0).toFixed(3) + " ms"]);
                lines.push(["DRAWN", best.drawn ? (best.partial ? "partial" : "yes") : "skipped"], ["DAMAGE", Math.round(best.pixels || 0) + " px"], ["REPAINTS", String(best.repaints || 0)]);
                const bx = cx + 160 > gx + gw ? cx - 168 : cx + 8, by = gy + 4;
                ctx.fillStyle = "rgba(2,12,18,0.94)";
                ctx.fillRect(bx, by, 160, lines.length * 13 + 8);
                ctx.strokeStyle = C.line;
                ctx.strokeRect(bx + 0.5, by + 0.5, 159, lines.length * 13 + 7);
                lines.forEach(([k, v], i) => {
                    text(ctx, k, bx + 6, by + 10 + i * 13, 9, C.dim);
                    text(ctx, v, bx + 154, by + 10 + i * 13, 10, C.text, "right");
                });
            }
        }
        /* The legend : the average of each step over the last second */
        const s = Insp.stats || {};
        let ly = gy + 4;
        for (const st of STEPS) {
            const has = Insp.native || st.key == "js" || st.key == "paint";
            ctx.fillStyle = has ? st.color : "rgba(79,227,255,0.15)";
            ctx.fillRect(w - 136, ly - 4, 8, 8);
            text(ctx, st.label, w - 122, ly, 10, has ? C.text : C.dim);
            const v = Insp.native ? avgKey(st.key) : st.key == "js" ? s.js : st.key == "paint" ? s.paint : null;
            text(ctx, v === null || v === undefined ? "n/a" : v.toFixed(2), w - 20, ly, 10, has ? st.color : C.dim, "right");
            ly += 15;
        }
        if (!Insp.native) text(ctx, "native steps: needs", w - 136, ly + 6, 9, C.dim), text(ctx, "getFrameRecords()", w - 136, ly + 18, 9, C.dim);
        if (Insp.paused) text(ctx, P.holo.xray.open ? "PAUSED  CLICK A FRAME : ITS X-RAY  ELSEWHERE : RESUME" : "PAUSED  CLICK TO RESUME", gx + gw / 2, gy + 10, 11, C.amber, "center");
        else text(ctx, "CLICK A FRAME : X-RAY", gx + gw, gy - 8, 9, C.dim, "right");
    }

    function avgKey(key) {
        const now = targetNow() - STREAM_DELAY;
        let s = 0, n = 0;
        for (let i = Insp.frames.length - 1; i >= 0 && Insp.frames[i].t > now - 1000; i--) {
            s += Insp.frames[i][key] || 0;
            n++;
        }
        return n ? s / n : 0;
    }

    /* The telemetry : rings and lines */
    function drawTelemetry(p, now) {
        const ctx = p.ctx, w = p.w, h = p.h;
        HUD.frame(p, null, now);
        const s = Insp.stats || {};
        const rr = 30, y = 82, step = (w - 20) / 4;
        HUD.ring(ctx, 10 + step * 0.5, y, rr, (s.fps || 0) / 165, String(s.fps || 0), "FPS", C.amber, "frames/s");
        HUD.ring(ctx, 10 + step * 1.5, y, rr, (s.work || 0) / 8.33, (s.work || 0).toFixed(1), "WORK MS", s.work > 8.33 ? C.red : C.cyan, "of 8.3");
        HUD.ring(ctx, 10 + step * 2.5, y, rr, s.drawn || 0, Math.round((s.drawn || 0) * 100) + "%", "DRAWN", C.green, "of frames");
        HUD.ring(ctx, 10 + step * 3.5, y, rr, s.damage || 0, Math.round((s.damage || 0) * 100) + "%", "DAMAGE", C.pink, "of window");
        /* The lines : the last 240 frames */
        const frames = Insp.frames.slice(-240);
        const mem = Insp.native ? frames.map((f) => (f.heap || 0) / 1048576) : Insp.memory.map((m) => m.m ? (m.m.heapUsed || m.m.rss || 0) / 1048576 : 0);
        const rows = [
            ["JS", frames.map((f) => f.js || 0), 4, C.amber, (v) => v.toFixed(2) + " ms"],
            ["PAINT()", frames.map((f) => f.paint || 0), 4, "#ffd86b", (v) => v.toFixed(2) + " ms"],
            ["REPAINTS", frames.map((f) => f.repaints || 0), 20, C.violet, (v) => String(Math.round(v))],
            ["DAMAGE", frames.map((f) => f.pixels || 0), (Insp.layers ? Insp.layers.width * Insp.layers.height : 1), C.pink, (v) => Math.round(v / 1000) + " kpx"],
            ["INTERVAL", frames.map((f) => f.dt || 0), 20, C.cyan, (v) => v.toFixed(2) + " ms"],
            ["CHANGED", frames.map((f) => f.changed || 0), Math.max(4, ...frames.map((f) => f.composed || 0)), C.hi, (v) => Insp.native ? Math.round(v) + " cv" : "n/a"],
            ["GC", frames.map((f) => f.gcMs || 0), 4, C.red, (v) => Insp.native ? v.toFixed(2) + " ms" : "n/a"],
            ["HEAP", mem, Math.max(1, ...mem) * 1.2, C.green, (v) => mem.length && mem[mem.length - 1] ? v.toFixed(1) + " MB" : "n/a"]
        ];
        const top = 140, rh = Math.min(26, (h - top - 10) / rows.length);
        rows.forEach(([label, values, max, color, fmt], i) => {
            const ry = top + i * rh;
            text(ctx, label, 14, ry + rh / 2, 10, C.dim);
            const last = values.length ? values[values.length - 1] : 0;
            text(ctx, fmt(last), w - 14, ry + rh / 2, 10, color, "right");
            ctx.fillStyle = "rgba(79,227,255,0.04)";
            ctx.fillRect(80, ry + 3, w - 170, rh - 6);
            HUD.spark(ctx, 80, ry + 3, w - 170, rh - 6, values, Math.max(max, 1e-6), color, hexA(color, 0.25));
        });
    }

    /* The events : a waterfall of the last 10 seconds */
    const KINDS = { input: C.green, emit: C.cyan, net: C.violet, store: C.amber, log: C.dim };
    function drawEvents(p, now) {
        const ctx = p.ctx, w = p.w, h = p.h;
        HUD.frame(p, null, now);
        const tNow = targetNow(), span = 10000;
        const tx = 120, tw = w - tx - 14;
        const X = (t) => tx + (t - (tNow - span)) / span * tw;
        /* The density strip */
        ctx.fillStyle = "rgba(79,227,255,0.04)";
        ctx.fillRect(tx, 36, tw, 16);
        for (let s = 0; s <= 10; s++) {
            const x = X(tNow - span + s * 1000 - (tNow % 1000));
            if (x < tx) continue;
            ctx.fillStyle = "rgba(79,227,255,0.15)";
            ctx.fillRect(x, 36, 1, 16);
        }
        for (const e of Insp.events) {
            if (e.t < tNow - span) continue;
            ctx.fillStyle = KINDS[e.kind] || C.cyan;
            ctx.fillRect(X(e.t), 38, 1.5, 12);
        }
        text(ctx, "-10 s", tx, 60, 9, C.dim);
        text(ctx, "NOW", tx + tw, 60, 9, C.dim, "right");
        /* The rows, the newest on top */
        const rh = 17, rows = Math.floor((h - 76) / rh);
        const list = [];
        for (let i = Insp.events.length - 1; i >= 0 && list.length < rows; i--) {
            const e = Insp.events[i];
            if (e.kind == "net" && e.dur < 0 && Insp.events.some((x) => x.end && x.t === e.t)) continue;
            list.push(e);
        }
        list.forEach((e, i) => {
            const y = 76 + i * rh, col = KINDS[e.kind] || C.cyan;
            const age = (tNow - e.t) / 1000;
            const a = clamp(1 - age / 30, 0.35, 1);
            ctx.fillStyle = hexA(col, 0.9 * a);
            ctx.fillRect(12, y - 4, 4, 8);
            text(ctx, e.name.slice(0, 13).toUpperCase(), 22, y, 10, hexA(col, a));
            /* On the time line : a tick, or a bar for what lasts (a request) */
            const x = X(e.t);
            if (x >= tx) {
                ctx.fillStyle = hexA(col, 0.25);
                ctx.fillRect(tx, y, Math.max(0, x - tx), 1);
                if (e.dur > 0) {
                    ctx.fillStyle = hexA(col, 0.8);
                    ctx.fillRect(x, y - 4, Math.max(2, e.dur / span * tw), 8);
                } else if (e.dur < 0) {
                    ctx.fillStyle = hexA(col, 0.5 + 0.5 * Math.sin(now / 120));
                    ctx.fillRect(x, y - 4, Math.max(2, X(tNow) - x), 8);
                } else {
                    ctx.fillStyle = col;
                    ctx.fillRect(x - 1, y - 5, 2, 10);
                }
            }
            text(ctx, e.detail.slice(0, 48), Math.min(Math.max(tx + 4, x + 6), tx + tw - 4), y, 9, hexA(C.text, 0.75 * a), x > tx + tw * 0.6 ? "right" : "left");
        });
        if (!list.length) text(ctx, "NO EVENT YET : CLICK, TYPE, EMIT, FETCH...", w / 2, h / 2, 11, C.dim, "center");
    }

    /* The stores : the time line of the mutations, the playhead travels */
    function drawStore(p, now) {
        const ctx = p.ctx, w = p.w, h = p.h;
        HUD.frame(p, Insp.storeLive ? null : C.amber, now);
        const hist = Insp.store.history || [];
        const tx = 16, tw = w - 32, ty = 64;
        P.store.track = { x: tx, y: ty - 14, w: tw, h: 28 };
        P.store.buttons = [];
        if (!hist.length) {
            text(ctx, "NO STORE IN THIS APPLICATION", w / 2, h / 2, 11, C.dim, "center");
            return;
        }
        const n = hist.length, X = (i) => tx + (n == 1 ? tw : i / (n - 1) * tw);
        ctx.fillStyle = "rgba(79,227,255,0.08)";
        ctx.fillRect(tx, ty - 1, tw, 2);
        const colors = new Map();
        const palette = [C.cyan, C.amber, C.green, C.violet, C.pink];
        for (let i = 0; i < n; i++) {
            const e = hist[i];
            if (!colors.has(e.storeId)) colors.set(e.storeId, palette[colors.size % palette.length]);
            const col = e.kind == "action" ? C.hi : colors.get(e.storeId);
            const x = X(i), big = e.kind == "action";
            ctx.fillStyle = hexA(col, i <= Insp.storeCursor ? 0.95 : 0.3);
            ctx.fillRect(x - (big ? 1.5 : 0.5), ty - (big ? 10 : 6), big ? 3 : 1, big ? 20 : 12);
        }
        const cur = clamp(Insp.storeCursor === undefined ? n - 1 : Insp.storeCursor, 0, n - 1);
        const cx = X(cur);
        ctx.fillStyle = hexA(Insp.storeLive ? C.cyan : C.amber, 0.18);
        ctx.fillRect(tx, ty - 12, cx - tx, 24);
        ctx.fillStyle = Insp.storeLive ? C.cyan : C.amber;
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 10;
        ctx.fillRect(cx - 1, ty - 16, 2, 32);
        ctx.beginPath();
        ctx.moveTo(cx - 6, ty - 20);
        ctx.lineTo(cx + 6, ty - 20);
        ctx.lineTo(cx, ty - 13);
        ctx.closePath();
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.shadowColor = "rgba(0,0,0,0)";
        const e = hist[cur];
        text(ctx, "#" + e.index + "  " + (e.kind || "").toUpperCase() + "  " + (e.storeId || "") + (e.name ? "." + e.name : ""), 16, ty + 28, 11, Insp.storeLive ? C.text : C.amber);
        text(ctx, (e.summary || "").slice(0, Math.floor((w - 32) / 6.2)), 16, ty + 44, 10, C.dim);
        /* The state at the playhead */
        const st = Insp.storeLive ? Object.fromEntries((Insp.store.stores || []).map((s) => [s.id, s.state])) : Insp.storeState;
        let y = ty + 64;
        if (st) {
            for (const id of Object.keys(st)) {
                const line = id + " " + JSON.stringify(st[id]);
                text(ctx, line.slice(0, Math.floor((w - 32) / 6.2)), 16, y, 10, colors.get(id) || C.text);
                y += 15;
                if (y > h - 14) break;
            }
        }
        const live = HUD.button(ctx, w - 70, 34, Insp.storeLive ? "LIVE" : "GO LIVE", Insp.storeLive, C.green);
        P.store.buttons.push(Object.assign(live, { fn: () => travel(n - 1) }));
        text(ctx, cur + 1 + " / " + n, w - 80, 44, 10, C.dim, "right");
    }

    function drawTreeFrame(p, now) {
        HUD.frame(p, null, now);
    }

    function drawNodeFrame(p, now) {
        HUD.frame(p, Insp.selected ? null : null, now);
        const n = Insp.node;
        if (!n || !Insp.selected) {
            text(p.ctx, "SELECT AN ELEMENT : TREE, HOLOGRAM OR PICK", p.w / 2, 60, 11, C.dim, "center");
            return;
        }
        text(p.ctx, label({ tag: n.tag, name: n.attrs.id || "", cls: n.attrs.class || "", text: n.text }).slice(0, 34), 16, 44, 12, C.amber);
        text(p.ctx, Math.round(n.w) + "×" + Math.round(n.h) + " @ " + Math.round(n.x) + "," + Math.round(n.y), p.w - 16, 44, 10, C.dim, "right");
    }

    function drawConsoleFrame(p, now) {
        HUD.frame(p, null, now);
        text(p.ctx, ">", 18, p.h - 24, 14, C.amber);
    }

    /* }}} */
    /* {{{ Modes, radial menu */

    function setHeat(on) {
        Insp.heat = on;
        agent("setHeat", on).catch(() => {});
    }

    function setPick(on) {
        Insp.pick = on;
        agent("setPick", on).catch(() => {});
    }

    function setRecording(on) {
        Insp.recording = on;
        agent("record", on).catch(() => {});
    }

    let radial = null;
    function openRadial(x, y) {
        UI.blur && UI.blur();
        const holo = P.holo.holo;
        radial.open(x, y, [
            { label: "PICK", hint: "PICK AN ELEMENT\nIN THE APP", color: C.green, on: Insp.pick, run: () => setPick(!Insp.pick) },
            { label: "HEAT", hint: "HEAT MAP\nON THE APP", color: C.red, on: Insp.heat, run: () => setHeat(!Insp.heat) },
            { label: Insp.recording ? "PAUSE" : "RECORD", hint: "FRAME\nRECORDING", color: C.amber, on: Insp.recording, run: () => setRecording(!Insp.recording) },
            { label: "SPIN", hint: "TURN THE\nHOLOGRAM", on: holo.spin, run: () => { holo.spin = !holo.spin; } },
            { label: "Z-ORDER", hint: holo.mode == "depth" ? "PLANES BY\nCOMPOSITION" : "PLANES BY\nTREE DEPTH", color: C.violet, on: holo.mode != "depth", run: () => { holo.mode = holo.mode == "depth" ? "order" : "depth"; } },
            { label: "FIND", hint: "FIND AN ELEMENT\nCTRL+P", run: () => findElement() },
            { label: "CLEAR", hint: "CLEAR THE\nCONSOLE", run: () => { Insp.log = []; scheduleConsole(); } },
            { label: "TARGETS", hint: "FIND THE APPS\nTO INSPECT", color: C.pink, run: () => chooseTarget() }
        ]);
    }
    Insp.openRadial = openRadial;

    /*
        The applications that can be inspected : the ports that answer /json/list
        on this machine (9222 to 9240, and the one used now)
    */
    function discover() {
        const ports = new Set();
        for (let p = 9222; p <= 9240; p++) ports.add(p);
        const cur = /:(\d+)/.exec(Insp.url);
        if (cur) ports.add(Number(cur[1]));
        const one = (port) => new Promise((resolve) => {
            let h;
            const timer = setTimeout(() => resolve([]), 1500);
            const done = (v) => { clearTimeout(timer); resolve(v); };
            try { h = new HTTP("http://127.0.0.1:" + port + "/json/list"); } catch (e) { return done([]); }
            h.on("error", () => done([]));
            h.on("response", (ev) => {
                let list = ev && ev.data;
                if (typeof list == "string") { try { list = JSON.parse(list); } catch (e) { list = []; } }
                done(Array.isArray(list) ? list.filter((t) => t.webSocketDebuggerUrl).map((t) => ({ port, title: t.title || t.description || "application", url: t.url || "" })) : []);
            });
            h.request({ method: "GET" });
        });
        return Promise.all(Array.from(ports).map(one)).then((r) => r.flat());
    }

    function chooseTarget() {
        Insp.link = Insp.link == "LIVE" ? "LIVE" : "SCANNING";
        discover().then((targets) => {
            const items = targets.map((t) => ({
                label: t.title + "   127.0.0.1:" + t.port, group: "Applications with remote debugging",
                keywords: t.url, onSelect: () => connect("ws://127.0.0.1:" + t.port + "/")
            }));
            items.push({ label: "Connect again to " + Insp.url.replace(/^ws:\/\//, ""), group: "Actions", onSelect: () => connect(Insp.url) });
            UI.command(items, { placeholder: targets.length + " application(s) found : choose one...", emptyText: "Nothing listens on 9222-9240" });
        });
    }
    Insp.discover = discover;

    function findElement() {
        const items = [];
        for (const [id, n] of byId) {
            items.push({ label: n.label + "   " + n.detail, group: "Elements", value: id, onSelect: () => {
                selectElement(id);
                highlight(id);
            } });
        }
        UI.command(items, { placeholder: "Find an element..." });
    }

    /* }}} */
    /* {{{ Building the window */

    /*
        The panel in the middle shows one view at a time : the hologram, the
        sound, the GPU, the memory or the profiler (tabs in its title, Ctrl+1
        to 5). The
        x-ray of a frame takes it while open.
    */
    const VIEWS = [
        { key: "holo", label: "HOLOGRAM", title: "HOLOGRAM // CANVAS STACK", tag: () => Insp.layers ? Insp.layers.layers.length + " CANVASES" : "" },
        { key: "sound", label: "SOUND", title: "SOUND // ENGINE", tag: () => "require(\"Sound\")" },
        { key: "gpu", label: "GPU", title: "GPU // WEBGL", tag: () => P.holo && P.holo.gpu ? P.holo.gpu.ctxs.size + " WEBGL CANVASES" : "" },
        { key: "memory", label: "MEMORY", title: "MEMORY // HEAP AND SURFACES", tag: () => {
            const m = P.holo && P.holo.memory && P.holo.memory.info;
            return m ? m.canvases.length + " CANVASES" : "";
        } },
        { key: "profile", label: "PROFILER", title: "PROFILER // MAIN THREAD", tag: () => {
            const pv = P.holo && P.holo.profile;
            return !pv ? "" : pv.running ? "SAMPLING  " + pv.nodes.size + " NODES" : pv.enabled ? "" : "STOPPED";
        } }
    ];
    Insp.view = "holo";

    function setView(key) {
        if (!VIEWS.find((v) => v.key == key)) return;
        if (P.holo.xray.open) P.holo.xray.close();
        if (key != "gpu" && ready()) P.holo.gpu.leave(agent);
        Insp.view = key;
    }

    function drawCenter(p, now) {
        const view = VIEWS.find((v) => v.key == Insp.view);
        if (p.xray.open) {
            p.title = "FRAME X-RAY // WHAT RAN";
            p.tag = "";
            p.xray.draw(now);
            return;
        }
        p.title = view.title;
        p.tag = view.tag;
        if (view.key == "holo") p.holo.draw(now);
        else {
            HUD.frame(p, null, now);
            if (view.key == "sound") p.sound.draw(now, targetNow());
            else if (view.key == "gpu") p.gpu.draw(now, targetNow(), Insp.frames);
            else if (view.key == "memory") p.memory.draw(now, targetNow(), Insp.frames);
            else if (view.key == "profile") p.profile.draw(now, targetNow(), Insp.frames);
        }
        /* The tabs, after the title */
        const ctx = p.ctx;
        let x = 20 + HUD.textWidth(ctx, view.title, 12) + 22;
        p.tabs = [];
        for (const v of VIEWS) {
            const w = HUD.textWidth(ctx, v.label, 9) + 14, on = v.key == Insp.view;
            ctx.fillStyle = on ? hexA(C.cyan, 0.2) : "rgba(79,227,255,0.04)";
            ctx.fillRect(x, 7, w, 16);
            ctx.strokeStyle = on ? C.cyan : C.dimLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, 7.5, w - 1, 15);
            text(ctx, v.label, x + w / 2, 18, 9, on ? C.hi : C.dim, "center");
            p.tabs.push({ x, y: 7, w, h: 16, key: v.key });
            x += w + 4;
        }
    }

    function mouseCenter(type, x, y, e) {
        const p = P.holo;
        if (!p.xray.open && type == "down") {
            const tab = (p.tabs || []).find((t) => HUD.inRect(t, x, y));
            if (tab) { setView(tab.key); return true; }
        }
        if (p.xray.open) return p.xray.mouse(type, x, y, e);
        if (Insp.view == "holo") return p.holo.mouse(type, x, y, e);
        if (Insp.view == "sound") return p.sound.mouse(type, x, y, e);
        if (Insp.view == "gpu") return p.gpu.mouse(type, x, y, e);
        if (Insp.view == "memory") return p.memory.mouse(type, x, y, e);
        if (Insp.view == "profile") return p.profile.mouse(type, x, y, e);
        return true;
    }

    function build() {
        root = document.canvas;
        root.style.backgroundColor = C.bg;
        P.bg = HUD.panel(root, null, null, (p, now) => HUD.background(p, P.streams, now));
        P.top = HUD.panel(root, null, null, drawTop);
        P.tree = HUD.panel(root, "ELEMENT TREE", () => byId.size + " NODES", drawTreeFrame);
        P.node = HUD.panel(root, "NODE // NSS LIVE", "EDIT: CLICK A VALUE", drawNodeFrame);
        P.holo = HUD.panel(root, "HOLOGRAM // CANVAS STACK", () => Insp.layers ? Insp.layers.layers.length + " CANVASES" : "", null);
        P.holo.holo = new Holo(P.holo);
        P.holo.xray = new XRay(P.holo);
        P.holo.sound = new SoundView(P.holo);
        P.holo.gpu = new GPUView(P.holo);
        P.holo.gpu.onPick = (id) => selectElement(id);
        P.holo.memory = new MemoryView(P.holo);
        P.holo.memory.onPick = (id) => selectElement(id);
        P.holo.memory.onHover = (id) => highlight(id);
        P.holo.profile = new ProfileView(P.holo);
        P.holo.profile.onFrame = (f) => openXRay(f);
        P.holo.draw = drawCenter;
        P.holo.mouse = mouseCenter;
        P.holo.xray.onClose = () => { setPaused(false); };
        P.holo.xray.onPick = (id) => selectElement(id);
        P.holo.xray.onFrame = (f, dir) => {
            const i = Insp.frames.indexOf(f), g = Insp.frames[i + dir];
            if (i >= 0 && g) openXRay(g);
        };
        P.stream = HUD.panel(root, "FRAME STREAM // TIME PER STEP", () => (Insp.native ? "NATIVE RECORDS" : "SAMPLED BY THE AGENT") + "  4 S", drawStream);
        P.stream.mouse = (type, x) => {
            if (type == "move") P.stream.cursor = x;
            if (type == "leave") P.stream.cursor = undefined;
            /* A click opens the x-ray of the frame under it (and pauses), a click outside of the frames resumes */
            if (type == "down") {
                const f = frameAtCursor();
                if (f) openXRay(f);
                else if (Insp.paused) P.holo.xray.open ? P.holo.xray.close() : setPaused(false);
                else setPaused(true);
            }
            return true;
        };
        P.console = HUD.panel(root, "CONSOLE // REPL", () => counts.log + " LOG  " + counts.warn + " WARN  " + counts.error + " ERR", drawConsoleFrame);
        P.telemetry = HUD.panel(root, "TELEMETRY", "LAST SECOND", drawTelemetry);
        P.events = HUD.panel(root, "EVENT STREAM", "INPUT EMIT NET", drawEvents);
        P.store = HUD.panel(root, "STORE // TIME TRAVEL", "DRAG THE PLAYHEAD", drawStore);
        P.store.mouse = (type, x, y) => {
            if (type == "down") {
                for (const b of P.store.buttons) if (HUD.inRect(b, x, y)) { b.fn(); return true; }
                if (HUD.inRect(P.store.track, x, y)) P.store.dragging = true;
            }
            if (type == "up") P.store.dragging = false;
            if ((type == "down" || type == "move") && P.store.dragging) {
                const n = (Insp.store.history || []).length, t = P.store.track;
                if (n) travel(Math.round(clamp((x - t.x) / t.w, 0, 1) * (n - 1)));
            }
            return true;
        };
        P.top.mouse = (type, x, y) => {
            if (type == "down") for (const b of P.top.buttons || []) if (HUD.inRect(b, x, y)) b.fn();
            if (type == "move") {
                const b = (P.top.buttons || []).find((r) => r.name && HUD.inRect(r, x, y));
                P.top.hot = b ? b.name : null;
            }
            if (type == "leave") P.top.hot = null;
            return true;
        };

        /* The components of the kit, over their panels */
        const tree = P.tree.el = new UI.Tree({});
        tree.rowHeight = 22;
        tree.on("select", (e) => selectElement(e.node.id, true));
        tree.on("hover", (e) => highlight(e.node ? e.node.id : 0));
        tree.on("toggle", (e) => e.open ? openIds.add(e.node.id) : openIds.delete(e.node.id));
        place(tree);
        const box = P.node.box = new UI.InspBoxmodel({});
        place(box);
        const scroll = P.node.scroll = new UI.ScrollArea({});
        const props = P.node.props = new UI.InspProps({});
        scroll.viewport.add(props);
        props.on("edit", edit);
        place(scroll);
        const c = P.console.el = new UI.Tree({});
        c.rowHeight = 20;
        c.guides = false;
        c.loadChildren = (node) => agent("expand", node._ref).then((list) => list.map((d) => valueNode(d.key, d)));
        place(c);
        const repl = P.console.repl = new UI.Input({ size: "sm", placeholder: "evaluate in the application  (tab: complete, up/down: history)" });
        place(repl);
        const suggest = new UI.InspSuggest({});
        UI.layer().add(suggest);
        Insp.suggest = suggest;
        setupRepl(repl, suggest);

        P.holo.holo.onHover = (id) => highlight(id);
        P.holo.holo.onPick = (id) => selectElement(id);
        radial = Insp.radial = new RadialMenu(root);
        layout();
    }

    function place(el) {
        el.style.position = "relative";
        root.add(el);
    }

    function put(el, x, y, w, h) {
        el.style.left = Math.round(x);
        el.style.top = Math.round(y);
        el.style.width = Math.max(10, Math.round(w));
        el.style.height = Math.max(10, Math.round(h));
    }

    function layout() {
        const W = window.innerWidth, H = window.innerHeight, m = 10, g = 8;
        HUD.place(P.bg, 0, 0, W, H);
        P.streams = HUD.streams(W, H, 60);
        HUD.place(P.top, m, m, W - 2 * m, 50);
        const y0 = m + 50 + g, bottom = H - m;
        const lw = Math.round(clamp(W * 0.2, 280, 360)), rw = Math.round(clamp(W * 0.24, 330, 430));
        const cx = m + lw + g, cw = W - 2 * m - lw - rw - 2 * g, rx = W - m - rw;
        const treeH = Math.round((bottom - y0 - g) * 0.5);
        HUD.place(P.tree, m, y0, lw, treeH);
        HUD.place(P.node, m, y0 + treeH + g, lw, bottom - y0 - treeH - g);
        const consoleH = Math.round(clamp(H * 0.22, 170, 260)), streamH = Math.round(clamp(H * 0.2, 160, 220));
        const holoH = bottom - y0 - consoleH - streamH - 2 * g;
        HUD.place(P.holo, cx, y0, cw, holoH);
        HUD.place(P.stream, cx, y0 + holoH + g, cw, streamH);
        HUD.place(P.console, cx, bottom - consoleH, cw, consoleH);
        const telH = 330, storeH = Math.round(clamp(H * 0.22, 170, 240));
        HUD.place(P.telemetry, rx, y0, rw, telH);
        HUD.place(P.events, rx, y0 + telH + g, rw, bottom - y0 - telH - storeH - 2 * g);
        HUD.place(P.store, rx, bottom - storeH, rw, storeH);
        put(P.tree.el, P.tree.x + 8, P.tree.y + 34, P.tree.w - 16, P.tree.h - 44);
        put(P.node.box, P.node.x + 10, P.node.y + 58, P.node.w - 20, 150);
        put(P.node.scroll, P.node.x + 6, P.node.y + 214, P.node.w - 12, P.node.h - 226);
        put(P.console.el, P.console.x + 8, P.console.y + 34, P.console.w - 16, P.console.h - 82);
        put(P.console.repl, P.console.x + 32, P.console.y + P.console.h - 40, P.console.w - 50, 30);
    }

    /* }}} */
    /* {{{ Mouse and keys */

    const ORDER = ["top", "tree", "node", "holo", "stream", "console", "telemetry", "events", "store"];
    let captured = null, overPanel = null;
    function panelAt(x, y) {
        for (const k of ORDER) {
            const p = P[k];
            if (x >= p.x && y >= p.y && x < p.x + p.w && y < p.y + p.h) return p;
        }
        return null;
    }
    const posOf = (e) => [e.clientX !== undefined ? e.clientX : e.x, e.clientY !== undefined ? e.clientY : e.y];
    const ownTarget = (e, p) => !e.target || e.target === root || e.target === p.canvas || e.target === p.chrome || e.target === P.bg.canvas || e.target === P.bg.chrome;

    function bindMouse() {
        root.addEventListener("mousedown", (e) => {
            if (radial.isOpen) return;
            const [x, y] = posOf(e);
            if (e.which == 3 || e.button == 2) {
                openRadial(x, y);
                return;
            }
            const p = panelAt(x, y);
            if (p && p.mouse && ownTarget(e, p)) {
                captured = p;
                p.mouse("down", x - p.x, y - p.y, e);
            }
        });
        root.addEventListener("mousemove", (e) => {
            if (radial.isOpen) return;
            const [x, y] = posOf(e);
            if (captured) {
                captured.mouse("move", x - captured.x, y - captured.y, e);
                return;
            }
            const p = panelAt(x, y);
            const over = p && p.mouse && ownTarget(e, p) ? p : null;
            if (overPanel && overPanel !== over) overPanel.mouse("leave", 0, 0, e);
            overPanel = over;
            if (over) over.mouse("move", x - over.x, y - over.y, e);
        });
        root.addEventListener("mouseup", (e) => {
            const [x, y] = posOf(e);
            if (captured) captured.mouse("up", x - captured.x, y - captured.y, e);
            captured = null;
        });
        /* The wheel over the hologram : its zoom */
        const hc = P.holo.canvas;
        hc.scrollableY = true;
        hc.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            if (dy && Insp.view == "memory" && !P.holo.xray.open) P.holo.memory.mouse("wheel", 0, 0, { deltaY: dy });
            else if (dy && Insp.view == "profile" && !P.holo.xray.open) P.holo.profile.mouse("wheel", 0, 0, { deltaY: dy });
            else if (dy) P.holo.holo.mouse("wheel", 0, 0, { deltaY: dy, shiftKey: Insp.shift });
            hc.scrollTop = 0;
        });
        window.addEventListener("keydown", (e) => {
            if (e.keyCode == 16) Insp.shift = true;
            if (radial.isOpen) {
                radial.key(e);
                return;
            }
            if (P.holo.xray.open && !(UI.focused && UI.focused()) && P.holo.xray.key(e)) return;
            if (e.ctrlKey && e.keyCode >= 49 && e.keyCode < 49 + VIEWS.length) setView(VIEWS[e.keyCode - 49].key);
            else if (e.ctrlKey && e.keyCode == 75) openRadial(window.innerWidth / 2, window.innerHeight / 2);
            else if (e.ctrlKey && e.keyCode == 80) findElement();
            else if (e.keyCode == 27 && Insp.pick) setPick(false);
        });
        window.addEventListener("keyup", (e) => { if (e.keyCode == 16) Insp.shift = false; });
        window.addEventListener("resize", () => setTimeout(layout, 0));
    }

    /* }}} */

    function loop() {
        requestAnimationFrame(loop);
        const now = Date.now();
        Insp.stats = stats();
        /* Insp.profile = true : the time of each panel, printed every 2 seconds */
        const prof = Insp.profile ? (Insp.prof || (Insp.prof = { n: 0, t: {} })) : null;
        for (const k of ["bg", "top", "tree", "node", "holo", "stream", "console", "telemetry", "events", "store"]) {
            const p = P[k];
            const t0 = prof ? Date.now() : 0;
            if (p.draw) p.draw(p, now);
            if (prof) prof.t[k] = (prof.t[k] || 0) + Date.now() - t0;
        }
        if (prof && ++prof.n == 240) {
            console.log("[profile] ms per frame : " + Object.entries(prof.t).map(([k, v]) => k + " " + (v / prof.n).toFixed(2)).join("  "));
            Insp.prof = null;
        }
        radial.draw(now);
    }

    window.addEventListener("ready", () => {
        build();
        bindMouse();
        requestAnimationFrame(loop);
        /* The target : --target=ws://... (window.openInspector() of --inspect=nidium), ?ws=host:port, or the default */
        const argv = typeof process != "undefined" && process.argv || [];
        const target = argv.map((a) => /^--target=(.+)$/.exec(a)).find(Boolean);
        const arg = (window.location && window.location.href || "").match(/[?&]ws=([^&]+)/);
        connect(Insp.wsURL || (target ? target[1] : arg ? "ws://" + decodeURIComponent(arg[1]) + "/" : Insp.url));
    });

    Insp.openXRay = openXRay;
    Insp.setView = setView;
    Insp.setPaused = setPaused;
    Insp.refreshTree = refreshTree;
    Insp.selectElement = selectElement;
    Insp.highlight = highlight;
    Insp.run = run;
    Insp.addLog = addLog;
    Insp.connect = connect;
    Insp.layout = layout;
    Insp.setHeat = setHeat;
    Insp.setPick = setPick;
    Insp.travel = travel;
    Insp.findElement = findElement;
})();
