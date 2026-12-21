/*
 * PHOTOREAL // Forest: a clearing at dawn in the mist. Poly Haven scans and models (CC0), all instanced: trees of a
 * million triangles each, ferns, grass, shrubs, boulders and a fallen trunk on rolling ground, moved by the wind.
 * A low sun through the leaves: cascaded shadows and the light shafts they cut in the mist (volumetric light).
 *
 * Mouse: drag the camera, wheel to zoom. Keys: C cinematic/orbit, space next shot, W gust of wind, H hides the overlay.
 * Events (globalThis.Photoreal): cut, control, gust ({ strength }), time ({ hour }).
 */

import { App, args, assetsInstalled } from "../lib/app.js";
import { loadGLTF, loadImage } from "../lib/gltf.js";
import { Environment } from "../lib/ibl.js";
import { Model, Material } from "../lib/renderer.js";
import { Kit } from "../lib/kit.js";
import * as geo from "../lib/geometry.js";
import { m4, v3 } from "../lib/math.js";
import { formatCount } from "../lib/hud.js";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const PH = (File.statSync("assets/polyhaven")?.isDir ? DIR + "/assets" : DIR + "/../assets") + "/polyhaven";

let seed = 11;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const range = (a, b) => a + rand() * (b - a);

// The ground: gentle rolls, a hollow for the clearing
function height(x, z) {
    const r = Math.hypot(x, z);
    return 0.9 * Math.sin(x * 0.06 + 1.3) * Math.cos(z * 0.05) + 0.35 * Math.sin(x * 0.17 + z * 0.11) + 0.12 * Math.sin(x * 0.53 - z * 0.41)
        - 0.6 * Math.exp(-r * r / 60) + 0.02 * r;
}

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[forest] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "polyhaven/misty_pines", "polyhaven/island_tree_02", "polyhaven/fern_02", "polyhaven/grass_medium_02",
    "polyhaven/shrub_04", "polyhaven/dead_tree_trunk", "polyhaven/boulder_01", "polyhaven/forest_ground_04",
];

