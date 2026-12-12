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
    const wait = async js => {
        for (let i = 0; i < 80; i++) {
            if (await ui(js)) return;
            await delay(80);
        }
        throw Error("Condition failed: " + js + "\n" + core.logs(inspector.id, 12));
    };
    try {
        const port = await freePort();
        target = await core.launch("demos/icones/index.nml", { args: ["--inspect=" + port + ",noopen"] });
        // Keep the user's clipboard intact.
        await app("document.setPasteBuffer = s => globalThis.snippet = s; 1");
        await core.call(target, "Nidium.click", { selector: "#copy" });
        await delay(180);
        assert.equal(await app("globalThis.snippet"), '<icon name="lucide:arrow-big-left" class="w-12 h-12"/>');

        inspector = await core.launch("tools/inspector/index.nml", { args: ["--target=ws://127.0.0.1:" + port + "/"] });
        await wait("window.Inspector?.link === 'LIVE' && !!Inspector.panels.stage.preview.live");
        assert.equal(await ui("Inspector.view"), "elements");
        const layouts = await ui(`HUD.modes.map(m => {
            Inspector.setMode(m.id);
            const {tree, node, stage, stream} = Inspector.panels;
            return [tree.x, tree.w, tree.h, node.x, node.y, stage.y, stream.x, stream.w].join(",");
        })`);
        assert.equal(new Set(layouts).size, 5);
        await ui("Inspector.setMode('dark'); Inspector.setPick(true)");
        await delay(150);
        // Pick the exact centre of the icon in the demo's preview.
        const layer = await ui("Inspector.panels.stage.preview.live.layers.find(l => l.tag === 'icon' && l.w === 48)");
        await core.call(target, "Nidium.click", { x: layer.x + 24, y: layer.y + 24 });
        await wait("!Inspector.pick && Inspector.nodeInfo?.component?.name === 'icon-browser'");
        assert.equal(await ui("Inspector.selected"), layer.id);
        await ui("Inspector.setView('holo')");
        await wait("!!Inspector.panels.stage.holo.byId?.get(Inspector.selected)");
        const error = await ui(`(() => {
            const h = Inspector.panels.stage.holo, l = h.byId.get(h.focusId);
            const proj = h.projector(), p = proj.at(l.x + l.w / 2, l.y + l.h / 2, proj.z(l));
            return Math.hypot(p[0] - h.p.w / 2, p[1] - h.p.h / 2);
        })()`);
        assert(error < 0.1, "picked layer is centred");
        await ui("Inspector.setView('elements'); Inspector.setNodeSub('signals'); Inspector.watchSignal('size'); 1");
        await wait("Inspector.trap?.key === 'size'");
        // The size control writes a ref through the template's scope proxy.
        await core.call(target, "Nidium.click", { x: 966, y: 495 });
        await wait("Inspector.view === 'sources' && Inspector.panels.stage.sources.lines.some(l => l.includes('size = s'))");
        assert.equal(await ui("Inspector.panels.stage.sources.paused.callFrames[0].functionName"), "pauseOnSignalChange");
        await wait("Inspector.panels.stage.sources.hits.some(h => h.id === 'resumeCompare')");
        const button = await ui("Inspector.panels.stage.sources.hits.find(h => h.id === 'resumeCompare')");
        const stage = await ui("[Inspector.panels.stage.x, Inspector.panels.stage.y]");
        await core.call(inspector, "Nidium.click", { x: stage[0] + button.x + 10, y: stage[1] + button.y + 10 });
        await wait("Inspector.view === 'elements' && !Inspector.trap && Inspector.panels.stage.preview.moved?.some(l => l.id === Inspector.selected && l.w === 16)");
        await ui("Inspector.openXRay(Inspector.frames.findLast(f => f.drawn && f.changed))");
        await wait("Inspector.panels.stage.xray.changes?.some(c => c.mask && c.id)");
        for (const tab of ["system", "nidium"]) {
            await ui("Inspector.setView('" + tab + "')");
            await wait("Inspector.panels.stage.health.history." + tab + ".length >= 2");
        }
        assert.equal(await ui("Inspector.panels.stage.health.history.system[0].pid"), target.pid);
        assert(await ui("Inspector.panels.stage.health.history.nidium[0].groups.some(g => g.tag === 'icon-browser')"));
        await core.quit(inspector.id);
        inspector = null;
        await delay(250);
        assert.equal(await app("typeof globalThis.__nidiumAgent"), "undefined", "disconnect releases target hooks");
        console.log("OK · NML, clipboard payload, themes, pick, 3D focus, data breakpoint, compare, X-Ray, system, components");
    } finally {
        if (inspector) await core.quit(inspector.id);
        if (target) await core.quit(target.id);
        core.closeAll();
    }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
