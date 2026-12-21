/*
 * PHOTOREAL // Night City: a street at night in the rain. Two rows of apartment buildings assembled from the
 * modular facade kit of Poly Haven (thousands of instanced pieces, lit rooms behind the windows), wet asphalt with
 * puddles and a mirrored reflection of the scene, sodium street lamps, neon signs made of tubes, rain, fog that
 * scatters every lamp.
 *
 * Mouse: drag the camera, wheel to zoom. Keys: C cinematic/orbit, space next shot, R rain, F flash of lightning,
 * H hides the overlay.
 * Events (globalThis.Photoreal): cut, control, rain ({ on }), lightning ({ strength }), flicker ({ sign, on }).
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

const STREET = { road: 4.5, walk: 3.0, start: 12, columns: 24 }; // half width of the road, width of the sidewalks
const FACADE_X = STREET.road + STREET.walk;

// A deterministic random, so the city is the same at each run
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = (a) => a[Math.floor(rand() * a.length)];

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[night-city] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "polyhaven/shanghai_bund", "polyhaven/modular_urban_apartments_facade", "polyhaven/street_lamp_01",
    "polyhaven/metal_trash_can", "polyhaven/concrete_road_barrier", "polyhaven/fire_hydrant",
    "polyhaven/covered_car", "polyhaven/asphalt_02", "polyhaven/brick_wall_10",
];

async function main() {
    if (!assetsInstalled("Night City", ASSET_DIRS)) return;

    const shot = (name, duration, p0, p1, t0, t1, fov, aperture) => ({
        name, duration, from: { position: p0, target: t0, fov, aperture }, to: { position: p1, target: t1 || t0, fov, aperture },
    });
    const shots = [
        shot("Street level", 9, [0.6, 1.6, 10], [0.2, 1.7, 1], [-0.5, 2.6, -40], [0, 2.8, -45], 42, 1.5),
        shot("Puddle", 8, [-1.6, 0.22, -6], [-1.0, 0.26, -11], [-2.5, 1.8, -32], null, 36, 5),
        shot("Neon", 7, [-2.6, 2.6, 3.5], [-2.2, 3.3, -0.5], [-6.6, 5.2, -6], [-6.6, 5.6, -7], 34, 4),
        shot("Crane", 10, [2.5, 1.8, -16], [1.5, 15, -24], [0, 3, -40], [0, 2, -46], 44, 1),
        shot("Reverse", 8, [-1.2, 1.7, -50], [0.8, 1.8, -42], [0, 3.5, 0], null, 40, 1.5),
        shot("Windows", 8, [-1.5, 4.5, -6], [-1.5, 5.2, -16], [-7.5, 4.6, -9], [-7.5, 5.4, -19], 38, 2),
        shot("Lamp", 7, [5.2, 1.2, -24], [3.8, 1.5, -20], [5.6, 3.6, -30], [5.0, 3.3, -30], 30, 6),
    ];
    const app = new App({
        name: "night-city", title: "PHOTOREAL // NIGHT CITY", subtitle: "modular facades / wet asphalt / neon / rain", accent: "#ff4fd8",
        orbit: { target: [0, 3, -20], distance: 18, yaw: 0.2, pitch: 0.2, min: 2, max: 80, fov: 42, minPitch: -0.1 },
        shots,
        settings: {
            exposure: 0.85, bloom: 0.07, bloomRadius: 0.85, envIntensity: 0.2, skyIntensity: 1.5, skyBlur: 0, sun: false,
            fog: 0.012, fogColor: [0.04, 0.05, 0.08], fogHeight: 0, fogFalloff: 0.06,
            volumetric: 0.02, volumetricLights: 0.25, volumetricAmbient: 0.02, volumetricAnisotropy: 0.5, volumetricDistance: 70, volumetricNoise: [0.4, 0.1, 0.12, 0.6],
            ssaoRadius: 0.5, ssaoIntensity: 1.0, vignette: 0.5, grain: 0.025, contrast: 1.08, saturation: 1.1, planeHeight: 0,
        },
        info: [() => ["PIECES", formatCount(state.pieces)]],
    });
    const state = { pieces: 0, rain: true, lightning: 0, neon: 1, lamps: 1 };
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    app.status("HDRI...");
    R.env = await Environment.load(ctx, `${PH}/shanghai_bund/shanghai_bund_8k.hdr`);
    S.envRotation = 2.2;

    app.status("facade kit...");
    const [facade, lampG, carG, canG, hydrantG, barrierG] = await Promise.all([
        loadGLTF(`${PH}/modular_urban_apartments_facade/modular_urban_apartments_facade_2k.gltf`),
        loadGLTF(`${PH}/street_lamp_01/street_lamp_01_2k.gltf`),
        loadGLTF(`${PH}/covered_car/covered_car_2k.gltf`),
        loadGLTF(`${PH}/metal_trash_can/metal_trash_can_1k.gltf`),
        loadGLTF(`${PH}/fire_hydrant/fire_hydrant_1k.gltf`),
        loadGLTF(`${PH}/concrete_road_barrier/concrete_road_barrier_1k.gltf`),
    ]);
    const kit = new Kit(ctx, facade);
    const plaster = kit.materials.find((m) => /plaster/.test(m.name));
    for (const m of kit.materials) if (/glass/.test(m.name)) { m.roughness = 0.05; m.baseColor = [0.6, 0.65, 0.7, 0.35]; }

    // The rooms behind the windows: an open box seen from the street, lit by its own emission (a tint per room)
    const roomTex = [0, 1, 2, 3].map((k) => ctx.texture({ width: 256, height: 128, data: roomImage(k), internalFormat: 0x8C43, mipmaps: true }));
    const roomMats = roomTex.map((t, k) => new Material({ name: "room" + k, baseColor: [0, 0, 0, 1], roughness: 1, emissive: [1, 1, 1], emissiveMap: t, castShadow: false }));
    roomMats.forEach((m, k) => kit.define("room" + k, roomGeometry(), m));

    // ------------------------------------------------------------------------------------------- buildings
    const STYLES = {
        large: ["centered_large", "01", "02", "03"],
        double: ["centered_double", "01", "02", "03"],
        small: ["centered_small", "01", "02", "03"],
        offset: ["offset_small", "01", "03", "05"],
    };
    const DOORS = [["wall_door_centered_large_01", "door_centered_large_01"], ["wall_door_centered_small_01", "door_centered_small_01"], ["wall_door_offset_small_01", "door_offset_small_01"]];
    const WARM = [1.0, 0.6, 0.3], COOL = [0.6, 0.75, 1.0], TV = [0.3, 0.45, 1.0], DARK = [0.012, 0.012, 0.016];
    const roomTint = (ground) => {
        if (ground) {
            const c = pick([WARM, WARM, COOL, [1.0, 0.35, 0.6], [0.4, 1.0, 0.8], [1.0, 0.85, 0.6]]);
            return rand() < 0.85 ? [...c.map((v) => v * (3 + rand() * 4)), 1] : [...DARK, 1];
        }
        const r = rand();
        const c = r < 0.38 ? WARM : r < 0.5 ? COOL : r < 0.58 ? TV : DARK;
        const k = c === DARK ? 1 : c === TV ? 0.4 + rand() * 0.6 : 0.5 + rand() * 1.6;
        return [...c.map((v) => v * k), 1];
    };
    // Rows of buildings: columns of modules 3 m wide, floors of 3 m
    const rotL = m4.rotationY(Math.PI / 2), rotR = m4.rotationY(-Math.PI / 2), rot0 = m4.identity();
    const at = (x, y, z, rot) => m4.multiply(m4.translation(x, y, z), rot);
    const masses = [];
    function building(cols, floors, style, frame) {
        // frame(i) gives the matrix of the column i at the ground
        const [w, gv, mv, tv] = STYLES[style];
        for (let i = 0; i < cols; i++) {
            const base = frame(i);
            const up = (y) => m4.multiply(base, m4.translation(0, y, 0));
            for (let f = 0; f < floors; f++) {
                const M = up(f * 3);
                if (f === 0) {
                    if (i % 3 === 1) {
                        const d = pick(DOORS);
                        kit.place(d[0], M); kit.place(d[1], M);
                    } else {
                        kit.place(`wall_window_${w}_${gv}`, M); kit.place(`window_${w}_${gv}`, M);
                    }
                    kit.place("room" + Math.floor(rand() * 4), M, roomTint(true));
                } else {
                    const v = f === floors - 1 ? tv : mv;
                    kit.place(`wall_window_${w}_${v}`, M); kit.place(`window_${w}_${v}`, M);
                    kit.place("room" + Math.floor(rand() * 4), M, roomTint(false));
                }
            }
            kit.place("base_standard_01", up(0));
            kit.place("cornice_standard_standard_01", up(3));
            kit.place("crown_standard_standard_01", up(floors * 3));
            if (i === 0 || i === cols - 1) {
                // The piers at the ends of the building
                for (let f = 0; f < floors; f++) kit.place("wall_pier_standard_01", m4.multiply(up(f * 3), m4.translation(i === 0 ? 0 : -3, 0, 0)));
            }
        }
        return floors * 3 + 0.75;
    }
    // Left side (facing +x), right side (facing -x), and the building that closes the street
    const rows = [
        { side: -1, plan: [[5, 5, "double"], [4, 7, "large"], [6, 4, "small"], [5, 6, "offset"], [4, 5, "large"]] },
        { side: 1, plan: [[4, 6, "large"], [5, 4, "offset"], [4, 8, "double"], [6, 5, "small"], [5, 6, "large"]] },
    ];
    for (const row of rows) {
        let col = 0;
        for (const [cols, floors, style] of row.plan) {
            const c0 = col;
            const frame = row.side < 0
                ? (i) => at(-FACADE_X, 0, STREET.start - 3 * (c0 + i + 1), rotL)
                : (i) => at(FACADE_X, 0, STREET.start - 3 * (c0 + i), rotR);
            const h = building(cols, floors, style, frame);
            // The mass of the building behind its facade (its sides show where the heights change)
            masses.push({ x: row.side * (FACADE_X + 3.3 + 6), z: STREET.start - 3 * (c0 + cols / 2), w: 12, d: cols * 3, h });
            // The ends, between the facade and the mass (the rooms are there)
            for (const z of [STREET.start - 3 * c0 - 0.1, STREET.start - 3 * (c0 + cols) + 0.1]) masses.push({ x: row.side * (FACADE_X + 1.65), z, w: 3.3, d: 0.2, h });
            col += cols;
        }
    }
    const endZ = STREET.start - 3 * STREET.columns - 6;
    const hEnd = building(5, 9, "double", (i) => at(-FACADE_X + 3 * (i + 1), 0, endZ, rot0));
    masses.push({ x: 0, z: endZ - 3.3 - 6, w: 15, d: 12, h: hEnd });
    state.pieces = kit.count();
    app.status(`${state.pieces} pieces...`);
    R.add(kit.build("facades"));
    const massMat = new Material({ name: "mass", baseColor: [0.5, 0.48, 0.46, 1], baseMap: plaster.baseMap, normalMap: plaster.normalMap, mrMap: plaster.mrMap, triplanar: 0.33, roughness: 0.9 });
    for (const b of masses) {
        const m = R.add(Model.fromPrimitive(ctx, geo.cube(b.w, b.h, b.d), massMat));
        m.matrix = m4.translation(b.x, b.h / 2, b.z);
    }

    // ------------------------------------------------------------------------------------------- street
    app.status("street...");
    const tex = async (n, kind, srgb) => ctx.texture({ image: await loadImage(`${PH}/${n}/${n}_${kind}_2k.jpg`), srgb });
    const [ad, an, aa] = await Promise.all([tex("asphalt_02", "diff", true), tex("asphalt_02", "nor_gl", false), tex("asphalt_02", "arm", false)]);
    const [bd, bn, ba] = await Promise.all([tex("brick_wall_10", "diff", true), tex("brick_wall_10", "nor_gl", false), tex("brick_wall_10", "arm", false)]);
    const wet = { wetness: 0.8, rain: 1 };
    const roadMat = new Material({ name: "road", baseColor: [0.55, 0.55, 0.58, 1], baseMap: ad, normalMap: an, mrMap: aa, triplanar: 0.22, roughness: 0.8, wet, planar: 1 });
    const len = STREET.start - endZ + 20;
    const road = R.add(Model.fromPrimitive(ctx, geo.plane(STREET.road * 2 + 0.02, len, 1, 1), roadMat));
    road.matrix = m4.translation(0, 0, STREET.start - len / 2 + 10);
    road.castShadow = false;
    const walkMat = new Material({ name: "sidewalk", baseColor: [0.22, 0.21, 0.21, 1], baseMap: bd, normalMap: bn, mrMap: ba, triplanar: 0.55, roughness: 0.7, normalScale: 0.6, wet: { wetness: 0.55, rain: 0.6 } });
    const curbMat = new Material({ name: "curb", baseColor: [0.35, 0.35, 0.36, 1], roughness: 0.5, baseMap: ad, triplanar: 1, wet: { wetness: 0.6, rain: 0 } });
    for (const s of [-1, 1]) {
        const walk = R.add(Model.fromPrimitive(ctx, geo.cube(STREET.walk, 0.15, len), walkMat));
        walk.matrix = m4.translation(s * (STREET.road + STREET.walk / 2), 0.075, STREET.start - len / 2 + 10);
        const curb = R.add(Model.fromPrimitive(ctx, geo.cube(0.18, 0.16, len), curbMat));
        curb.matrix = m4.translation(s * (STREET.road + 0.09), 0.08, STREET.start - len / 2 + 10);
    }

    // Street lamps: sodium, on the sidewalks, every 12 m in turn
    const lampModel = Model.fromGLTF(ctx, lampG);
    for (const m of lampModel.materials) {
        if (/bulb/.test(m.name)) { m.emissive = [60, 30, 10]; m.unlit = true; }
        if (/glass/.test(m.name)) { m.emissive = [4, 2.2, 0.9]; m.castShadow = false; }
    }
    const lamps = [];
    for (let k = 0; k < 6; k++) {
        const side = k % 2 ? 1 : -1, z = 6 - k * 12;
        const x = side * (STREET.road + 0.45);
        const l = R.add(lampModel.clone());
        l.matrix = m4.translation(x, 0.15, z);
        const light = { type: "point", position: [x, 3.42, z], color: [1.0, 0.6, 0.3], intensity: 30, range: 22, radius: 0.12 };
        R.lights.push(light);
        lamps.push(light);
    }

    // The light of the lit windows on the facades: soft warm fills along each side (no highlights)
    for (let k = 0; k < 10; k++) {
        const side = k % 2 ? 1 : -1, z = 2 - Math.floor(k / 2) * 11;
        R.lights.push({ type: "point", position: [side * (FACADE_X - 2.2), 7, z], color: [1.0, 0.75, 0.5], intensity: 5, range: 11, radius: 2, diffuse: true });
    }

    // Props
    const car = Model.fromGLTF(ctx, carG);
    // A tarp soaked by the rain: a wet coat that catches the neon
    for (const mt of car.materials) mt.clearcoat = { factor: 1, roughness: 0.06 };
    for (const [x, z, a] of [[-3.4, -9, 0.02], [3.4, -31, Math.PI - 0.03], [-3.45, -40, -0.02]]) {
        const c = R.add(car.clone());
        c.matrix = m4.multiply(m4.translation(x, 0, z), m4.rotationY(a));
    }
    const cans = Model.fromGLTF(ctx, canG);
    for (const [x, z, a] of [[-6.6, -15, 1.4], [6.7, 2, -1.5], [-6.7, -46, 1.6]]) {
        const c = R.add(cans.clone());
        c.matrix = m4.multiply(m4.translation(x, 0.15, z), m4.rotationY(a));
    }
    const hydrant = Model.fromGLTF(ctx, hydrantG);
    for (const [x, z] of [[-4.9, -21], [4.9, -4]]) {
        const h = R.add(hydrant.clone((it) => !/aged/.test(it.nodeName)));
        h.matrix = m4.multiply(m4.translation(x, 0.15, z), m4.translation(0.3, 0, 0));
    }
    const barrier = Model.fromGLTF(ctx, barrierG);
    for (const [x, z, a] of [[-1.8, -56, 0.1], [0, -56.4, -0.05], [1.8, -56, 0.08]]) {
        const b = R.add(barrier.clone());
        b.matrix = m4.multiply(m4.translation(x, 0, z), m4.rotationY(a));
    }

    // ------------------------------------------------------------------------------------------- neon
    // Signs drawn with tubes: segments of a small stroke font, one instanced draw for all the tubes of a color set
    const neonA = new Kit(ctx), neonB = new Kit(ctx);
    const tubeMat = new Material({ name: "neon", baseColor: [0.05, 0.05, 0.05, 1], roughness: 0.3, emissive: [1, 1, 1], unlit: true, castShadow: false });
    const tubeMatB = new Material({ name: "neon-flicker", baseColor: [0.05, 0.05, 0.05, 1], roughness: 0.3, emissive: [1, 1, 1], unlit: true, castShadow: false });
    neonA.define("tube", geo.cube(1, 1, 1), tubeMat);
    neonB.define("tube", geo.cube(1, 1, 1), tubeMatB);
    const panelMat = new Material({ name: "sign", baseColor: [0.03, 0.03, 0.035, 1], metallic: 0.8, roughness: 0.35 });
    const signs = [];
    function sign({ text, wall, z, y, color, vertical = true, flicker = false, size = 0.62 }) {
        const k = flicker ? neonB : neonA;
        const tint = [...color, 1];
        // The plane of the sign: u along the letters, v up; a blade sign stands out of the wall, a flat one lies on it
        const side = wall; // -1 left wall, 1 right wall
        const lw = size * 0.55, lh = size, gap = size * 0.28;
        const n = text.length;
        const W = vertical ? lw + 0.5 : n * (lw + gap) + 0.4, H = vertical ? n * (lh + gap) + 0.4 : lh + 0.45;
        const wallX = side * FACADE_X;
        const out = -side; // towards the street
        const center = vertical ? [wallX + out * (0.35 + W / 2), y, z] : [wallX + out * 0.12, y, z];
        const panel = R.add(Model.fromPrimitive(ctx, vertical ? geo.cube(W, H, 0.1) : geo.cube(0.1, H, W), panelMat));
        panel.matrix = m4.translation(...center);
        // Bracket
        if (vertical) {
            const br = R.add(Model.fromPrimitive(ctx, geo.cube(0.5, 0.06, 0.06), panelMat));
            br.matrix = m4.translation(wallX + out * 0.25, y + H / 2 - 0.15, z);
        }
        const t = 0.032;
        const faces = vertical ? [1, -1] : [1];
        for (const face of faces) {
            // Axes of the letters on this face
            const uAxis = vertical ? [face, 0, 0] : [0, 0, -out];
            const nAxis = vertical ? [0, 0, face] : [out, 0, 0];
            const origin = vertical
                ? v3.add(center, v3.add(v3.scale(nAxis, 0.07), [0, H / 2 - 0.2 - lh, 0]))
                : v3.add(center, v3.add(v3.scale(nAxis, 0.07), v3.scale(uAxis, -W / 2 + 0.2)));
            for (let c = 0; c < n; c++) {
                const glyph = FONT[text[c]];
                if (!glyph) continue;
                const o = vertical ? v3.add(origin, [0, -c * (lh + gap), 0]) : v3.add(origin, v3.add(v3.scale(uAxis, c * (lw + gap)), [0, -lh / 2, 0]));
                const o2 = vertical ? v3.add(o, v3.scale(uAxis, -lw / 2)) : o;
                for (const line of glyph) {
                    for (let s = 0; s + 1 < line.length; s++) {
                        const p0 = v3.add(o2, v3.add(v3.scale(uAxis, line[s][0] / 2 * lw), [0, line[s][1] / 4 * lh, 0]));
                        const p1 = v3.add(o2, v3.add(v3.scale(uAxis, line[s + 1][0] / 2 * lw), [0, line[s + 1][1] / 4 * lh, 0]));
                        k.place("tube", tube(p0, p1, nAxis, t), tint);
                    }
                }
                // The frame of the panel
            }
            const fr = vertical ? [[-W / 2 + 0.07, -H / 2 + 0.07], [W / 2 - 0.07, -H / 2 + 0.07], [W / 2 - 0.07, H / 2 - 0.07], [-W / 2 + 0.07, H / 2 - 0.07]]
                : [[-W / 2 + 0.07, -H / 2 + 0.07], [W / 2 - 0.07, -H / 2 + 0.07], [W / 2 - 0.07, H / 2 - 0.07], [-W / 2 + 0.07, H / 2 - 0.07]];
            const fc = v3.add(center, v3.scale(nAxis, 0.065));
            for (let q = 0; q < 4; q++) {
                const a = fr[q], b = fr[(q + 1) % 4];
                const pa = v3.add(fc, v3.add(v3.scale(uAxis, a[0]), [0, a[1], 0]));
                const pb = v3.add(fc, v3.add(v3.scale(uAxis, b[0]), [0, b[1], 0]));
                k.place("tube", tube(pa, pb, nAxis, t * 0.7), [...color.map((v) => v * 0.35), 1]);
            }
        }
        const light = { type: "point", position: v3.add(center, [out * (vertical ? 0.2 : 0.9), 0, 0]), color: v3.norm(color), intensity: 7 * Math.max(...color) / 20, range: 11, radius: Math.max(W, H) * 0.3 };
        R.lights.push(light);
        signs.push({ text, flicker, light, base: light.intensity });
    }
    const MAGENTA = [22, 2.5, 16], CYAN = [2, 14, 22], AMBER = [24, 9, 1.5], RED = [24, 1.5, 2.5], GREEN = [3, 22, 8], VIOLET = [10, 4, 24];
    sign({ text: "HOTEL", wall: -1, z: -3.5, y: 6.2, color: MAGENTA });
    sign({ text: "RAMEN", wall: 1, z: -13.5, y: 5.4, color: CYAN });
    sign({ text: "BAR", wall: -1, z: -27.5, y: 4.8, color: AMBER, flicker: true });
    sign({ text: "OPEN 24", wall: 1, z: -37, y: 3.35, color: RED, vertical: false, size: 0.42 });
    sign({ text: "KARAOKE", wall: 1, z: -49.5, y: 7.2, color: VIOLET });
    sign({ text: "NOODLE", wall: -1, z: -18, y: 3.35, color: GREEN, vertical: false, size: 0.42 });
    sign({ text: "SUSHI", wall: -1, z: -44, y: 5.8, color: CYAN, size: 0.55 });
    R.add(neonA.build("neon"));
    R.add(neonB.build("neon-flicker"));

    // Rain: thin streaks around the camera (the vertex shader makes them fall and wrap)
    const rainMat = new Material({ name: "rain", baseColor: [0.5, 0.55, 0.6, 0.16], roughness: 0.1, emissive: [0.09, 0.1, 0.11], alphaMode: "BLEND", unlit: true, castShadow: false, afterTAA: true, rain: [11, 12, 12, 1.2] });
    const rain = Model.fromPrimitive(ctx, geo.cube(0.005, 0.4, 0.005), rainMat);
    {
        const N = 8000, mats = new Float32Array(N * 16);
        for (let i = 0; i < N; i++) {
            const m = m4.multiply(m4.translation((rand() - 0.5) * 24, rand() * 12, (rand() - 0.5) * 24), m4.rotationY(rand() * 3));
            // A slight slant along the drift
            m[4] = 0.08;
            mats.set(m, i * 16);
        }
        rain.items[0].geometry.setInstances(mats);
        rain.castShadow = false;
    }
    R.add(rain);

    // ------------------------------------------------------------------------------------------- panels
    app.commonPanels();
    const P = app.hud.panel("street", { title: "STREET // WEATHER", anchor: "tr", x: 20, y: 66, w: 300 });
    const rainRow = P.toggle("RAIN", state.rain, (v) => setRain(v));
    P.slider("WETNESS", { min: 0, max: 1, step: 0.01, value: wet.wetness, format: (v) => (v * 100).toFixed(0) + " %", onChange: (v) => { wet.wetness = v; walkMat.wet.wetness = v * 0.7; } });
    P.slider("FOG", { min: 0, max: 0.1, step: 0.001, value: S.volumetric, format: (v) => v.toFixed(3), onChange: (v) => (S.volumetric = v) });
    P.slider("NEON", { min: 0, max: 2, step: 0.01, value: 1, format: (v) => (v * 100).toFixed(0) + " %", onChange: (v) => (state.neon = v) });
    P.slider("STREET LAMPS", { min: 0, max: 2, step: 0.01, value: 1, format: (v) => (v * 100).toFixed(0) + " %", onChange: (v) => (state.lamps = v) });
    P.slider("SKY", { min: 0, max: 2, step: 0.01, value: S.envIntensity, format: (v) => v.toFixed(2), onChange: (v) => (S.envIntensity = v) });
    P.button("LIGHTNING", () => lightning());
    const C = app.hud.panel("city", { title: "CITY // GEOMETRY", anchor: "tr", x: 20, y: 330, w: 300 });
    C.stat("FACADE PIECES", () => formatCount(state.pieces));
    C.stat("LIGHTS", () => `${R.lights.length} (16 shaded)`);
    C.stat("RAIN DROPS", () => "9 000");

    function setRain(v) {
        state.rain = v;
        rain.visible = v;
        wet.rain = v ? 1 : 0;
        app.events.emit("rain", { on: v });
    }
    function lightning() {
        state.lightning = 1;
        app.events.emit("lightning", { strength: 1 });
    }
    app.onKey = (k) => {
        if (k === 82) { setRain(!state.rain); rainRow.set(state.rain); }
        if (k === 70) lightning();
    };
    app.events.on("cut", ({ name }) => { if (app.cinematic && name === "Crane") setTimeout(lightning, 2500); });

    const baseEnv = S.envIntensity;
    let flickerOn = true, nextFlicker = 0;
    app.run((dt, t) => {
        // Lamps and neon
        for (const l of lamps) l.intensity = 22 * state.lamps;
        tubeMat.emissive = [state.neon, state.neon, state.neon];
        if (t > nextFlicker) {
            flickerOn = !flickerOn || rand() < 0.3;
            nextFlicker = t + (flickerOn ? 0.5 + rand() * 3 : 0.04 + rand() * 0.12);
            app.events.emit("flicker", { sign: "BAR", on: flickerOn });
        }
        const fk = flickerOn ? state.neon : state.neon * 0.03;
        tubeMatB.emissive = [fk, fk, fk];
        for (const s of signs) s.light.intensity = s.base * (s.flicker ? fk : state.neon);
        // Lightning: two quick flashes of the sky
        if (state.lightning > 0) {
            state.lightning = Math.max(0, state.lightning - dt * 1.6);
            const f = state.lightning, flash = f > 0.75 ? (f - 0.75) * 4 : f > 0.4 && f < 0.55 ? 0.6 : 0;
            S.envIntensity = baseEnv + flash * 6;
            S.skyIntensity = 0.6 + flash * 2;
        }
    });
}

// A tube from a to b (a box), lying on the plane of normal n
function tube(a, b, n, t) {
    const d = v3.sub(b, a), l = v3.len(d) + t;
    const x = v3.norm(d), y = v3.norm(v3.cross(n, x)), z = v3.norm(n);
    const m = m4.identity();
    m.set([x[0] * l, x[1] * l, x[2] * l, 0, y[0] * t, y[1] * t, y[2] * t, 0, z[0] * t, z[1] * t, z[2] * t, 0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 1]);
    return m;
}

// The inside of a room behind a facade module (module space: x from -3 to 0, the wall at z = 0): the back, the
// sides, the floor and the ceiling, facing inwards. The left half of the texture is the back wall.
function roomGeometry() {
    const x0 = -2.85, x1 = -0.15, y0 = 0.05, y1 = 2.9, z0 = -3.2, z1 = -0.28;
    const pos = [], nrm = [], uv = [], idx = [];
    const quad = (p, n, u) => {
        const b = pos.length / 3;
        for (let i = 0; i < 4; i++) { pos.push(...p[i]); nrm.push(...n); uv.push(...u[i]); }
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const back = [[0, 1], [0.5, 1], [0.5, 0], [0, 0]], side = [[0.5, 1], [1, 1], [1, 0], [0.5, 0]];
    quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, 1], back);
    quad([[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1]], [1, 0, 0], side);
    quad([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [-1, 0, 0], side);
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], [0, 1, 0], [[0.5, 1], [1, 1], [1, 0.8], [0.5, 0.8]]);
    quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, -1, 0], [[0.5, 0.2], [1, 0.2], [1, 0], [0.5, 0]]);
    return geo.mesh(pos, nrm, uv, idx);
}

// The picture of a room (RGBA8, 256 x 128: back wall on the left half, the sides on the right): a lamp on the
// ceiling, curtains, furniture, a picture on the wall. k changes the arrangement.
function roomImage(k) {
    const W = 256, H = 128, d = new Uint8Array(W * H * 4);
    let s = 31 + k * 977;
    const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const lampX = 0.3 + r() * 0.4;
    const boxes = [];
    for (let i = 0; i < 3; i++) {
        const w = 0.15 + r() * 0.3, h = 0.12 + r() * 0.3, x = r() * (1 - w);
        boxes.push([x, 1 - h, x + w, 1, 0.12 + r() * 0.2]);
    }
    const pic = [0.2 + r() * 0.4, 0.3, 0, 0];
    pic[2] = pic[0] + 0.15 + r() * 0.15; pic[3] = pic[1] + 0.12 + r() * 0.1;
    const curtain = k % 2 === 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const isBack = x < W / 2;
        const u = isBack ? x / (W / 2) : (x - W / 2) / (W / 2), v = y / H;
        let b;
        if (isBack) {
            b = 0.32 + 0.75 * Math.exp(-((u - lampX) ** 2) * 6 - (v - 0.05) ** 2 * 7);
            if (v > 0.82) b *= 0.45;
            if (u > pic[0] && u < pic[2] && v > pic[1] && v < pic[3]) b *= (u - pic[0] < 0.015 || pic[2] - u < 0.015 || v - pic[1] < 0.02 || pic[3] - v < 0.02) ? 0.3 : 0.75;
            for (const q of boxes) if (u > q[0] && u < q[2] && v > q[1] && v < q[3]) b = q[4] * (0.7 + 0.3 * (1 - v));
            if (curtain && (u < 0.13 || u > 0.87)) b = (0.25 + 0.12 * Math.sin(u * 140)) * (1.1 - v * 0.4);
        } else {
            // The sides, darker away from the window, the floor and the ceiling
            b = (0.12 + 0.28 * (1 - u)) * (v < 0.2 ? 0.8 : v > 0.8 ? 0.45 : 1);
        }
        const i = (y * W + x) * 4;
        const c = Math.min(255, Math.round(255 * Math.pow(Math.min(b, 1), 1 / 2.2)));
        d[i] = c; d[i + 1] = Math.round(c * 0.97); d[i + 2] = Math.round(c * 0.92); d[i + 3] = 255;
    }
    return d;
}

// A stroke font: polylines on a grid 2 wide and 4 high
const FONT = {
    A: [[[0, 0], [0, 3], [1, 4], [2, 3], [2, 0]], [[0, 2], [2, 2]]],
    B: [[[0, 0], [0, 4], [1.5, 4], [2, 3.5], [2, 2.5], [1.5, 2], [0, 2]], [[1.5, 2], [2, 1.5], [2, 0.5], [1.5, 0], [0, 0]]],
    C: [[[2, 0], [0, 0], [0, 4], [2, 4]]],
    D: [[[0, 0], [0, 4], [1.3, 4], [2, 3.3], [2, 0.7], [1.3, 0], [0, 0]]],
    E: [[[2, 0], [0, 0], [0, 4], [2, 4]], [[0, 2], [1.5, 2]]],
    H: [[[0, 0], [0, 4]], [[2, 0], [2, 4]], [[0, 2], [2, 2]]],
    I: [[[1, 0], [1, 4]]],
    K: [[[0, 0], [0, 4]], [[2, 4], [0, 2], [2, 0]]],
    L: [[[0, 4], [0, 0], [2, 0]]],
    M: [[[0, 0], [0, 4], [1, 2], [2, 4], [2, 0]]],
    N: [[[0, 0], [0, 4], [2, 0], [2, 4]]],
    O: [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]]],
    P: [[[0, 0], [0, 4], [1.5, 4], [2, 3.5], [2, 2.5], [1.5, 2], [0, 2]]],
    R: [[[0, 0], [0, 4], [1.5, 4], [2, 3.5], [2, 2.5], [1.5, 2], [0, 2]], [[1, 2], [2, 0]]],
    S: [[[2, 4], [0, 4], [0, 2], [2, 2], [2, 0], [0, 0]]],
    T: [[[0, 4], [2, 4]], [[1, 4], [1, 0]]],
    U: [[[0, 4], [0, 0], [2, 0], [2, 4]]],
    Y: [[[0, 4], [1, 2], [2, 4]], [[1, 2], [1, 0]]],
    2: [[[0, 4], [2, 4], [2, 2], [0, 2], [0, 0], [2, 0]]],
    4: [[[0, 4], [0, 2], [2, 2]], [[2, 4], [2, 0]]],
    " ": [],
};
