/*
 * PHOTOREAL // Scan: photogrammetry scans on a plinth in a dark gallery (Poly Haven, CC0): a marble bust with 8K
 * maps, a bronze lion head, a coastal rock of 2.4 million triangles and a sea cliff of 2.9 million. A light you
 * drag around the specimen (soft shadow), a scanner that sweeps it, and the views of a lab: lit, clay, cavity,
 * ambient occlusion, normals.
 *
 * Mouse: drag the camera, or the light (L, or the LIGHT/CAMERA choice). Keys: 1-4 specimens, S scanner,
 * V next view, C cinematic/orbit, H hides the overlay.
 * Events (globalThis.Photoreal): cut, control, specimen ({ name, triangles }), scan ({ pass }), light ({ yaw, pitch }).
 */

import { App, args, assetsInstalled } from "../lib/app.js";
import { loadGLTF, loadImage } from "../lib/gltf.js";
import { Environment } from "../lib/ibl.js";
import { Model, Material, Geometry } from "../lib/renderer.js";
import * as geo from "../lib/geometry.js";
import { m4, box, v3, clamp } from "../lib/math.js";
import { formatCount } from "../lib/hud.js";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const ASSETS = (File.statSync("assets/polyhaven")?.isDir ? DIR + "/assets" : DIR + "/../assets") + "/polyhaven";

const SPECIMENS = [
    { name: "MARBLE BUST", path: "marble_bust_01/marble_bust_01_8k.gltf", height: 0.95, width: 1.0, maps: "8K", note: "marble_bust_01, Poly Haven, CC0" },
    { name: "LION HEAD", path: "lion_head/lion_head_4k.gltf", height: 0.8, width: 1.0, yaw: Math.PI, maps: "4K", note: "lion_head, Poly Haven, CC0" },
    { name: "COAST ROCK", path: "coast_rocks_02/coast_rocks_02_4k.gltf", height: 1.1, width: 1.7, maps: "4K", note: "coast_rocks_02, Poly Haven, CC0" },
    { name: "SEA CLIFF", path: "coastal_cliff_04/coastal_cliff_04_2k.gltf", height: 1.3, width: 1.7, maps: "2K", note: "coastal_cliff_04, Poly Haven, CC0" },
];
const PLINTH = 0.9; // height of the plinth

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[scan] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "polyhaven/monochrome_studio_02", "polyhaven/marble_bust_01", "polyhaven/lion_head",
    "polyhaven/coast_rocks_02", "polyhaven/coastal_cliff_04", "polyhaven/granite_tile_02",
];