async function main() {
    if (!assetsInstalled("Forest", ASSET_DIRS)) return;

    const P = (x, dy, z) => [x, height(x, z) + dy, z];
    const shot = (name, duration, p0, p1, t0, t1, fov, aperture) => ({
        name, duration, from: () => ({ position: P(...p0), target: P(...t0), fov, aperture }), to: () => ({ position: P(...p1), target: P(...(t1 || t0)), fov, aperture }),
    });
    const shots = [
        shot("Through the ferns", 10, [-9, 1.05, 9], [-5.5, 1.0, 5.2], [6, 2.5, -8], [7, 3, -9], 40, 3),
        shot("Canopy", 9, [1.5, 1.4, -6.5], [2.5, 1.5, -6], [3, 9, -11], [6, 9, -10], 50, 0.5),
        shot("Macro", 7, [-1.0, 0.55, 4.0], [-0.6, 0.6, 3.5], [-3.3, 0.45, 2.1], null, 28, 5),
        shot("Crane", 11, [4, 1.2, 9], [2, 14, 16], [0, 1, -2], [0, 0, -4], 42, 0.8),
        shot("Fallen trunk", 8, [3.5, 0.5, 3.8], [5.5, 0.7, 1.8], [7.5, 0.3, 4.5], [8, 0.4, 3.5], 32, 6),
    ];
    const app = new App({
        name: "forest", title: "PHOTOREAL // FOREST", subtitle: "scanned vegetation / instancing / volumetric light", accent: "#c7ff6b",
        orbit: { target: [0, 1.5, 0], distance: 14, yaw: 0.6, pitch: 0.15, min: 1, max: 60, fov: 42, minPitch: -0.2 },
        shots,
        settings: {
            exposure: 0.2, bloom: 0.05, envIntensity: 0.55, skyIntensity: 1, sun: true,
            sunDirection: [0.55, 0.32, -0.77], sunColor: [3.2, 2.5, 1.7], sunAngle: 0.02,
            shadowDistance: 32, shadowStagger: true, shadowSize: 2048, shadowSoftness: 2.5,
            fog: 0.02, fogColor: [0.55, 0.6, 0.62], fogHeight: 0, fogFalloff: 0.12,
            volumetric: 0.06, volumetricAnisotropy: 0.7, volumetricAmbient: 0.1, volumetricDistance: 60, volumetricNoise: [0.25, 0.05, 0.18, 0.5],
            ssaoRadius: 0.4, ssaoIntensity: 1.2, vignette: 0.35, contrast: 1.05, saturation: 1.05,
        },
        info: [() => ["INSTANCES", formatCount(stats.instances)], () => ["SCENE", formatCount(stats.triangles) + " TRIS"]],
    });
    const stats = { instances: 0, triangles: 0 };
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    app.status("HDRI...");
    R.env = await Environment.load(ctx, `${PH}/misty_pines/misty_pines_4k.hdr`);

    app.status("vegetation...");
    const files = ["island_tree_02/island_tree_02_2k.gltf", "fern_02/fern_02_2k.gltf", "grass_medium_02/grass_medium_02_1k.gltf",
        "shrub_04/shrub_04_1k.gltf", "dead_tree_trunk/dead_tree_trunk_2k.gltf", "boulder_01/boulder_01_2k.gltf"];
    const [treeG, fernG, grassG, shrubG, trunkG, boulderG] = await Promise.all(files.map((f) => loadGLTF(`${PH}/${f}`)));
    treeGeometry.triangles = treeG.triangles;
    // Foliage: alpha tested (it casts shadows and writes depth), both sides
    const foliage = (kit) => {
        for (const m of kit.materials) if (m.alphaMode === "BLEND" || m.alphaMode === "MASK") { m.alphaMode = "MASK"; m.alphaCutoff = 0.45; m.doubleSided = true; }
        return kit;
    };
    const trees = foliage(new Kit(ctx, treeG)), ferns = foliage(new Kit(ctx, fernG)), grass = foliage(new Kit(ctx, grassG));
    const shrubs = foliage(new Kit(ctx, shrubG)), rocks = new Kit(ctx, boulderG), logs = new Kit(ctx, trunkG);
    const tri = (g) => g.triangles;
    const place = (kit, name, x, z, s, a, sink = 0) => {
        kit.place(name, m4.multiply(m4.translation(x, height(x, z) - sink * s, z), m4.multiply(m4.rotationY(a), m4.scaling(s, s, s))));
        stats.instances++;
    };
    const blocked = [];
    const free = (x, z, r) => blocked.every((b) => Math.hypot(b[0] - x, b[1] - z) > b[2] + r);

    // Trees around the clearing
    const treeSpots = [[-7, -6], [6, -9], [9.5, -2], [-10, 2], [-4, -13], [3, -15.5], [12, 6], [-6, 11]];
    for (const [x, z] of treeSpots) {
        place(trees, "island_tree_02_LOD0", x + range(-1, 1), z + range(-1, 1), range(2.3, 2.9), rand() * 6.28, 0.02);
        blocked.push([x, z, 1.2]);
        stats.triangles += tri(treeGeometry);
    }
    // Boulders and a fallen trunk
    for (const [x, z, s] of [[7.5, 4.5, 1.1], [-3.5, -3, 0.7], [-12.5, 4, 1.6], [4, -5.5, 0.5], [13, -4, 1.9], [-12, -2, 1.2]]) {
        place(rocks, "boulder_01", x, z, s, rand() * 6.28, 0.12);
        blocked.push([x, z, s * 0.8]);
        stats.triangles += tri(boulderG);
    }
    place(logs, "dead_tree_trunk", 7.6, 3.2, 1.8, 0.7, 0.03);
    blocked.push([7.6, 3.2, 2.2]);
    stats.triangles += tri(trunkG);
    // The path of the macro shot stays clear, with one fern in front of it
    place(ferns, "fern_02_b", -3.3, 2.1, 1.6, 0.8);
    blocked.push([-1.3, 3.5, 0.9], [-2.3, 2.8, 0.5], [-3.3, 2.1, 0.5]);
    // Ferns: thick at the edge of the clearing and under the trees
    const fernNames = ["fern_02_a", "fern_02_b", "fern_02_c", "fern_02_d"];
    for (let i = 0; i < 1800; i++) {
        const a = rand() * 6.28, r = Math.sqrt(rand()) * 26;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (r < 3.2 + rand() * 2.5 || !free(x, z, 0.3)) continue;
        place(ferns, fernNames[i % 4], x, z, range(1.6, 3.2) * (r < 7 ? 0.8 : 1), rand() * 6.28);
    }
    // Grass: everywhere, denser in the clearing
    const grassNames = ["grass_medium_02_a", "grass_medium_02_c", "grass_medium_02_a", "grass_medium_02_e", "grass_medium_02_c"];
    for (let i = 0; i < 7000; i++) {
        const a = rand() * 6.28, r = Math.pow(rand(), 0.8) * 20;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!free(x, z, 0.1)) continue;
        place(grass, grassNames[i % 5], x, z, range(1.4, 2.6), rand() * 6.28);
    }
    for (let i = 0; i < 140; i++) {
        const a = rand() * 6.28, r = 4 + rand() * 22;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!free(x, z, 0.4)) continue;
        place(shrubs, "shrub_04", x, z, range(2.5, 5), rand() * 6.28);
    }
    // The triangles of the small plants
    for (const k of [ferns, grass, shrubs]) for (const [name, p] of k.placed) for (const piece of k.pieces.get(name)) stats.triangles += piece.geometry.count / 3 * p.matrices.length;

    const windModels = [];
    for (const [k, name, wind] of [[trees, "trees", [1, 0.3, 0.35, 3.4]], [ferns, "ferns", [1, 0.3, 0.5, 0.4]], [grass, "grass", [1, 0.3, 0.6, 0.35]], [shrubs, "shrubs", [1, 0.3, 0.4, 0.25]], [rocks, "rocks", null], [logs, "logs", null]]) {
        const m = R.add(k.build(name, { cell: k === trees ? 1 : 6 }));
        if (k === ferns || k === shrubs) m.shadowCascades = 2;
        m.wind = wind;
        if (wind) windModels.push({ model: m, base: wind.slice() });
        if (k === grass) m.castShadow = false;
    }

    // The ground
    app.status("ground...");
    const tex = async (kind, srgb) => ctx.texture({ image: await loadImage(`${PH}/forest_ground_04/forest_ground_04_${kind}_2k.jpg`), srgb });
    const [gd, gn, ga] = await Promise.all([tex("diff", true), tex("nor_gl", false), tex("arm", false)]);
    const groundMat = new Material({ name: "ground", baseColor: [0.85, 0.85, 0.85, 1], baseMap: gd, normalMap: gn, mrMap: ga, occlusionMap: ga, triplanar: 0.33, roughness: 1 });
    const ground = R.add(Model.fromPrimitive(ctx, terrain(320, 320), groundMat));
    ground.castShadow = false;

    // Pollen in the light: slow motes (the rain shader with a slow fall)
    const moteMat = new Material({ name: "motes", baseColor: [1, 0.95, 0.8, 0.3], emissive: [0.35, 0.3, 0.22], alphaMode: "BLEND", unlit: true, castShadow: false, afterTAA: true, rain: [0.05, 6, 9, 0.12] });
    const motes = Model.fromPrimitive(ctx, geo.sphere(0.004, 6), moteMat);
    {
        const N = 1200, mats = new Float32Array(N * 16);
        for (let i = 0; i < N; i++) mats.set(m4.translation(range(-9, 9), rand() * 6, range(-9, 9)), i * 16);
        motes.items[0].geometry.setInstances(mats);
        motes.castShadow = false;
    }
    R.add(motes);
    console.log(`[forest] ${formatCount(stats.instances)} instances, ${formatCount(stats.triangles)} triangles in the scene`);

    // Panels
    app.commonPanels();
    const E = app.hud.panel("forest", { title: "FOREST // ATMOSPHERE", anchor: "tr", x: 20, y: 66, w: 300 });
    let hour = 7.2;
    E.slider("TIME", { min: 5.5, max: 11, step: 0.05, value: hour, format: (v) => `${Math.floor(v)}:${String(Math.floor((v % 1) * 60)).padStart(2, "0")}`, onChange: (v) => { hour = v; setSun(); app.events.emit("time", { hour: v }); } });
    E.slider("MIST", { min: 0, max: 0.2, step: 0.002, value: S.volumetric, format: (v) => v.toFixed(3), onChange: (v) => (S.volumetric = v) });
    let windK = 1;
    E.slider("WIND", { min: 0, max: 3, step: 0.05, value: 1, format: (v) => (v * 100).toFixed(0) + " %", onChange: (v) => (windK = v) });
    E.button("GUST", () => gust());
    const G = app.hud.panel("scene", { title: "SCENE // INSTANCES", anchor: "tr", x: 20, y: 280, w: 300 });
    G.stat("INSTANCES", () => formatCount(stats.instances));
    G.stat("SCENE TRIANGLES", () => formatCount(stats.triangles));
    G.stat("TREE", () => formatCount(treeGeometry.triangles) + " tris each");

    function setSun() {
        // From the east at dawn towards the south: the height of the sun with the hour
        const k = (hour - 5.5) / 5.5;
        const el = 0.06 + k * 0.75, az = 2.0 + k * 0.9;
        S.sunDirection = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
        const warm = Math.max(0, 1 - k * 1.3);
        S.sunColor = [4.5, 3.9 - warm * 0.9, 3.2 - warm * 1.7].map((c) => c * (0.6 + 0.4 * Math.min(1, k * 3)));
    }
    setSun();
    let gustT = 0;
    function gust() { gustT = 1; app.events.emit("gust", { strength: 1 }); }
    app.onKey = (k) => { if (k === 87) gust(); };
    app.events.on("cut", ({ name }) => { if (app.cinematic && name === "Canopy") setTimeout(gust, 3000); });

    app.run((dt) => {
        gustT = Math.max(0, gustT - dt * 0.4);
        const w = windK * (1 + 2.5 * Math.sin(Math.PI * gustT) * (gustT > 0 ? 1 : 0));
        for (const { model, base } of windModels) model.wind = [base[0], base[1], base[2] * w, base[3]];
    });

    // The ground mesh: a grid following height(), normals from its slopes
    function terrain(size, n) {
        const pos = [], nrm = [], uv = [], idx = [];
        for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
            const x = (i / n - 0.5) * size, z = (j / n - 0.5) * size, e = 0.05;
            pos.push(x, height(x, z), z);
            const nx = height(x - e, z) - height(x + e, z), nz = height(x, z - e) - height(x, z + e);
            const l = Math.hypot(nx, 2 * e, nz);
            nrm.push(nx / l, 2 * e / l, nz / l);
            uv.push(x / 4, z / 4);
        }
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
            idx.push(a, c, b, b, c, d);
        }
        return geo.mesh(pos, nrm, uv, idx);
    }
}

// The number of triangles of the tree (set when loaded)
const treeGeometry = { triangles: 0 };
