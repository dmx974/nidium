// End-to-end test of the native target and inspector. Run from the repository
// root with node tools/inspector/test.cjs after building the frontend.
"use strict";
const assert = require("node:assert/strict");
const net = require("node:net");
const { setTimeout: delay } = require("node:timers/promises");
const core = require("../nidium-mcp/core.js");

async function freePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return port;
}

async function test() {
    let target, inspector;
    const run = async (window, js) => (await core.call(window, "Nidium.eval", { js })).value;
    const app = js => run(target, js);
    const ui = js => run(inspector, js);
    const click = (x, y) => core.call(inspector, "Nidium.click", { x, y });
    const wait = async js => {
        for (let i = 0; i < 80; i++) {
            if (await ui(js)) return;
            await delay(80);
        }
        throw Error("Condition failed: " + js + "\n" + core.logs(inspector.id, 12));
    };
    try {
        const port = await freePort();
        target = await core.launch("demos/icones/index.nml");
        // As with Ctrl+D there is no --inspect argument to silently restart
        // the server on reload. Only the native session knows its port.
        await app("require('RemoteDebug').start({port:" + port + ", open:false}); 1");
        // Keep the user's clipboard intact.
        await app("document.setPasteBuffer = s => globalThis.snippet = s; 1");
        await core.call(target, "Nidium.click", { selector: "#copy" });
        await delay(180);
        assert.equal(await app("globalThis.snippet"), '<icon name="lucide:arrow-big-left" class="w-12 h-12"/>');

        const open = () => core.launch("tools/inspector/index.nml", { args: ["--target=ws://127.0.0.1:" + port + "/"] });
        inspector = await open();
        await wait("window.Inspector?.link === 'LIVE' && !!Inspector.panels.stage.preview.live");
        await ui("window.setSize(1440,900); 1");
        // The control channel is in the window as it's captured, with the title
        // bar of the framework. What the inspector says of its own geometry is
        // under that bar (window.contentTop).
        const bar = await ui("window.contentTop || 0");
        await wait("Inspector.panels.rail.w === 1440");
        assert.equal(await ui("Inspector.view"), "elements");
        const layouts = await ui(`HUD.modes.map(m => {
            Inspector.setMode(m.id);
            const {tree, node, stage, stream} = Inspector.panels;
            return { geometry: [tree.x, tree.w, tree.h, node.x, node.y, stage.y, stream.x, stream.w].join(","),
                top: [Inspector.panels.rail.h, Inspector.panels.bar.h] };
        })`);
        assert.equal(new Set(layouts.map(l => l.geometry)).size, 5);
        for (const l of layouts) assert.deepEqual(l.top, [54, 44]);
        await ui("Inspector.setMode('dark'); 1");
        const editor = "document.canvas.getChildren().find(c => c.viewport && c.visible)";
        await wait(editor + "?.scroller.max > 0");
        await ui("window._systemEvent('wheel', 1186, 514, 0, -1); 1");
        await wait(editor + ".viewport.scrollTop > 0");
        await ui("window._systemEvent('wheel', 1186, 514, 0, 1); 1");
        await wait(editor + ".viewport.scrollTop <= 1");
        await ui("Inspector.setView('sources'); 1");
        await wait("Inspector.panels.stage.sources.files().length > 32");
        await ui("window._systemEvent('move',114,338); window._systemEvent('wheel',114,338,0,-1); 1");
        await wait("Inspector.panels.stage.sources.first > 0");
        const first = await ui("Inspector.panels.stage.sources.first");
        await click(114, 338);
        await delay(120);
        assert.equal(await ui("Inspector.panels.stage.sources.first"), first, "clicking a script must not move its list");
        await ui("Inspector.setView('elements'); 1");
        const [left, sy, height] = await ui("[Inspector.panels.tree.w,Inspector.panels.stream.y,Inspector.panels.stream.h]");
        // Seven pixels off centre, well outside the painted line.
        await core.call(inspector, "Nidium.drag", { from: [left + 19, 360], to: [left + 59, 360] });
        await wait("Inspector.panels.tree.w === " + (left + 40));
        await core.call(inspector, "Nidium.drag", { from: [680, bar + sy + 3], to: [680, bar + sy - 37] });
        await wait("Inspector.panels.stream.h === " + (height + 40));
        await click(left + 24, 158);
        await wait("Inspector.panels.tree.w === 44");
        await click(30, 158);
        await wait("Inspector.panels.tree.w === " + (left + 40));
        await ui("Inspector.setPick(true)");
        await delay(150);
        // Pick the exact centre of the icon in the demo's preview.
        const layer = await ui("Inspector.panels.stage.preview.live.layers.find(l => l.tag === 'icon' && l.w === 48)");
        await core.call(target, "Nidium.click", { x: layer.x + 24, y: layer.y + 24 });
        await wait("!Inspector.pick && Inspector.nodeInfo?.component?.name === 'icon-browser'");
        assert.equal(await ui("Inspector.selected"), layer.id);
        await ui("Inspector.setPaused(true); Inspector.setView('holo')");
        await wait("!!Inspector.panels.stage.holo.byId?.get(Inspector.selected)");
        const error = await ui(`(() => {
            const h = Inspector.panels.stage.holo, l = h.byId.get(h.focusId);
            const proj = h.projector(), p = proj.at(l.x + l.w / 2, l.y + l.h / 2, proj.z(l));
            return Math.hypot(p[0] - h.p.w / 2, p[1] - h.p.h / 2);
        })()`);
        assert(error < 0.1, "picked layer is centred");
        await ui("Inspector.setPaused(false); Inspector.setView('elements'); Inspector.setNodeSub('signals'); 1");
        await delay(120);
        const xy = await ui(`(() => {
            const props = document.canvas.getChildren().find(c => c.viewport && c.visible).viewport.getChildren()[0];
            const {left, top} = UI.windowRect(props);
            return [left + 180, top + 22 * props._rows.findIndex(r => r.key === "size") + 11];
        })()`);
        await click(xy[0], bar + xy[1]);
        await delay(80);
        await core.call(inspector, "Nidium.type", { text: "64" });
        const size = n => "Inspector.nodeInfo?.w === " + n + " && Inspector.panels.stage.preview.live?.byId.get(Inspector.selected)?.w === " + n;
        await wait(size(64)); // No Enter, no blur.
        await core.call(inspector, "Nidium.key", { key: "Escape" });
        await wait(size(48));
        await ui("Inspector.watchSignal('size'); 1");
        await wait("Inspector.trap?.key === 'size'");
        // The size control writes a ref through the template's scope proxy.
        await core.call(target, "Nidium.click", { x: 966, y: 495 });
        await wait("Inspector.view === 'sources' && Inspector.panels.stage.sources.lines.some(l => l.includes('size = s'))");
        assert.equal(await ui("Inspector.panels.stage.sources.paused.callFrames[0].functionName"), "pauseOnSignalChange");
        await wait("Inspector.panels.stage.sources.hits.some(h => h.id === 'resumeCompare')");
        const button = await ui("Inspector.panels.stage.sources.hits.find(h => h.id === 'resumeCompare')");
        const stage = await ui("[Inspector.panels.stage.x, Inspector.panels.stage.y]");
        await core.call(inspector, "Nidium.click", { x: stage[0] + button.x + 10, y: bar + stage[1] + button.y + 10 });
        await wait("Inspector.view === 'elements' && !Inspector.trap && Inspector.panels.stage.preview.moved?.some(l => l.id === Inspector.selected && l.w === 16)");
        await ui("Inspector.openXRay(Inspector.frames.findLast(f => f.drawn && f.changed))");
        await wait("Inspector.panels.stage.xray.changes?.some(c => c.mask && c.id)");
        await ui("Inspector.setPerfSub('memory'); 1");
        await wait("Inspector.panels.stage.memory.rows.length > 0");
        const surface = await ui("Inspector.panels.stage.memory.rows[0]");
        await click(stage[0] + surface.x + 12, bar + stage[1] + surface.y + 4);
        await wait("!!Inspector.panels.stage.memory.pinned");
        assert.equal(await ui("Inspector.view"), "perf");
        for (const tab of ["system", "nidium"]) {
            await ui("Inspector.setView('" + tab + "')");
            await wait("Inspector.panels.stage.health.history." + tab + ".length >= 2");
        }
        assert.equal(await ui("Inspector.panels.stage.health.history.system[0].pid"), target.pid);
        assert(await ui("Inspector.panels.stage.health.history.nidium[0].groups.some(g => g.tag === 'icon-browser')"));
        await ui("Inspector.setView('elements'); 1");
        if (process.platform === "win32") {
            assert.equal(await app("window._inspectorSession('focus'," + port + ")"), true);
            // Count attempts without ever spawning an unmanaged window if a
            // regression causes the shortcut to ignore the current inspector.
            await app(`globalThis.launches = 0; globalThis.shortcuts = 0;
                const remote = require('RemoteDebug'), open = remote.openInspector.bind(remote);
                remote.openInspector = () => { shortcuts++; return open() };
                window.openInspector = () => { launches++; return true };
                for (let i=0; i<5; i++) window._systemEvent('keydown', 100, 64); 1`);
            await delay(150);
            assert.deepEqual(await app("[shortcuts, launches]"), [5, 0]);
        }
        const generation = await ui("Inspector.cdp.generation");
        await app("setTimeout(() => window._systemEvent('keydown',114,64),30); 1");
        await wait("Inspector.cdp.generation > " + generation + " && Inspector.link === 'LIVE' && Inspector.panels.stage.preview.received > 0");
        // The viewport of the demo is 1240x808 : its window, title bar included.
        assert.deepEqual(await app("[window.innerWidth,window.innerHeight + window.contentTop]"), [1240,808]);
        assert.equal(await app("require('RemoteDebug').hasInspector()"), true);
        if (process.platform === "win32") {
            await core.quit(target.id);
            target = null;
            await wait("!Inspector.cdp.connected && Inspector.reloading");
            target = await core.launch("demos/ts-showcase/index.nml");
            await wait("Inspector.link === 'LIVE' && Inspector.panels.stage.preview.received > 0");
            assert.equal(await app("require('RemoteDebug').port"), port);
            assert.equal(await app("require('RemoteDebug').hasInspector()"), true);

            const bounds = "[window.left,window.top,window.innerWidth,window.innerHeight]";
            await ui("window.setSize(1293,799); window.setPosition(350,168); 1");
            await delay(500);
            const position = await ui(bounds);
            await core.quit(inspector.id);
            inspector = await open();
            await wait("window.Inspector?.link === 'LIVE'");
            assert.deepEqual(await ui(bounds), position);
        }
        await core.quit(inspector.id);
        inspector = null;
        await delay(250);
        assert.equal(await app("typeof globalThis.__nidiumAgent"), "undefined", "disconnect releases target hooks");
        console.log("OK · NML, clipboard, themes, grips, pick, frozen 3D, live refs, breakpoint, compare, X-Ray, memory, health, reload");
        if (process.platform === "win32") console.log("OK · Ctrl+D reuse, target handoff and window bounds");
    } finally {
        if (inspector) await core.quit(inspector.id);
        if (target) await core.quit(target.id);
        core.closeAll();
    }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
