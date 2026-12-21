/*
 * PHOTOREAL // Atelier: a Parisian artist's studio in the morning. Black steel windows, herringbone parquet, plaster
 * walls, and Poly Haven furniture (CC0). The sun of the HDRI comes through the windows: the shadow of the frames
 * on the floor, light shafts in the dust, and the rest of the room lit by the sky. TIME turns the sun around the room.
 *
 * Mouse: drag the camera, wheel to zoom. Keys: C cinematic/orbit, space next shot, T time-lapse, L lamps,
 * H hides the overlay.
 * Events (globalThis.Photoreal): cut, control, time ({ angle }), lamps ({ on }), timelapse ({ on }).
 */

import { App, args, assetsInstalled } from "../lib/app.js";
import { loadGLTF, loadImage } from "../lib/gltf.js";
import { Environment } from "../lib/ibl.js";
import { Model, Material } from "../lib/renderer.js";
import * as geo from "../lib/geometry.js";
import { m4 } from "../lib/math.js";
import { Kit } from "../lib/kit.js";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const PH = (File.statSync("assets/polyhaven")?.isDir ? DIR + "/assets" : DIR + "/../assets") + "/polyhaven";
const ROOM = { x: 3.6, z: 3.2, h: 3.4 }; // half width, half depth, height; the windows are in the wall z = -ROOM.z

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[atelier] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "polyhaven/kloofendal_48d_partly_cloudy_puresky", "polyhaven/Sofa_01", "polyhaven/mid_century_lounge_chair",
    "polyhaven/modern_coffee_table_02", "polyhaven/potted_plant_02", "polyhaven/ceramic_vase_01",
    "polyhaven/ceramic_vase_03", "polyhaven/book_encyclopedia_set_01", "polyhaven/modern_ceiling_lamp_01",
    "polyhaven/wooden_bookshelf_worn", "polyhaven/herringbone_parquet", "polyhaven/white_plaster_02",
];

