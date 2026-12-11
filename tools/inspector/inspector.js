/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Nidium Inspector — Infinite-Canvas Pro Studio Layout (Light default + Dark mode)
    - Left mini vertical icon rail (48px) with crisp FontAwesome glyphs & hover tooltips
    - Full-screen center viewport (Hologram infinite canvas, Performance/Telemetry+Gauges/X-Ray/Profile/Memory/GPU,
      Stores/Pinia, Router, Console+REPL, Audio) with compact top strip showing Heat, Pick, Record, Pause, Reload
    - Right resizable sidebar (drag left border 260..680px, collapsible) with vertical split:
        Top: Virtualized TreeView with vertical indent guide lines, collapse/expand, #id & .classes
        Bottom: Node Inspector (Tailwind/NSS live class pills, Box Model, editable Layout/Paint/Props/NSS)
*/
(function() {
    const { C, STEPS, text, textWidth, hexA, clamp, inRect } = HUD;
    const AGENT = File.readSync("agent.js", { encoding: "utf8" });

    /* Light mode by default (zero blue!) */
    HUD.setMode("light");

    const VIEWS = [
        { key: "holo",    icon: "fa-cubes",      label: "Hologram" },
        { key: "perf",    icon: "fa-tachometer", label: "Performance" },
        { key: "stores",  icon: "fa-database",   label: "Stores" },
        { key: "router",  icon: "fa-compass",    label: "Router" },
        { key: "console", icon: "fa-terminal",   label: "Console" },
        { key: "audio",   icon: "fa-volume-up",  label: "Audio" }
    ];

    const PERF_SUBS = [
        { key: "telemetry", label: "Telemetry" },
        { key: "xray",      label: "X-Ray" },
        { key: "profile",   label: "CPU Profiler" },
        { key: "memory",    label: "Memory" },
        { key: "gpu",       label: "GPU" }
    ];

    const NODE_SUBS = [
        { key: "styles", label: "Styles" },
        { key: "props",  label: "Props" },
        { key: "sheet",  label: "NSS" }
    ];

    const Insp = window.Inspector = {
        cdp: null,
        mode: "light",
        view: "holo",
        perfSub: "telemetry",
        nodeSub: "styles",
        rightOpen: true,
        rightW: 400,
        treeRatio: 0.48,
        collapsed: new Set(),
        tree: null,
        treeFilter: "",
        selected: 0,
        hovered: 0,
        nodeInfo: null,
        nssSheet: {},
        twStats: null,
        perfSnap: null,
        router: { active: false },
        store: { stores: [], history: [] },
        selectedStore: null,
        layers: null,
        log: [],
        logFilter: "all",
        showEvents: false,
        frames: [],
        events: [],
        memory: [],
        info: null,
        heat: false,
        recording: true,
        paused: false,
        pick: false,
        offset: null,
        link: "CONNECTING",
        url: "ws://127.0.0.1:9222/",
        panels: {},
        dirty: { rail: true, bar: true, tree: true, node: true, stores: true, router: true, console: true },
        started: Date.now()
    };

    const P = Insp.panels;
    let root = null;
    let barH = 32;
    const RAIL_W = 48;
    const TOP_H = 34;

    function markDirty(...keys) {
        for (const k of keys) Insp.dirty[k] = true;
    }

    function markAllDirty() {
        for (const k of Object.keys(Insp.dirty)) Insp.dirty[k] = true;
        for (const p of Object.values(P)) {
            if (p && p.chromeKey !== undefined) p.chromeKey = "";
        }
    }

    /* {{{ Theme Toggle (Light default / Dark) */

    function setMode(mode) {
        Insp.mode = HUD.setMode(mode);
        if (W.elScroll) W.elScroll.style.backgroundColor = C.panel;
        if (W.storeScroll) W.storeScroll.style.backgroundColor = C.panel;
        markAllDirty();
        layout();
        if (W.boxModel) W.boxModel.requestPaint();
        if (W.elProps) W.elProps.requestPaint();
        if (W.storeProps) W.storeProps.requestPaint();
    }

    /* }}} */
    /* {{{ Connection & Smart Tab-Aware Polling */

    function connect(url) {
        Insp.url = url;
        if (Insp.cdp) Insp.cdp.close();
        const cdp = Insp.cdp = new CDPClient(url, AGENT);
        Insp.link = "CONNECTING";
        markDirty("bar");
        cdp.on("open", () => { Insp.link = "AGENT"; markDirty("bar"); });
        cdp.on("agent", () => {
            Insp.link = "LIVE";
            Insp.linkSince = Date.now();
            Insp.offset = null;
            cdp.agent("info").then((info) => { Insp.info = info; markDirty("bar"); }).catch(() => {});
            cdp.agent("record", Insp.recording).catch(() => {});
            if (Insp.heat) cdp.agent("setHeat", true).catch(() => {});
            refreshTree(true);
            refreshStores();
            refreshTailwindStats();
            refreshNSSSheet();
            refreshRouter();
            if (Insp.view == "holo") cdp.agent("layers").then((l) => { Insp.layers = l; P.stage.holo.setData(l); }).catch(() => {});
            if (P.stage && P.stage.sound) P.stage.sound.reset();
            if (P.stage && P.stage.gpu) P.stage.gpu.reset();
            if (P.stage && P.stage.memory) P.stage.memory.reset();
            if (P.stage && P.stage.profile) P.stage.profile.reset();
            markAllDirty();
        });
        cdp.on("agent-error", (e) => {
            Insp.link = "ERROR";
            addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: e.error }] });
            markDirty("bar");
        });
        cdp.on("close", () => { Insp.link = "LOST"; markDirty("bar"); });
        cdp.on("Runtime.consoleAPICalled", (p) => !cdp.agentReady && addLog({
            level: p.type || "log", time: Date.now(),
            args: (p.args || []).map((a) => ({ type: a.type, text: a.value !== undefined ? String(a.value) : a.description || "" }))
        }));
    }

    const ready = () => Insp.cdp && Insp.cdp.agentReady;
    const agent = (...args) => ready() ? Insp.cdp.agent(...args) : Promise.reject(new Error("not connected"));
    const targetNow = () => Insp.offset === null ? 0 : Date.now() - Insp.offset;

    let lastDrain = 0;
    setInterval(() => {
        if (!ready() || Insp.draining) return;
        const live = Insp.view == "perf" || Insp.view == "holo" || Insp.view == "audio" || Insp.pick;
        if (Date.now() - lastDrain < (live ? 55 : 180)) return;
        lastDrain = Date.now();
        Insp.draining = true;
        const sent = Date.now();
        agent("drain").then((d) => {
            Insp.draining = false;
            const rtt = Date.now() - sent;
            const off = Date.now() - rtt / 2 - d.now;
            Insp.offset = Insp.offset === null ? off : Insp.offset * 0.9 + off * 0.1;
            Insp.native = d.native;
            if (d.logs && d.logs.length) for (const l of d.logs) addLog(l);
            if (d.frames && d.frames.length) {
                if (Insp.view == "holo" && P.stage && P.stage.holo) {
                    for (let i = d.frames.length - 1; i >= 0; i--) {
                        const f = d.frames[i];
                        if (f.drawn && f.damage) {
                            P.stage.holo.damage(f.damage, Date.now(), f.partial);
                            break;
                        }
                    }
                }
                Insp.frames.push(...d.frames);
                if (Insp.frames.length > 2400) Insp.frames.splice(0, Insp.frames.length - 2400);
                markDirty("bar");
            }
            if (d.events && d.events.length) {
                Insp.events.push(...d.events);
                if (Insp.events.length > 600) Insp.events.splice(0, Insp.events.length - 600);
                if (Insp.view == "console" && Insp.showEvents) markDirty("console");
            }
            if (d.repaints && d.repaints.length && Insp.view == "holo" && P.stage && P.stage.holo) {
                P.stage.holo.repainted(d.repaints.map((r) => r[0]), Date.now());
            }
            if (d.store && d.store.length) refreshStores();
            if (d.picked) {
                Insp.pick = false;
                if (!Insp.rightOpen) { Insp.rightOpen = true; layout(); }
                selectElement(d.picked);
                refreshTree();
                markDirty("rail", "bar");
            }
        }, () => { Insp.draining = false; });
    }, 50);

    setInterval(() => {
        if (!ready() || Insp.paused) return;
        if (Insp.view == "holo" && !Insp.pollingLayers) {
            Insp.pollingLayers = true;
            agent("layers").then((l) => {
                Insp.pollingLayers = false;
                Insp.layers = l;
                if (P.stage && P.stage.holo) P.stage.holo.setData(l);
            }, () => { Insp.pollingLayers = false; });
        } else if (Insp.view == "perf") {
            if (Insp.perfSub == "telemetry" && !Insp.pollingPerf) {
                Insp.pollingPerf = true;
                agent("perfSnapshot").then((s) => {
                    Insp.pollingPerf = false;
                    Insp.perfSnap = s;
                    if (s && s.tailwind) Insp.twStats = s.tailwind;
                    if (s && s.memory) {
                        Insp.memory.push({ t: Date.now(), rss: s.memory.rss, heap: s.memory.heapUsed });
                        if (Insp.memory.length > 240) Insp.memory.shift();
                    }
                    markDirty("bar");
                }, () => { Insp.pollingPerf = false; });
            } else if (Insp.perfSub == "gpu" && !Insp.pollingGPU) {
                Insp.pollingGPU = true;
                agent("gpu").then((g) => { Insp.pollingGPU = false; P.stage.gpu.setData(g); }, () => { Insp.pollingGPU = false; });
            } else if (Insp.perfSub == "memory" && !Insp.pollingMem) {
                Insp.pollingMem = true;
                agent("memstats").then((m) => { Insp.pollingMem = false; P.stage.memory.setData(m); }, () => { Insp.pollingMem = false; });
            } else if (Insp.perfSub == "profile") {
                if (P.stage && P.stage.profile) P.stage.profile.tick();
            }
        } else if (Insp.view == "audio" && !Insp.pollingSound) {
            Insp.pollingSound = true;
            agent("sound", P.stage.sound.since || 0).then((s) => { Insp.pollingSound = false; P.stage.sound.setData(s); }, () => { Insp.pollingSound = false; });
        } else if (Insp.view == "router" && !Insp.pollingRouter) {
            Insp.pollingRouter = true;
            agent("routerInfo").then((r) => { Insp.pollingRouter = false; Insp.router = r || { active: false }; markDirty("router"); }, () => { Insp.pollingRouter = false; });
        }
    }, 150);

    setInterval(() => {
        if (!ready() || Insp.paused) return;
        if (Insp.rightOpen) {
            refreshTree();
            refreshTailwindStats();
        }
    }, 1200);

    /* }}} */
    /* {{{ Actions & Data Refresh */

    function refreshTree(selectRoot) {
        if (!ready()) return;
        agent("tree").then((t) => {
            Insp.tree = t;
            if (selectRoot && t && !Insp.selected) selectElement(t.id);
            else if (Insp.selected) refreshNode(Insp.selected);
            markDirty("tree");
        }).catch(() => {});
    }

    function refreshNode(id) {
        if (!ready() || !id) return;
        agent("node", id).then((info) => {
            if (!info) return;
            Insp.nodeInfo = info;
            updateNodeWidgets(info);
            markDirty("node");
        }).catch(() => {});
    }

    function refreshTailwindStats() {
        if (!ready()) return;
        agent("tailwindStats").then((st) => { Insp.twStats = st; markDirty("node"); }).catch(() => {});
    }

    function refreshNSSSheet() {
        if (!ready()) return;
        agent("nssSheet").then((sh) => { Insp.nssSheet = sh || {}; if (Insp.nodeSub == "sheet") updateNSSWidget(); }).catch(() => {});
    }

    function refreshStores() {
        if (!ready()) return;
        agent("stores").then((s) => {
            Insp.store = s || { stores: [], history: [] };
            if (!Insp.selectedStore && Insp.store.stores.length) Insp.selectedStore = Insp.store.stores[0].id;
            updateStorePropsWidget();
            markDirty("stores");
        }).catch(() => {});
    }

    function refreshRouter() {
        if (!ready()) return;
        agent("routerInfo").then((r) => { Insp.router = r || { active: false }; markDirty("router"); }).catch(() => {});
    }

    function selectElement(id) {
        Insp.selected = id;
        if (P.stage && P.stage.holo) P.stage.holo.selected = id;
        refreshNode(id);
        highlight(id);
        markDirty("tree", "node");
    }

    function highlight(id) {
        if (!ready()) return;
        if (id) agent("highlight", id).catch(() => {});
        else agent("hideHighlight").catch(() => {});
    }

    function setPick(on) { Insp.pick = !!on; if (ready()) agent("setPick", Insp.pick).catch(() => {}); markDirty("rail", "bar"); }
    function setHeat(on) { Insp.heat = !!on; if (ready()) agent("setHeat", Insp.heat).catch(() => {}); markDirty("rail", "bar"); }
    function setRecording(on) { Insp.recording = !!on; if (ready()) agent("record", Insp.recording).catch(() => {}); markDirty("rail", "bar"); }
    function setPaused(on) { Insp.paused = !!on; markDirty("rail", "bar"); }
    function reloadTarget() { if (Insp.cdp) Insp.cdp.send("Page.reload", {}).catch(() => {}); }

    function travel(index) {
        if (!ready()) return;
        agent("restore", index).then(() => { refreshStores(); refreshTree(); }).catch(() => {});
    }

    function openXRay(f, prev) {
        if (!f || !P.stage || !P.stage.xray) return;
        Insp.view = "perf";
        Insp.perfSub = "xray";
        P.stage.xray.show(f, prev, (a, b) => agent("spans", a, b));
        syncVisibility();
        layout();
    }

    function setView(key) {
        if (Insp.view == key) return;
        Insp.view = key;
        if (P.stage) { P.stage.dotGrid = (key == "holo"); P.stage.chromeKey = ""; }
        if (key == "stores") refreshStores();
        if (key == "router") refreshRouter();
        if (key == "holo" && ready()) agent("layers").then((l) => { Insp.layers = l; P.stage.holo.setData(l); }).catch(() => {});
        if (key == "perf" && Insp.perfSub == "telemetry" && ready()) agent("perfSnapshot").then((s) => { Insp.perfSnap = s; }).catch(() => {});
        syncVisibility();
        layout();
        markDirty("rail", "bar", "stores", "router", "console");
    }

    function setPerfSub(key) {
        if (Insp.perfSub == key) return;
        Insp.perfSub = key;
        if (key == "gpu" && ready()) agent("gpu").then((g) => P.stage.gpu.setData(g)).catch(() => {});
        if (key == "memory" && ready()) agent("memstats").then((m) => P.stage.memory.setData(m)).catch(() => {});
        if (key == "telemetry" && ready()) agent("perfSnapshot").then((s) => { Insp.perfSnap = s; }).catch(() => {});
        markDirty("bar");
    }

    function setNodeSub(key) {
        if (Insp.nodeSub == key) return;
        Insp.nodeSub = key;
        if (key == "sheet") refreshNSSSheet();
        else if (Insp.nodeInfo) updateNodeWidgets(Insp.nodeInfo);
        syncVisibility();
        layout();
        markDirty("node");
    }

    function computeStats() {
        const fs = Insp.frames;
        const recent = fs.slice(-90);
        const dtAvg = recent.length ? recent.reduce((s, f) => s + (f.dt || 16.7), 0) / recent.length : 0;
        const fps = dtAvg > 0 ? Math.min(999, Math.round(1000 / dtAvg)) : 0;
        const work = (f) => (f.js || 0) + (f.layout || 0) + (f.layerize || 0) + (f.comp || 0) + (f.draw || 0) + (f.flush || 0) + (f.events || 0);
        const last = recent.length ? recent[recent.length - 1] : null;
        const st = Insp.perfSnap && Insp.perfSnap.stats ? Insp.perfSnap.stats : null;
        const renderMs = st && st.renderMs !== undefined ? st.renderMs : (last ? work(last) : 0);
        const mem = Insp.memory.length ? Insp.memory[Insp.memory.length - 1] : null;
        const ms = Insp.perfSnap && Insp.perfSnap.memStats ? Insp.perfSnap.memStats : null;
        const surfMB = ms ? (ms.surfaceBytes / 1048576) : (st && st.surfaceBytes ? st.surfaceBytes / 1048576 : 0);
        const heapMB = ms ? (ms.heap / 1048576) : (mem ? mem.heap / 1048576 : 0);
        const rssMB = mem && mem.rss ? mem.rss / 1048576 : (heapMB + surfMB);
        return { fps, dtAvg, renderMs, rssMB, heapMB, surfMB, last, st };
    }

    /* }}} */
    /* {{{ Console & REPL */

    const replHist = [];
    let replIdx = -1;
    function addLog(entry) {
        Insp.log.push(entry);
        if (Insp.log.length > 500) Insp.log.shift();
        if (Insp.view == "console") markDirty("console");
    }
    function runRepl(code) {
        const src = String(code || "").trim();
        if (!src) return;
        replHist.push(src);
        if (replHist.length > 80) replHist.shift();
        replIdx = replHist.length;
        addLog({ level: "in", time: Date.now(), args: [{ type: "string", text: "> " + src }] });
        if (!ready()) return;
        agent("evalRepl", src).then((res) => {
            if (res && res.error) addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: res.error }] });
            else if (res) addLog({ level: "out", time: Date.now(), args: [res] });
        }, (e) => addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: String(e) }] }));
    }

    /* }}} */
    /* {{{ Widgets */

    const W = {};
    function createWidgets() {
        W.treeFilter = new UI.Input({ size: "sm", placeholder: "Filter tag, #id, .class..." });
        W.treeFilter.style.position = "absolute";
        W.treeFilter.on("input", () => { Insp.treeFilter = (W.treeFilter.value || "").trim().toLowerCase(); markDirty("tree"); });

        W.twInput = new UI.Input({ size: "sm", placeholder: "+ add Tailwind / NSS class (Enter)" });
        W.twInput.style.position = "absolute";
        W.twInput.on("keydown", (e) => {
            if (e.keyCode == 13 && Insp.selected && Insp.nodeInfo) {
                const add = (W.twInput.value || "").trim();
                if (!add) return;
                const cur = (Insp.nodeInfo.attrs && Insp.nodeInfo.attrs.class) ? String(Insp.nodeInfo.attrs.class).trim() : "";
                W.twInput.value = "";
                agent("setClasses", Insp.selected, cur ? cur + " " + add : add).then(() => {
                    refreshNode(Insp.selected); refreshTree(); refreshTailwindStats();
                }).catch(() => {});
            }
        });

        W.boxModel = new UI.InspBoxmodel({});
        W.boxModel.style.position = "absolute";

        W.elScroll = new UI.ScrollArea({});
        W.elScroll.style.position = "absolute";
        W.elScroll.style.backgroundColor = C.panel;

        W.elProps = new UI.InspProps({});
        W.elProps.on("edit", (e) => {
            if (!Insp.selected) return;
            if (e.section == "Props" || e.section == "Canvas") {
                let v = e.value;
                if (v === "true") v = true;
                else if (v === "false") v = false;
                else if (v !== "" && !isNaN(Number(v))) v = Number(v);
                agent("setProp", Insp.selected, e.key, v).then(() => refreshNode(Insp.selected)).catch(() => {});
            } else {
                agent("setStyle", Insp.selected, e.key, e.value).then(() => refreshNode(Insp.selected)).catch(() => {});
            }
        });
        W.elScroll.viewport.add(W.elProps);

        W.storeScroll = new UI.ScrollArea({});
        W.storeScroll.style.position = "absolute";
        W.storeScroll.style.backgroundColor = C.panel;
        W.storeProps = new UI.InspProps({});
        W.storeProps.on("edit", (e) => {
            if (!Insp.selectedStore) return;
            agent("patchStore", Insp.selectedStore, e.key, e.value).then(() => refreshStores()).catch(() => {});
        });
        W.storeScroll.viewport.add(W.storeProps);

        W.routerInput = new UI.Input({ size: "sm", placeholder: "/path?query=1 (Enter to push)" });
        W.routerInput.style.position = "absolute";
        W.routerInput.on("keydown", (e) => {
            if (e.keyCode == 13) {
                const path = (W.routerInput.value || "").trim();
                if (path) agent("routerNav", "push", path).then(() => refreshRouter()).catch(() => {});
            }
        });

        W.repl = new UI.Input({ size: "sm", placeholder: "Evaluate JS... (Tab: complete, Up/Down: history)" });
        W.repl.style.position = "absolute";
        W.suggest = new UI.InspSuggest({});
        W.suggest.onChoose = (it) => {
            const cur = W.repl.value || "";
            const i = cur.lastIndexOf(W.suggest.prefix);
            W.repl.value = (i >= 0 ? cur.slice(0, i) : cur) + it.name;
            W.suggest.hide_();
        };
        W.repl.on("keydown", (e) => {
            if (W.suggest.isShown()) {
                if (e.keyCode == 38) { W.suggest.move(-1); return; }
                if (e.keyCode == 40) { W.suggest.move(1); return; }
                if (e.keyCode == 9 || e.keyCode == 13) { W.suggest.choose(); return; }
                if (e.keyCode == 27) { W.suggest.hide_(); return; }
            }
            if (e.keyCode == 13) { const c = W.repl.value; W.repl.value = ""; runRepl(c); }
            else if (e.keyCode == 38 && replHist.length) { replIdx = Math.max(0, replIdx - 1); W.repl.value = replHist[replIdx] || ""; }
            else if (e.keyCode == 40 && replHist.length) { replIdx = Math.min(replHist.length, replIdx + 1); W.repl.value = replHist[replIdx] || ""; }
            else if (e.keyCode == 9 && ready() && W.repl.value) {
                agent("complete", W.repl.value).then((res) => {
                    if (res && res.items && res.items.length) W.suggest.show_(res.items, res.prefix || "", W.repl.style.left || 60, W.repl.style.top || 400);
                }).catch(() => {});
            }
        });

        for (const w of [W.treeFilter, W.twInput, W.boxModel, W.elScroll, W.storeScroll, W.routerInput, W.repl, W.suggest]) {
            root.add(w);
        }
    }

    function updateNodeWidgets(info) {
        if (!W.boxModel || !W.elProps) return;
        W.boxModel.setInfo(info);
        if (Insp.nodeSub == "sheet") { updateNSSWidget(); return; }
        const sections = [];
        if (Insp.nodeSub == "styles") {
            if (info.nssMatched && Object.keys(info.nssMatched).length) {
                for (const [sel, props] of Object.entries(info.nssMatched)) {
                    sections.push({ title: "NSS ." + sel, rows: Object.entries(props).map(([k, v]) => ({ key: k, value: v, editable: true })) });
                }
            }
            sections.push({ title: "Layout", add: true, rows: Object.entries(info.style || {}).map(([k, v]) => ({ key: k, value: v, editable: true })) });
            sections.push({ title: "Paint", add: true, rows: Object.entries(info.paint || {}).map(([k, v]) => ({ key: k, value: v, editable: true })) });
        } else if (Insp.nodeSub == "props") {
            const pRows = Object.entries(info.props || {}).map(([k, v]) => ({ key: k, value: v, editable: true }));
            if (pRows.length) sections.push({ title: "Props", rows: pRows });
            sections.push({ title: "Canvas", rows: Object.entries(info.canvas || {}).map(([k, v]) => ({ key: k, value: v, editable: true })) });
            const aRows = Object.entries(info.attrs || {}).map(([k, v]) => ({ key: k, value: v, editable: false }));
            if (aRows.length) sections.push({ title: "Attributes", rows: aRows });
        }
        W.elProps.setSections(sections);
    }

    function updateNSSWidget() {
        const sheet = Insp.nssSheet || {};
        const sels = Object.keys(sheet);
        if (!sels.length) {
            W.elProps.setSections([{ title: "NSS Stylesheet", rows: [{ key: "(empty)", value: "No NSS rules", editable: false }] }]);
            return;
        }
        W.elProps.setSections(sels.slice(0, 80).map((sel) => ({
            title: "." + sel,
            rows: Object.entries(sheet[sel] || {}).map(([k, v]) => ({ key: k, value: v, editable: false }))
        })));
    }

    function updateStorePropsWidget() {
        const st = (Insp.store.stores || []).find((s) => s.id === Insp.selectedStore);
        if (!st) {
            W.storeProps.setSections([{ title: "Stores", rows: [{ key: "(none)", value: "No Pinia store registered", editable: false }] }]);
            return;
        }
        const sections = [{
            title: "State (" + st.id + ") — click value to edit",
            rows: Object.entries(st.state || {}).map(([k, v]) => ({ key: k, value: typeof v == "object" && v !== null ? JSON.stringify(v) : v, editable: true }))
        }];
        if (st.actions && st.actions.length) {
            sections.push({ title: "Actions", rows: st.actions.map((a) => ({ key: a + "()", value: "action", editable: false, color: C.violet })) });
        }
        W.storeProps.setSections(sections);
    }

    /* }}} */
    /* {{{ Renderers */

    /* --- LEFT MINI VERTICAL ICON SIDEBAR (48px, crisp FontAwesome icons) --- */
    function drawRail(p) {
        if (!Insp.dirty.rail) return;
        Insp.dirty.rail = false;
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.header;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = C.line;
        ctx.fillRect(w - 1, 0, 1, h);

        p.hits = [];
        let y = 10;

        /* Group 1: Views */
        for (const v of VIEWS) {
            const active = Insp.view == v.key;
            const hov = p.hoverId == "view:" + v.key;
            const r = { x: 7, y, w: 34, h: 34, kind: "view", id: v.key, label: v.label };
            if (active) {
                ctx.fillStyle = C.activeBg;
                ctx.fillRect(r.x, r.y, r.w, r.h, 7);
            } else if (hov) {
                ctx.fillStyle = C.hover;
                ctx.fillRect(r.x, r.y, r.w, r.h, 7);
            }
            HUD.icon(ctx, v.icon, r.x + 17, r.y + 17, 15, active ? C.activeFg : C.text);
            p.hits.push(r);
            y += 40;
        }

        /* Separator */
        y += 4;
        ctx.fillStyle = C.line;
        ctx.fillRect(10, y, w - 20, 1);
        y += 10;

        /* Group 2: Tools (Pick, Heat, Record, Pause, Reload, Find) */
        const tools = [
            { id: "pick",   icon: "fa-crosshairs", on: Insp.pick,      col: C.activeBg, label: "Select Element" },
            { id: "heat",   icon: "fa-fire",       on: Insp.heat,      col: C.amber,    label: "Repaint Heat" },
            { id: "record", icon: "fa-circle",     on: Insp.recording, col: C.red,      label: "Record Frames" },
            { id: "pause",  icon: Insp.paused ? "fa-play" : "fa-pause", on: Insp.paused, col: C.amber, label: Insp.paused ? "Resume" : "Pause" },
            { id: "reload", icon: "fa-refresh",    on: false,          col: C.text,     label: "Reload App" },
            { id: "find",   icon: "fa-search",     on: false,          col: C.text,     label: "Find (Ctrl+P)" }
        ];
        for (const t of tools) {
            const hov = p.hoverId == "tool:" + t.id;
            const r = { x: 7, y, w: 34, h: 32, kind: "tool", id: t.id, label: t.label };
            if (t.on) {
                ctx.fillStyle = t.col == C.activeBg ? C.activeBg : hexA(t.col, 0.16);
                ctx.fillRect(r.x, r.y, r.w, r.h, 7);
                if (t.col != C.activeBg) {
                    ctx.strokeStyle = hexA(t.col, 0.55);
                    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 7);
                }
            } else if (hov) {
                ctx.fillStyle = C.hover;
                ctx.fillRect(r.x, r.y, r.w, r.h, 7);
            }
            const icCol = t.on ? (t.col == C.activeBg ? C.activeFg : t.col) : C.dim;
            HUD.icon(ctx, t.icon, r.x + 17, r.y + 16, 13, icCol);
            p.hits.push(r);
            y += 36;
        }

        /* Group 3 (Bottom): Right Sidebar Toggle + Light / Dark Toggle */
        const bottomTools = [
            { id: "sidebar", icon: "fa-columns", on: Insp.rightOpen, label: "Inspector Sidebar" },
            { id: "theme",   icon: Insp.mode == "light" ? "fa-moon-o" : "fa-sun-o", on: false, label: Insp.mode == "light" ? "Dark Mode" : "Light Mode" }
        ];
        let by = h - 84;
        ctx.fillStyle = C.line;
        ctx.fillRect(10, by - 8, w - 20, 1);
        for (const bt of bottomTools) {
            const hov = p.hoverId == "tool:" + bt.id;
            const r = { x: 7, y: by, w: 34, h: 34, kind: "tool", id: bt.id, label: bt.label };
            if (bt.on || hov) {
                ctx.fillStyle = bt.on ? C.hover : C.hover;
                ctx.fillRect(r.x, r.y, r.w, r.h, 7);
            }
            HUD.icon(ctx, bt.icon, r.x + 17, r.y + 17, 14, bt.on ? C.hi : C.dim);
            p.hits.push(r);
            by += 38;
        }
    }

    /* --- COMPACT CENTER VIEWPORT TOP BAR (View title + Sub-tabs + Quick Heat/Pick/Record + Status) --- */
    function drawBar(p) {
        if (!Insp.dirty.bar) return;
        Insp.dirty.bar = false;
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.panel;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = C.line;
        ctx.fillRect(0, h - 1, w, 1);

        p.hits = [];
        const curV = VIEWS.find((v) => v.key == Insp.view) || VIEWS[0];
        let x = 12;
        text(ctx, curV.label, x, h / 2, 12, C.hi);
        x += textWidth(ctx, curV.label, 12) + 14;

        /* Sub-tabs on Performance */
        if (Insp.view == "perf") {
            ctx.fillStyle = C.line;
            ctx.fillRect(x - 6, 8, 1, h - 16);
            for (const s of PERF_SUBS) {
                const tw = textWidth(ctx, s.label, 11) + 16;
                const active = Insp.perfSub == s.key;
                const r = { x, y: 5, w: tw, h: 24, kind: "perfsub", id: s.key };
                if (active) {
                    ctx.fillStyle = C.activeBg;
                    ctx.fillRect(r.x, r.y, r.w, r.h, 5);
                }
                text(ctx, s.label, r.x + r.w / 2, r.y + 12.5, 11, active ? C.activeFg : C.dim, "center");
                p.hits.push(r);
                x += tw + 4;
            }
            x += 8;
        }

        /* Explicit quick action buttons (Pick, Heat, Record, Pause, Reload) */
        if (w - x > 360) {
            ctx.fillStyle = C.line;
            ctx.fillRect(x, 8, 1, h - 16);
            x += 10;
            const quick = [
                { id: "pick",   label: "Pick",   on: Insp.pick,      col: C.activeBg },
                { id: "heat",   label: "Heat",   on: Insp.heat,      col: C.amber },
                { id: "record", label: "Rec",    on: Insp.recording, col: C.red },
                { id: "pause",  label: Insp.paused ? "Resume" : "Pause", on: Insp.paused, col: C.amber }
            ];
            for (const q of quick) {
                const b = HUD.button(ctx, x, 6, q.label, q.on, q.col);
                p.hits.push(Object.assign(b, { kind: "tool", id: q.id }));
                x += b.w + 5;
            }
        }

        /* Right live status readout */
        const st = Insp.stats || computeStats();
        const liveCol = Insp.link == "LIVE" ? C.green : Insp.link == "LOST" || Insp.link == "ERROR" ? C.red : C.amber;
        const lp = HUD.pill(ctx, w - (textWidth(ctx, Insp.link, 10) + 14) - 10, 8, Insp.link, liveCol, false);
        const appName = Insp.info && Insp.info.title ? Insp.info.title : "";
        const meta = (st.fps ? st.fps + " fps · " : "") + (st.renderMs ? st.renderMs.toFixed(2) + " ms" : "") + (appName ? " · " + appName : "");
        if (meta && lp.x > x + 60) {
            text(ctx, meta, lp.x - 10, h / 2, 10, C.dim, "right");
        }
    }

    /* --- ENHANCED VIRTUALIZED TREEVIEW WITH VERTICAL INDENT GUIDES, COLLAPSE, #ID & .CLASSES --- */
    function flattenTree(node, depth, out, filter) {
        if (!node) return;
        const hasKids = !!(node.children && node.children.length);
        const collapsed = !filter && Insp.collapsed.has(node.id);
        const match = !filter
            || (node.tag && node.tag.toLowerCase().includes(filter))
            || (node.name && node.name.toLowerCase().includes(filter))
            || (node.cls && node.cls.toLowerCase().includes(filter));
        if (match) out.push({ node, depth, hasKids, collapsed });
        if (hasKids && !collapsed) {
            for (const c of node.children) flattenTree(c, depth + 1, out, filter);
        }
    }

    function drawTree(p) {
        if (!Insp.dirty.tree) return;
        Insp.dirty.tree = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w, h = p.h;
        const rows = [];
        flattenTree(Insp.tree, 0, rows, Insp.treeFilter || "");
        p.rows = rows;

        const topY = 64;
        const rowH = 21;
        const viewH = Math.max(20, h - topY - 4);
        p.scroll = clamp(p.scroll || 0, 0, Math.max(0, rows.length * rowH - viewH));

        const startIdx = Math.floor(p.scroll / rowH);
        const endIdx = Math.min(rows.length, startIdx + Math.ceil(viewH / rowH) + 1);
        p.hitRows = [];

        const indentStep = 14;

        for (let i = startIdx; i < endIdx; i++) {
            const { node, depth, hasKids, collapsed } = rows[i];
            const y = topY + (i * rowH - p.scroll);
            if (y < topY - 2 || y > h - 18) continue;

            const sel = node.id === Insp.selected;
            const hov = node.id === Insp.hovered;
            if (sel) {
                ctx.fillStyle = C.activeBg;
                ctx.fillRect(4, y, w - 8, rowH - 1, 4);
            } else if (hov) {
                ctx.fillStyle = C.hover;
                ctx.fillRect(4, y, w - 8, rowH - 1, 4);
            }

            /* Crisp vertical indentation guide rails for every ancestor level */
            const visDepth = Math.min(depth, 18);
            ctx.fillStyle = sel ? hexA(C.activeFg, 0.22) : C.guide;
            for (let d = 0; d < visDepth; d++) {
                ctx.fillRect(12 + d * indentStep, y, 1, rowH);
            }

            let x = 10 + visDepth * indentStep;

            /* Collapse / expand chevron */
            if (hasKids) {
                const chev = collapsed ? "▸" : "▾";
                text(ctx, chev, x + 3, y + rowH / 2, 10, sel ? C.activeFg : C.dim, "center");
            }
            const toggleX = x - 3;
            x += 12;

            /* <tag> */
            const tagStr = node.tag;
            const tagCol = sel ? C.activeFg : (node.hidden ? C.dim : C.hi);
            text(ctx, tagStr, x, y + rowH / 2, 11, tagCol);
            x += textWidth(ctx, tagStr, 11) + 4;

            /* #id (bold ochre/amber) */
            if (node.name) {
                const idStr = "#" + node.name;
                text(ctx, idStr, x, y + rowH / 2, 11, sel ? C.activeFg : C.amber);
                x += textWidth(ctx, idStr, 11) + 4;
            }

            /* .classes (clean compact tokens) */
            if (node.cls) {
                const toks = node.cls.trim().split(/\s+/).filter(Boolean);
                if (toks.length) {
                    const clsStr = "." + toks.join(".");
                    const avail = w - x - 56;
                    if (avail > 20) {
                        const maxChars = Math.max(3, Math.floor(avail / 6.3));
                        const clipped = clsStr.length > maxChars ? clsStr.slice(0, maxChars - 1) + "…" : clsStr;
                        text(ctx, clipped, x, y + rowH / 2, 10, sel ? hexA(C.activeFg, 0.78) : C.violet);
                    }
                }
            }

            /* Dimensions on right */
            text(ctx, node.w + "×" + node.h, w - 8, y + rowH / 2, 9, sel ? hexA(C.activeFg, 0.7) : C.dim, "right");

            p.hitRows.push({ y, h: rowH, id: node.id, hasKids, toggleX: toggleX, toggleW: 16 });
        }

        /* Subtle vertical scrollbar indicator on right edge of tree */
        const totalH = rows.length * rowH;
        if (totalH > viewH) {
            const thumbH = Math.max(24, (viewH / totalH) * viewH);
            const thumbY = topY + (p.scroll / (totalH - viewH)) * (viewH - thumbH);
            ctx.fillStyle = C.guide;
            ctx.fillRect(w - 4, thumbY, 3, thumbH, 1.5);
        }

        text(ctx, rows.length + " nodes", w - 10, 14, 10, C.dim, "right");
    }

    /* --- RIGHT SIDEBAR BOTTOM: SELECTED NODE INSPECTOR --- */
    function drawNode(p) {
        if (!Insp.dirty.node) return;
        Insp.dirty.node = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w;
        p.hits = [];

        /* Sub-tabs: Styles | Props | NSS */
        let x = 8;
        for (const s of NODE_SUBS) {
            const tw = textWidth(ctx, s.label, 11) + 14;
            const active = Insp.nodeSub == s.key;
            const r = { x, y: 32, w: tw, h: 22, kind: "nodesub", id: s.key };
            if (active) {
                ctx.fillStyle = C.activeBg;
                ctx.fillRect(r.x, r.y, r.w, r.h, 4);
            }
            text(ctx, s.label, r.x + r.w / 2, r.y + 11.5, 11, active ? C.activeFg : C.dim, "center");
            p.hits.push(r);
            x += tw + 4;
        }

        const info = Insp.nodeInfo;
        if (info) {
            const badge = info.nativePaint ? "NATIVE SKIA" : "JS PAINT";
            const bCol = info.nativePaint ? C.green : C.amber;
            HUD.pill(ctx, w - (textWidth(ctx, badge, 10) + 12) - 8, 34, badge, bCol, false);
        }
        if (Insp.twStats) {
            const tw = Insp.twStats;
            const hits = tw.l1Hits || 0, misses = tw.l1Misses || 0, entries = tw.l1Entries || 0;
            const rate = (hits + misses) > 0 ? Math.round(hits * 100 / (hits + misses)) : 100;
            text(ctx, "TW L1: " + entries + " (" + rate + "%)", w - 10, 14, 10, C.dim, "right");
        }

        /* Live Tailwind / NSS Class Chips */
        if (Insp.nodeSub == "styles") {
            let px = 8, py = 60;
            const classes = (info && info.classes) ? info.classes : [];
            if (!classes.length) {
                text(ctx, "No classes on element", 10, 70, 10, C.dim);
            } else {
                for (let i = 0; i < classes.length; i++) {
                    const c = classes[i];
                    const col = c.kind == "nss" ? C.violet : C.text;
                    const label = c.name + " ×";
                    const pw = textWidth(ctx, label, 10) + 12;
                    if (px + pw > w - 8) { px = 8; py += 21; }
                    if (py > 98) break;
                    ctx.fillStyle = C.header;
                    ctx.fillRect(px, py, pw, 18, 4);
                    ctx.strokeStyle = C.line;
                    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, 17, 4);
                    text(ctx, c.name, px + 6, py + 9.5, 10, col);
                    text(ctx, "×", px + pw - 8, py + 9.5, 10, C.dim, "center");
                    p.hits.push({ x: px, y: py, w: pw, h: 18, kind: "rmclass", index: i, name: c.name });
                    px += pw + 4;
                }
            }
        }
    }

    /* --- PERFORMANCE -> TELEMETRY (4 Gauges + 8-stage renderMs + Live Frame Stream) --- */
    function drawTelemetry(p, now) {
        HUD.frame(p, C.cyan, now);
        const ctx = p.ctx, w = p.w, h = p.h;
        const st = Insp.stats || computeStats();
        p.frameHits = [];

        const padX = 16, gap = 12;
        const cardW = Math.floor((w - padX * 2 - gap * 3) / 4);
        const cardY = 14, cardH = 146;
        const rr = Math.min(38, Math.max(26, Math.floor(cardW * 0.18)));

        const fpsCol = st.fps >= 55 ? C.green : st.fps >= 30 ? C.amber : C.red;
        const rCol = st.renderMs <= 4 ? C.green : st.renderMs <= 12 ? C.amber : C.red;
        const memCol = st.rssMB < 400 ? C.hi : st.rssMB < 900 ? C.amber : C.red;
        const tw = Insp.twStats;
        const twHits = tw ? (tw.l1Hits || 0) : 0, twMiss = tw ? (tw.l1Misses || 0) : 0;
        const twRate = (twHits + twMiss) > 0 ? Math.round(twHits * 100 / (twHits + twMiss)) : 100;
        const budgetPct = Math.round(clamp(st.renderMs / 16.67, 0, 1) * 100);

        const cards = [
            { frac: clamp(st.fps / 165, 0, 1), val: String(st.fps), label: "FPS", col: fpsCol, sub: st.dtAvg ? st.dtAvg.toFixed(1) + " ms" : "—" },
            { frac: clamp(st.renderMs / 16.67, 0, 1), val: st.renderMs.toFixed(2), label: "RENDER LOOP", col: rCol, sub: "ms active" },
            { frac: clamp(st.rssMB / 512, 0, 1), val: Math.round(st.rssMB) + "M", label: "MEMORY", col: memCol, sub: "heap " + Math.round(st.heapMB) + "M · gpu " + Math.round(st.surfMB) + "M" },
            { frac: budgetPct / 100, val: budgetPct + "%", label: "60Hz BUDGET", col: budgetPct < 60 ? C.green : C.amber, sub: tw ? "TW " + (tw.l1Entries || 0) + " (" + twRate + "%)" : "16.67 ms" }
        ];
        for (let i = 0; i < 4; i++) {
            const cx0 = padX + i * (cardW + gap);
            HUD.card(ctx, cx0, cardY, cardW, cardH, 6, C.card, C.line);
            const g = cards[i];
            HUD.ring(ctx, cx0 + cardW / 2, cardY + 62, rr, g.frac, g.val, g.label, g.col, g.sub);
        }

        const pipeY = cardY + cardH + 12, pipeH = 72;
        const pipeW = w - padX * 2;
        HUD.card(ctx, padX, pipeY, pipeW, pipeH, 6, C.card, C.line);
        text(ctx, "ACTIVE RENDER PIPELINE (EXCL. VSYNC)", padX + 12, pipeY + 15, 10, C.dim);
        const fs = st.st, last = st.last;
        const vals = [
            { label: "JS",       v: fs ? (fs.jsMs || 0)          : (last ? last.js || 0 : 0),       col: "#d97706" },
            { label: "Layout",   v: fs ? (fs.layoutMs || 0)      : (last ? last.layout || 0 : 0),   col: "#7c3aed" },
            { label: "Layerize", v: fs ? (fs.layerizeMs || 0)    : (last ? last.layerize || 0 : 0), col: "#db2777" },
            { label: "Compose",  v: fs ? (fs.compositionMs || 0) : (last ? last.comp || 0 : 0),     col: "#16a34a" },
            { label: "Draw",     v: fs ? (fs.drawMs || 0)        : (last ? last.draw || 0 : 0),     col: "#3f3f46" },
            { label: "Flush",    v: fs ? (fs.flushMs || 0)       : (last ? last.flush || 0 : 0),    col: "#71717a" },
            { label: "Events",   v: fs ? (fs.eventsMs || 0)      : (last ? last.events || 0 : 0),   col: "#0d9488" },
            { label: "GPU Wait", v: fs ? (fs.gpuWaitMs || 0)     : (last ? last.wait || 0 : 0),     col: "#dc2626" }
        ];
        const total = Math.max(0.01, vals.reduce((a, b) => a + b.v, 0));
        const bx0 = padX + 12, bw0 = pipeW - 24, by0 = pipeY + 26;
        ctx.fillStyle = C.header;
        ctx.fillRect(bx0, by0, bw0, 14, 4);
        let bx = bx0;
        for (const item of vals) {
            const segW = (item.v / total) * bw0;
            if (segW >= 1.5) { ctx.fillStyle = item.col; ctx.fillRect(bx, by0, segW, 14, 2); bx += segW; }
        }
        let lx = bx0;
        const ly = pipeY + 54;
        for (const item of vals) {
            ctx.fillStyle = item.col;
            ctx.fillRect(lx, ly - 3.5, 7, 7, 2);
            const lbl = item.label + " " + item.v.toFixed(2) + "ms";
            text(ctx, lbl, lx + 11, ly, 10, C.text);
            lx += textWidth(ctx, lbl, 10) + 18;
            if (lx > w - 100) break;
        }

        const scY = pipeY + pipeH + 12;
        const scH = Math.max(120, h - scY - 14);
        HUD.card(ctx, padX, scY, pipeW, scH, 6, C.card, C.line);
        text(ctx, "LIVE FRAME STREAM", padX + 12, scY + 16, 10, C.hi);
        text(ctx, "click any bar to open in X-Ray", padX + pipeW - 12, scY + 16, 10, C.dim, "right");

        const streamX = padX + 12, streamY = scY + 28, streamW = pipeW - 24, streamH = scH - 40;
        ctx.fillStyle = C.surface;
        ctx.fillRect(streamX, streamY, streamW, streamH, 4);
        ctx.strokeStyle = C.line;
        ctx.strokeRect(streamX + 0.5, streamY + 0.5, streamW - 1, streamH - 1, 4);

        const maxMs = 24;
        const y60 = streamY + streamH - (16.67 / maxMs) * streamH;
        const y165 = streamY + streamH - (6.06 / maxMs) * streamH;
        ctx.fillStyle = hexA(C.red, 0.35);
        ctx.fillRect(streamX + 2, y60, streamW - 4, 1);
        text(ctx, "16.7ms (60Hz)", streamX + streamW - 8, y60 - 7, 9, C.red, "right");
        ctx.fillStyle = hexA(C.green, 0.35);
        ctx.fillRect(streamX + 2, y165, streamW - 4, 1);
        text(ctx, "6.1ms (165Hz)", streamX + streamW - 8, y165 - 7, 9, C.green, "right");

        const frames = Insp.frames;
        const barStep = 5;
        const count = Math.min(frames.length, Math.floor((streamW - 8) / barStep));
        const start = frames.length - count;
        for (let i = 0; i < count; i++) {
            const f = frames[start + i];
            const fx = streamX + 4 + i * barStep;
            let fy = streamY + streamH - 1;
            for (const step of STEPS) {
                if (step.key == "paint") continue;
                const v = f[step.key] || 0;
                if (v <= 0) continue;
                const sh = clamp((v / maxMs) * streamH, 0.8, streamH - 2);
                fy -= sh;
                ctx.fillStyle = step.color;
                ctx.fillRect(fx, fy, barStep - 1.5, sh, 1);
            }
            p.frameHits.push({ x: fx, y: streamY, w: barStep, h: streamH, frame: f, prev: start + i > 0 ? frames[start + i - 1] : null });
        }
    }

    /* --- STORES (PINIA) --- */
    function drawStores(p) {
        if (!Insp.dirty.stores) return;
        Insp.dirty.stores = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w, h = p.h;
        p.hits = [];
        const leftW = 190;
        const rightW = Math.min(340, Math.max(220, Math.round(w * 0.34)));
        const rightX = w - rightW;
        ctx.fillStyle = C.line;
        ctx.fillRect(leftW, 1, 1, h - 2);
        ctx.fillRect(rightX, 1, 1, h - 2);

        text(ctx, "STORES", 10, 16, 10, C.dim);
        const list = Insp.store.stores || [];
        if (!list.length) text(ctx, "No stores registered", 10, 40, 11, C.dim);
        let y = 30;
        for (const st of list) {
            const sel = st.id === Insp.selectedStore;
            const r = { x: 6, y, w: leftW - 12, h: 30, kind: "store", id: st.id };
            ctx.fillStyle = sel ? C.activeBg : C.surface;
            ctx.fillRect(r.x, r.y, r.w, r.h, 5);
            text(ctx, st.id, r.x + 8, r.y + 11, 11, sel ? C.activeFg : C.hi);
            text(ctx, Object.keys(st.state || {}).length + " keys", r.x + 8, r.y + 22, 9, sel ? hexA(C.activeFg, 0.7) : C.dim);
            p.hits.push(r);
            y += 34;
        }
        if (Insp.selectedStore) {
            const rb = HUD.button(ctx, 10, h - 32, "$reset store", false, C.amber);
            p.hits.push(Object.assign(rb, { kind: "resetStore", id: Insp.selectedStore }));
        }

        text(ctx, "TIME-TRAVEL TIMELINE", rightX + 10, 16, 10, C.dim);
        const hist = (Insp.store.history || []).slice().reverse();
        let hy = 30;
        for (const ev of hist.slice(0, Math.floor((h - 38) / 36))) {
            const r = { x: rightX + 8, y: hy, w: rightW - 16, h: 32, kind: "travel", index: ev.index };
            HUD.card(ctx, r.x, r.y, r.w, r.h, 5, C.surface, C.line);
            const col = ev.kind == "action" ? C.violet : ev.kind == "initial" ? C.green : C.hi;
            text(ctx, "#" + ev.index + " " + (ev.storeId || "init") + " " + (ev.name || ev.kind), r.x + 8, r.y + 11, 10, col);
            if (ev.summary) text(ctx, ev.summary.slice(0, 38), r.x + 8, r.y + 23, 9, C.dim);
            text(ctx, "Restore", r.x + r.w - 8, r.y + 11, 9, C.dim, "right");
            p.hits.push(r);
            hy += 36;
        }
    }

    /* --- ROUTER --- */
    function drawRouter(p) {
        if (!Insp.dirty.router) return;
        Insp.dirty.router = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w;
        p.hits = [];
        const r = Insp.router || { active: false };
        if (!r.active) {
            text(ctx, "No active Router detected in target application.", 16, 36, 11, C.dim);
            return;
        }
        const bBack = HUD.button(ctx, 14, 14, "← Back", r.canGoBack, C.activeBg);
        const bFwd = HUD.button(ctx, bBack.x + bBack.w + 6, 14, "Forward →", r.canGoForward, C.activeBg);
        p.hits.push(Object.assign(bBack, { kind: "nav", action: "back" }));
        p.hits.push(Object.assign(bFwd, { kind: "nav", action: "forward" }));

        const cy = 50;
        HUD.card(ctx, 14, cy, w - 28, 106, 6, C.card, C.line);
        text(ctx, "ACTIVE ROUTE", 26, cy + 16, 10, C.dim);
        const routes = r.routes || [];
        if (routes.length) {
            const stepCount = Math.min(routes.length, 8);
            const sx0 = 34, sx1 = Math.min(w - 40, sx0 + (stepCount - 1) * 70);
            const sy = cy + 40;
            const sGap = stepCount > 1 ? (sx1 - sx0) / (stepCount - 1) : 0;
            ctx.strokeStyle = C.line;
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(sx0, sy); ctx.lineTo(sx1, sy); ctx.stroke();
            for (let i = 0; i < stepCount; i++) {
                const rt = routes[i];
                const nx = sx0 + i * sGap;
                const isCur = rt.path === r.path || rt.name === r.name;
                ctx.fillStyle = isCur ? C.activeBg : C.surface;
                ctx.beginPath(); ctx.arc(nx, sy, 9, 0, 6.2832); ctx.fill();
                ctx.strokeStyle = isCur ? C.activeBg : C.guide; ctx.stroke();
                text(ctx, String(i + 1), nx, sy + 0.5, 10, isCur ? C.activeFg : C.dim, "center");
                if (!rt.path.includes(":") && rt.path !== "*") p.hits.push({ x: nx - 11, y: sy - 11, w: 22, h: 22, kind: "push", path: rt.path });
            }
        }
        text(ctx, r.fullPath || r.path || "/", 26, cy + 70, 15, C.hi);
        text(ctx, "name: " + (r.name || "—") + "  params: " + JSON.stringify(r.params || {}) + "  query: " + JSON.stringify(r.query || {}), 26, cy + 90, 10, C.dim);

        const lowerY = cy + 118;
        const leftW = Math.round((w - 40) * 0.56);
        const rightX = 14 + leftW + 12;
        const rightW = w - rightX - 14;
        const lowerH = Math.max(160, p.h - lowerY - 14);
        HUD.card(ctx, 14, lowerY, leftW, lowerH, 6, C.card, C.line);
        text(ctx, "REGISTERED ROUTES", 26, lowerY + 16, 10, C.dim);
        let ry = lowerY + 32;
        for (let i = 0; i < routes.length; i++) {
            const rt = routes[i];
            const box = { x: 22, y: ry, w: leftW - 16, h: 26, kind: "push", path: rt.path };
            const active = rt.path === r.path || rt.name === r.name;
            ctx.fillStyle = active ? C.activeBg : C.surface;
            ctx.fillRect(box.x, box.y, box.w, box.h, 5);
            text(ctx, (i + 1) + ". " + rt.path, box.x + 10, box.y + 13, 11, active ? C.activeFg : C.hi);
            if (rt.name) text(ctx, rt.name, box.x + box.w - 10, box.y + 13, 10, active ? hexA(C.activeFg, 0.75) : C.dim, "right");
            if (!rt.path.includes(":") && rt.path !== "*") p.hits.push(box);
            ry += 30;
        }
        HUD.card(ctx, rightX, lowerY, rightW, lowerH, 6, C.card, C.line);
        text(ctx, "HISTORY", rightX + 12, lowerY + 16, 10, C.dim);
        let hy = lowerY + 34;
        for (const hItem of (r.history || []).slice().reverse().slice(0, 14)) {
            text(ctx, "• " + hItem, rightX + 12, hy + 8, 11, C.text);
            hy += 20;
        }
    }

    /* --- CONSOLE & REPL --- */
    function drawConsole(p) {
        if (!Insp.dirty.console) return;
        Insp.dirty.console = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w, h = p.h;
        p.hits = [];
        let fx = 10;
        for (const lv of ["all", "log", "warn", "error"]) {
            const b = HUD.button(ctx, fx, 10, lv.toUpperCase(), Insp.logFilter == lv && !Insp.showEvents, lv == "error" ? C.red : lv == "warn" ? C.amber : C.activeBg);
            p.hits.push(Object.assign(b, { kind: "filter", id: lv }));
            fx += b.w + 5;
        }
        const bEv = HUD.button(ctx, fx + 6, 10, "Events (" + Insp.events.length + ")", Insp.showEvents, C.violet);
        p.hits.push(Object.assign(bEv, { kind: "toggleEvents" }));
        const bClr = HUD.button(ctx, w - 64, 10, "Clear", false);
        p.hits.push(Object.assign(bClr, { kind: "clear" }));
        ctx.fillStyle = C.line;
        ctx.fillRect(1, 38, w - 2, 1);

        const listY = 44, listH = h - listY - 40, rowH = 20;
        const maxRows = Math.max(1, Math.floor(listH / rowH));
        if (Insp.showEvents) {
            let y = listY;
            for (const ev of Insp.events.slice(-maxRows)) {
                text(ctx, "[" + (ev.kind || "ev") + "]", 12, y + 10, 10, C.violet);
                text(ctx, String(ev.name || ""), 86, y + 10, 10, C.hi);
                text(ctx, String(ev.detail || ""), 220, y + 10, 10, C.dim);
                y += rowH;
            }
        } else {
            const items = Insp.log.filter((l) => Insp.logFilter == "all" || l.level == Insp.logFilter || l.level == "in" || l.level == "out");
            let y = listY;
            for (const l of items.slice(-maxRows)) {
                const col = l.level == "error" ? C.red : l.level == "warn" ? C.amber : l.level == "in" ? C.dim : l.level == "out" ? C.green : C.text;
                if (l.level == "error") { ctx.fillStyle = hexA(C.red, 0.08); ctx.fillRect(4, y, w - 8, rowH - 1); }
                const txt = (l.args || []).map((a) => a.text !== undefined ? a.text : a.preview || JSON.stringify(a)).join(" ");
                text(ctx, txt.slice(0, Math.floor((w - 24) / 6.8)), 12, y + 10, 11, col);
                y += rowH;
            }
        }
    }

    /* }}} */
    /* {{{ Build, Visibility & Resizable Infinite-Canvas Layout */

    function build() {
        root = document.canvas;
        barH = (window.customTitleBar && window.titleBarStyle == "nidium") ? 32 : 0;

        P.bg = HUD.panel(root, "", "", null);
        P.rail = HUD.panel(root, "", "", drawRail);
        P.bar = HUD.panel(root, "", "", drawBar);

        /* Center Full-Screen Viewport Stage (switches cleanly between all 6 views!) */
        P.stage = HUD.panel(root, "", "", (p, now) => {
            switch (Insp.view) {
                case "holo": p.holo.draw(now); break;
                case "perf":
                    if (Insp.perfSub == "telemetry") drawTelemetry(p, now);
                    else if (Insp.perfSub == "xray") p.xray.draw(now);
                    else if (Insp.perfSub == "profile") p.profile.draw(now, targetNow(), Insp.frames);
                    else if (Insp.perfSub == "memory") p.memory.draw(now, targetNow(), Insp.frames);
                    else if (Insp.perfSub == "gpu") p.gpu.draw(now, targetNow(), Insp.frames);
                    break;
                case "stores": drawStores(p); break;
                case "router": drawRouter(p); break;
                case "console": drawConsole(p); break;
                case "audio": p.sound.draw(now, targetNow()); break;
            }
        });
        P.stage.dotGrid = true;
        P.stage.holo = new Holo(P.stage);
        P.stage.holo.onHover = (id) => { Insp.hovered = id; highlight(id); markDirty("tree"); };
        P.stage.holo.onPick = (id) => { if (!Insp.rightOpen) { Insp.rightOpen = true; layout(); } selectElement(id); };
        P.stage.xray = new XRay(P.stage);
        P.stage.xray.onClose = () => setPerfSub("telemetry");
        P.stage.xray.onPick = (id) => selectElement(id);
        P.stage.profile = new ProfileView(P.stage);
        P.stage.memory = new MemoryView(P.stage);
        P.stage.gpu = new GPUView(P.stage);
        P.stage.sound = new SoundView(P.stage);

        /* Right Resizable Sidebar: TreeView (top) + Node Inspector (bottom) */
        P.tree = HUD.panel(root, "Elements", "", drawTree);
        P.node = HUD.panel(root, "Inspector", "", drawNode);

        /* Tooltip overlay for left icon rail */
        P.tip = HUD.panel(root, "", "", null);
        P.tip.canvas.pointerEvents = false;
        P.tip.chrome.pointerEvents = false;

        createWidgets();
        bindMouse();
        syncVisibility();
        layout();
    }

    function drawTooltip(item) {
        if (!P.tip) return;
        if (!item) { HUD.setVisible(P.tip, false); return; }
        HUD.setVisible(P.tip, true);
        const tw = textWidth(P.tip.ctx, item.label, 11) + 18;
        HUD.place(P.tip, RAIL_W + 6, barH + item.y + 4, tw, 24);
        const ctx = P.tip.ctx;
        ctx.clearRect(0, 0, tw, 24);
        ctx.fillStyle = C.activeBg;
        ctx.fillRect(0, 0, tw, 24, 5);
        text(ctx, item.label, tw / 2, 12.5, 11, C.activeFg, "center");
    }

    function syncVisibility() {
        const v = Insp.view;
        const rOpen = Insp.rightOpen;
        HUD.setVisible(P.bg, true);
        HUD.setVisible(P.rail, true);
        HUD.setVisible(P.bar, true);
        HUD.setVisible(P.stage, true);
        HUD.setVisible(P.tree, rOpen);
        HUD.setVisible(P.node, rOpen);

        W.treeFilter.visible = rOpen;
        W.twInput.visible = rOpen && Insp.nodeSub == "styles";
        W.boxModel.visible = rOpen && Insp.nodeSub == "styles";
        W.elScroll.visible = rOpen;
        W.storeScroll.visible = (v == "stores");
        W.routerInput.visible = (v == "router" && !!Insp.router.active);
        W.repl.visible = (v == "console");
        if (v != "console") W.suggest.hide_();
    }

    let sashX = 0, splitY = 0;

    function layout() {
        const Ww = window.innerWidth || 1440;
        const Wh = window.innerHeight || 900;
        const y0 = barH;
        const H = Math.max(200, Wh - y0);

        HUD.place(P.bg, 0, y0, Ww, H);
        HUD.background(P.bg);
        HUD.place(P.rail, 0, y0, RAIL_W, H);

        const rightW = Insp.rightOpen ? clamp(Insp.rightW, 260, Math.min(680, Math.floor(Ww * 0.55))) : 0;
        const stageX = RAIL_W;
        const stageW = Math.max(300, Ww - RAIL_W - rightW);
        sashX = stageX + stageW;

        HUD.place(P.bar, stageX, y0, stageW, TOP_H);
        HUD.place(P.stage, stageX, y0 + TOP_H, stageW, H - TOP_H);

        const placeW = (el, x, y, w, h) => {
            el.style.left = Math.round(x);
            el.style.top = Math.round(y);
            el.style.width = Math.max(10, Math.round(w));
            el.style.height = Math.max(10, Math.round(h));
        };

        /* Center stage overlays */
        const sLeftW = 190, sRightW = Math.min(340, Math.max(220, Math.round(stageW * 0.34)));
        placeW(W.storeScroll, stageX + sLeftW + 4, y0 + TOP_H + 8, Math.max(100, stageW - sLeftW - sRightW - 8), Math.max(60, H - TOP_H - 16));
        placeW(W.routerInput, stageX + 186, y0 + TOP_H + 12, Math.max(140, stageW - 202), 26);
        placeW(W.repl, stageX + 10, y0 + H - 34, stageW - 20, 26);

        /* Right Resizable Sidebar (Tree top + Node bottom) */
        if (Insp.rightOpen) {
            const rx = sashX;
            const treeH = clamp(Math.round(H * Insp.treeRatio), 160, H - 220);
            const nodeH = H - treeH;
            splitY = y0 + treeH;

            HUD.place(P.tree, rx, y0, rightW, treeH);
            HUD.place(P.node, rx, splitY, rightW, nodeH);

            placeW(W.treeFilter, rx + 8, y0 + 32, rightW - 16, 26);
            const isStyles = Insp.nodeSub == "styles";
            placeW(W.twInput, rx + 8, splitY + 106, rightW - 16, 26);
            placeW(W.boxModel, rx + 8, splitY + 136, rightW - 16, 138);
            const scrollTop = splitY + (isStyles ? 278 : 60);
            placeW(W.elScroll, rx + 4, scrollTop, rightW - 8, Math.max(60, y0 + H - scrollTop - 4));
        }

        markDirty("rail", "bar", "tree", "node", "stores", "router", "console");
    }

    /* }}} */
    /* {{{ Mouse, Resizable Sashes & Keyboard */

    function handleTool(id) {
        if (id == "pick") setPick(!Insp.pick);
        else if (id == "heat") setHeat(!Insp.heat);
        else if (id == "record") setRecording(!Insp.recording);
        else if (id == "pause") setPaused(!Insp.paused);
        else if (id == "reload") reloadTarget();
        else if (id == "find") { if (!Insp.rightOpen) { Insp.rightOpen = true; syncVisibility(); layout(); } UI.focus(W.treeFilter); }
        else if (id == "sidebar") { Insp.rightOpen = !Insp.rightOpen; syncVisibility(); layout(); markDirty("rail"); }
        else if (id == "theme") setMode(Insp.mode == "light" ? "dark" : "light");
    }

    function bindMouse() {
        P.rail.mouse = (type, x, y) => {
            const hit = (P.rail.hits || []).find((r) => inRect(r, x, y));
            if (type == "move") {
                const next = hit ? hit.kind + ":" + hit.id : "";
                if (next !== P.rail.hoverId) { P.rail.hoverId = next; markDirty("rail"); drawTooltip(hit || null); }
            } else if (type == "leave") {
                if (P.rail.hoverId) { P.rail.hoverId = ""; markDirty("rail"); drawTooltip(null); }
            } else if (type == "down" && hit) {
                if (hit.kind == "view") setView(hit.id);
                else if (hit.kind == "tool") handleTool(hit.id);
            }
        };

        P.bar.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.bar.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "perfsub") setPerfSub(hit.id);
            else if (hit.kind == "tool") handleTool(hit.id);
        };

        P.tree.mouse = (type, x, y) => {
            const hit = (P.tree.hitRows || []).find((r) => y >= r.y && y < r.y + r.h);
            if (type == "move") {
                const hid = hit ? hit.id : 0;
                if (hid !== Insp.hovered) { Insp.hovered = hid; highlight(hid); markDirty("tree"); }
            } else if (type == "leave") {
                if (Insp.hovered) { Insp.hovered = 0; highlight(0); markDirty("tree"); }
            } else if (type == "down" && hit) {
                if (hit.hasKids && x >= hit.toggleX && x <= hit.toggleX + hit.toggleW) {
                    if (Insp.collapsed.has(hit.id)) Insp.collapsed.delete(hit.id);
                    else Insp.collapsed.add(hit.id);
                    markDirty("tree");
                } else {
                    selectElement(hit.id);
                }
            }
        };
        P.tree.canvas.scrollableY = true;
        P.tree.canvas.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            P.tree.scroll = (P.tree.scroll || 0) + dy * 0.5;
            P.tree.canvas.scrollTop = 0;
            markDirty("tree");
        });

        P.node.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.node.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "nodesub") setNodeSub(hit.id);
            else if (hit.kind == "rmclass" && Insp.selected && Insp.nodeInfo) {
                const kept = (Insp.nodeInfo.classes || []).filter((_, idx) => idx !== hit.index).map((c) => c.name).join(" ");
                agent("setClasses", Insp.selected, kept).then(() => { refreshNode(Insp.selected); refreshTree(); refreshTailwindStats(); }).catch(() => {});
            }
        };

        P.stage.mouse = (type, x, y, e) => {
            if (Insp.view == "holo") P.stage.holo.mouse(type, x, y, e);
            else if (Insp.view == "perf") {
                if (Insp.perfSub == "telemetry") {
                    if (type == "down") {
                        const fh = (P.stage.frameHits || []).find((r) => inRect(r, x, y));
                        if (fh) openXRay(fh.frame, fh.prev);
                    }
                } else if (Insp.perfSub == "xray") P.stage.xray.mouse(type, x, y, e);
                else if (Insp.perfSub == "profile") P.stage.profile.mouse(type, x, y, e);
                else if (Insp.perfSub == "memory") P.stage.memory.mouse(type, x, y, e);
                else if (Insp.perfSub == "gpu") P.stage.gpu.mouse(type, x, y, e);
            } else if (Insp.view == "stores" && type == "down") {
                const hit = (P.stage.hits || []).find((r) => inRect(r, x, y));
                if (!hit) return;
                if (hit.kind == "store") { Insp.selectedStore = hit.id; updateStorePropsWidget(); markDirty("stores"); }
                else if (hit.kind == "resetStore") agent("resetStore", hit.id).then(() => refreshStores()).catch(() => {});
                else if (hit.kind == "travel") travel(hit.index);
            } else if (Insp.view == "router" && type == "down") {
                const hit = (P.stage.hits || []).find((r) => inRect(r, x, y));
                if (!hit) return;
                if (hit.kind == "nav") agent("routerNav", hit.action).then(() => refreshRouter()).catch(() => {});
                else if (hit.kind == "push") agent("routerNav", "push", hit.path).then(() => refreshRouter()).catch(() => {});
            } else if (Insp.view == "console" && type == "down") {
                const hit = (P.stage.hits || []).find((r) => inRect(r, x, y));
                if (!hit) return;
                if (hit.kind == "filter") { Insp.showEvents = false; Insp.logFilter = hit.id; markDirty("console"); }
                else if (hit.kind == "toggleEvents") { Insp.showEvents = !Insp.showEvents; markDirty("console"); }
                else if (hit.kind == "clear") { Insp.log = []; Insp.events = []; markDirty("console"); }
            } else if (Insp.view == "audio") P.stage.sound.mouse(type, x, y, e);
        };
        P.stage.canvas.scrollableY = true;
        P.stage.canvas.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            if (dy) {
                if (Insp.view == "holo") P.stage.holo.mouse("wheel", 0, 0, { deltaY: dy, shiftKey: Insp.shift });
                else if (Insp.view == "perf" && Insp.perfSub == "xray") P.stage.xray.mouse("wheel", 0, 0, { deltaY: dy });
                else if (Insp.view == "perf" && Insp.perfSub == "memory") P.stage.memory.mouse("wheel", 0, 0, { deltaY: dy });
                else if (Insp.view == "perf" && Insp.perfSub == "profile") P.stage.profile.mouse("wheel", 0, 0, { deltaY: dy });
            }
            P.stage.canvas.scrollTop = 0;
        });

        let captured = null, overPanel = null, draggingSash = null;
        const activePanels = () => [P.rail, P.bar, P.stage, P.tree, P.node].filter((p) => p && p.visible);
        const panelAt = (x, y) => {
            const list = activePanels();
            for (let i = list.length - 1; i >= 0; i--) {
                const p = list[i];
                if (x >= p.x && y >= p.y && x < p.x + p.w && y < p.y + p.h) return p;
            }
            return null;
        };
        const ownTarget = (e, p) => e.target === p.canvas || e.target === p.chrome || e.target === root;
        const posOf = (e) => [e.x !== undefined ? e.x : e.clientX, e.y !== undefined ? e.y : e.clientY];

        root.addEventListener("mousedown", (e) => {
            const [x, y] = posOf(e);
            if (y < barH) return;
            /* Check right-sidebar horizontal resize sash (6px grab zone) */
            if (Insp.rightOpen && Math.abs(x - sashX) <= 5) {
                draggingSash = "right";
                return;
            }
            /* Check right-sidebar vertical split sash between Tree and Node Inspector */
            if (Insp.rightOpen && x > sashX && Math.abs(y - splitY) <= 5) {
                draggingSash = "split";
                return;
            }
            const p = panelAt(x, y);
            if (p && p.mouse && ownTarget(e, p)) {
                captured = p;
                p.mouse("down", x - p.x, y - p.y, e);
            }
        });
        root.addEventListener("mousemove", (e) => {
            const [x, y] = posOf(e);
            if (draggingSash == "right") {
                const Ww = window.innerWidth || 1440;
                Insp.rightW = clamp(Ww - x, 260, Math.min(680, Math.floor(Ww * 0.55)));
                layout();
                return;
            }
            if (draggingSash == "split") {
                const H = Math.max(200, (window.innerHeight || 900) - barH);
                Insp.treeRatio = clamp((y - barH) / H, 0.22, 0.78);
                layout();
                return;
            }
            if (captured) { captured.mouse("move", x - captured.x, y - captured.y, e); return; }
            const p = panelAt(x, y);
            const over = p && p.mouse && ownTarget(e, p) ? p : null;
            if (overPanel && overPanel !== over) overPanel.mouse("leave", 0, 0, e);
            overPanel = over;
            if (over) over.mouse("move", x - over.x, y - over.y, e);
        });
        root.addEventListener("mouseup", (e) => {
            const [x, y] = posOf(e);
            if (draggingSash) { draggingSash = null; return; }
            if (captured) captured.mouse("up", x - captured.x, y - captured.y, e);
            captured = null;
        });

        window.addEventListener("keydown", (e) => {
            if (e.keyCode == 16) Insp.shift = true;
            if (Insp.view == "perf" && Insp.perfSub == "xray" && !(UI.focused && UI.focused()) && P.stage.xray.key(e)) return;
            if (e.ctrlKey && e.keyCode >= 49 && e.keyCode < 49 + VIEWS.length) setView(VIEWS[e.keyCode - 49].key);
            else if (e.ctrlKey && e.keyCode == 80) handleTool("find");
            else if (e.ctrlKey && e.shiftKey && e.keyCode == 67) setPick(!Insp.pick);
            else if (e.keyCode == 27 && Insp.pick) setPick(false);
        });
        window.addEventListener("keyup", (e) => { if (e.keyCode == 16) Insp.shift = false; });
        window.addEventListener("resize", () => layout());
    }

    /* }}} */
    /* {{{ High-FPS Render Loop (draws ONLY active & dirty panels) */

    function loop() {
        requestAnimationFrame(loop);
        const now = Date.now();
        Insp.stats = computeStats();

        if (Insp.dirty.rail) P.rail.draw(P.rail, now);
        if (Insp.dirty.bar) P.bar.draw(P.bar, now);
        if (Insp.rightOpen) {
            if (Insp.dirty.tree) P.tree.draw(P.tree, now);
            if (Insp.dirty.node) P.node.draw(P.node, now);
        }

        const animated = Insp.view == "holo" || Insp.view == "perf" || Insp.view == "audio";
        if (animated || Insp.dirty[Insp.view]) {
            P.stage.draw(P.stage, now);
        }
    }

    window.addEventListener("ready", () => {
        build();
        requestAnimationFrame(loop);
        const argv = typeof process != "undefined" && process.argv || [];
        const target = argv.map((a) => /^--target=(.+)$/.exec(a)).find(Boolean);
        const arg = (window.location && window.location.href || "").match(/[?&]ws=([^&]+)/);
        connect(Insp.wsURL || (target ? target[1] : arg ? "ws://" + decodeURIComponent(arg[1]) + "/" : Insp.url));
    });

    Insp.setView = setView;
    Insp.setMode = setMode;
    Insp.setPerfSub = setPerfSub;
    Insp.setNodeSub = setNodeSub;
    Insp.openXRay = openXRay;
    Insp.setPaused = setPaused;
    Insp.refreshTree = refreshTree;
    Insp.selectElement = selectElement;
    Insp.highlight = highlight;
    Insp.run = runRepl;
    Insp.addLog = addLog;
    Insp.connect = connect;
    Insp.layout = layout;
    Insp.setHeat = setHeat;
    Insp.setPick = setPick;
    Insp.travel = travel;
})();