async function main() {
    if (!assetsInstalled("Scan", ASSET_DIRS)) return;

    const state = { index: 0, model: null, h: 1, r: 0.5, light: { yaw: 0.9, pitch: 0.55, dist: 2.6 }, dragLight: false, scan: false, scanT: 0, scanPass: 0 };
    const C = () => [0, PLINTH + state.h * 0.5, 0];
    const shot = (name, duration, p0, p1, fov, aperture) => ({
        name, duration,
        from: () => ({ position: v3.add(C(), v3.scale(p0, Math.max(state.h, state.r * 0.8))), target: C(), fov, aperture }),
        to: () => ({ position: v3.add(C(), v3.scale(p1, Math.max(state.h, state.r * 0.8))), target: C(), fov, aperture }),
    });
    const shots = [
        shot("Raking light", 8, [1.4, 0.15, 1.6], [0.5, 0.1, 2.1], 30, 5),
        shot("Macro", 7, [0.55, 0.25, 0.8], [0.75, 0.3, 0.55], 22, 18),
        shot("Orbit", 9, [-2.2, 0.6, 0.6], [-0.6, 0.55, 2.2], 32, 3),
        shot("From below", 7, [1.0, -0.55, 1.4], [1.5, -0.45, 0.9], 30, 6),
    ];
    const app = new App({
        name: "scan", title: "PHOTOREAL // SCAN", subtitle: "photogrammetry / millions of triangles / 8K maps", accent: "#8affc1",
        orbit: { target: [0, 1.4, 0], distance: 3.2, yaw: 0.5, pitch: 0.15, min: 0.6, max: 12, fov: 32, minPitch: -0.6 },
        shots,
        settings: {
            exposure: 0.4, bloom: 0.03, envIntensity: 0.18, skyBlur: 6, skyIntensity: 0, solidBackground: [0.003, 0.003, 0.0035], sun: false, shadowDistance: 10,
            ssaoRadius: 0.12, ssaoIntensity: 1.2, vignette: 0.45, grain: 0.015, contrast: 1.06, planeHeight: 0,
        },
        info: [() => ["SPECIMEN", SPECIMENS[state.index].name]],
    });
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    app.status("HDRI...");
    R.env = await Environment.load(ctx, `${ASSETS}/monochrome_studio_02/monochrome_studio_02_4k.hdr`);

    // The gallery: polished granite, a plinth of dark stone
    app.status("gallery...");
    const tex = async (n, srgb) => ctx.texture({ image: await loadImage(`${ASSETS}/granite_tile_02/granite_tile_02_${n}_2k.jpg`), srgb });
    const [gd, gn, ga] = await Promise.all([tex("diff", true), tex("nor_gl", false), tex("arm", false)]);
    const floorMat = new Material({ name: "floor", baseColor: [0.02, 0.02, 0.022, 1], normalMap: gn, mrMap: ga, roughness: 0.3, metallic: 0, normalScale: 0.5, triplanar: 0.5, planar: 0.9 });
    const floor = R.add(Model.fromPrimitive(ctx, geo.plane(60, 60, 1, 1), floorMat));
    floor.castShadow = false;
    const plinthMat = new Material({ name: "plinth", baseColor: [0.05, 0.05, 0.055, 1], roughness: 0.6, baseMap: gd, normalMap: gn, triplanar: 1.4, normalScale: 0.3 });
    const plinth = R.add(Model.fromPrimitive(ctx, geo.cube(1, PLINTH, 1, 1), plinthMat));
    // A thin lit edge on the top of the plinth
    const edgeMat = new Material({ name: "edge", baseColor: [0, 0, 0, 1], emissive: [0.4, 2.0, 1.2], castShadow: false });
    const edge = R.add(Model.fromPrimitive(ctx, geo.cube(1, 0.006, 1), edgeMat));
    edge.castShadow = false;

    // The light: a soft spot around the specimen, and the little lamp that shows where it is
    const key = { type: "spot", position: [2, 2, 2], direction: [-1, -1, -1], color: [1, 0.95, 0.88], intensity: 28, range: 20, radius: 0.15, inner: 0.35, outer: 0.7, castShadow: true, softness: 2.5 };
    const fill = { type: "point", position: [-2.5, 2.0, -1.5], color: [0.45, 0.65, 1.0], intensity: 3.5, range: 12, radius: 0.5 };
    const back = { type: "point", position: [0.2, 2.8, -2.2], color: [1.0, 0.85, 0.7], intensity: 6, range: 12, radius: 0.3 };
    R.lights.push(key, fill, back);
    const lampMat = new Material({ name: "lamp", baseColor: [0, 0, 0, 1], emissive: [40, 38, 34], unlit: true, castShadow: false });
    const lamp = R.add(Model.fromPrimitive(ctx, geo.sphere(0.035, 24), lampMat));
    lamp.castShadow = false;
    function placeLight() {
        const L = state.light, c = C();
        key.position = v3.add(c, v3.fromAngles(L.yaw, L.pitch, L.dist));
        key.direction = v3.sub(c, key.position);
        lamp.matrix = m4.translation(...key.position);
    }

    // Specimens
    const loaded = [];
    async function setSpecimen(i) {
        if (!loaded[i]) {
            app.status(`loading ${SPECIMENS[i].name}...`);
            const t0 = performance.now();
            const gltf = await loadGLTF(`${ASSETS}/${SPECIMENS[i].path}`, { onProgress: (s) => app.status(`${SPECIMENS[i].name}: ${s}`) });
            const t1 = performance.now();
            const model = Model.fromGLTF(ctx, gltf);
            const size = box.size(gltf.box), c = box.center(gltf.box);
            // The height asked, unless it makes the specimen wider than the plinth can be
            const s = Math.min(SPECIMENS[i].height / size[1], SPECIMENS[i].width / Math.max(size[0], size[2]));
            model.base = m4.multiply(m4.multiply(m4.translation(0, PLINTH, 0), m4.rotationY(SPECIMENS[i].yaw || 0)), m4.multiply(m4.scaling(s, s, s), m4.translation(-c[0], -gltf.box[0][1], -c[2])));
            model.h = size[1] * s;
            model.footprint = [size[0] * s, size[2] * s];
            model.r = Math.hypot(size[0], size[2]) * s / 2;
            model.triangles = gltf.triangles;
            loaded[i] = model;
            console.log(`[scan] ${SPECIMENS[i].name}: ${formatCount(gltf.triangles)} triangles, parsed in ${(t1 - t0).toFixed(0)} ms, uploaded in ${(performance.now() - t1).toFixed(0)} ms`);
        }
        if (state.model) R.remove(state.model);
        state.index = i;
        state.model = R.add(loaded[i]);
        state.model.matrix = state.model.base;
        state.h = loaded[i].h;
        state.r = loaded[i].r;
        // The plinth fits the specimen
        const fw = Math.max(0.8, loaded[i].footprint[0] + 0.25), fd = Math.max(0.8, loaded[i].footprint[1] + 0.25);
        plinth.matrix = m4.multiply(m4.translation(0, PLINTH / 2, 0), m4.scaling(fw, 1, fd));
        edge.matrix = m4.multiply(m4.translation(0, PLINTH - 0.03, 0), m4.scaling(fw + 0.01, 1, fd + 0.01));
        app.goal.target = C();
        app.goal.distance = Math.max(1.4, Math.max(state.h, state.r) * 2.6);
        state.light.dist = Math.max(1.6, Math.max(state.h, state.r) * 2.2);
        placeLight();
        R.historyValid = false;
        app.director.index = -1;
        app.events.emit("specimen", { name: SPECIMENS[i].name, triangles: loaded[i].triangles });
    }
    await setSpecimen(args.num("specimen", 0) | 0);
    if (args.flag("scan")) state.scan = true;
    if (args.get("view")) S.debugView = args.num("view", 0) | 0;

    // Panels
    app.commonPanels();
    const P = app.hud.panel("specimen", { title: "SPECIMEN // SCAN DATA", anchor: "tr", x: 20, y: 66, w: 310 });
    const pick = P.choice("SPECIMEN", ["BUST", "LION", "ROCK", "CLIFF"], state.index, (i) => setSpecimen(i));
    P.stat("TRIANGLES", () => formatCount(state.model.triangles));
    P.stat("TEXTURE MAPS", () => SPECIMENS[state.index].maps + " albedo / normal / roughness");
    P.stat("SOURCE", () => SPECIMENS[state.index].note);
    const L = app.hud.panel("light", { title: "LIGHT RIG", anchor: "tr", x: 20, y: 220, w: 310 });
    const dragRow = L.choice("MOUSE DRAGS", ["CAMERA", "LIGHT"], 0, (i) => (state.dragLight = i === 1));
    L.slider("KEY", { min: 0, max: 80, step: 1, value: key.intensity, format: (v) => v.toFixed(0) + " cd", onChange: (v) => (key.intensity = v) });
    L.slider("SOFTNESS", { min: 0.02, max: 0.6, step: 0.01, value: key.radius, format: (v) => (v * 100).toFixed(0) + " cm", onChange: (v) => { key.radius = v; key.softness = 1 + v * 12; } });
    L.slider("FILL", { min: 0, max: 15, step: 0.5, value: fill.intensity, format: (v) => v.toFixed(1) + " cd", onChange: (v) => (fill.intensity = v) });
    L.slider("AMBIENT", { min: 0, max: 1, step: 0.01, value: S.envIntensity, format: (v) => v.toFixed(2), onChange: (v) => (S.envIntensity = v) });
    const scanRow = L.toggle("SCANNER", state.scan, (v) => setScan(v));
    app.viewRow.set(S.debugView);

    function setScan(v) {
        state.scan = v;
        state.scanT = 0;
        if (!v) S.scanLine = [0, 0, 0, 0];
        app.events.emit("scanner", { on: v });
    }

    app.onDrag = (dx, dy) => {
        if (!state.dragLight) return false;
        state.light.yaw -= dx * 0.008;
        state.light.pitch = clamp(state.light.pitch + dy * 0.006, -0.2, 1.45);
        placeLight();
        app.events.emit("light", { yaw: state.light.yaw, pitch: state.light.pitch });
        return true;
    };
    app.onKey = (k) => {
        if (k >= 49 && k <= 52) { setSpecimen(k - 49); pick.set(k - 49); }
        if (k === 76) { state.dragLight = !state.dragLight; dragRow.set(state.dragLight ? 1 : 0); }
        if (k === 83) { setScan(!state.scan); scanRow.set(state.scan); }
        if (k === 86) { S.debugView = S.debugView === 0 ? 5 : S.debugView === 5 ? 6 : S.debugView === 6 ? 4 : 0; app.viewRow.set(S.debugView); }
    };
    // The cinematic mode: the light turns, the views change at the cuts
    const cinematicViews = [0, 0, 6, 0, 5];
    let cuts = 0;
    app.events.on("cut", () => {
        cuts++;
        if (!app.cinematic || args.get("view")) return;
        S.debugView = cinematicViews[cuts % cinematicViews.length];
        app.viewRow.set(S.debugView);
        if (cuts % 3 === 0) { setScan(true); scanRow.set(true); }
    });

    app.run((dt, t) => {
        if (app.cinematic && !state.dragLight) {
            // The light swings from one side of the camera to the other, never behind the specimen
            const d = v3.sub(R.camera.position, C());
            state.light.yaw = Math.atan2(d[0], d[2]) + 1.15 * Math.sin(t * 0.3);
            state.light.pitch = 0.45 + 0.25 * Math.sin(t * 0.21);
            placeLight();
        }
        if (state.scan) {
            // Up then down, 4 s each way, a little beyond the specimen
            state.scanT += dt;
            const period = 8, k = (state.scanT % period) / period;
            const pass = Math.floor(state.scanT / (period / 2));
            if (pass !== state.scanPass) { state.scanPass = pass; app.events.emit("scan", { pass }); }
            const y = k < 0.5 ? k * 2 : 2 - k * 2;
            S.scanLine = [PLINTH - 0.05 + y * (state.h + 0.1), 0.006 + 0.004 * state.h, 1.4, 1 / 0.04];
            if (app.cinematic && state.scanT > period * 2) { setScan(false); scanRow.set(false); }
        }
        edgeMat.emissive = state.scan ? [0.6, 3.0, 1.8] : [0.25, 1.2, 0.7];
    });
}