async function main() {
    if (!assetsInstalled("Atelier", ASSET_DIRS)) return;

    const shot = (name, duration, p0, p1, t0, t1, fov, aperture) => ({ name, duration, from: { position: p0, target: t0, fov, aperture }, to: { position: p1, target: t1 || t0, fov, aperture } });
    const shots = [
        shot("Morning light", 10, [2.6, 1.5, 2.7], [-1.2, 1.45, 2.8], [-0.5, 1.2, -3], [0.6, 1.2, -3], 50, 1.5),
        shot("Parquet", 8, [2.8, 0.18, -1.5], [1.4, 0.2, -1.9], [-2.5, 0.05, -1.0], [-2.8, 0.08, -0.6], 38, 3),
        shot("Reading corner", 8, [0.2, 1.0, -0.2], [0.6, 1.05, -0.6], [-2.2, 0.7, -1.9], null, 34, 10),
        shot("Wide", 9, [3.3, 2.6, 3.0], [3.3, 2.3, 1.2], [-1, 0.6, -1], [-1.5, 0.8, -1.5], 62, 0.5),
        shot("Shelves", 8, [0.8, 1.3, 1.6], [0.8, 1.45, -0.2], [-3.4, 1.2, 1.4], [-3.4, 1.35, -0.4], 36, 6),
    ];
    const app = new App({
        name: "atelier", title: "PHOTOREAL // ATELIER", subtitle: "archviz / sun through steel windows / sky light", accent: "#ffcf7a",
        orbit: { target: [0, 1.0, -0.5], distance: 4.5, yaw: 0.5, pitch: 0.2, min: 0.5, max: 4.6, fov: 55, minPitch: -0.3 },
        shots,
        settings: {
            exposure: 0.7, bloom: 0.05, envIntensity: 0.75, skyIntensity: 1, sun: true, sunAngle: 0.012,
            shadowDistance: 14, shadowSize: 2048, shadowSoftness: 1.6, shadowBias: 0.0002,
            volumetric: 0.05, volumetricAnisotropy: 0.75, volumetricAmbient: 0.04, volumetricDistance: 14, volumetricNoise: [0.05, 0.02, 0.9, 0.55],
            fog: 0, ssaoRadius: 0.6, ssaoIntensity: 1.3, vignette: 0.3, contrast: 1.04, saturation: 1.0, grain: 0.01,
        },
    });
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    app.status("HDRI...");
    R.env = await Environment.load(ctx, `${PH}/kloofendal_48d_partly_cloudy_puresky/kloofendal_48d_partly_cloudy_puresky_4k.hdr`);
    const envSun = R.env.sun.direction;
    const phiE = Math.atan2(envSun[0], envSun[2]);
    console.log(`[atelier] sun of the HDRI: elevation ${(Math.asin(envSun[1]) * 180 / Math.PI).toFixed(1)} deg`);
    // The sun is moved with the sky (the environment turns): angle 0 puts it in front of the windows
    let sunAngle = args.num("sun", 0.45);
    let bounce = null;
    const rotY = (d, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * d[0] + s * d[2], d[1], -s * d[0] + c * d[2]]; };
    function setSun() {
        const phiW = Math.PI + sunAngle; // towards -z, through the windows
        S.envRotation = phiE - phiW;
        const w = rotY(envSun, -S.envRotation);
        // A lower sun than the one of the HDRI (a morning): the shafts reach the floor
        const el = Math.min(Math.asin(w[1]), 0.62);
        const h = Math.hypot(w[0], w[2]);
        S.sunDirection = [w[0] / h * Math.cos(el), Math.sin(el), w[2] / h * Math.cos(el)];
        // The bounce follows the patch of sun on the floor (the middle window seen from the sun)
        if (bounce) {
            const d = S.sunDirection, t = (1.7 - 0) / d[1];
            bounce.position = [Math.max(-3, Math.min(3, -d[0] * t)), 0.35, Math.max(-3, Math.min(2.5, -ROOM.z - d[2] * t))];
            bounce.intensity = 7 * Math.max(0, Math.cos(sunAngle * 0.8));
        }
    }
    setSun();

    // ------------------------------------------------------------------------------------------- the room
    app.status("room...");
    const tex = async (n, kind, srgb) => ctx.texture({ image: await loadImage(`${PH}/${n}/${n}_${kind}_2k.jpg`), srgb });
    const [pd, pn, pa] = await Promise.all([tex("herringbone_parquet", "diff", true), tex("herringbone_parquet", "nor_gl", false), tex("herringbone_parquet", "arm", false)]);
    const [wd, wn, wa] = await Promise.all([tex("white_plaster_02", "diff", true), tex("white_plaster_02", "nor_gl", false), tex("white_plaster_02", "arm", false)]);
    const parquet = new Material({ name: "parquet", baseColor: [1, 1, 1, 1], baseMap: pd, normalMap: pn, mrMap: pa, occlusionMap: pa, triplanar: 0.45, roughness: 0.85, clearcoat: { factor: 0.35, roughness: 0.25 } });
    const plaster = new Material({ name: "plaster", baseColor: [0.92, 0.9, 0.86, 1], baseMap: wd, normalMap: wn, mrMap: wa, triplanar: 0.5, roughness: 1, normalScale: 0.6 });
    const ceilingMat = new Material({ name: "ceiling", baseColor: [0.9, 0.89, 0.87, 1], baseMap: wd, triplanar: 0.4, roughness: 0.95 });
    const steel = new Material({ name: "steel", baseColor: [0.03, 0.03, 0.032, 1], metallic: 0.6, roughness: 0.45 });
    const skirting = new Material({ name: "skirting", baseColor: [0.85, 0.84, 0.8, 1], roughness: 0.4 });
    const box = (w, h, d, mat, x, y, z) => {
        const m = R.add(Model.fromPrimitive(ctx, geo.cube(w, h, d), mat));
        m.matrix = m4.translation(x, y, z);
        return m;
    };
    const T = 0.25; // walls
    box(ROOM.x * 2 + 2 * T, 0.1, ROOM.z * 2 + 2 * T, parquet, 0, -0.05, 0);
    box(ROOM.x * 2 + 2 * T, 0.2, ROOM.z * 2 + 2 * T, ceilingMat, 0, ROOM.h + 0.1, 0);
    box(T, ROOM.h, ROOM.z * 2, plaster, -ROOM.x - T / 2, ROOM.h / 2, 0);
    box(T, ROOM.h, ROOM.z * 2, plaster, ROOM.x + T / 2, ROOM.h / 2, 0);
    box(ROOM.x * 2 + 2 * T, ROOM.h, T, plaster, 0, ROOM.h / 2, ROOM.z + T / 2);
    // Skirting boards
    for (const [w, d, x, z] of [[0.02, ROOM.z * 2, -ROOM.x + 0.01, 0], [0.02, ROOM.z * 2, ROOM.x - 0.01, 0], [ROOM.x * 2, 0.02, 0, ROOM.z - 0.01]]) box(w, 0.12, d, skirting, x, 0.06, z);
    // The window wall: three tall openings with steel grids (atelier windows), plaster between them
    const W = { count: 3, width: 1.7, bottom: 0.45, top: 3.0, gap: 0.55 };
    const total = W.count * W.width + (W.count - 1) * W.gap;
    const wz = -ROOM.z - T / 2;
    const sideW = (ROOM.x * 2 + 2 * T - total) / 2;
    box(sideW, ROOM.h, T, plaster, -ROOM.x - T + sideW / 2, ROOM.h / 2, wz);
    box(sideW, ROOM.h, T, plaster, ROOM.x + T - sideW / 2, ROOM.h / 2, wz);
    box(total, W.bottom, T, plaster, 0, W.bottom / 2, wz);
    box(total, ROOM.h - W.top, T, plaster, 0, (ROOM.h + W.top) / 2, wz);
    for (let i = 0; i < W.count; i++) {
        const x0 = -total / 2 + i * (W.width + W.gap);
        if (i > 0) box(W.gap, W.top - W.bottom, T, plaster, x0 - W.gap / 2, (W.top + W.bottom) / 2, wz);
        // The grid: 4 columns, 6 rows of panes
        const fx = (x) => x0 + x;
        const bars = [];
        const cols = 4, rows = 6, ft = 0.045;
        for (let c = 0; c <= cols; c++) bars.push([ft, W.top - W.bottom, fx(c * W.width / cols), (W.top + W.bottom) / 2]);
        for (let r = 0; r <= rows; r++) bars.push([W.width, ft, fx(W.width / 2), W.bottom + r * (W.top - W.bottom) / rows]);
        for (const [bw, bh, x, y] of bars) box(bw, bh, 0.06, steel, x, y, wz - T / 2 + 0.06);
        // The sill
        box(W.width + 0.1, 0.04, T + 0.1, skirting, fx(W.width / 2), W.bottom - 0.02, wz + 0.03);
    }
    // The glass of the windows: thin, a reflection and a little absorption
    const glass = new Material({ name: "glass", baseColor: [0.9, 0.95, 0.95, 0.06], roughness: 0.02, alphaMode: "BLEND", castShadow: false });
    for (let i = 0; i < W.count; i++) {
        const g = box(W.width, W.top - W.bottom, 0.01, glass, -total / 2 + i * (W.width + W.gap) + W.width / 2, (W.top + W.bottom) / 2, wz - T / 2 + 0.06);
        g.castShadow = false;
    }
    // Outside: the street far below is the sky of the HDRI; a facade in front, lit by the same sun
    box(40, 9, 1, plaster, 0, 4.5 - 2, -ROOM.z - 26);

    // ------------------------------------------------------------------------------------------- furniture
    app.status("furniture...");
    const names = ["Sofa_01/Sofa_01_2k", "mid_century_lounge_chair/mid_century_lounge_chair_2k", "modern_coffee_table_02/modern_coffee_table_02_2k",
        "potted_plant_02/potted_plant_02_2k", "ceramic_vase_01/ceramic_vase_01_1k", "ceramic_vase_03/ceramic_vase_03_1k",
        "book_encyclopedia_set_01/book_encyclopedia_set_01_2k", "modern_ceiling_lamp_01/modern_ceiling_lamp_01_1k", "wooden_bookshelf_worn/wooden_bookshelf_worn_2k"];
    const G = await Promise.all(names.map((n) => loadGLTF(`${PH}/${n}.gltf`)));
    const [sofaG, chairG, tableG, plantG, vase1G, vase3G, booksG, lampG, shelfG] = G.map((g) => Model.fromGLTF(ctx, g));
    for (const m of plantG.materials) if (m.alphaMode === "MASK") m.doubleSided = true;
    const put = (src, x, y, z, a = 0, s = 1) => {
        const m = R.add(src.clone());
        m.matrix = m4.multiply(m4.translation(x, y, z), m4.multiply(m4.rotationY(a), m4.scaling(s, s, s)));
        return m;
    };
    put(sofaG, ROOM.x - 0.55, 0, 0.4, -Math.PI / 2, 1.25);
    put(chairG, -1.7, 0, -1.4, 0.75);
    put(tableG, 0.9, 0, 0.3, 0.2, 0.9);
    put(plantG, -3.0, 0, -2.6, 0.3, 1.6);
    put(plantG, 2.95, 0, -2.6, 2.1, 1.25);
    put(plantG, ROOM.x - 0.45, 0, 2.4, 1.0, 1.4);
    put(vase1G, 0.75, 0.33, 0.15, 0, 1.0);
    put(vase3G, 1.1, 0.33, 0.45, 0, 1.2);
    // The books: 20 nodes per set, all the sets drawn as instances (one draw per book of the set)
    const books = new Kit(ctx, G[6], { keepTranslation: true });
    const putBooks = (x, y, z, a, s) => books.placeAll(m4.multiply(m4.translation(x, y, z), m4.multiply(m4.rotationY(a), m4.scaling(s, s, s))));
    putBooks(0.6, 0.33, 0.55, 1.4, 0.9);
    // Two bookshelves on the west wall, books on their shelves
    for (const z of [0.9, -0.55]) {
        put(shelfG, -ROOM.x + 0.3, 0, z, Math.PI / 2, 1.05);
        // the boards of the shelf (measured in the model)
        [0.06, 0.38, 0.65, 0.95, 1.26].forEach((y, i) => {
            for (const dz of i % 2 ? [0.12, 0.68] : [0.4]) putBooks(-ROOM.x + 0.32, y * 1.05 + 0.002, z + dz, Math.PI / 2, 1.0);
        });
        put(vase1G, -ROOM.x + 0.3, 2.06 * 1.05 + 0.002, z + 0.35, 0, 0.9);
    }
    R.add(books.build("books"));
    // Pendant lamps: warm globes, off in the morning
    const lampLights = [];
    for (const [x, z] of [[0.9, 0.3], [-1.7, -1.2]]) {
        put(lampG, x, ROOM.h - 1.17, z, 0, 1);
        const l = { type: "point", position: [x, ROOM.h - 1.17 + 0.45, z], color: [1, 0.72, 0.45], intensity: 0, range: 8, radius: 0.12 };
        R.lights.push(l);
        lampLights.push(l);
    }
    const globe = lampG.materials.find((m) => /globe/.test(m.name));
    const glassLamp = lampG.materials.find((m) => /glass/.test(m.name));
    // The sunlight that the floor sends back to the room (a warm light over the patch of sun), and the sky through
    // the windows: what a global illumination would give, roughly
    bounce = { type: "point", position: [0, 0.35, -1.4], color: [1.0, 0.78, 0.55], intensity: 0, range: 9, radius: 1.5, diffuse: true };
    const skyFill = { type: "point", position: [0, 1.9, -ROOM.z + 0.7], color: [0.75, 0.85, 1.0], intensity: 2.2, range: 8, radius: 1.5, diffuse: true };
    R.lights.push(bounce, skyFill);
    setSun();
    if (globe) globe.castShadow = false;
    if (glassLamp) glassLamp.castShadow = false;

    // ------------------------------------------------------------------------------------------- panels
    app.commonPanels();
    const L = app.hud.panel("light", { title: "LIGHT // TIME", anchor: "tr", x: 20, y: 66, w: 300 });
    const timeRow = L.slider("SUN", { min: -1.2, max: 1.2, step: 0.01, value: sunAngle, format: (v) => `${(9 + v * 3).toFixed(1)} h`, onChange: (v) => { sunAngle = v; setSun(); app.events.emit("time", { angle: v }); } });
    L.slider("DUST", { min: 0, max: 0.2, step: 0.002, value: S.volumetric, format: (v) => v.toFixed(3), onChange: (v) => (S.volumetric = v) });
    L.slider("SKY LIGHT", { min: 0, max: 2, step: 0.01, value: S.envIntensity, format: (v) => v.toFixed(2), onChange: (v) => (S.envIntensity = v) });
    let lampsOn = false, timelapse = false;
    const lampRow = L.toggle("PENDANT LAMPS", lampsOn, (v) => setLamps(v));
    const lapseRow = L.toggle("TIME-LAPSE", timelapse, (v) => setLapse(v));
    function setLamps(v) {
        lampsOn = v;
        for (const l of lampLights) l.intensity = v ? 6 : 0;
        if (globe) globe.emissive = v ? [9, 6.5, 4] : [0, 0, 0];
        app.events.emit("lamps", { on: v });
    }
    function setLapse(v) { timelapse = v; app.events.emit("timelapse", { on: v }); }
    setLamps(args.flag("lamps"));
    app.onKey = (k) => {
        if (k === 84) { setLapse(!timelapse); lapseRow.set(timelapse); }
        if (k === 76) { setLamps(!lampsOn); lampRow.set(lampsOn); }
    };
    let lapseDir = 1;
    app.run((dt) => {
        if (timelapse) {
            sunAngle += dt * 0.12 * lapseDir;
            if (Math.abs(sunAngle) > 1.2) lapseDir = -lapseDir;
            timeRow.set(sunAngle);
            setSun();
        }
    });
}
