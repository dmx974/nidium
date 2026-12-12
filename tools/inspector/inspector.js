/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

// Nidium Inspector. Only visible panels sample their domain. The frame strip,
// compositor trace, preview, tree and component editor share one selection.
(function() {
    const { C, text, textWidth, hexA, clamp, inRect } = HUD;
    const AGENT = File.readSync("agent.js", { encoding: "utf8" });
    const { icon, iconLabel, label, rect } = HUD;
    HUD.setMode("dark");

    const VIEWS = [
        ["elements", "panels-top-left", "Elements"], ["sources", "file-code", "Sources"],
        ["perf", "activity", "Performance"], ["holo", "box", "3D"],
        ["stores", "database", "Stores"], ["router", "route", "Router"],
        ["console", "terminal", "Console"], ["audio", "audio-lines", "Audio"],
        ["system", "cpu", "System"], ["nidium", "layers", "Nidium"]
    ].map(([key, icon, label]) => ({ key, icon, label }));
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
        { key: "signals", label: "Signals" },
        { key: "sheet",  label: "NSS" }
    ];

    const Insp = window.Inspector = {
        cdp: null,
        mode: "dark",
        view: "elements",
        perfSub: "telemetry",
        nodeSub: "styles",
        rightOpen: true,
        leftOpen: true,
        rightW: 326, leftW: 310,
        treeRatio: 0.48,
        collapsed: new Set(),
        tree: null,
        treeFilter: "",
        selected: 0,
        hovered: 0,
        nodeInfo: null,
        nssSheet: {},
        twStats: null,
        router: { active: false },
        store: { stores: [], history: [] },
        selectedStore: null,
        layers: null,
        log: [],
        logFilter: "all",
        showEvents: false,
        frames: [],
        events: [],
        info: null,
        heat: false,
        recording: true,
        paused: false,
        pick: false,
        offset: null,
        link: "CONNECTING",
        url: "ws://127.0.0.1:9223/",
        panels: {},
        dirty: { rail: true, bar: true, tree: true, node: true, stream: true },
        started: Date.now()
    };

    const P = Insp.panels;
    let root = null;
    let barH = 32;
    function markDirty(...keys) {
        for (const k of keys) Insp.dirty[k] = true;
        if (keys.includes("bar")) Insp.dirty.status = true;
    }

    function markAllDirty() {
        for (const v of VIEWS) Insp.dirty[v.key] = true;
        for (const k of Object.keys(Insp.dirty)) Insp.dirty[k] = true;
        for (const p of Object.values(P)) {
            if (p && p.chromeKey !== undefined) p.chromeKey = "";
        }
    }

    function tintTitle() {
        const bar = document.getElementById("nidium-windowbar");
        if (!bar) return;
        bar.style.backgroundColor = C.panel;
        bar.style.color = C.hi;
        bar.style.borderColor = C.line;
        bar.requestPaint();
    }

    function setMode(mode) {
        Insp.mode = HUD.setMode(mode);
        P.stage.preview.over = 0;
        if (W.elScroll) W.elScroll.style.backgroundColor = C.panel;
        if (W.storeScroll) W.storeScroll.style.backgroundColor = C.panel;
        tintTitle();
        layout();
        if (W.boxModel) W.boxModel.requestPaint();
        if (W.elProps) W.elProps.requestPaint();
        if (W.storeProps) W.storeProps.requestPaint();
    }

    // F12 supplies a page URL. Rediscover its ID when reconnecting after reload.
    function connect(url) {
        url = url.replace(/^(ws:\/\/(?:127\.0\.0\.1|localhost):\d+\/)devtools\/page\/[^/]+$/, "$1");
        Insp.url = url;
        if (Insp.cdp) Insp.cdp.close();
        const cdp = Insp.cdp = new CDPClient(url, AGENT);
        P.stage.sources.attach(cdp);
        Insp.link = "CONNECTING";
        markDirty("bar");
        cdp.on("open", () => { if (!Insp.reloading) Insp.link = "AGENT"; markDirty("bar"); });
        cdp.on("Nidium.focusInspector", () => window.open());
        cdp.on("agent", () => {
            if (cdp !== Insp.cdp) return;
            const previous = Insp.reloading && P.stage.preview.live;
            classEdit = null;
            W.twInput.value = "";
            W.storeProps.setSections([]);
            clearTimeout(Insp.reloadTimer);
            Insp.reloading = false;
            Insp.link = "LIVE";
            Insp.linkSince = Date.now();
            Insp.offset = null;
            Insp.frames = []; Insp.events = []; Insp.stats = computeStats();
            Insp.selected = Insp.hovered = 0;
            Insp.layerPending = null;
            Insp.layers = null;
            Insp.trap = null;
            Insp.selectedStore = Insp.nodeInfo = Insp.tree = null;
            Insp.collapsed.clear();
            Insp.pick = Insp.paused = false;
            for (const view of ["preview", "health", "sources"]) P.stage[view].reset();
            if (previous) P.stage.preview.live = previous;
            P.stage.holo.clear();
            P.stream.frozen = P.stage.frozen = P.stage.xray.frame = null;
            P.stream.peak = P.stage.peak = 0;
            P.stage.ranges = {};
            Insp.freezeTime = null;
            P.tree.rows = null;
            W.scriptFilter.value = "";
            W.elProps.setSections([]);
            if (Insp.view === "sources") P.stage.sources.enable();
            cdp.agent("info").then((info) => { Insp.info = info; markDirty("bar"); }).catch(() => {});
            cdp.agent("record", Insp.recording).catch(() => {});
            if (Insp.heat) cdp.agent("setHeat", true).catch(() => {});
            refreshTree(true);
            if (Insp.view === "stores") refreshStores();
            refreshTailwindStats();
            if (Insp.nodeSub === "sheet") refreshNSSSheet();
            if (Insp.view === "router") refreshRouter();
            if (Insp.view === "holo") refreshLayers();
            if (P.stage && P.stage.sound) P.stage.sound.reset();
            if (P.stage && P.stage.gpu) P.stage.gpu.reset();
            if (P.stage && P.stage.memory) P.stage.memory.reset();
            P.stage.profile.reset();
            placeEditor();
            markAllDirty();
        });
        cdp.on("agent-error", (e) => {
            Insp.link = "ERROR";
            addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: e.error }] });
            markDirty("bar");
        });
        cdp.on("close", () => {
            if (cdp !== Insp.cdp) return;
            Insp.draining = Insp.readingTree = false;
            Insp.layerPending = null;
            if (Insp.reloading) return;
            // A reload replaces the VM and its socket. Keep the last frame
            // and panel geometry until discovery has the new session.
            Insp.reloading = true;
            Insp.link = "RELOADING";
            markDirty("status");
            Insp.reloadTimer = setTimeout(() => {
                if (!Insp.reloading || cdp !== Insp.cdp) return;
                Insp.link = "LOST";
                Insp.info = Insp.tree = Insp.nodeInfo = null;
                P.tree.rows = null;
                P.stage.holo.clear();
                W.elProps.setSections([]);
                P.stage.preview.reset();
                P.stage.sources.reset();
                layout();
            }, 1400);
        });
        cdp.on("Runtime.consoleAPICalled", (p) => !cdp.agentReady && addLog({
            level: p.type || "log", time: Date.now(),
            args: (p.args || []).map((a) => ({ type: a.type, text: a.value !== undefined ? String(a.value) : a.description || "" }))
        }));
    }

    const ready = () => Insp.cdp && Insp.cdp.agentReady;
    const agent = (...args) => ready() ? Insp.cdp.agent(...args) : Promise.reject(new Error("not connected"));
    const targetNow = () => Insp.freezeTime ?? (Insp.offset === null ? 0 : performance.now() - Insp.offset);
    let lastDrain = 0;
    setInterval(() => {
        if (!ready() || P.stage.sources.paused || Insp.draining) return;
        const live = Insp.view == "perf" || Insp.view == "holo" || Insp.view == "elements" || Insp.pick;
        if (Date.now() - lastDrain < (live ? 40 : 180)) return;
        lastDrain = Date.now();
        Insp.draining = true;
        const sent = Date.now(), start = performance.now();
        agent("drain").then((d) => {
            Insp.draining = false;
            // performance.now is monotonic. Limit clock corrections so a
            // slow packet cannot drag every chart back by several pixels.
            const off = (start + performance.now()) / 2 - d.now;
            Insp.offset = Insp.offset === null ? off : Insp.offset + clamp((off - Insp.offset) * 0.08, -0.15, 0.15);
            Insp.native = d.native;
            if (d.drawn > P.stage.preview.drawn) P.stage.preview.changed = true;
            if (d.logs && d.logs.length) for (const l of d.logs) addLog(l);
            if (d.frames && d.frames.length && !Insp.paused) {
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
                Insp.stats = computeStats();
                markDirty("status");
                if (!P.stream.frozen) markDirty("stream");
                if (!P.stage.frozen) markDirty("perf");
            }
            if (d.events && d.events.length) {
                Insp.events.push(...d.events);
                if (Insp.events.length > 600) Insp.events.splice(0, Insp.events.length - 600);
                if (Insp.view == "console" && Insp.showEvents) markDirty("console");
            }
            if (d.repaints && d.repaints.length && Insp.view == "holo" && P.stage && P.stage.holo) {
                P.stage.holo.repainted(d.repaints.map((r) => r[0]), Date.now());
            }
            if (d.store && d.store.length && Insp.view === "stores") refreshStores();
            if (Insp.trap && d.armed === false && !Insp.trapPending && sent > Insp.trap.time) {
                Insp.trap = null;
                if (Insp.nodeInfo) updateNodeWidgets(Insp.nodeInfo);
                markDirty("bar", "node");
            }
            if (d.picked) {
                Insp.pick = false;
                inspect(d.picked);
                refreshTree();
                markDirty("rail", "bar");
            }
        }, () => { Insp.draining = false; });
    }, 50);

    let lastHealth = 0, lastTree = 0, lastPerf = 0;
    setInterval(() => {
        if (!ready() || P.stage.sources.paused || Insp.paused) return;
        const p = P.stage, now = Date.now();
        if (P.tree.visible || P.node.visible) {
            if (now - lastTree >= 1200) {
                lastTree = now;
                refreshTree();
            }
        }
        switch (Insp.view) {
            case "holo": refreshLayers(); break;
            case "system":
            case "nidium":
                if (now - lastHealth >= 495) {
                    lastHealth = now;
                    p.health.poll(agent, Insp.view, () => markDirty("system", "nidium"));
                }
                break;
            case "audio": p.sound.poll(agent); break;
            case "perf":
                if (now - lastPerf < (Insp.perfSub === "memory" ? 495 : 245)) break;
                lastPerf = now;
                if (Insp.perfSub === "gpu") p.gpu.poll(agent);
                if (Insp.perfSub === "memory") p.memory.poll(agent);
                if (Insp.perfSub === "profile") p.profile.poll(Insp.cdp);
                break;
            case "router":
                if (now - lastTree >= 800) { lastTree = now; refreshRouter(); }
                break;
        }
    }, 125);

    function refreshLayers() {
        const { preview, holo, sources } = P.stage;
        if (!holo.data && preview.live) holo.setData(preview.live);
        if (!ready() || sources.paused || Insp.paused && holo.data) return;
        const now = Date.now();
        if (Insp.layerPending && now - Insp.layerPending < 2000) return;
        Insp.layerPending = now;
        agent("layers").then(data => {
            if (Insp.layerPending !== now) return;
            Insp.layers = data;
            holo.setData(data);
            markDirty("holo");
        }).catch(e => {
            if (Insp.layerPending === now) holo.error = e.message;
        }).finally(() => {
            if (Insp.layerPending === now) Insp.layerPending = null;
        });
    }

    function refreshTree(selectRoot) {
        if (!ready() || Insp.readingTree) return;
        Insp.readingTree = true;
        agent("tree").then((t) => {
            Insp.tree = t;
            P.tree.rows = null;
            if (t && Insp.selected && !findPath(t, Insp.selected)) {
                Insp.selected = 0;
                selectRoot = true;
            }
            if (selectRoot && t && !Insp.selected) selectElement(t.id);
            else if (Insp.selected) refreshNode(Insp.selected);
            markDirty("tree");
        }).catch(() => {}).finally(() => { Insp.readingTree = false; });
    }

    function refreshNode(id) {
        if (!ready() || !id) return;
        agent("node", id).then((info) => {
            if (!info || id !== Insp.selected) return;
            Insp.nodeInfo = info;
            updateNodeWidgets(info);
            placeEditor();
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
        agent("routerInfo").then((r) => { Insp.router = r || { active: false }; W.routerInput.visible = Insp.view === "router" && !!Insp.router.active; markDirty("router"); }).catch(() => {});
    }

    function findPath(t, id) {
        if (!t) return null;
        if (t.id === id) return [id];
        for (const c of t.children) {
            const path = findPath(c, id);
            if (path) return [t.id, ...path];
        }
        return null;
    }

    function inspect(id) {
        if (!id) return;
        setPane("left", true);
        setPane("right", true);
        if (Insp.pick) setPick(false);
        if (Insp.view !== "holo" && Insp.view !== "elements") setView("elements");
        else layout();
        selectElement(id, true);
    }

    function selectElement(id, focus = false) {
        if (!id) return;
        if (id !== Insp.selected) {
            W.elProps.commit();
            finishClasses();
            Insp.nodeInfo = null;
            W.elProps.setSections([]);
            W.twInput.value = "";
            W.elScroll.scroller.to(0, false);
        }
        Insp.selected = id;
        const path = findPath(Insp.tree, id);
        if (path) for (const parent of path.slice(0, -1)) Insp.collapsed.delete(parent);
        if (focus && Insp.treeFilter) W.treeFilter.value = Insp.treeFilter = "";
        P.tree.rows = null;
        P.tree.reveal = true;
        P.stage.holo.selected = id;
        if (focus || Insp.view === "holo") P.stage.holo.focus(id);
        refreshNode(id);
        markDirty("tree", "node", "elements");
    }

    function highlight(id) {
        if (!ready() || P.stage.sources.paused) return;
        if (id) agent("highlight", id).catch(() => {});
        else agent("hideHighlight").catch(() => {});
    }

    function setPick(on) { Insp.pick = !!on; if (!on) highlight(0); if (ready()) agent("setPick", Insp.pick).catch(() => {}); markDirty("rail", "bar"); }
    function setHeat(on) { Insp.heat = !!on; if (ready()) agent("setHeat", Insp.heat).catch(() => {}); markDirty("rail", "bar"); }
    function setRecording(on) { Insp.recording = !!on; if (ready()) agent("record", Insp.recording).catch(() => {}); markDirty("rail", "bar"); }
    function setPaused(on) {
        Insp.freezeTime = on ? targetNow() : null;
        Insp.paused = !!on;
        markDirty("rail", "bar", "system", "nidium", "perf", "stream", "audio");
    }
    function reloadTarget() { if (Insp.cdp) Insp.cdp.send("Page.reload", {}).catch(() => {}); }

    function travel(index) {
        if (!ready()) return;
        agent("restore", index).then(() => { refreshStores(); refreshTree(); }).catch(() => {});
    }

    function openXRay(f, prev) {
        if (!f) return;
        const xray = P.stage.xray;
        xray.show(f, prev || Insp.frames[Insp.frames.indexOf(f) - 1], (a, b) => agent("spans", a, b));
        agent("changes", f.frame).then(rows => {
            if (xray.frame === f) xray.changes = rows;
        }).catch(() => {});
        setPerfSub("xray");
        setView("perf");
    }

    function setView(key) {
        if (!VIEWS.some(v => v.key === key) || key === Insp.view) return;
        W.elProps.commit();
        W.storeProps.commit();
        finishClasses();
        if (Insp.view === "perf") leavePerformance();
        if (Insp.hovered) { Insp.hovered = 0; highlight(0); }
        P.stage.preview.over = 0;
        P.stream.frozen = P.stage.frozen = P.stage.focusFrame = P.stream.focusFrame = null;
        Insp.view = key;
        P.rail.over = P.bar.over = null;
        P.stage.dotGrid = key === "holo" || key === "elements";
        if (key === "stores") refreshStores();
        if (key === "router") refreshRouter();
        if (key === "elements") P.stage.preview.wake();
        if (key === "holo") refreshLayers();
        if (key === "sources") P.stage.sources.enable();
        layout();
    }

    function leavePerformance() {
        if (Insp.perfSub === "gpu" && ready()) P.stage.gpu.leave(agent);
        if (Insp.perfSub === "profile") P.stage.profile.leave(Insp.cdp);
        if (Insp.perfSub === "memory") highlight(0);
    }

    function setPerfSub(key) {
        if (key === "xray" && !P.stage.xray.frame) {
            const f = Insp.frames.findLast(f => f.drawn) || Insp.frames.at(-1);
            if (f) { openXRay(f); return; }
        }
        if (Insp.perfSub !== key) leavePerformance();
        lastPerf = 0;
        Insp.perfSub = key;
        markDirty("bar", "perf");
    }

    function setNodeSub(key) {
        if (Insp.nodeSub == key) return;
        W.elProps.commit();
        finishClasses();
        W.elScroll.scroller.to(0, false);
        Insp.nodeSub = key;
        if (key == "sheet") refreshNSSSheet();
        else if (Insp.nodeInfo) updateNodeWidgets(Insp.nodeInfo);
        layout();
        markDirty("node");
    }

    function computeStats() {
        const fs = Insp.frames, last = fs.at(-1);
        let dt = 0, n = 0;
        for (let i = Math.max(fs.length - 90, 0); i < fs.length; i++) {
            if (fs[i].dt > 0) { dt += fs[i].dt; n++; }
        }
        return { last, fps: dt ? Math.round(1000 * n / dt) : 0,
            renderMs: last ? Metrics.active(last) : 0, heapMB: last ? last.heap / 1048576 : 0 };
    }
    Insp.stats = computeStats();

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
        const frame = P.stage.sources.frame;
        const result = frame ? Insp.cdp.send("Debugger.evaluateOnCallFrame", {
            callFrameId: frame.callFrameId, expression: src, silent: true
        }).then(r => r.exceptionDetails ? { error: r.exceptionDetails.text } :
            { text: r.result.description || String(r.result.value) }) : agent("evalRepl", src);
        result.then((res) => {
            if (res && res.error) addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: res.error }] });
            else if (res) addLog({ level: "out", time: Date.now(), args: [res] });
        }, (e) => addLog({ level: "error", time: Date.now(), args: [{ type: "error", text: String(e) }] }));
    }

    /* }}} */
    /* {{{ Widgets */

    const W = {};
    async function watchSignal(key) {
        const owner = Insp.nodeInfo && Insp.nodeInfo.component;
        if (!ready() || Insp.trapPending || P.stage.sources.paused) return;
        const cancel = !key || (Insp.trap && Insp.trap.id === owner.id && Insp.trap.key === key);
        Insp.trapPending = true;
        try {
            if (!cancel) {
                await P.stage.sources.enable();
                if (!P.stage.sources.enabled) throw Error(P.stage.sources.status);
            }
            const armed = await agent("breakOnWrite", cancel ? 0 : owner.id, key);
            Insp.trap = armed ? { id: owner.id, name: owner.name, key, time: Date.now() } : null;
            if (!armed && !cancel) throw Error("The signal is no longer available");
            if (Insp.nodeInfo) updateNodeWidgets(Insp.nodeInfo);
            markDirty("bar", "node");
        } catch (e) {
            addLog({ level: "error", args: [{ text: String(e) }] });
        } finally { Insp.trapPending = false; }
    }

    let classEdit = null, editFrame = false, editTree;
    function writeTarget(method, id, ...args) {
        if (!id || !ready()) return;
        agent(method, id, ...args).then(result => {
            if (result !== true) throw Error(typeof result === "string" ? result : "Cannot apply " + args[0]);
            P.stage.preview.wake();
            // Write immediately. Coalesce only the reads of the resulting
            // layout and its ancestors, never the input events themselves.
            if (!editFrame) {
                editFrame = true;
                requestAnimationFrame(() => {
                    editFrame = false;
                    if (isSpatial()) refreshNode(Insp.selected);
                    if (Insp.view === "stores") refreshStores();
                });
            }
            clearTimeout(editTree);
            editTree = setTimeout(() => {
                if (isSpatial()) { refreshTree(); refreshTailwindStats(); }
            }, 120);
        }).catch(e => addLog({ level: "warn", args: [{ text: String(e.message || e) }] }));
    }

    function finishClasses(cancel = false) {
        if (!classEdit) return;
        const { id, original } = classEdit;
        classEdit = null;
        W.twInput.value = "";
        if (cancel) writeTarget("setClasses", id, original);
        else if (Insp.nodeInfo && id === Insp.selected) { placeEditor(); markDirty("node"); }
    }

    function createWidgets() {
        W.scriptFilter = new UI.Input({ size: "sm", placeholder: "Find a script", icon: "lucide:search", clearable: true });
        W.scriptFilter.style.position = "absolute";
        W.scriptFilter.on("input", () => {
            P.stage.sources.filter = (W.scriptFilter.value || "").toLowerCase();
            P.stage.sources.first = 0;
            markDirty("sources");
        });
        W.treeFilter = new UI.Input({ size: "sm", placeholder: "Tag, #id, .class or text", icon: "lucide:search", clearable: true });
        W.treeFilter.style.position = "absolute";
        W.treeFilter.on("input", () => { Insp.treeFilter = (W.treeFilter.value || "").trim().toLowerCase(); P.tree.rows = null; P.tree.scroll = 0; markDirty("tree"); });

        W.twInput = new UI.Input({ size: "sm", placeholder: "+ Tailwind / NSS    ·    Esc to undo" });
        W.twInput.style.position = "absolute";
        W.twInput.on("input", () => {
            if (!Insp.selected || !Insp.nodeInfo) return;
            if (!classEdit) classEdit = { id: Insp.selected, original: String(Insp.nodeInfo.attrs?.class || ""),
                classes: Insp.nodeInfo.classes };
            const names = (classEdit.original + " " + W.twInput.value).trim().split(/\s+/);
            writeTarget("setClasses", classEdit.id, [...new Set(names.reverse())].reverse().join(" "));
        });
        W.twInput.on("commit", () => finishClasses());
        W.twInput.on("submit", () => finishClasses());
        const keyDown = W.twInput.onKeyDown.bind(W.twInput);
        W.twInput.onKeyDown = e => {
            if (e.keyCode === 27 && classEdit) return finishClasses(true);
            keyDown(e);
        };

        W.boxModel = new UI.InspBoxmodel({});
        W.boxModel.style.position = "absolute";

        W.elScroll = new UI.ScrollArea({});
        W.elScroll.style.position = "absolute";
        W.elScroll.style.backgroundColor = C.panel;

        W.elProps = new UI.InspProps({});
        W.elProps.on("source", e => {
            W.scriptFilter.value = P.stage.sources.filter = "";
            setView("sources");
            P.stage.sources.component(e.file);
        });
        W.elProps.on("watch", e => watchSignal(e.key));
        W.elProps.on("edit", (e) => {
            const method = e.section === "Refs" ? "setSignal" :
                e.section === "Props" || e.section === "Canvas" ? "setProp" : "setStyle";
            writeTarget(method, Insp.selected, e.key, e.value);
        });
        W.elScroll.viewport.add(W.elProps);
        // The fixed box model and classes share the same scrolling surface
        // as Layout. The property viewport and scrollbar handle their own hits.
        for (const part of [P.node.canvas, W.boxModel, W.twInput]) {
            part.scrollableY = true;
            part.on("scroll", e => W.elScroll.scroller.wheel(e));
        }

        W.storeScroll = new UI.ScrollArea({});
        W.storeScroll.style.position = "absolute";
        W.storeScroll.style.backgroundColor = C.panel;
        W.storeProps = new UI.InspProps({});
        W.storeProps.on("edit", (e) => {
            if (!Insp.selectedStore) return;
            writeTarget("patchStore", Insp.selectedStore, e.key, e.value);
        });
        W.storeScroll.viewport.add(W.storeProps);

        W.routerInput = new UI.Input({ size: "sm", placeholder: "/path?query=1 (Enter to push)" });
        W.routerInput.style.position = "absolute";
        W.routerInput.on("submit", () => {
            const path = (W.routerInput.value || "").trim();
            if (path) agent("routerNav", "push", path).then(() => refreshRouter()).catch(() => {});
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
        const handleInput = W.repl.onKeyDown.bind(W.repl);
        W.repl.wantsTab = true;
        W.repl.onKeyDown = e => {
            if (W.suggest.isShown()) {
                if (e.keyCode == 38) { W.suggest.move(-1); return; }
                if (e.keyCode == 40) { W.suggest.move(1); return; }
                if (e.keyCode == 9 || e.keyCode == 13) { W.suggest.choose(); return; }
                if (e.keyCode == 27) { W.suggest.hide_(); return; }
            }
            if (e.keyCode == 13) { const c = W.repl.value; W.repl.value = ""; runRepl(c); }
            else if (e.keyCode == 38 && replHist.length) { replIdx = Math.max(0, replIdx - 1); W.repl.value = replHist[replIdx] || ""; }
            else if (e.keyCode == 40 && replHist.length) { replIdx = Math.min(replHist.length, replIdx + 1); W.repl.value = replHist[replIdx] || ""; }
            else if (e.keyCode == 9 && ready() && W.repl.value && !P.stage.sources.paused) {
                const query = W.repl.value;
                agent("complete", query).then((res) => {
                    if (Insp.view === "console" && W.repl.value === query && res?.items?.length)
                        W.suggest.show_(res.items, res.prefix || "", W.repl.style.left, W.repl.style.top);
                }).catch(() => {});
            } else if (e.keyCode === 9) UI.focusNext(e.shiftKey ? -1 : 1);
            else handleInput(e);
        };
        W.repl.on("input", () => W.suggest.hide_());

        for (const w of [W.scriptFilter, W.treeFilter, W.twInput, W.boxModel, W.elScroll, W.storeScroll, W.routerInput, W.repl, W.suggest]) {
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
        } else if (Insp.nodeSub === "signals") {
            const owner = info.component;
            const signals = owner && owner.signals || [];
            sections.push({ title: owner ? owner.name : "No template owner", rows: [
                { key: "Source", value: owner ? "↗ " + (owner.file || owner.name) : "Select an SFC", source: owner?.file, color: C.blue },
                { key: "Signals", value: String(signals.length) },
                ...(signals.some(s => !s.computed) ? [{ key: "Click a dot", value: "Break on write", color: C.red }] : [])
            ] });
            for (const computed of [false, true]) {
                const rows = signals.filter(s => s.computed === computed).map(s => ({
                    key: s.key, value: s.value, kind: s.kind, editable: !!s.editable, watchable: !s.computed,
                    armed: !!(Insp.trap && Insp.trap.id === owner.id && Insp.trap.key === s.key)
                }));
                if (rows.length) sections.push({ title: computed ? "Computed" : "Refs", rows });
            }
            if (signals.length) sections.push({ title: "Version / subscribers", rows: signals.map(s => ({
                key: s.key, value: "v" + s.version + "   /   " + s.subscribers, color: C.violet
            })) });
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
            rows: Object.entries(st.state || {}).map(([k, v]) => ({ key: k, value: typeof v === "object" ? JSON.stringify(v) : v,
                kind: typeof v === "object" ? "json" : typeof v, editable: true }))
        }];
        if (st.actions && st.actions.length) {
            sections.push({ title: "Actions", rows: st.actions.map((a) => ({ key: a + "()", value: "action", editable: false, color: C.violet })) });
        }
        W.storeProps.setSections(sections);
    }


    // Animate the selection, never the hit regions. A second click retargets
    // the pill from its current position, including partway through a slide.
    function tabStrip(p, key, tabs, active, y, h, strong = false) {
        const dest = tabs.find(t => t.id === active);
        if (!dest) return;
        const now = performance.now();
        let t = p.indicator;
        if (!t || t.width !== p.w || t.y !== y || t.mode !== Insp.mode)
            t = p.indicator = { ...dest, width: p.w, mode: Insp.mode, y, start: now - 160, from: dest };
        if (t.id !== active) {
            t.from = { x: t.x, w: t.w };
            t.start = now;
            t.id = active;
        }
        const u = clamp((now - t.start) / 155, 0, 1);
        const ease = 1 - (1 - u) ** 3;
        for (const k of ["x", "w"]) t[k] = t.from[k] + (dest[k] - t.from[k]) * ease;
        rect(p.ctx, t.x, y, t.w, h, strong ? C.cyan : C.selected, 7);
        for (const a of tabs) {
            const on = active === a.id;
            control(p, a.x, y, a.w, h, a.id, a.icon, a.label, a.hint, on, null, strong, true);
        }
        if (u < 1) markDirty(key);
    }

    // Hit regions are rebuilt only when a panel is painted. All controls,
    // including the compact icon variants, share the same actions and hints.
    function control(p, x, y, w, h, id, glyph, caption, hint, active, tone, strong = false, tab = false) {
        const { ctx } = p;
        p.hits.push({ x, y, w, h, id, label: hint || caption });
        const onPill = strong && tab && x + w / 2 >= p.indicator.x && x + w / 2 < p.indicator.x + p.indicator.w;
        const fg = onPill ? C.activeFg : active ? tone || C.cyan : p.over === id ? C.hi : C.text;
        if (active && !tab || !active && !onPill && p.over === id)
            rect(ctx, x, y, w, h, active ? hexA(tone || C.cyan, 0.14) : C.hover, 7);
        iconLabel(ctx, glyph, caption, x + w / 2, y + h / 2, { size: p === P.rail ? 18 : 16,
            color: fg, ink: !active && tone || fg, gap: 6, align: "center", strong: active, max: w - 4 });
        return x + w + 3;
    }

    function drawRail(p) {
        HUD.frame(p);
        p.hits = [];
        const { ctx, w, h } = p, cy = h / 2;
        const modeW = w >= 1200 ? 232 : 166;
        const space = w - modeW - 34;
        const sizes = [104, 96, 127, 61, 83, 86, 95, 78, 93, 94];
        const full = space >= 947, compact = !full && space < 652;
        const each = Math.floor(space / VIEWS.length), tabs = [];
        let x = 10;
        for (let i = 0; i < VIEWS.length; i++) {
            const v = VIEWS[i];
            const name = full ? v.label : compact ? "" : i === 2 ? "Perf" : v.label;
            const tw = full ? sizes[i] : each - 3;
            tabs.push({ x, w: tw, id: v.key, icon: full || compact ? v.icon : "", label: name,
                hint: v.label + "    Ctrl+" + ((i + 1) % 10) });
            x += tw + 3;
        }
        tabStrip(p, "rail", tabs, Insp.view, cy - 16, 32, Insp.mode === "ember");
        x = w - modeW - 10;
        rect(ctx, x - 3, cy - 18, modeW + 4, 36, C.bg, 10);
        for (const m of HUD.modes) {
            const on = m.id === Insp.mode, wide = on && modeW > 200;
            x = control(p, x, cy - 15, wide ? 96 : 30, 30, "mode-" + m.id, m.icon, wide ? m.label : "", m.label, on, on ? C.cyan : C.dim);
        }
    }

    function drawBar(p) {
        HUD.frame(p);
        p.hits = [];
        const { ctx, w, h } = p, cy = h / 2;
        const wide = w > 970;
        let x = 9;
        function tool(id, glyph, name, hint, on, tone) {
            x = control(p, x, cy - 15, name && wide ? 48 + name.length * 6 : 32, 30, id, glyph, wide ? name : "", hint, on, tone);
        }
        const divider = () => { rect(ctx, x + 5, cy - 9, 1, 18, C.line); x += 16; };
        tool("pick", "square-mouse-pointer", "Pick", "Select in app    Ctrl+Shift+C", Insp.pick);
        tool("heat", "flame", "Heat", "Highlight repaints", Insp.heat, Insp.heat ? C.amber : null);
        tool("reload", "rotate-cw", "", "Reload target");
        divider();
        tool("record", Insp.recording ? "circle-stop" : "circle", "", Insp.recording ? "Stop tracing" : "Start tracing", false, Insp.recording ? C.red : C.dim);
        tool("freeze", Insp.paused ? "play" : "pause", "", Insp.paused ? "Resume sampling" : "Freeze measurements", Insp.paused, Insp.paused ? C.amber : null);
        divider();
        if (Insp.view === "perf") {
            const tabs = [];
            for (const v of PERF_SUBS) {
                const s = wide ? v.label : v.label.split(" ")[0];
                const width = 19 + s.length * 7;
                tabs.push({ x, w: width, id: v.key, label: s, hint: v.label });
                x += width + 3;
            }
            tabStrip(p, "bar", tabs, Insp.perfSub, cy - 14, 28);
        }
        const rx = w - 8;
        if (Insp.trap && rx - x > 115 && !P.stage.sources.paused) {
            const size = Math.min(290, rx - x - 10);
            const title = "Break on " + Insp.trap.key;
            control(p, x, cy - 14, size, 28, "cancelTrap", "x", title.slice(0, Math.floor((size - 40) / 8)), "Cancel data breakpoint", true, C.red);
        } else if (Insp.info && Insp.link === "LIVE" && rx - x > 80) {
            const a = Insp.info;
            iconLabel(ctx, "app-window", (a.title || "Application") + "    /    " + a.width + " × " + a.height, x + 5, cy,
                { font: 12, size: 15, color: C.dim, max: rx - x - 18 });
        }
    }

    function drawStatus(p) {
        HUD.frame(p);
        const { ctx, w, h } = p, cy = h / 2;
        const live = Insp.link === "LIVE", paused = P.stage.sources.paused;
        const status = !live ? (Insp.link === "RELOADING" ? "Reloading…" : Insp.link === "LOST" ? "Reconnecting…" : Insp.link === "ERROR" ? "Retrying…" : "Connecting…")
            : paused ? "JS paused · F8" : Insp.paused ? "Frozen" : "Live";
        const color = Insp.link === "RELOADING" ? C.amber : !live ? C.red : paused || Insp.paused ? C.amber : C.green;
        const dx = iconLabel(ctx, "status-dot", status, 15, cy, { size: 8, font: 12, color, strong: true });
        const port = Insp.cdp?.port;
        if (port) label(ctx, "localhost:" + port, 30 + dx, cy + 1, 11, C.dim);
        if (live && Insp.stats.fps && w > 422) {
            iconLabel(ctx, "activity", Insp.stats.fps + " fps", w - 111, cy,
                { size: 14, font: 12, color: C.text, ink: C.cyan, align: "right" });
            iconLabel(ctx, "timer", Insp.stats.renderMs.toFixed(2) + " ms", w - 15, cy,
                { size: 14, font: 12, color: C.text, ink: C.dim, align: "right" });
        }
    }

    function treeRows(p) {
        if (p.rows) return p.rows;
        const q = Insp.treeFilter;
        const rows = p.rows = [];
        function visit(t, depth, parent) {
            const start = rows.length;
            rows.push({ t, depth, parent });
            if (q || !Insp.collapsed.has(t.id)) {
                for (const c of t.children) visit(c, depth + 1, t.id);
            }
            if (q && rows.length === start + 1) {
                const s = [t.tag, "#" + t.name, "." + t.cls.split(/\s+/).join("."), t.text].join(" ");
                if (!s.toLowerCase().includes(q)) rows.pop();
            }
        }
        if (Insp.tree) visit(Insp.tree, 0, 0);
        return rows;
    }

    const typeGlyph = { document: "app-window", view: "square", canvas: "layers", text: "type",
        label: "type", img: "image", image: "image", icon: "shapes", button: "mouse-pointer-2", input: "text-cursor-input" };
    function paneButton(p, side, title) {
        const open = Insp[side + "Open"];
        control(p, p.w < 70 ? (p.w - 30) / 2 : p.w - 39, 8, 30, 30, side,
            "panel-" + side + (open ? "-close" : "-open"), "", (open ? "Hide " : "Show ") + title);
        if (p.w >= 210 && p.h >= 100) return true;
        if (p.w > 150) label(p.ctx, title, 14, 24, 14, C.hi, true);
        return false;
    }

    function drawTree(p) {
        HUD.frame(p);
        p.hits = [];
        const { ctx, w, h } = p;
        p.hitRows = [];
        p.maxScroll = 0;
        if (!paneButton(p, "left", "Elements")) return;
        const rows = treeRows(p);
        iconLabel(ctx, "list-tree", "Elements", 14, 23, { size: 17, gap: 8, font: 14, color: C.hi, ink: C.dim, strong: true });
        if (w >= 260) text(ctx, String(rows.length), 116, 23, 11, C.dim);
        control(p, w - 103, 8, 30, 30, "reveal", "locate", "", "Reveal selection");
        control(p, w - 71, 8, 30, 30, "collapse", Insp.collapsed.size ? "chevrons-up-down" : "chevrons-down-up", "", Insp.collapsed.size ? "Expand all" : "Collapse all");
        const y0 = 85, rh = p.rowHeight = Insp.mode === "ember" ? 22 : 27;
        p.maxScroll = Math.max(0, rows.length * rh - (h - y0 - 6));
        if (p.reveal) {
            const i = rows.findIndex(r => r.t.id === Insp.selected);
            if (i !== -1) {
                if (i * rh < p.scroll || (i + 1) * rh > p.scroll + h - y0) p.scroll = i * rh - (h - y0) * 0.4;
                p.reveal = false;
            }
        }
        p.scroll = clamp(p.scroll || 0, 0, p.maxScroll);
        ctx.save();
        ctx.beginPath(); ctx.rect(0, y0, w, h - y0); ctx.clip();
        for (let i = Math.floor(p.scroll / rh); i < rows.length; i++) {
            const { t, depth } = rows[i], y = Math.round(y0 + i * rh - p.scroll), cy = y + rh / 2;
            if (y >= h) break;
            const active = t.id === Insp.selected;
            const hover = t.id === Insp.hovered || t.id === P.stage.preview.over;
            const x = Math.min(12 + depth * 14, w * 0.43);
            const hasKids = t.children.length > 0;
            if (active || hover) rect(ctx, 6, y, w - 14, rh - 1, active ? C.selected : C.hover, 6);
            if (active) rect(ctx, 6, y + 5, 3, rh - 11, C.cyan, 2);
            for (let gx = 19; gx < x - 4; gx += 14) rect(ctx, gx, y, 1, rh, C.line);
            if (hasKids) icon(ctx, Insp.collapsed.has(t.id) && !Insp.treeFilter ? "chevron-right" : "chevron-down", x + 7, cy, 13, C.dim);
            const glyph = t.component ? "component" : typeGlyph[t.tag] || (hasKids ? "square-dashed" : "box");
            const tone = t.component ? C.violet : glyph === "type" ? C.blue : C.dim;
            const dims = t.w + "×" + t.h;
            const showSize = w - x > 202 && t.w > 0;
            const name = t.tag + (t.name ? "#" + t.name : t.text ? "  " + t.text : t.cls ? "." + t.cls.split(" ")[0] : "");
            iconLabel(ctx, glyph, name, x + 20, cy, { size: 14, gap: 8, ink: active ? C.cyan : tone,
                color: active ? C.cyan : t.hidden ? C.dim : C.text, strong: active || t.component,
                max: w - x - 36 - (showSize ? 66 : 0) });
            if (showSize) text(ctx, dims, w - 16, cy, 10, active ? C.cyan : C.dim, "right");
            p.hitRows.push({ id: t.id, y, h: rh, hasKids, toggleX: x - 3, toggleW: 22 });
        }
        ctx.restore();
        if (!rows.length) label(ctx, Insp.tree ? "No matching elements" : "Waiting for target", 16, 106, 13, C.dim);
        if (p.maxScroll) {
            p.thumb = Math.max(24, (h - y0) ** 2 / (rows.length * rh));
            rect(ctx, w - 12, y0 + p.scroll / p.maxScroll * (h - y0 - p.thumb), 4, p.thumb, C.guide, 2);
        }
    }

    function drawNode(p) {
        HUD.frame(p);
        p.hits = [];
        const { ctx, w } = p, info = Insp.nodeInfo;
        if (!paneButton(p, "right", "Properties")) return;
        const id = info && info.attrs && info.attrs.id;
        iconLabel(ctx, info && info.component ? "component" : "box", info ? info.tag + (id ? "#" + id : "") : "Properties",
            14, 23, { gap: 9, font: 14, color: C.hi, ink: C.cyan, strong: true, max: w - (info && w >= 260 ? 150 : 60) });
        if (info && w >= 260) {
            const badge = info.nativePaint ? "Native Skia" : "JS paint";
            const tone = info.nativePaint ? C.green : C.amber;
            HUD.pill(ctx, w - textWidth(ctx, badge, 10) - 57, 14, badge, tone, false);
        }
        rect(ctx, 8, 44, w - 16, 34, C.surface, 8);
        const width = (w - 29) / NODE_SUBS.length;
        const tabs = NODE_SUBS.map((s, i) => ({ x: 10 + i * (width + 3), w: width, id: s.key, label: s.label }));
        tabStrip(p, "node", tabs, Insp.nodeSub, 47, 28);
        if (!info || Insp.nodeSub !== "styles") return;
        label(ctx, "Classes", 13, 98, 12, C.dim, true);
        const tw = Insp.twStats;
        if (tw && tw.l1Hits + tw.l1Misses > 0) text(ctx, "TW  " + Math.round(100 * tw.l1Hits / (tw.l1Hits + tw.l1Misses)) + "% L1", w - 14, 99, 11, C.dim, "right");
        for (const r of p.chips || []) {
            rect(ctx, r.x, r.y, r.w, 21, C.card, 5);
            text(ctx, r.name, r.x + 7, r.y + 11, 11, r.color);
            icon(ctx, "x", r.x + r.w - 10, r.y + 11, 11, C.dim);
            p.hits.push(r);
        }
    }

    function drawStores(p) {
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
        const visible = list => {
            p.logOffset = clamp(p.logOffset || 0, 0, Math.max(0, list.length - maxRows));
            const end = list.length - p.logOffset;
            return list.slice(Math.max(0, end - maxRows), end);
        };
        if (Insp.showEvents) {
            let y = listY;
            for (const ev of visible(Insp.events)) {
                text(ctx, "[" + (ev.kind || "ev") + "]", 12, y + 10, 10, C.violet);
                text(ctx, String(ev.name || ""), 86, y + 10, 10, C.hi);
                text(ctx, String(ev.detail || ""), 220, y + 10, 10, C.dim);
                y += rowH;
            }
        } else {
            const items = Insp.log.filter((l) => Insp.logFilter == "all" || l.level == Insp.logFilter || l.level == "in" || l.level == "out");
            let y = listY;
            for (const l of visible(items)) {
                const col = l.level == "error" ? C.red : l.level == "warn" ? C.amber : l.level == "in" ? C.dim : l.level == "out" ? C.green : C.text;
                if (l.level == "error") { ctx.fillStyle = hexA(C.red, 0.08); ctx.fillRect(4, y, w - 8, rowH - 1); }
                const txt = (l.args || []).map((a) => a.text !== undefined ? a.text : a.preview || JSON.stringify(a)).join(" ");
                text(ctx, txt.slice(0, Math.floor((w - 24) / 6.8)), 12, y + 10, 11, col);
                y += rowH;
            }
        }
    }

    function drawStage(p, now) {
        switch (Insp.view) {
            case "elements": p.preview.draw(Insp); break;
            case "sources": p.sources.draw(); break;
            case "system":
            case "nidium": p.health.draw(p, Insp, targetNow()); break;
            case "holo": p.holo.draw(now); break;
            case "perf":
                if (Insp.perfSub === "telemetry") Metrics.telemetry(p, Insp, targetNow());
                else if (Insp.perfSub === "xray") {
                    if (p.xray.frame) p.xray.draw(now);
                    else {
                        HUD.frame(p);
                        label(p.ctx, "Select a recorded frame in Telemetry", p.w / 2, p.h / 2, 14, C.dim, true, "center");
                    }
                } else {
                    HUD.frame(p);
                    p[Insp.perfSub].draw(now, targetNow() - 110, Insp.frames);
                }
                break;
            case "stores": drawStores(p); break;
            case "router": drawRouter(p); break;
            case "console": drawConsole(p); break;
            case "audio": HUD.frame(p); p.sound.draw(now, targetNow() - 175); break;
        }
    }

    function build() {
        root = document.canvas;
        barH = (window.customTitleBar && window.titleBarStyle == "nidium") ? 32 : 0;

        P.bg = HUD.panel(root, "", "", null);
        P.rail = HUD.panel(root, "", "", drawRail);
        P.bar = HUD.panel(root, "", "", drawBar);
        P.status = HUD.panel(root, "", "", drawStatus);

        const p = P.stage = HUD.panel(root, "", "", drawStage);
        p.dotGrid = true;
        p.preview = new Preview(p, () => markDirty("elements", "tree"), inspect);
        p.sources = new Sources(p, () => markDirty("sources", "bar"), () => setView("sources"));
        p.health = new Metrics.Health();
        p.holo = new Holo(p);
        p.holo.onHover = id => { Insp.hovered = id; highlight(id); markDirty("tree"); };
        p.xray = new XRay(p);
        p.xray.onClose = () => setPerfSub("telemetry");
        p.xray.onFrame = (f, dir) => {
            const i = Insp.frames.indexOf(f);
            if (i !== -1) openXRay(Insp.frames[i + dir]);
        };
        p.profile = new ProfileView(p);
        p.profile.onFrame = openXRay;
        p.memory = new MemoryView(p);
        p.memory.onHover = highlight;
        p.gpu = new GPUView(p);
        p.sound = new SoundView(p);
        for (const v of [p.holo, p.xray, p.gpu]) v.onPick = inspect;
        P.stream = HUD.panel(root, "", "", q => {
            HUD.frame(q);
            Metrics.stream(q, Insp, targetNow(), 0, 0, q.w, q.h, false);
        });
        P.tree = HUD.panel(root, "", "", drawTree);
        P.tree.scroll = 0;
        P.node = HUD.panel(root, "", "", drawNode);
        createWidgets();
        createGrips();
        P.tip = HUD.panel(root, "", "", null);
        HUD.setVisible(P.tip, false);
        bindMouse();
        tintTitle();
        layout();
    }

    function drawTooltip(p, item) {
        HUD.setVisible(P.tip, !!item);
        if (!item) return;
        P.tip.canvas.pointerEvents = P.tip.chrome.pointerEvents = false;
        const tw = textWidth(P.tip.ctx, item.label, 12) + 22;
        const y = p.y + item.y;
        HUD.place(P.tip, clamp(p.x + item.x, 6, window.innerWidth - tw - 6),
            y + 71 < window.innerHeight ? y + item.h + 5 : y - 34, tw, 28);
        const ctx = P.tip.ctx;
        ctx.clearRect(0, 0, tw, 28);
        rect(ctx, 0, 0, tw, 28, C.hi, 6);
        label(ctx, item.label, tw / 2, 13, 12, C.bg, true, "center");
    }

    const isSpatial = () => Insp.view === "elements" || Insp.view === "holo";
    const placeW = (el, x, y, w, h) => {
        el.style.left = Math.round(x);
        el.style.top = Math.round(y);
        el.style.width = Math.max(10, Math.round(w));
        el.style.height = Math.max(10, Math.round(h));
    };

    function placeEditor() {
        const p = P.node;
        const visible = p.visible && p.w >= 210 && p.h >= 100;
        const styles = visible && Insp.nodeSub === "styles" && !!Insp.nodeInfo;
        W.twInput.visible = styles;
        W.boxModel.visible = styles && p.h > 440;
        W.elScroll.visible = visible;
        if (!visible) return;
        let y = 87;
        p.chips = [];
        if (styles) {
            y = 113;
            let x = 12;
            const classes = classEdit?.classes || Insp.nodeInfo.classes || [];
            for (let i = 0; i < classes.length; i++) {
                const c = classes[i], width = textWidth(p.ctx, c.name, 11) + 26;
                if (x + width > p.w - 10) { x = 12; y += 25; }
                if (y > (p.h < 380 ? 114 : 164)) { y -= 25; break; }
                p.chips.push({ x, y, w: width, h: 21, kind: "rmclass", index: i, name: c.name, color: c.kind === "nss" ? C.violet : C.blue });
                x += width + 4;
            }
            if (p.chips.length) y += 27;
            placeW(W.twInput, p.x + 12, p.y + y, p.w - 24, 31);
            y += 40;
            if (W.boxModel.visible) {
                placeW(W.boxModel, p.x + 11, p.y + y, p.w - 22, 138);
                y += 148;
            }
        }
        if (p.h < y + 22) W.elScroll.visible = false;
        if (styles && p.h < y - (W.boxModel.visible ? 148 : 0)) W.twInput.visible = false;
        placeW(W.elScroll, p.x + 8, p.y + y, p.w - 16, p.h - y - 8);
    }

    let stacked = false;
    const pane = { left: 1, right: 1 };
    const animations = {};
    function setPane(side, open, immediate = false) {
        if (Insp[side + "Open"] === open && !immediate) return;
        Insp[side + "Open"] = open;
        const from = pane[side], to = open ? 1 : 0, start = performance.now();
        const step = () => {
            if (animations[side] !== step) return;
            const t = immediate ? 1 : Math.min(1, (performance.now() - start) / 190);
            pane[side] = from + (to - from) * t * t * (3 - 2 * t);
            layout();
            if (t < 1) requestAnimationFrame(step);
        };
        animations[side] = step;
        step();
    }

    // Let UI.Component handle pointer capture, hover and the platform cursor.
    // The full 20px band can be grabbed, including the space beside the line.
    const grips = {};
    function createGrips() {
        for (const name of ["left", "right", "split", "frames"]) {
            const horizontal = name === "split" || name === "frames";
            const g = grips[name] = new UI.ResizableHandle({});
            g.owner = { direction: horizontal ? "vertical" : "horizontal" };
            g.style.position = "absolute";
            g.style.cursor = horizontal ? "ns-resize" : "ew-resize";
            let start;
            g.onPointerDown = () => {
                start = { left: P.tree.w, right: P.node.w, split: P.tree.h, frames: P.stream.h };
            };
            g.onPointerMove = (dx, dy) => {
                if (!start) return;
                if (name === "left") Insp.leftW = clamp(start.left + dx, 216, window.innerWidth * 0.46) - g.adjust;
                if (name === "right") Insp.rightW = clamp(start.right - dx, 260, window.innerWidth * 0.32) - g.adjust;
                if (name === "split") Insp.treeRatio = clamp((start.split + dy) / (P.tree.h + P.node.h), 0.15, 0.8);
                if (name === "frames") Insp.streamH = clamp(start.frames + g.sign * dy, 76, g.max);
                layout();
            };
            g.onPointerUp = () => { start = null; };
            root.add(g);
        }
    }

    function layout() {
        const width = window.innerWidth || 1440, height = window.innerHeight || 900;
        const v = Insp.view, mode = Insp.mode, iris = mode === "dusk", dense = mode === "ember";
        const gap = iris ? 10 : 8;
        const nav = 54, bar = 44;
        const top = barH + nav + bar + 5;
        const statusH = 26;
        const h = Math.max(200, height - top - gap - statusH);
        HUD.place(P.bg, 0, barH, width, height - barH);
        HUD.background(P.bg);
        HUD.place(P.rail, 0, barH, width, nav);
        HUD.place(P.bar, 0, barH + nav, width, bar);
        HUD.place(P.status, 0, height - statusH, width, statusH);
        for (const q of [P.node, P.stage, P.tree, P.stream]) q.radius = iris ? 13 : dense ? 0 : 7;
        stacked = mode === "light" || width < 952;
        const spatial = isSpatial();
        const timeline = v === "elements" && h >= (stacked ? 495 : 405);
        HUD.setVisible(P.tree, spatial);
        HUD.setVisible(P.node, spatial);
        HUD.setVisible(P.stream, timeline);
        W.scriptFilter.visible = v === "sources";
        W.storeScroll.visible = v === "stores";
        W.routerInput.visible = v === "router" && !!Insp.router.active;
        W.repl.visible = v === "console";
        if (!W.repl.visible) W.suggest.hide_();
        const all = width - 2 * gap;
        let x = gap, y = top, w = all, sh = h;
        const maxStream = grips.frames.max = h - (stacked && iris ? 406 : 252);
        const streamH = clamp(Insp.streamH || clamp(Math.round(h * 0.18), 90, 146), 76, maxStream);
        const sideStream = timeline && mode === "lagoon" && !stacked && Insp.rightOpen;
        grips.left.adjust = stacked ? 46 : dense ? -40 : mode === "lagoon" ? 33 : 0;
        grips.right.adjust = dense ? -32 : 0;
        grips.left.visible = spatial && (pane.left === 1 || stacked && pane.right === 1);
        grips.right.visible = spatial && !stacked && pane.right === 1;
        grips.split.visible = spatial && stacked && pane.left === 1 && pane.right === 1;
        grips.frames.visible = timeline;
        if (iris && timeline) {
            HUD.place(P.stream, x, y + sh - streamH, w, streamH);
            sh -= streamH + gap;
        }
        const paneWidth = (size, fraction) => Math.round(44 + (size - 44) * fraction);
        if (stacked && spatial) {
            const sw = paneWidth(clamp(Insp.leftW + grips.left.adjust, 252, width * 0.46), Math.max(pane.left, pane.right));
            const available = sh - gap;
            const split = clamp(available * Insp.treeRatio, Math.min(145, available * 0.36), Math.max(available * 0.42, available - 238));
            const th = Math.round(46 + (split - 46) * pane.left + (available - 46 - split) * (1 - pane.right));
            HUD.place(P.tree, x, y, sw, th);
            HUD.place(P.node, x, y + th + gap, sw, available - th);
            placeW(grips.split, x + 7, y + th + gap / 2 - 10, sw - 14, 20);
            placeW(grips.left, x + sw + gap / 2 - 10, y, 20, sh);
            x += sw + gap; w -= sw + gap;
        } else if (spatial) {
            const tw = paneWidth(clamp(Insp.leftW + grips.left.adjust, 216, width * 0.30), pane.left);
            const nw = paneWidth(clamp(Insp.rightW + grips.right.adjust, 260, width * 0.32), pane.right);
            HUD.place(P.tree, x, y, tw, sh);
            placeW(grips.left, x + tw + gap / 2 - 10, y, 20, sh);
            x += tw + gap; w -= tw + gap;
            const offset = sideStream ? streamH + gap : 0;
            if (offset) HUD.place(P.stream, x + w - nw, y, nw, streamH);
            HUD.place(P.node, x + w - nw, y + offset, nw, sh - offset);
            placeW(grips.right, x + w - nw - gap / 2 - 10, y, 20, sh);
            w -= nw + gap;
        }
        W.treeFilter.visible = spatial && P.tree.w >= 210 && P.tree.h >= 100;
        if (W.treeFilter.visible) placeW(W.treeFilter, P.tree.x + 12, P.tree.y + 44, P.tree.w - 24, 32);
        placeEditor();
        if (timeline && !iris && !sideStream) {
            HUD.place(P.stream, x, dense ? y : y + sh - streamH, w, streamH);
            sh -= streamH + gap;
            if (dense) y += streamH + gap;
        }
        if (timeline) {
            const p = P.stream;
            grips.frames.sign = dense || sideStream ? 1 : -1;
            const sy = grips.frames.sign > 0 ? p.y + p.h + gap / 2 : p.y - gap / 2;
            placeW(grips.frames, p.x + 7, sy - 10, p.w - 14, 20);
        }
        HUD.place(P.stage, x, y, w, sh);
        const storeW = w - 198 - Math.min(340, Math.max(220, Math.round(w * 0.34)));
        if (W.scriptFilter.visible) placeW(W.scriptFilter, x + 10, y + 42, clamp(Math.floor(w * 0.21), 158, 292) - 20, 32);
        if (W.storeScroll.visible) placeW(W.storeScroll, x + 194, y + 8, storeW, sh - 16);
        if (v === "router") placeW(W.routerInput, x + 186, y + 12, w - 202, 26);
        if (W.repl.visible) placeW(W.repl, x + 10, y + sh - 36, w - 20, 28);
        markAllDirty();
    }

    function handleTool(id) {
        if (id === "cancelTrap") watchSignal(null);
        else if (id == "pick") setPick(!Insp.pick);
        else if (id == "heat") setHeat(!Insp.heat);
        else if (id == "record") setRecording(!Insp.recording);
        else if (id == "freeze") setPaused(!Insp.paused);
        else if (id == "reload") reloadTarget();
        else if (id === "find") {
            if (Insp.view === "sources") UI.focus(W.scriptFilter);
            else { if (!isSpatial()) setView("elements"); setPane("left", true, true); UI.focus(W.treeFilter); }
        } else if (id === "left" || id === "right") {
            setPane(id, !Insp[id + "Open"]);
        } else if (PERF_SUBS.some(v => v.key === id)) setPerfSub(id);
    }

    function bindMouse() {
        for (const key of ["rail", "bar", "tree"]) {
            const p = P[key];
            p.mouse = (type, x, y) => {
                const hit = type === "leave" ? null : (p.hits || []).find(r => inRect(r, x, y));
                if (type !== "up" && (p.over !== hit?.id || type === "down")) {
                    p.over = hit?.id;
                    drawTooltip(p, type === "move" ? hit : null);
                    markDirty(key);
                }
                if (hit && type === "down") {
                    const id = hit.id;
                    if (key === "rail") {
                        if (id.startsWith("mode-")) setMode(id.substring(5));
                        else setView(id);
                    } else if (key === "bar" || id === "left") handleTool(id);
                    else if (id === "reveal") selectElement(Insp.selected, true);
                    else if (id === "collapse") {
                        if (Insp.collapsed.size) Insp.collapsed.clear();
                        else for (const { t, depth } of treeRows(p)) if (depth && t.children.length) Insp.collapsed.add(t.id);
                        p.rows = null;
                    }
                }
            };
        }
        const controls = P.tree.mouse;
        P.tree.mouse = (type, x, y) => {
            const p = P.tree;
            if (type === "up") p.dragging = false;
            if (type === "down" && y >= 85 && p.maxScroll && x > p.w - 16) p.dragging = true;
            if (p.dragging) {
                p.scroll = (y - 85 - p.thumb / 2) / Math.max(1, p.h - 85 - p.thumb) * p.maxScroll;
                markDirty("tree");
                return;
            }
            controls(type, x, y);
            const hit = y >= 85 && (p.hitRows || []).find(r => y >= r.y && y < r.y + r.h);
            if (type == "move") {
                const hid = hit ? hit.id : 0;
                if (hid !== Insp.hovered) { Insp.hovered = hid; highlight(hid); markDirty("tree", "elements"); }
            } else if (type == "leave") {
                if (Insp.hovered) { Insp.hovered = 0; highlight(0); markDirty("tree", "elements"); }
            } else if (type == "down" && hit) {
                if (hit.hasKids && x >= hit.toggleX && x <= hit.toggleX + hit.toggleW) {
                    P.tree.rows = null;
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
            P.tree.scroll = (P.tree.scroll || 0) + dy;
            P.tree.canvas.scrollTop = 0;
            markDirty("tree");
        });
        P.node.mouse = (type, x, y) => {
            const hit = type === "leave" ? null : (P.node.hits || []).find((r) => inRect(r, x, y));
            if (P.node.over !== hit?.id || type === "down") {
                P.node.over = hit?.id;
                drawTooltip(P.node, type === "move" && hit?.id === "right" ? hit : null);
                markDirty("node");
            }
            if (type !== "down" || !hit) return;
            if (hit.id === "right") handleTool(hit.id);
            else if (!hit.kind) setNodeSub(hit.id);
            else if (hit.kind == "rmclass" && Insp.selected && Insp.nodeInfo) {
                const kept = (Insp.nodeInfo.classes || []).filter((_, idx) => idx !== hit.index).map((c) => c.name).join(" ");
                writeTarget("setClasses", Insp.selected, kept);
            }
        };

        P.stage.mouse = (type, x, y, e) => {
            const p = P.stage;
            if (type === "move") { p.mx = x; p.my = y; }
            markDirty(Insp.view);
            if (Insp.view === "holo") p.holo.mouse(type, x, y, e);
            else if (Insp.view === "elements") p.preview.mouse(type, x, y, e);
            else if (Insp.view === "sources") p.sources.mouse(type, x, y, e);
            else if (Insp.view === "system" || Insp.view === "nidium") p.health.mouse(type, x, y, e, Insp);
            else if (Insp.view === "perf") {
                if (Insp.perfSub === "telemetry") Metrics.streamMouse(p, type, x, y, Insp);
                else if (Insp.perfSub !== "xray" || p.xray.frame) p[Insp.perfSub].mouse(type, x, y, e);
            } else if (Insp.view === "console" && type === "wheel") {
                p.logOffset = (p.logOffset || 0) - 3 * Math.sign(e.deltaY);
            } else if (Insp.view == "stores" && type == "down") {
                const hit = (P.stage.hits || []).find((r) => inRect(r, x, y));
                if (!hit) return;
                if (hit.kind == "store") { W.storeProps.commit(); Insp.selectedStore = hit.id; updateStorePropsWidget(); markDirty("stores"); }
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
                p.logOffset = 0;
                if (hit.kind == "filter") { Insp.showEvents = false; Insp.logFilter = hit.id; markDirty("console"); }
                else if (hit.kind == "toggleEvents") { Insp.showEvents = !Insp.showEvents; markDirty("console"); }
                else if (hit.kind == "clear") { Insp.log = []; Insp.events = []; markDirty("console"); }
            } else if (Insp.view == "audio") P.stage.sound.mouse(type, x, y, e);
        };
        P.stream.mouse = (type, x, y) => {
            Metrics.streamMouse(P.stream, type, x, y, Insp);
            markDirty("stream");
        };
        P.stage.canvas.scrollableY = true;
        P.stage.canvas.on("scroll", e => {
            const p = P.stage;
            const dy = e.relY !== undefined ? e.relY : e.deltaY || 0;
            if (dy) p.mouse("wheel", p.mx || 0, p.my || 0, { deltaY: dy, shiftKey: Insp.shift });
            p.canvas.scrollTop = 0;
        });

        let captured = null, overPanel = null;
        const activePanels = () => [P.rail, P.bar, P.stage, P.stream, P.tree, P.node].filter((p) => p && p.visible);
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
            const k = e.keyCode;
            if (P.stage.sources.enabled && (Insp.view === "sources" || P.stage.sources.paused) && P.stage.sources.key(e)) return;
            if (e.ctrlKey && k >= 48 && k <= 57) setView(VIEWS[k === 48 ? 9 : k - 49].key);
            else if (e.ctrlKey && k === 80) handleTool("find");
            else if (e.ctrlKey && e.shiftKey && k === 67) setPick(!Insp.pick);
            else if (k === 27 && Insp.pick) setPick(false);
            else if (!(UI.focused && UI.focused())) {
                if (Insp.view === "perf" && Insp.perfSub === "xray" && P.stage.xray.frame) P.stage.xray.key(e);
                if (P.tree.visible && k >= 37 && k <= 40) {
                    const rows = treeRows(P.tree), i = rows.findIndex(r => r.t.id === Insp.selected);
                    if (i < 0) return;
                    const { t, parent } = rows[i];
                    if (k === 38 || k === 40) selectElement(rows[i + (k === 38 ? -1 : 1)]?.t.id);
                    else if (k === 37 && (Insp.collapsed.has(t.id) || !t.children.length)) selectElement(parent);
                    else if (k === 39 && !Insp.collapsed.has(t.id)) selectElement(t.children[0]?.id);
                    else {
                        if (k === 37) Insp.collapsed.add(t.id);
                        else Insp.collapsed.delete(t.id);
                        P.tree.rows = null;
                        markDirty("tree");
                    }
                }
            }
        });
        window.addEventListener("keyup", (e) => { if (e.keyCode == 16) Insp.shift = false; });
        window.addEventListener("resize", () => layout());
    }

    function loop() {
        requestAnimationFrame(loop);
        const now = Date.now();
        const live = ready() && !Insp.paused && !P.stage.sources.paused;
        if (live && P.stream.visible && Insp.recording && !P.stream.frozen) markDirty("stream");
        for (const key of ["rail", "bar", "status", "tree", "node", "stream"]) {
            const p = P[key];
            if (p.visible && Insp.dirty[key]) {
                Insp.dirty[key] = false;
                p.draw(p, now);
            }
        }
        const view = Insp.view;
        if (view === "elements" && ready() && !Insp.paused && !Insp.pick && !Insp.hovered && !P.stage.sources.paused) {
            P.stage.preview.poll(Insp.cdp);
        }
        const chart = view === "system" || view === "nidium" || view === "audio" ||
            (view === "perf" && Insp.perfSub !== "xray" && (Insp.perfSub !== "telemetry" || (Insp.recording && !P.stage.frozen)));
        const animated = view === "holo" || view === "perf" && Insp.perfSub === "xray" || live && chart;
        if (Insp.dirty[view] || animated) {
            Insp.dirty[view] = false;
            P.stage.draw(P.stage, now);
        }
    }

    function rememberWindow() {
        // Automated instances never read or overwrite the user's placement.
        // A DB holds an exclusive lock for its lifetime. Different targets
        // can each have an inspector, so open this file only for a read/write.
        const path = process.env?.NIDIUM_BACKGROUND ? "private://inspector-test-window.json" : "private://inspector-window.json";
        let saved;
        try {
            if (File.statSync(path)?.isFile) saved = JSON.parse(File.readSync(path, { encoding: "utf8" }));
        } catch (e) {}
        if (saved && [saved.x, saved.y, saved.w, saved.h].every(Number.isInteger)
                && saved.w >= 360 && saved.h >= 240 && saved.w <= 16384 && saved.h <= 16384) {
            window.setSize(saved.w, saved.h);
            window.setPosition(saved.x, saved.y);
            // SDL on Windows positions the outer frame while our custom
            // titlebar reports client coordinates. Cancel that inset once.
            const dx = saved.x - window.left, dy = saved.y - window.top;
            if ((dx || dy) && Math.abs(dx) <= 64 && Math.abs(dy) <= 96)
                window.setPosition(saved.x + dx, saved.y + dy);
            if (saved.maximized) window.maximize();
        }
        function save(force = false) {
            const x = window.left, y = window.top, w = window.innerWidth, h = window.innerHeight;
            if (w < 360 || h < 240 || x <= -30000 || y <= -30000) return;
            const next = window.maximized && saved ? { ...saved, maximized: true } : { x, y, w, h, maximized: !!window.maximized };
            if (!force && saved && Object.keys(next).every(k => next[k] === saved[k])) return;
            let file;
            try {
                file = new File(path);
                file.openSync("w+");
                file.writeSync(JSON.stringify(next));
                saved = next;
            } catch (e) { console.warn("[inspector] cannot save window placement", e.message); }
            finally { if (file) file.closeSync(); }
        }
        // SDL close and the Nidium title bar (which calls quit directly).
        window._onbeforeclose = () => { save(true); return true; };
        document.canvas.addEventListener("mousedown", e => { if (e.y < 32) save(true); });
        setInterval(() => save(), 400);
    }

    window.addEventListener("ready", () => {
        rememberWindow();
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
    Insp.inspect = inspect;
    Insp.highlight = highlight;
    Insp.run = runRepl;
    Insp.addLog = addLog;
    Insp.connect = connect;
    Insp.layout = layout;
    Insp.setHeat = setHeat;
    Insp.setPick = setPick;
    Insp.watchSignal = watchSignal;
    Insp.travel = travel;
})();
