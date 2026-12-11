/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Nidium Inspector — Photoshop-style Pro Dark UI, tabbed architecture, high-FPS.
    - Top bar: vector tool icons (Picker, Reload, Record, Pause, Heat, Find) + grouped tabs
    - Only the active tab is rendered & polled -> 60-165 FPS instead of redrawing 10 panels
    - Tabs: Elements (DOM + Tailwind v4 live classes + NSS 2 + Props + BoxModel + NSS Sheet),
            Performance (Telemetry + Gauges + renderMs + Frame Stream, X-Ray, CPU Profile, Memory, GPU),
            Hologram (3D layer stack), Stores (Pinia live-edit + time-travel), Router, Console, Audio
*/
(function() {
    const { C, STEPS, text, textWidth, hexA, clamp, inRect } = HUD;
    const AGENT = File.readSync("agent.js", { encoding: "utf8" });
    UI.setTheme(Object.assign({}, UI.themes.dark, HUD.theme));

    const TABS = [
        { key: "elements", label: "Elements" },
        { key: "perf",     label: "Performance" },
        { key: "holo",     label: "Hologram" },
        { key: "stores",   label: "Stores" },
        { key: "router",   label: "Router" },
        { key: "console",  label: "Console" },
        { key: "audio",    label: "Audio" }
    ];

    const PERF_SUBS = [
        { key: "telemetry", label: "Telemetry" },
        { key: "xray",      label: "X-Ray" },
        { key: "profile",   label: "CPU Profiler" },
        { key: "memory",    label: "Memory" },
        { key: "gpu",       label: "GPU" }
    ];

    const EL_SUBS = [
        { key: "styles", label: "Styles & Tailwind" },
        { key: "props",  label: "Props & Canvas" },
        { key: "sheet",  label: "NSS Sheet" }
    ];

    const Insp = window.Inspector = {
        cdp: null,
        tab: "elements",
        perfSub: "telemetry",
        elSub: "styles",
        tree: null,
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
        logSearch: "",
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
        dirty: { top: true, subbar: true, tree: true, elRight: true, stores: true, router: true, console: true },
        started: Date.now()
    };

    const P = Insp.panels;
    let root = null;
    let barH = 32;
    let topH = 40;
    let subH = 32;

    /* Helper: mark a static panel dirty so it redraws once on next frame */
    function markDirty(...keys) {
        for (const k of keys) Insp.dirty[k] = true;
    }

    /* {{{ Connection & Smart Tab-Aware Polling */

    function connect(url) {
        Insp.url = url;
        if (Insp.cdp) Insp.cdp.close();
        const cdp = Insp.cdp = new CDPClient(url, AGENT);
        Insp.link = "CONNECTING";
        markDirty("top");
        cdp.on("open", () => { Insp.link = "AGENT"; markDirty("top"); });
        cdp.on("agent", () => {
            Insp.link = "LIVE";
            Insp.linkSince = Date.now();
            Insp.offset = null;
            cdp.agent("info").then((info) => { Insp.info = info; markDirty("top"); }).catch(() => {});
            cdp.agent("record", Insp.recording).catch(() => {});
            if (Insp.heat) cdp.agent("setHeat", true).catch(() => {});
            refreshTree(true);
            refreshStores();
            refreshTailwindStats();
            refreshNSSSheet();
            refreshRouter();
            if (P.holo && P.holo.sound) P.holo.sound.reset();
            if (P.perf && P.perf.gpu) P.perf.gpu.reset();
            if (P.perf && P.perf.memory) P.perf.memory.reset();
            if (P.perf && P.perf.profile) P.perf.profile.reset();
            markDirty("top", "subbar", "tree", "elRight", "stores", "router", "console");
        });
        cdp.on("agent-error", (e) => {
            Insp.link = "ERROR";
            addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: e.error }] });
            markDirty("top");
        });
        cdp.on("close", () => { Insp.link = "LOST"; markDirty("top"); });
        cdp.on("Runtime.consoleAPICalled", (p) => !cdp.agentReady && addLog({
            level: p.type || "log", time: Date.now(),
            args: (p.args || []).map((a) => ({ type: a.type, text: a.value !== undefined ? String(a.value) : a.description || "" }))
        }));
    }

    const ready = () => Insp.cdp && Insp.cdp.agentReady;
    const agent = (...args) => ready() ? Insp.cdp.agent(...args) : Promise.reject(new Error("not connected"));
    const targetNow = () => Insp.offset === null ? 0 : Date.now() - Insp.offset;

    /* Core drain: fast (60ms) when watching live tabs, light (200ms) on static tabs */
    let lastDrain = 0;
    setInterval(() => {
        if (!ready() || Insp.draining) return;
        const fastTab = Insp.tab == "perf" || Insp.tab == "holo" || Insp.tab == "audio" || Insp.pick;
        const interval = fastTab ? 55 : 180;
        if (Date.now() - lastDrain < interval) return;
        lastDrain = Date.now();
        Insp.draining = true;
        const sent = Date.now();
        agent("drain").then((d) => {
            Insp.draining = false;
            const rtt = Date.now() - sent;
            const off = Date.now() - rtt / 2 - d.now;
            Insp.offset = Insp.offset === null ? off : Insp.offset * 0.9 + off * 0.1;
            Insp.native = d.native;
            if (d.logs && d.logs.length) {
                for (const l of d.logs) addLog(l);
            }
            if (d.frames && d.frames.length) {
                if (Insp.tab == "holo" && P.holo && P.holo.holo) {
                    for (let i = d.frames.length - 1; i >= 0; i--) {
                        const f = d.frames[i];
                        if (f.drawn && f.damage) {
                            P.holo.holo.damage(f.damage, Date.now(), f.partial);
                            break;
                        }
                    }
                }
                Insp.frames.push(...d.frames);
                if (Insp.frames.length > 2400) Insp.frames.splice(0, Insp.frames.length - 2400);
                markDirty("top");
            }
            if (d.events && d.events.length) {
                Insp.events.push(...d.events);
                if (Insp.events.length > 600) Insp.events.splice(0, Insp.events.length - 600);
                if (Insp.tab == "console" && Insp.showEvents) markDirty("console");
            }
            if (d.repaints && d.repaints.length && Insp.tab == "holo" && P.holo && P.holo.holo) {
                P.holo.holo.repainted(d.repaints.map((r) => r[0]), Date.now());
            }
            if (d.store && d.store.length) refreshStores();
            if (d.picked) {
                Insp.pick = false;
                setTab("elements");
                selectElement(d.picked);
                refreshTree();
                markDirty("top");
            }
        }, () => { Insp.draining = false; });
    }, 50);

    /* Tab-specific polling (ONLY polls what the currently visible tab needs!) */
    setInterval(() => {
        if (!ready() || Insp.paused) return;
        if (Insp.tab == "holo" && !Insp.pollingLayers) {
            Insp.pollingLayers = true;
            agent("layers").then((l) => {
                Insp.pollingLayers = false;
                Insp.layers = l;
                if (P.holo && P.holo.holo) P.holo.holo.setData(l);
            }, () => { Insp.pollingLayers = false; });
        } else if (Insp.tab == "perf") {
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
                    markDirty("top");
                }, () => { Insp.pollingPerf = false; });
            } else if (Insp.perfSub == "gpu" && !Insp.pollingGPU) {
                Insp.pollingGPU = true;
                agent("gpu").then((g) => {
                    Insp.pollingGPU = false;
                    if (P.perf && P.perf.gpu) P.perf.gpu.setData(g);
                }, () => { Insp.pollingGPU = false; });
            } else if (Insp.perfSub == "memory" && !Insp.pollingMem) {
                Insp.pollingMem = true;
                agent("memstats").then((m) => {
                    Insp.pollingMem = false;
                    if (P.perf && P.perf.memory) P.perf.memory.setData(m);
                }, () => { Insp.pollingMem = false; });
            } else if (Insp.perfSub == "profile") {
                if (P.perf && P.perf.profile) P.perf.profile.tick();
            }
        } else if (Insp.tab == "audio" && !Insp.pollingSound) {
            Insp.pollingSound = true;
            const since = (P.audio && P.audio.sound) ? P.audio.sound.since : 0;
            agent("sound", since).then((s) => {
                Insp.pollingSound = false;
                if (P.audio && P.audio.sound) P.audio.sound.setData(s);
            }, () => { Insp.pollingSound = false; });
        } else if (Insp.tab == "router" && !Insp.pollingRouter) {
            Insp.pollingRouter = true;
            agent("routerInfo").then((r) => {
                Insp.pollingRouter = false;
                Insp.router = r || { active: false };
                markDirty("router");
            }, () => { Insp.pollingRouter = false; });
        }
    }, 150);

    /* Lightweight tree & memory heartbeat */
    setInterval(() => {
        if (!ready() || Insp.paused) return;
        if (Insp.tab == "elements") {
            refreshTree();
            refreshTailwindStats();
        }
        if (Insp.tab != "perf" && !Insp.pollingMemLite) {
            Insp.pollingMemLite = true;
            agent("memory").then((m) => {
                Insp.pollingMemLite = false;
                if (m) {
                    Insp.memory.push({ t: Date.now(), rss: m.rss, heap: m.heapUsed });
                    if (Insp.memory.length > 240) Insp.memory.shift();
                }
            }, () => { Insp.pollingMemLite = false; });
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
            markDirty("elRight");
        }).catch(() => {});
    }

    function refreshTailwindStats() {
        if (!ready()) return;
        agent("tailwindStats").then((st) => {
            Insp.twStats = st;
            markDirty("elRight");
        }).catch(() => {});
    }

    function refreshNSSSheet() {
        if (!ready()) return;
        agent("nssSheet").then((sh) => {
            Insp.nssSheet = sh || {};
            if (Insp.elSub == "sheet") updateNSSWidget();
        }).catch(() => {});
    }

    function refreshStores() {
        if (!ready()) return;
        agent("stores").then((s) => {
            Insp.store = s || { stores: [], history: [] };
            if (!Insp.selectedStore && Insp.store.stores.length) {
                Insp.selectedStore = Insp.store.stores[0].id;
            }
            updateStorePropsWidget();
            markDirty("stores");
        }).catch(() => {});
    }

    function refreshRouter() {
        if (!ready()) return;
        agent("routerInfo").then((r) => {
            Insp.router = r || { active: false };
            markDirty("router");
        }).catch(() => {});
    }

    function selectElement(id) {
        Insp.selected = id;
        if (P.holo && P.holo.holo) P.holo.holo.selected = id;
        refreshNode(id);
        highlight(id);
        markDirty("tree", "elRight");
    }

    function highlight(id) {
        if (!ready()) return;
        if (id) agent("highlight", id).catch(() => {});
        else agent("hideHighlight").catch(() => {});
    }

    function setPick(on) {
        Insp.pick = !!on;
        if (ready()) agent("setPick", Insp.pick).catch(() => {});
        markDirty("top");
    }

    function setHeat(on) {
        Insp.heat = !!on;
        if (ready()) agent("setHeat", Insp.heat).catch(() => {});
        markDirty("top");
    }

    function setRecording(on) {
        Insp.recording = !!on;
        if (ready()) agent("record", Insp.recording).catch(() => {});
        markDirty("top");
    }

    function setPaused(on) {
        Insp.paused = !!on;
        markDirty("top");
    }

    function reloadTarget() {
        if (!Insp.cdp) return;
        Insp.cdp.send("Page.reload", {}).catch(() => {});
    }

    function travel(index) {
        if (!ready()) return;
        agent("restore", index).then(() => {
            refreshStores();
            refreshTree();
        }).catch(() => {});
    }

    function openXRay(f, prev) {
        if (!f || !P.perf || !P.perf.xray) return;
        Insp.tab = "perf";
        Insp.perfSub = "xray";
        P.perf.xray.show(f, prev, (a, b) => agent("spans", a, b));
        syncVisibility();
        layout();
    }

    function setTab(key) {
        if (Insp.tab == key) return;
        Insp.tab = key;
        if (key == "elements") { refreshTree(); refreshTailwindStats(); if (Insp.elSub == "sheet") refreshNSSSheet(); }
        if (key == "stores") refreshStores();
        if (key == "router") refreshRouter();
        if (key == "holo" && ready()) agent("layers").then((l) => { Insp.layers = l; P.holo.holo.setData(l); }).catch(() => {});
        if (key == "perf" && Insp.perfSub == "telemetry" && ready()) agent("perfSnapshot").then((s) => { Insp.perfSnap = s; }).catch(() => {});
        syncVisibility();
        layout();
        markDirty("top", "subbar", "tree", "elRight", "stores", "router", "console");
    }

    function setPerfSub(key) {
        if (Insp.perfSub == key) return;
        Insp.perfSub = key;
        if (key == "gpu" && ready()) agent("gpu").then((g) => P.perf.gpu.setData(g)).catch(() => {});
        if (key == "memory" && ready()) agent("memstats").then((m) => P.perf.memory.setData(m)).catch(() => {});
        if (key == "telemetry" && ready()) agent("perfSnapshot").then((s) => { Insp.perfSnap = s; }).catch(() => {});
        syncVisibility();
        layout();
        markDirty("subbar");
    }

    function setElSub(key) {
        if (Insp.elSub == key) return;
        Insp.elSub = key;
        if (key == "sheet") refreshNSSSheet();
        else if (Insp.nodeInfo) updateNodeWidgets(Insp.nodeInfo);
        syncVisibility();
        layout();
        markDirty("subbar", "elRight");
    }

    /* }}} */
    /* {{{ Stats Computation */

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
        const budgetPct = Math.min(1, renderMs / 16.67);
        return { fps, dtAvg, renderMs, rssMB, heapMB, surfMB, budgetPct, last, st };
    }

    /* }}} */
    /* {{{ Console & REPL */

    const replHist = [];
    let replIdx = -1;

    function addLog(entry) {
        Insp.log.push(entry);
        if (Insp.log.length > 500) Insp.log.shift();
        if (Insp.tab == "console") markDirty("console");
    }

    function runRepl(code) {
        const src = String(code || "").trim();
        if (!src) return;
        replHist.push(src);
        if (replHist.length > 80) replHist.shift();
        replIdx = replHist.length;
        addLog({ level: "in", time: Date.now(), args: [{ type: "string", text: "> " + src }] });
        if (!ready()) {
            addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: "Not connected to target" }] });
            return;
        }
        agent("evalRepl", src).then((res) => {
            if (res && res.error) addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: res.error }] });
            else if (res) addLog({ level: "out", time: Date.now(), args: [res] });
        }, (e) => addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: String(e) }] }));
    }

    /* }}} */
    /* {{{ Widgets (DOM/UIKit overlays for scrollable inputs & props) */

    let W = {};

    function createWidgets() {
        /* 1. Elements tab: filter input + boxmodel + right scrollable props + class-adder */
        W.treeFilter = new UI.Input({ size: "sm", placeholder: "Filter elements (tag, #id, .class)..." });
        W.treeFilter.style.position = "absolute";
        W.treeFilter.on("input", () => { Insp.treeFilter = (W.treeFilter.value || "").trim().toLowerCase(); markDirty("tree"); });

        W.twInput = new UI.Input({ size: "sm", placeholder: "+ add Tailwind / NSS class (Enter)" });
        W.twInput.style.position = "absolute";
        W.twInput.on("keydown", (e) => {
            if (e.keyCode == 13 && Insp.selected && Insp.nodeInfo) {
                const add = (W.twInput.value || "").trim();
                if (!add) return;
                const cur = (Insp.nodeInfo.attrs && Insp.nodeInfo.attrs.class) ? String(Insp.nodeInfo.attrs.class).trim() : "";
                const next = cur ? cur + " " + add : add;
                W.twInput.value = "";
                agent("setClasses", Insp.selected, next).then(() => {
                    refreshNode(Insp.selected);
                    refreshTree();
                    refreshTailwindStats();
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

        /* 2. Stores tab: live-editable store state props */
        W.storeScroll = new UI.ScrollArea({});
        W.storeScroll.style.position = "absolute";
        W.storeScroll.style.backgroundColor = C.panel;

        W.storeProps = new UI.InspProps({});
        W.storeProps.on("edit", (e) => {
            if (!Insp.selectedStore) return;
            agent("patchStore", Insp.selectedStore, e.key, e.value).then(() => refreshStores()).catch(() => {});
        });
        W.storeScroll.viewport.add(W.storeProps);

        /* 3. Router tab: URL navigation input */
        W.routerInput = new UI.Input({ size: "sm", placeholder: "/path?query=1 (Enter to push)" });
        W.routerInput.style.position = "absolute";
        W.routerInput.on("keydown", (e) => {
            if (e.keyCode == 13) {
                const path = (W.routerInput.value || "").trim();
                if (path) {
                    agent("routerNav", "push", path).then(() => refreshRouter()).catch(() => {});
                }
            }
        });

        /* 4. Console tab: REPL input + autocomplete suggestions */
        W.repl = new UI.Input({ size: "sm", placeholder: "Evaluate JS in target... (Tab to complete, Up/Down history)" });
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
            if (e.keyCode == 13) {
                const code = W.repl.value;
                W.repl.value = "";
                runRepl(code);
            } else if (e.keyCode == 38 && replHist.length) {
                replIdx = Math.max(0, replIdx - 1);
                W.repl.value = replHist[replIdx] || "";
            } else if (e.keyCode == 40 && replHist.length) {
                replIdx = Math.min(replHist.length, replIdx + 1);
                W.repl.value = replHist[replIdx] || "";
            } else if (e.keyCode == 9) {
                const txt = W.repl.value || "";
                if (ready() && txt) {
                    agent("complete", txt).then((res) => {
                        if (res && res.items && res.items.length) {
                            W.suggest.show_(res.items, res.prefix || "", W.repl.left || 10, W.repl.top || 400);
                        }
                    }).catch(() => {});
                }
            }
        });

        for (const w of [W.treeFilter, W.twInput, W.boxModel, W.elScroll, W.storeScroll, W.routerInput, W.repl, W.suggest]) {
            root.add(w);
        }
    }

    function updateNodeWidgets(info) {
        if (!W.boxModel || !W.elProps) return;
        W.boxModel.setInfo(info);
        if (Insp.elSub == "sheet") {
            updateNSSWidget();
            return;
        }
        const sections = [];
        if (Insp.elSub == "styles") {
            /* Matched NSS 2 rules */
            if (info.nssMatched && Object.keys(info.nssMatched).length) {
                for (const [sel, props] of Object.entries(info.nssMatched)) {
                    sections.push({
                        title: "NSS ." + sel,
                        rows: Object.entries(props).map(([k, v]) => ({ key: k, value: v, editable: true }))
                    });
                }
            }
            sections.push({
                title: "Layout",
                add: true,
                rows: Object.entries(info.style || {}).map(([k, v]) => ({ key: k, value: v, editable: true }))
            });
            sections.push({
                title: "Paint",
                add: true,
                rows: Object.entries(info.paint || {}).map(([k, v]) => ({ key: k, value: v, editable: true }))
            });
        } else if (Insp.elSub == "props") {
            const pRows = Object.entries(info.props || {}).map(([k, v]) => ({ key: k, value: v, editable: true }));
            if (pRows.length) sections.push({ title: "Props", rows: pRows });
            sections.push({
                title: "Canvas",
                rows: Object.entries(info.canvas || {}).map(([k, v]) => ({ key: k, value: v, editable: true }))
            });
            const aRows = Object.entries(info.attrs || {}).map(([k, v]) => ({ key: k, value: v, editable: false }));
            if (aRows.length) sections.push({ title: "Attributes", rows: aRows });
        }
        W.elProps.setSections(sections);
    }

    function updateNSSWidget() {
        if (!W.elProps) return;
        const sheet = Insp.nssSheet || {};
        const sels = Object.keys(sheet);
        if (!sels.length) {
            W.elProps.setSections([{ title: "NSS Stylesheet", rows: [{ key: "(empty)", value: "No NSS rules registered", editable: false }] }]);
            return;
        }
        const sections = sels.slice(0, 80).map((sel) => ({
            title: "." + sel,
            rows: Object.entries(sheet[sel] || {}).map(([k, v]) => ({ key: k, value: v, editable: false }))
        }));
        W.elProps.setSections(sections);
    }

    function updateStorePropsWidget() {
        if (!W.storeProps) return;
        const st = (Insp.store.stores || []).find((s) => s.id === Insp.selectedStore);
        if (!st) {
            W.storeProps.setSections([{ title: "Stores", rows: [{ key: "(none)", value: "No Pinia store registered", editable: false }] }]);
            return;
        }
        const rows = Object.entries(st.state || {}).map(([k, v]) => ({
            key: k,
            value: typeof v == "object" && v !== null ? JSON.stringify(v) : v,
            editable: true
        }));
        const sections = [{ title: "State (" + st.id + ") — click value to edit", rows }];
        if (st.actions && st.actions.length) {
            sections.push({
                title: "Actions",
                rows: st.actions.map((a) => ({ key: a + "()", value: "action", editable: false, color: C.violet }))
            });
        }
        W.storeProps.setSections(sections);
    }

    /* }}} */
    /* {{{ Panel Renderers */

    /* --- TOP BAR: Tool capsules (left) + Segmented Pill Tabs (center) + Status pill (right) --- */
    function drawTop(p) {
        if (!Insp.dirty.top) return;
        Insp.dirty.top = false;
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.header;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = C.dimLine;
        ctx.fillRect(0, h - 1, w, 1);

        p.hits = [];
        let x = 10;
        const tools = [
            { id: "pick",   icon: "pick",   on: Insp.pick,      col: C.cyan,  tip: "Select Element" },
            { id: "reload", icon: "reload", on: false,          col: C.text,  tip: "Reload" },
            { id: "record", icon: "record", on: Insp.recording, col: C.red,   tip: "Record Frames" },
            { id: "pause",  icon: Insp.paused ? "play" : "pause", on: Insp.paused, col: C.amber, tip: "Pause" },
            { id: "heat",   icon: "heat",   on: Insp.heat,      col: C.amber, tip: "Repaint Heat" },
            { id: "find",   icon: "find",   on: false,          col: C.text,  tip: "Find (Ctrl+P)" }
        ];
        /* Tool capsule container */
        const toolWrapW = tools.length * 28 + 6;
        HUD.card(ctx, x - 3, 6, toolWrapW, 28, 14, C.pillTrack, C.line);
        for (const t of tools) {
            const r = { x, y: 8, w: 24, h: 24, kind: "tool", id: t.id };
            if (t.on || p.hoverId == "tool:" + t.id) {
                ctx.fillStyle = t.on ? hexA(t.col, 0.22) : C.hover;
                ctx.fillRect(r.x, r.y, r.w, r.h, 12);
                if (t.on) {
                    ctx.strokeStyle = hexA(t.col, 0.75);
                    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 12);
                }
            }
            HUD.icon(ctx, t.icon, r.x + 12, r.y + 12, 12, t.on ? t.col : C.text);
            p.hits.push(r);
            x += 28;
        }

        /* Segmented pill tab bar (like [ D | W | M ] in reference) */
        x += 14;
        const tabWidths = TABS.map((tb) => textWidth(ctx, tb.label, 11) + 22);
        const totalTabW = tabWidths.reduce((a, b) => a + b, 0) + (TABS.length - 1) * 2 + 6;
        HUD.card(ctx, x, 6, totalTabW, 28, 14, C.pillTrack, C.line);
        let tx = x + 3;
        for (let i = 0; i < TABS.length; i++) {
            const tab = TABS[i];
            const tw = tabWidths[i];
            const active = Insp.tab == tab.key;
            const hov = p.hoverId == "tab:" + tab.key;
            const r = { x: tx, y: 9, w: tw, h: 22, kind: "tab", id: tab.key };
            if (active) {
                const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y);
                g.addColorStop(0, C.cyan);
                g.addColorStop(1, C.cyanDeep);
                ctx.fillStyle = g;
                ctx.fillRect(r.x, r.y, r.w, r.h, 11);
            } else if (hov) {
                ctx.fillStyle = C.hover;
                ctx.fillRect(r.x, r.y, r.w, r.h, 11);
            }
            text(ctx, tab.label, r.x + r.w / 2, r.y + r.h / 2 + 0.5, 11, active ? "#04161e" : C.dim, "center");
            p.hits.push(r);
            tx += tw + 2;
        }

        /* Right status capsule */
        const st = Insp.stats || computeStats();
        const liveCol = Insp.link == "LIVE" ? C.green : Insp.link == "LOST" || Insp.link == "ERROR" ? C.red : C.amber;
        const pillW = textWidth(ctx, Insp.link, 10) + 26;
        const pillX = w - pillW - 10;
        HUD.card(ctx, pillX, 9, pillW, 22, 11, hexA(liveCol, 0.12), hexA(liveCol, 0.45));
        ctx.fillStyle = liveCol;
        ctx.beginPath();
        ctx.arc(pillX + 11, 20, 3, 0, 6.2832);
        ctx.fill();
        text(ctx, Insp.link, pillX + 20, 20.5, 10, liveCol);

        const appName = Insp.info && Insp.info.title ? Insp.info.title : "";
        const meta = (st.fps ? st.fps + " fps · " : "") + (st.renderMs ? st.renderMs.toFixed(2) + " ms" : "") + (appName ? " · " + appName : "");
        if (meta && pillX > tx + 40) {
            text(ctx, meta, pillX - 12, 20.5, 10, C.dim, "right");
        }
    }

    /* --- SUB-TAB BAR (segmented pills for Performance sub-views) --- */
    function drawSubbar(p) {
        if (!Insp.dirty.subbar) return;
        Insp.dirty.subbar = false;
        const ctx = p.ctx, w = p.w, h = p.h;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);

        p.hits = [];
        const items = Insp.tab == "perf" ? PERF_SUBS : [];
        if (!items.length) return;
        const widths = items.map((it) => textWidth(ctx, it.label, 10) + 20);
        const totalW = widths.reduce((a, b) => a + b, 0) + (items.length - 1) * 2 + 6;
        HUD.card(ctx, 10, 4, totalW, 24, 12, C.pillTrack, C.line);
        let x = 13;
        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            const tw = widths[i];
            const active = Insp.perfSub == it.key;
            const r = { x, y: 6, w: tw, h: 20, id: it.key };
            if (active) {
                ctx.fillStyle = C.pillActive;
                ctx.fillRect(r.x, r.y, r.w, r.h, 10);
                ctx.strokeStyle = hexA(C.cyan, 0.55);
                ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 10);
            }
            text(ctx, it.label, r.x + r.w / 2, r.y + r.h / 2 + 0.5, 10, active ? C.cyan : C.dim, "center");
            p.hits.push(r);
            x += tw + 2;
        }
    }

    /* --- ELEMENTS TAB: LEFT TREE --- */
    function flattenTree(node, depth, out, filter) {
        if (!node) return;
        const match = !filter
            || (node.tag && node.tag.toLowerCase().includes(filter))
            || (node.name && node.name.toLowerCase().includes(filter))
            || (node.cls && node.cls.toLowerCase().includes(filter));
        if (match) out.push({ node, depth });
        if (node.children) {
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
        p.scroll = clamp(p.scroll || 0, 0, Math.max(0, rows.length * 20 - (h - 60)));

        const topY = 66;
        const visibleRows = Math.floor((h - topY - 6) / 20);
        const startIdx = Math.floor(p.scroll / 20);
        p.hitRows = [];

        for (let i = startIdx; i < Math.min(rows.length, startIdx + visibleRows + 1); i++) {
            const { node, depth } = rows[i];
            const y = topY + (i * 20 - p.scroll);
            if (y < topY - 4 || y > h - 18) continue;
            const sel = node.id === Insp.selected;
            const hov = node.id === Insp.hovered;
            if (sel) {
                ctx.fillStyle = hexA(C.cyan, 0.22);
                ctx.fillRect(2, y, w - 4, 19, 2);
            } else if (hov) {
                ctx.fillStyle = C.hover;
                ctx.fillRect(2, y, w - 4, 19, 2);
            }
            let x = 8 + Math.min(depth, 14) * 12;
            const tagCol = node.hidden ? C.dim : C.cyan;
            const tagStr = "<" + node.tag + ">";
            text(ctx, tagStr, x, y + 10, 11, tagCol);
            x += textWidth(ctx, tagStr, 11) + 4;
            if (node.name) {
                const idStr = "#" + node.name;
                text(ctx, idStr, x, y + 10, 11, C.amber);
                x += textWidth(ctx, idStr, 11) + 4;
            }
            if (node.cls) {
                const clsStr = "." + node.cls.split(/\s+/).slice(0, 3).join(".");
                const maxW = w - x - 64;
                if (maxW > 20) text(ctx, clsStr.slice(0, Math.floor(maxW / 6.5)), x, y + 10, 10, C.violet);
            }
            text(ctx, node.w + "×" + node.h, w - 8, y + 10, 10, C.dim, "right");
            p.hitRows.push({ y, h: 20, id: node.id });
        }
        text(ctx, rows.length + " nodes", w - 10, 13, 10, C.dim, "right");
    }

    /* --- ELEMENTS TAB: RIGHT HEADER (Segmented Sub-tabs + Rounded Tailwind/NSS Pills + Badge) --- */
    function drawElRight(p) {
        if (!Insp.dirty.elRight) return;
        Insp.dirty.elRight = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w;
        p.hits = [];

        /* Segmented sub-tab pill track */
        const sws = EL_SUBS.map((s) => textWidth(ctx, s.label, 10) + 18);
        const sTot = sws.reduce((a, b) => a + b, 0) + (EL_SUBS.length - 1) * 2 + 6;
        HUD.card(ctx, 10, 34, sTot, 24, 12, C.pillTrack, C.line);
        let x = 13;
        for (let i = 0; i < EL_SUBS.length; i++) {
            const s = EL_SUBS[i];
            const tw = sws[i];
            const active = Insp.elSub == s.key;
            const r = { x, y: 36, w: tw, h: 20, kind: "elsub", id: s.key };
            if (active) {
                ctx.fillStyle = C.pillActive;
                ctx.fillRect(r.x, r.y, r.w, r.h, 10);
                ctx.strokeStyle = hexA(C.cyan, 0.55);
                ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 10);
            }
            text(ctx, s.label, r.x + r.w / 2, r.y + 10.5, 10, active ? C.cyan : C.dim, "center");
            p.hits.push(r);
            x += tw + 2;
        }

        /* Native Paint pill & Tailwind L1 Cache stat */
        const info = Insp.nodeInfo;
        if (info) {
            const badge = info.nativePaint ? "NATIVE SKIA" : "JS PAINT";
            const bCol = info.nativePaint ? C.green : C.amber;
            const bw = textWidth(ctx, badge, 10) + 14;
            HUD.pill(ctx, w - bw - 10, 37, badge, bCol, false);
        }
        if (Insp.twStats) {
            const tw = Insp.twStats;
            const hits = tw.l1Hits || 0, misses = tw.l1Misses || 0, entries = tw.l1Entries || 0;
            const rate = (hits + misses) > 0 ? Math.round(hits * 100 / (hits + misses)) : 100;
            text(ctx, "TW L1: " + entries + " · " + rate + "% hit", w - 12, 15, 10, C.dim, "right");
        }

        if (Insp.elSub == "styles") {
            let px = 10, py = 66;
            const classes = (info && info.classes) ? info.classes : [];
            if (!classes.length) {
                text(ctx, "No classes — add Tailwind or NSS classes below", 12, 78, 10, C.dim);
            } else {
                for (let i = 0; i < classes.length; i++) {
                    const c = classes[i];
                    const col = c.kind == "nss" ? C.violet : C.cyan;
                    const label = c.name + "  ×";
                    const pw = textWidth(ctx, label, 10) + 14;
                    if (px + pw > w - 10) { px = 10; py += 22; }
                    if (py > 106) break;
                    ctx.fillStyle = hexA(col, 0.14);
                    ctx.fillRect(px, py, pw, 19, 9.5);
                    ctx.strokeStyle = hexA(col, 0.48);
                    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, 18, 9.5);
                    text(ctx, c.name, px + 8, py + 10, 10, C.hi);
                    text(ctx, "×", px + pw - 9, py + 10, 10, col, "center");
                    p.hits.push({ x: px, y: py, w: pw, h: 19, kind: "rmclass", index: i, name: c.name });
                    px += pw + 5;
                }
            }
        }
    }

    /* --- PERFORMANCE TAB: 4 ELEVATED GAUGE CARDS + PIPELINE CARD + ROUNDED FRAME STREAM --- */
    function drawTelemetry(p, now) {
        HUD.frame(p, C.cyan, now);
        const ctx = p.ctx, w = p.w, h = p.h;
        const st = Insp.stats || computeStats();
        p.frameHits = [];

        /* Row 1: 4 Elevated Obsidian Metric Cards holding the Ring Gauges */
        const padX = 16, gap = 12;
        const cardW = Math.floor((w - padX * 2 - gap * 3) / 4);
        const cardY = 40, cardH = 148;
        const rr = Math.min(40, Math.max(28, Math.floor(cardW * 0.18)));

        const fpsCol = st.fps >= 55 ? C.green : st.fps >= 30 ? C.amber : C.red;
        const rCol = st.renderMs <= 4 ? C.cyan : st.renderMs <= 12 ? C.amber : C.red;
        const memCol = st.rssMB < 400 ? C.cyan : st.rssMB < 900 ? C.amber : C.red;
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
            HUD.card(ctx, cx0, cardY, cardW, cardH, 10, C.card, C.line);
            const g = cards[i];
            HUD.ring(ctx, cx0 + cardW / 2, cardY + 64, rr, g.frac, g.val, g.label, g.col, g.sub);
        }

        /* Row 2: Elevated Active Render Pipeline Card */
        const pipeY = cardY + cardH + 12, pipeH = 74;
        const pipeW = w - padX * 2;
        HUD.card(ctx, padX, pipeY, pipeW, pipeH, 10, C.card, C.line);
        text(ctx, "ACTIVE RENDER PIPELINE (EXCL. VSYNC)", padX + 14, pipeY + 15, 10, C.dim);
        const fs = st.st;
        const last = st.last;
        const vals = [
            { label: "JS",       v: fs ? (fs.jsMs || 0)          : (last ? last.js || 0 : 0),       col: "#f5a623" },
            { label: "Layout",   v: fs ? (fs.layoutMs || 0)      : (last ? last.layout || 0 : 0),   col: "#9b87f5" },
            { label: "Layerize", v: fs ? (fs.layerizeMs || 0)    : (last ? last.layerize || 0 : 0), col: "#ec70b8" },
            { label: "Compose",  v: fs ? (fs.compositionMs || 0) : (last ? last.comp || 0 : 0),     col: "#32e096" },
            { label: "Draw",     v: fs ? (fs.drawMs || 0)        : (last ? last.draw || 0 : 0),     col: "#29d4f0" },
            { label: "Flush",    v: fs ? (fs.flushMs || 0)       : (last ? last.flush || 0 : 0),    col: "#1498b8" },
            { label: "Events",   v: fs ? (fs.eventsMs || 0)      : (last ? last.events || 0 : 0),   col: "#5eead4" },
            { label: "GPU Wait", v: fs ? (fs.gpuWaitMs || 0)     : (last ? last.wait || 0 : 0),     col: "#f25c66" }
        ];
        const total = Math.max(0.01, vals.reduce((a, b) => a + b.v, 0));
        const bx0 = padX + 14, bw0 = pipeW - 28, by0 = pipeY + 26;
        ctx.fillStyle = C.surface;
        ctx.fillRect(bx0, by0, bw0, 14, 7);
        let bx = bx0;
        for (const item of vals) {
            const segW = (item.v / total) * bw0;
            if (segW >= 1.5) {
                ctx.fillStyle = item.col;
                ctx.fillRect(bx, by0, segW, 14, 3);
                bx += segW;
            }
        }
        let lx = bx0;
        const ly = pipeY + 56;
        for (const item of vals) {
            ctx.fillStyle = item.col;
            ctx.beginPath();
            ctx.arc(lx + 4, ly, 3.5, 0, 6.2832);
            ctx.fill();
            const lbl = item.label + " " + item.v.toFixed(2) + "ms";
            text(ctx, lbl, lx + 12, ly, 10, C.text);
            lx += textWidth(ctx, lbl, 10) + 22;
            if (lx > w - 120) break;
        }

        /* Row 3: Elevated Live Frame Stream Card */
        const scY = pipeY + pipeH + 12;
        const scH = Math.max(120, h - scY - 14);
        HUD.card(ctx, padX, scY, pipeW, scH, 10, C.card, C.line);
        text(ctx, "LIVE FRAME STREAM", padX + 14, scY + 16, 10, C.cyan);
        text(ctx, "click any bar to open in X-Ray", padX + pipeW - 14, scY + 16, 10, C.dim, "right");

        const streamX = padX + 14, streamY = scY + 30, streamW = pipeW - 28, streamH = scH - 42;
        ctx.fillStyle = C.surface;
        ctx.fillRect(streamX, streamY, streamW, streamH, 6);

        const maxMs = 24;
        const y60 = streamY + streamH - (16.67 / maxMs) * streamH;
        const y165 = streamY + streamH - (6.06 / maxMs) * streamH;
        ctx.fillStyle = hexA(C.red, 0.30);
        ctx.fillRect(streamX + 2, y60, streamW - 4, 1);
        text(ctx, "16.7ms (60Hz)", streamX + streamW - 8, y60 - 7, 9, C.red, "right");
        ctx.fillStyle = hexA(C.green, 0.30);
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
                ctx.fillRect(fx, fy, barStep - 1.5, sh, 1.5);
            }
            p.frameHits.push({ x: fx, y: streamY, w: barStep, h: streamH, frame: f, prev: start + i > 0 ? frames[start + i - 1] : null });
        }
    }

    /* --- STORES TAB: Pinia Store List + Live State Editor + Action Timeline with Time-Travel --- */
    function drawStores(p) {
        if (!Insp.dirty.stores) return;
        Insp.dirty.stores = false;
        HUD.frame(p, C.green, 0);
        const ctx = p.ctx, w = p.w, h = p.h;
        p.hits = [];

        const leftW = 210;
        const rightW = Math.min(380, Math.max(260, Math.round(w * 0.34)));
        const midX = leftW;
        const rightX = w - rightW;

        /* Dividers */
        ctx.fillStyle = C.line;
        ctx.fillRect(midX, 26, 1, h - 26);
        ctx.fillRect(rightX, 26, 1, h - 26);

        /* Left column: Store list */
        text(ctx, "REGISTERED STORES", 10, 40, 10, C.dim);
        const list = Insp.store.stores || [];
        if (!list.length) {
            text(ctx, "No stores detected", 10, 66, 11, C.dim);
        }
        let y = 54;
        for (const st of list) {
            const sel = st.id === Insp.selectedStore;
            const r = { x: 6, y, w: leftW - 12, h: 28, kind: "store", id: st.id };
            ctx.fillStyle = sel ? hexA(C.cyan, 0.22) : C.surface;
            ctx.fillRect(r.x, r.y, r.w, r.h, 3);
            if (sel) {
                ctx.fillStyle = C.cyan;
                ctx.fillRect(r.x, r.y, 2, r.h);
            }
            text(ctx, st.id, r.x + 10, r.y + 10, 11, sel ? C.hi : C.text);
            text(ctx, Object.keys(st.state || {}).length + " keys · " + (st.actions ? st.actions.length : 0) + " actions", r.x + 10, r.y + 21, 9, C.dim);
            p.hits.push(r);
            y += 32;
        }
        if (Insp.selectedStore) {
            const rb = HUD.button(ctx, 10, h - 32, "$reset store", false, C.amber);
            p.hits.push(Object.assign(rb, { kind: "resetStore", id: Insp.selectedStore }));
        }

        /* Right column: Mutation & Action Timeline with Time-Travel */
        text(ctx, "TIME-TRAVEL TIMELINE", rightX + 10, 40, 10, C.dim);
        const hist = (Insp.store.history || []).slice().reverse();
        let hy = 54;
        for (const ev of hist.slice(0, Math.floor((h - 62) / 36))) {
            const r = { x: rightX + 8, y: hy, w: rightW - 16, h: 32, kind: "travel", index: ev.index };
            ctx.fillStyle = C.surface;
            ctx.fillRect(r.x, r.y, r.w, r.h, 3);
            ctx.strokeStyle = C.dimLine;
            ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 3);
            const col = ev.kind == "action" ? C.violet : ev.kind == "initial" ? C.green : C.cyan;
            text(ctx, "#" + ev.index + "  " + (ev.storeId || "init") + "  " + (ev.name || ev.kind), r.x + 8, r.y + 11, 10, col);
            if (ev.summary) text(ctx, ev.summary.slice(0, 44), r.x + 8, r.y + 23, 9, C.dim);
            text(ctx, "RESTORE", r.x + r.w - 8, r.y + 11, 9, C.cyan, "right");
            p.hits.push(r);
            hy += 36;
        }
    }

    /* --- ROUTER TAB: Connected Route Stepper + Active Route Card + Clickable Routes --- */
    function drawRouter(p) {
        if (!Insp.dirty.router) return;
        Insp.dirty.router = false;
        HUD.frame(p, C.cyan, 0);
        const ctx = p.ctx, w = p.w;
        p.hits = [];

        const r = Insp.router || { active: false };
        if (!r.active) {
            text(ctx, "No active Router instance detected in target application (require('Router').createRouter).", 16, 56, 11, C.dim);
            return;
        }

        const bBack = HUD.button(ctx, 16, 38, "← Back", r.canGoBack, C.cyan);
        const bFwd = HUD.button(ctx, bBack.x + bBack.w + 8, 38, "Forward →", r.canGoForward, C.cyan);
        p.hits.push(Object.assign(bBack, { kind: "nav", action: "back" }));
        p.hits.push(Object.assign(bFwd, { kind: "nav", action: "forward" }));

        /* Active route elevated card with connected route stepper (like reference ACTIVE ROUTE!) */
        const cy = 74;
        HUD.card(ctx, 16, cy, w - 32, 118, 10, C.card, C.line);
        ctx.fillStyle = C.cyan;
        ctx.beginPath();
        ctx.arc(30, cy + 18, 3, 0, 6.2832);
        ctx.fill();
        text(ctx, "ACTIVE ROUTE", 40, cy + 18, 10, C.cyan);
        if (r.name) HUD.pill(ctx, w - 30 - (textWidth(ctx, r.name, 10) + 14), cy + 9, r.name, C.cyan, false);

        /* Connected circular stepper of routes (1 — 2 — 3 — ...) */
        const routes = r.routes || [];
        if (routes.length) {
            const stepCount = Math.min(routes.length, 8);
            const sx0 = 38, sx1 = Math.min(w - 50, sx0 + (stepCount - 1) * 76);
            const sy = cy + 44;
            const sGap = stepCount > 1 ? (sx1 - sx0) / (stepCount - 1) : 0;
            ctx.strokeStyle = C.line;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(sx0, sy);
            ctx.lineTo(sx1, sy);
            ctx.stroke();
            for (let i = 0; i < stepCount; i++) {
                const rt = routes[i];
                const nx = sx0 + i * sGap;
                const isCur = rt.path === r.path || rt.name === r.name;
                ctx.fillStyle = isCur ? C.cyan : C.surface;
                ctx.beginPath();
                ctx.arc(nx, sy, 10, 0, 6.2832);
                ctx.fill();
                ctx.strokeStyle = isCur ? C.cyan : C.line;
                ctx.stroke();
                text(ctx, String(i + 1), nx, sy + 0.5, 10, isCur ? "#04161e" : C.dim, "center");
                if (!rt.path.includes(":") && rt.path !== "*") {
                    p.hits.push({ x: nx - 12, y: sy - 12, w: 24, h: 24, kind: "push", path: rt.path });
                }
            }
        }

        text(ctx, r.fullPath || r.path || "/", 28, cy + 78, 16, C.hi);
        text(ctx, "params: " + JSON.stringify(r.params || {}) + "   query: " + JSON.stringify(r.query || {}), 28, cy + 100, 10, C.dim);

        /* Registered routes card (left) + History card (right) */
        const lowerY = cy + 132;
        const leftW = Math.round((w - 44) * 0.54);
        const rightX = 16 + leftW + 12;
        const rightW = w - rightX - 16;
        const lowerH = Math.max(180, p.h - lowerY - 16);

        HUD.card(ctx, 16, lowerY, leftW, lowerH, 10, C.card, C.line);
        text(ctx, "REGISTERED ROUTES", 28, lowerY + 18, 10, C.dim);
        let ry = lowerY + 36;
        for (let i = 0; i < routes.length; i++) {
            const rt = routes[i];
            const box = { x: 26, y: ry, w: leftW - 20, h: 28, kind: "push", path: rt.path };
            const active = rt.path === r.path || rt.name === r.name;
            ctx.fillStyle = active ? hexA(C.cyan, 0.14) : C.surface;
            ctx.fillRect(box.x, box.y, box.w, box.h, 7);
            if (active) {
                ctx.strokeStyle = hexA(C.cyan, 0.45);
                ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 7);
            }
            text(ctx, String(i + 1), box.x + 12, box.y + 14, 10, C.dim);
            text(ctx, rt.path, box.x + 30, box.y + 14, 11, active ? C.hi : C.cyan);
            if (active) HUD.pill(ctx, box.x + box.w - 64, box.y + 5, "Current", C.cyan, false);
            else if (rt.name) text(ctx, rt.name, box.x + box.w - 10, box.y + 14, 10, C.dim, "right");
            if (!rt.path.includes(":") && rt.path !== "*") p.hits.push(box);
            ry += 32;
        }

        HUD.card(ctx, rightX, lowerY, rightW, lowerH, 10, C.card, C.line);
        text(ctx, "HISTORY STACK", rightX + 14, lowerY + 18, 10, C.dim);
        let hy = lowerY + 38;
        for (const hItem of (r.history || []).slice().reverse().slice(0, 14)) {
            ctx.fillStyle = C.cyan;
            ctx.beginPath();
            ctx.arc(rightX + 18, hy + 8, 2.5, 0, 6.2832);
            ctx.fill();
            text(ctx, hItem, rightX + 28, hy + 8, 11, C.text);
            hy += 22;
        }
    }

    /* --- CONSOLE TAB: Filterable Logs + Events Toggle + REPL --- */
    function drawConsole(p) {
        if (!Insp.dirty.console) return;
        Insp.dirty.console = false;
        HUD.frame(p, C.amber, 0);
        const ctx = p.ctx, w = p.w, h = p.h;
        p.hits = [];

        /* Filter toolbar */
        let fx = 10;
        for (const lv of ["all", "log", "warn", "error"]) {
            const b = HUD.button(ctx, fx, 30, lv.toUpperCase(), Insp.logFilter == lv && !Insp.showEvents, lv == "error" ? C.red : lv == "warn" ? C.amber : C.cyan);
            p.hits.push(Object.assign(b, { kind: "filter", id: lv }));
            fx += b.w + 6;
        }
        const bEv = HUD.button(ctx, fx + 8, 30, "EVENTS (" + Insp.events.length + ")", Insp.showEvents, C.violet);
        p.hits.push(Object.assign(bEv, { kind: "toggleEvents" }));
        const bClr = HUD.button(ctx, w - 68, 30, "Clear", false, C.dim);
        p.hits.push(Object.assign(bClr, { kind: "clear" }));

        ctx.fillStyle = C.dimLine;
        ctx.fillRect(1, 56, w - 2, 1);

        const listY = 62;
        const listH = h - listY - 40;
        const rowH = 20;
        const maxRows = Math.max(1, Math.floor(listH / rowH));

        if (Insp.showEvents) {
            const slice = Insp.events.slice(-maxRows);
            let y = listY;
            for (const ev of slice) {
                text(ctx, "[" + (ev.kind || "ev") + "]", 12, y + 10, 10, C.violet);
                text(ctx, String(ev.name || ""), 86, y + 10, 10, C.hi);
                text(ctx, String(ev.detail || ""), 220, y + 10, 10, C.dim);
                y += rowH;
            }
        } else {
            const items = Insp.log.filter((l) => Insp.logFilter == "all" || l.level == Insp.logFilter || l.level == "in" || l.level == "out");
            const slice = items.slice(-maxRows);
            let y = listY;
            for (const l of slice) {
                const col = l.level == "error" ? C.red : l.level == "warn" ? C.amber : l.level == "in" ? C.cyan : l.level == "out" ? C.green : C.text;
                if (l.level == "error") {
                    ctx.fillStyle = hexA(C.red, 0.10);
                    ctx.fillRect(4, y, w - 8, rowH - 1);
                }
                const txt = (l.args || []).map((a) => a.text !== undefined ? a.text : a.preview || JSON.stringify(a)).join(" ");
                text(ctx, txt.slice(0, Math.floor((w - 28) / 6.8)), 12, y + 10, 11, col);
                y += rowH;
            }
        }
    }

    /* }}} */
    /* {{{ Build, Visibility & Layout */

    function build() {
        root = document.canvas;
        barH = (window.customTitleBar && window.titleBarStyle == "nidium") ? 32 : 0;

        P.bg = HUD.panel(root, "", "", null);
        P.top = HUD.panel(root, "", "", drawTop);
        P.subbar = HUD.panel(root, "", "", drawSubbar);

        /* Elements tab */
        P.tree = HUD.panel(root, "Elements", "", drawTree);
        P.elRight = HUD.panel(root, "Inspector", "", drawElRight);

        /* Performance tab (5 sub-views sharing one panel area!) */
        P.perf = HUD.panel(root, "Performance", "", (p, now) => {
            if (Insp.perfSub == "telemetry") drawTelemetry(p, now);
            else if (Insp.perfSub == "xray") p.xray.draw(now);
            else if (Insp.perfSub == "profile") p.profile.draw(now, targetNow(), Insp.frames);
            else if (Insp.perfSub == "memory") p.memory.draw(now, targetNow(), Insp.frames);
            else if (Insp.perfSub == "gpu") p.gpu.draw(now, targetNow(), Insp.frames);
        });
        P.perf.xray = new XRay(P.perf);
        P.perf.xray.onClose = () => setPerfSub("telemetry");
        P.perf.xray.onPick = (id) => { setTab("elements"); selectElement(id); };
        P.perf.profile = new ProfileView(P.perf);
        P.perf.memory = new MemoryView(P.perf);
        P.perf.gpu = new GPUView(P.perf);

        /* Hologram tab */
        P.holo = HUD.panel(root, "3D Layer Hologram", "drag orbit · wheel zoom · shift+wheel spread", (p, now) => {
            p.holo.draw(now);
        });
        P.holo.holo = new Holo(P.holo);
        P.holo.holo.onHover = (id) => { Insp.hovered = id; highlight(id); };
        P.holo.holo.onPick = (id) => { setTab("elements"); selectElement(id); };

        /* Stores tab */
        P.stores = HUD.panel(root, "Pinia Stores", "live state & time-travel", drawStores);

        /* Router tab */
        P.router = HUD.panel(root, "Router", "", drawRouter);

        /* Console tab */
        P.console = HUD.panel(root, "Console & REPL", "", drawConsole);

        /* Audio tab */
        P.audio = HUD.panel(root, "Audio & Sound Engine", "", (p, now) => {
            p.sound.draw(now, targetNow());
        });
        P.audio.sound = new SoundView(P.audio);

        createWidgets();
        bindMouse();
        syncVisibility();
        layout();
    }

    function syncVisibility() {
        const t = Insp.tab;
        HUD.setVisible(P.bg, true);
        HUD.setVisible(P.top, true);
        HUD.setVisible(P.subbar, t == "perf");
        HUD.setVisible(P.tree, t == "elements");
        HUD.setVisible(P.elRight, t == "elements");
        HUD.setVisible(P.perf, t == "perf");
        HUD.setVisible(P.holo, t == "holo");
        HUD.setVisible(P.stores, t == "stores");
        HUD.setVisible(P.router, t == "router");
        HUD.setVisible(P.console, t == "console");
        HUD.setVisible(P.audio, t == "audio");

        W.treeFilter.visible = (t == "elements");
        W.twInput.visible = (t == "elements" && Insp.elSub == "styles");
        W.elScroll.visible = (t == "elements");
        W.boxModel.visible = (t == "elements" && Insp.elSub == "styles");
        W.storeScroll.visible = (t == "stores");
        W.routerInput.visible = (t == "router" && !!Insp.router.active);
        W.repl.visible = (t == "console");
        if (t != "console") W.suggest.hide_();
    }

    function layout() {
        const Ww = window.innerWidth || 1440;
        const Wh = window.innerHeight || 900;
        const y0 = barH;

        HUD.place(P.bg, 0, y0, Ww, Wh - y0);
        HUD.background(P.bg);

        HUD.place(P.top, 0, y0, Ww, topH);

        const hasSub = (Insp.tab == "perf");
        const contentY = y0 + topH + (hasSub ? subH : 0) + 6;
        const contentH = Math.max(100, Wh - contentY - 8);
        const contentX = 8;
        const contentW = Math.max(200, Ww - 16);

        if (hasSub) HUD.place(P.subbar, 0, y0 + topH, Ww, subH);

        /* Elements split: 38% tree / 62% inspector */
        const treeW = Math.max(260, Math.round(contentW * 0.38));
        const rightW = contentW - treeW - 8;
        HUD.place(P.tree, contentX, contentY, treeW, contentH);
        HUD.place(P.elRight, contentX + treeW + 8, contentY, rightW, contentH);

        const placeW = (el, x, y, w, h) => {
            el.style.left = Math.round(x);
            el.style.top = Math.round(y);
            el.style.width = Math.max(10, Math.round(w));
            el.style.height = Math.max(10, Math.round(h));
        };

        placeW(W.treeFilter, contentX + 8, contentY + 34, treeW - 16, 26);

        const elRightX = contentX + treeW + 8;
        const isStyles = (Insp.elSub == "styles");
        placeW(W.twInput, elRightX + 10, contentY + 116, rightW - 20, 26);
        placeW(W.boxModel, elRightX + 10, contentY + 148, rightW - 20, 152);

        const scrollTop = contentY + (isStyles ? 304 : 66);
        placeW(W.elScroll, elRightX + 6, scrollTop, rightW - 12, Math.max(60, contentY + contentH - scrollTop - 6));

        /* Full-content panels for other tabs */
        HUD.place(P.perf, contentX, contentY, contentW, contentH);
        HUD.place(P.holo, contentX, contentY, contentW, contentH);
        HUD.place(P.stores, contentX, contentY, contentW, contentH);
        HUD.place(P.router, contentX, contentY, contentW, contentH);
        HUD.place(P.console, contentX, contentY, contentW, contentH);
        HUD.place(P.audio, contentX, contentY, contentW, contentH);

        /* Stores center live-edit props widget */
        const sLeftW = 210;
        const sRightW = Math.min(380, Math.max(260, Math.round(contentW * 0.34)));
        placeW(W.storeScroll, contentX + sLeftW + 4, contentY + 32, Math.max(120, contentW - sLeftW - sRightW - 8), Math.max(60, contentH - 36));

        /* Router URL input */
        placeW(W.routerInput, contentX + 190, contentY + 36, Math.max(180, contentW - 206), 26);

        /* Console REPL input */
        placeW(W.repl, contentX + 10, contentY + contentH - 34, contentW - 20, 26);

        markDirty("top", "subbar", "tree", "elRight", "stores", "router", "console");
    }

    /* }}} */
    /* {{{ Mouse & Keyboard Interaction */

    function bindMouse() {
        P.top.mouse = (type, x, y) => {
            if (type == "move") {
                const hit = (P.top.hits || []).find((r) => inRect(r, x, y));
                const next = hit ? hit.kind + ":" + hit.id : "";
                if (next !== P.top.hoverId) { P.top.hoverId = next; markDirty("top"); }
            } else if (type == "leave") {
                if (P.top.hoverId) { P.top.hoverId = ""; markDirty("top"); }
            } else if (type == "down") {
                const hit = (P.top.hits || []).find((r) => inRect(r, x, y));
                if (!hit) return;
                if (hit.kind == "tab") setTab(hit.id);
                else if (hit.kind == "tool") {
                    if (hit.id == "pick") setPick(!Insp.pick);
                    else if (hit.id == "reload") reloadTarget();
                    else if (hit.id == "record") setRecording(!Insp.recording);
                    else if (hit.id == "pause") setPaused(!Insp.paused);
                    else if (hit.id == "heat") setHeat(!Insp.heat);
                    else if (hit.id == "find") { setTab("elements"); UI.focus(W.treeFilter); }
                }
            }
        };

        P.subbar.mouse = (type, x, y) => {
            if (type == "down") {
                const hit = (P.subbar.hits || []).find((r) => inRect(r, x, y));
                if (hit) setPerfSub(hit.id);
            }
        };

        P.tree.mouse = (type, x, y) => {
            const hit = (P.tree.hitRows || []).find((r) => y >= r.y && y < r.y + r.h);
            if (type == "move") {
                const hid = hit ? hit.id : 0;
                if (hid !== Insp.hovered) { Insp.hovered = hid; highlight(hid); markDirty("tree"); }
            } else if (type == "leave") {
                if (Insp.hovered) { Insp.hovered = 0; highlight(0); markDirty("tree"); }
            } else if (type == "down" && hit) {
                selectElement(hit.id);
            }
        };
        P.tree.canvas.scrollableY = true;
        P.tree.canvas.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            P.tree.scroll = (P.tree.scroll || 0) - dy * 0.5;
            P.tree.canvas.scrollTop = 0;
            markDirty("tree");
        });

        P.elRight.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.elRight.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "elsub") setElSub(hit.id);
            else if (hit.kind == "rmclass" && Insp.selected && Insp.nodeInfo) {
                const kept = (Insp.nodeInfo.classes || []).filter((_, idx) => idx !== hit.index).map((c) => c.name).join(" ");
                agent("setClasses", Insp.selected, kept).then(() => {
                    refreshNode(Insp.selected);
                    refreshTree();
                    refreshTailwindStats();
                }).catch(() => {});
            }
        };

        P.perf.mouse = (type, x, y, e) => {
            if (Insp.perfSub == "telemetry") {
                if (type == "down") {
                    const fh = (P.perf.frameHits || []).find((r) => inRect(r, x, y));
                    if (fh) openXRay(fh.frame, fh.prev);
                }
            } else if (Insp.perfSub == "xray") P.perf.xray.mouse(type, x, y, e);
            else if (Insp.perfSub == "profile") P.perf.profile.mouse(type, x, y, e);
            else if (Insp.perfSub == "memory") P.perf.memory.mouse(type, x, y, e);
            else if (Insp.perfSub == "gpu") P.perf.gpu.mouse(type, x, y, e);
        };
        P.perf.canvas.scrollableY = true;
        P.perf.canvas.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            if (dy) {
                if (Insp.perfSub == "xray") P.perf.xray.mouse("wheel", 0, 0, { deltaY: dy });
                else if (Insp.perfSub == "memory") P.perf.memory.mouse("wheel", 0, 0, { deltaY: dy });
                else if (Insp.perfSub == "profile") P.perf.profile.mouse("wheel", 0, 0, { deltaY: dy });
            }
            P.perf.canvas.scrollTop = 0;
        });

        P.holo.mouse = (type, x, y, e) => P.holo.holo.mouse(type, x, y, e);
        P.holo.canvas.scrollableY = true;
        P.holo.canvas.on("scroll", (e) => {
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            if (dy) P.holo.holo.mouse("wheel", 0, 0, { deltaY: dy, shiftKey: Insp.shift });
            P.holo.canvas.scrollTop = 0;
        });

        P.stores.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.stores.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "store") {
                Insp.selectedStore = hit.id;
                updateStorePropsWidget();
                markDirty("stores");
            } else if (hit.kind == "resetStore") {
                agent("resetStore", hit.id).then(() => refreshStores()).catch(() => {});
            } else if (hit.kind == "travel") {
                travel(hit.index);
            }
        };

        P.router.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.router.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "nav") agent("routerNav", hit.action).then(() => refreshRouter()).catch(() => {});
            else if (hit.kind == "push") agent("routerNav", "push", hit.path).then(() => refreshRouter()).catch(() => {});
        };

        P.console.mouse = (type, x, y) => {
            if (type != "down") return;
            const hit = (P.console.hits || []).find((r) => inRect(r, x, y));
            if (!hit) return;
            if (hit.kind == "filter") { Insp.showEvents = false; Insp.logFilter = hit.id; markDirty("console"); }
            else if (hit.kind == "toggleEvents") { Insp.showEvents = !Insp.showEvents; markDirty("console"); }
            else if (hit.kind == "clear") { Insp.log = []; Insp.events = []; markDirty("console"); }
        };

        P.audio.mouse = (type, x, y, e) => P.audio.sound.mouse(type, x, y, e);

        /* Route mouse events cleanly only to visible panels */
        let captured = null, overPanel = null;
        const activePanels = () => [P.top, P.subbar, P.tree, P.elRight, P.perf, P.holo, P.stores, P.router, P.console, P.audio].filter((p) => p && p.visible);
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
            const p = panelAt(x, y);
            if (p && p.mouse && ownTarget(e, p)) {
                captured = p;
                p.mouse("down", x - p.x, y - p.y, e);
            }
        });
        root.addEventListener("mousemove", (e) => {
            const [x, y] = posOf(e);
            if (captured) { captured.mouse("move", x - captured.x, y - captured.y, e); return; }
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

        window.addEventListener("keydown", (e) => {
            if (e.keyCode == 16) Insp.shift = true;
            if (Insp.tab == "perf" && Insp.perfSub == "xray" && !(UI.focused && UI.focused()) && P.perf.xray.key(e)) return;
            if (e.ctrlKey && e.keyCode >= 49 && e.keyCode < 49 + TABS.length) setTab(TABS[e.keyCode - 49].key);
            else if (e.ctrlKey && e.keyCode == 80) { setTab("elements"); UI.focus(W.treeFilter); }
            else if (e.ctrlKey && e.shiftKey && e.keyCode == 67) setPick(!Insp.pick);
            else if (e.keyCode == 27 && Insp.pick) setPick(false);
        });
        window.addEventListener("keyup", (e) => { if (e.keyCode == 16) Insp.shift = false; });
        window.addEventListener("resize", () => layout());
    }

    /* }}} */
    /* {{{ Ultra-Fast Render Loop (draws ONLY active & dirty panels!) */

    function loop() {
        requestAnimationFrame(loop);
        const now = Date.now();
        Insp.stats = computeStats();

        if (Insp.dirty.top) P.top.draw(P.top, now);
        if (P.subbar.visible && Insp.dirty.subbar) P.subbar.draw(P.subbar, now);

        /* Draw ONLY the single active tab! */
        switch (Insp.tab) {
            case "elements":
                if (Insp.dirty.tree) P.tree.draw(P.tree, now);
                if (Insp.dirty.elRight) P.elRight.draw(P.elRight, now);
                break;
            case "perf":
                P.perf.draw(P.perf, now);
                break;
            case "holo":
                P.holo.draw(P.holo, now);
                break;
            case "stores":
                if (Insp.dirty.stores) P.stores.draw(P.stores, now);
                break;
            case "router":
                if (Insp.dirty.router) P.router.draw(P.router, now);
                break;
            case "console":
                if (Insp.dirty.console) P.console.draw(P.console, now);
                break;
            case "audio":
                P.audio.draw(P.audio, now);
                break;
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

    Insp.setTab = setTab;
    Insp.setPerfSub = setPerfSub;
    Insp.setElSub = setElSub;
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
