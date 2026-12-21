/*
 * PHOTOREAL // Showroom: a hero product on a turntable, in a studio lit by an HDRI.
 *
 * The products are glTF models of the Khronos sample assets (see ASSETS.md): a concept car (clearcoat paint,
 * transmission, iridescence, three paint variants), a chronograph watch (four variants) and a chess set
 * (transmission and volume). Studio lighting: the HDRI (prefiltered, with its brightest softbox casting the
 * shadows), a key spot light from above with a soft shadow, SSAO, TAA, depth of field, bloom, AgX.
 *
 * Keys: C cinematic/orbit, space next shot, H hides the overlay, 1-3 products, V next material variant.
 * Events (globalThis.Photoreal): cut, control, product ({ name }), variant ({ name }), turntable ({ speed }).
 */

import { App, args, assetsInstalled } from "../lib/app.js";
import { loadGLTF, loadImage } from "../lib/gltf.js";
import { Environment } from "../lib/ibl.js";
import { Model, Material, Geometry } from "../lib/renderer.js";
import * as geo from "../lib/geometry.js";
import { m4, box, v3 } from "../lib/math.js";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const ASSETS = File.statSync("assets")?.isDir ? DIR + "/assets" : DIR + "/../assets";

const PRODUCTS = [
    { name: "CONCEPT CAR", path: "khronos/CarConcept/glTF/CarConcept.gltf", size: 4.6, groundY: 0.023, credit: "CarConcept, Eric Chadwick / DGG, CC-BY 4.0" },
    { name: "CHRONOGRAPH", path: "khronos/ChronographWatch/glTF/ChronographWatch.gltf", size: 2.2, credit: "Chronograph, Eric Chadwick / DGG, CC-BY 4.0" },
    { name: "CHESS SET", path: "khronos/ABeautifulGame/glTF/ABeautifulGame.gltf", size: 2.6, credit: "A Beautiful Game, ASWF / Ed Mackey, CC-BY 4.0" },
];
const ENVS = [
    { name: "STUDIO", path: "polyhaven/studio_small_09/studio_small_09_4k.hdr", rotation: 0 },
    { name: "LOFT", path: "polyhaven/photo_studio_loft_hall/photo_studio_loft_hall_4k.hdr", rotation: 1.2 },
];

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[showroom] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "khronos/CarConcept", "khronos/ChronographWatch", "khronos/ABeautifulGame", "polyhaven/studio_small_09",
    "polyhaven/photo_studio_loft_hall", "polyhaven/concrete_floor_painted",
];

async function main() {
    if (!assetsInstalled("Showroom", ASSET_DIRS)) return;

    const state = { product: 0, radius: 2.4, height: 1.4, spin: 0.12, angle: 0, model: null, variant: -1 };
    // The shots of each product, in units of the product (x and z times its radius, y times its height)
    const S_ = (name, duration, p0, p1, t0, t1, fov, aperture) => ({ name, duration, from: () => shot(p0, t0, fov, aperture), to: () => shot(p1, t1 || t0, fov, aperture) });
    const SHOTS = [
        [
            S_("Low three quarter", 7, [2.0, 0.22, 2.3], [2.4, 0.28, 1.6], [0, 0.38, 0], null, 30, 4),
            S_("Profile dolly", 7, [-3.2, 0.38, -1.3], [-3.2, 0.38, 1.3], [0, 0.4, -0.25], [0, 0.4, 0.25], 26, 3),
            S_("Detail", 6, [1.0, 0.3, 0.8], [0.8, 0.26, 1.0], [0.55, 0.3, 0.2], [0.5, 0.28, 0.3], 20, 14),
            S_("Crane", 8, [0.3, 3.0, 2.4], [2.4, 2.1, 0.6], [0, 0.3, 0], [0, 0.35, 0], 34, 2),
            S_("Rear light", 7, [-1.5, 0.25, -2.6], [-2.3, 0.32, -2.0], [0, 0.42, 0], null, 28, 5),
        ],
        [
            S_("Dial", 7, [0.3, 0.55, 2.7], [-0.3, 0.52, 2.4], [0, 0.5, 0], null, 28, 5),
            S_("Bezel macro", 6, [0.75, 0.62, 1.25], [0.5, 0.56, 1.45], [0.2, 0.52, 0.3], [0.15, 0.5, 0.3], 18, 16),
            S_("Orbit", 8, [-2.4, 0.5, 1.4], [2.4, 0.55, 1.4], [0, 0.5, 0], null, 30, 3),
            S_("Band", 7, [1.4, 0.12, 1.6], [1.8, 0.16, 0.8], [0, 0.25, 0], null, 26, 6),
        ],
        [
            S_("Board level", 7, [1.5, 0.3, 1.3], [1.1, 0.34, 1.7], [0, 0.22, 0], null, 28, 8),
            S_("Top down", 8, [0.1, 3.2, 0.5], [0.5, 2.9, -0.1], [0, 0, 0], null, 30, 1),
            S_("King macro", 6, [0.55, 0.55, 0.55], [0.38, 0.5, 0.7], [0, 0.42, 0], null, 20, 16),
            S_("Sweep", 8, [-2.3, 0.9, -0.3], [-1.5, 0.8, 1.7], [0, 0.2, 0], null, 30, 4),
        ],
    ];
    const shots = SHOTS[0];
    // A shot in units of the product: positions are multiplied by its radius (height for y)
    function shot(p, t, fov, aperture) {
        const R = state.radius, H = state.height;
        return { position: [p[0] * R, p[1] * H + 0.15, p[2] * R], target: [t[0] * R, t[1] * H, t[2] * R], fov, aperture };
    }

    const app = new App({
        name: "showroom", title: "PHOTOREAL // SHOWROOM", subtitle: "glTF 2.0 / IBL / clearcoat / transmission", accent: "#4fe3ff",
        orbit: { target: [0, 0.6, 0], distance: 7, yaw: 0.7, pitch: 0.18, min: 1.5, max: 8.5, fov: 35 },
        shots,
        settings: {
            exposure: 0.0, bloom: 0.035, envIntensity: 1.0, skyBlur: 4.5, skyIntensity: 0.22, shadowDistance: 18,
            shadowSoftness: 3.0, ssaoRadius: 0.35, planeHeight: 0.06, vignette: 0.35, sharpen: 0.4, grain: 0.01, contrast: 1.04, saturation: 1.02,
        },
        info: [() => ["PRODUCT", PRODUCTS[state.product].name]],
    });
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    // Environments: the first one now, the other when it's asked
    const envs = [];
    async function setEnv(i) {
        if (!envs[i]) {
            app.status(`HDRI ${ENVS[i].name}...`);
            envs[i] = await Environment.load(ctx, `${ASSETS}/${ENVS[i].path}`);
        }
        R.env = envs[i];
        S.envRotation = ENVS[i].rotation;
        app.events.emit("environment", { name: ENVS[i].name });
    }
    await setEnv(0);

    // The stage: a glossy painted concrete floor, a turntable with a lit ring
    app.status("stage...");
    const floorTex = async (n) => ctx.texture({ image: await loadImage(`${ASSETS}/polyhaven/concrete_floor_painted/concrete_floor_painted_${n}_2k.jpg`), srgb: n === "diff" });
    const [fd, fn, fa] = await Promise.all(["diff", "nor_gl", "arm"].map(floorTex));
    // A dark polished floor: only the relief and the roughness of the concrete, at a small scale
    const floorMat = new Material({ name: "floor", baseColor: [0.035, 0.037, 0.04, 1], normalMap: fn, mrMap: fa, roughness: 0.42, metallic: 0, normalScale: 0.35, triplanar: 0.6, planar: 1 });
    const floor = R.add(Model.fromPrimitive(ctx, geo.plane(120, 120, 1, 1), floorMat));
    floor.castShadow = false;
    const discMat = new Material({ name: "turntable", baseColor: [0.012, 0.013, 0.015, 1], metallic: 0, roughness: 0.08, planar: 1 });
    const ringMat = new Material({ name: "ring", baseColor: [0, 0, 0, 1], roughness: 0.4, emissive: [0.3, 2.2, 3.0], castShadow: false });
    const disc = R.add(new Model("turntable"));
    disc.add(new Geometry(ctx, geo.cylinder(1, 0.06, 128)), discMat);
    const ring = R.add(new Model("ring"));
    ring.add(new Geometry(ctx, geo.cylinder(1, 0.012, 128, false)), ringMat);
    ring.castShadow = false;

    // The cyclorama: a curved cove (floor to wall without a corner) around the stage, open on the side of the
    // cameras, so the studio has a horizon the light fades on. And three softboxes above, the bands of light
    // the floor reflects.
    {
        const RIN = 9, COVE = 3, TOP = 10, A0 = Math.PI * 0.25 - Math.PI * 0.75, A1 = Math.PI * 0.25 + Math.PI * 0.75;
        const profile = [];
        for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI / 2; profile.push([RIN + COVE * Math.sin(a), COVE * (1 - Math.cos(a)), -Math.sin(a), Math.cos(a)]); }
        for (let i = 1; i <= 6; i++) profile.push([RIN + COVE, COVE + (TOP - COVE) * i / 6, -1, 0]);
        const SEG = 96, pos = [], nrm = [], uv = [], idx = [];
        for (let j = 0; j <= SEG; j++) {
            // around the stage, centered behind it (-x -z)
            const t = A0 + (A1 - A0) * j / SEG + Math.PI;
            const rx = Math.cos(t), rz = Math.sin(t);
            profile.forEach(([r, y, nr, ny], i) => {
                pos.push(rx * r, y, rz * r);
                nrm.push(rx * nr, ny, rz * nr);
                uv.push(j / SEG * 8, i / profile.length * 2);
            });
        }
        const P = profile.length;
        for (let j = 0; j < SEG; j++) for (let i = 0; i < P - 1; i++) {
            const a = j * P + i, b = a + P;
            idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
        const cycMat = new Material({ name: "cyclorama", baseColor: [0.16, 0.165, 0.17, 1], roughness: 0.92, doubleSided: true });
        const cyc = R.add(Model.fromPrimitive(ctx, geo.mesh(pos, nrm, uv, idx), cycMat));
        cyc.castShadow = false;
        const boxMat = new Material({ name: "softbox", baseColor: [0, 0, 0, 1], emissive: [5, 5, 5.2], unlit: true, castShadow: false });
        for (const x of [-2.6, 0, 2.6]) {
            const sb = R.add(Model.fromPrimitive(ctx, geo.cube(0.7, 0.04, 7), boxMat));
            sb.matrix = m4.multiply(m4.translation(x, 6.5, -0.5), m4.rotationY(0.6));
            sb.castShadow = false;
        }
    }

    // The key light: a soft spot from above, in front
    const key = { type: "spot", position: [3, 7, 4], direction: [-3, -7, -4], color: [1, 0.96, 0.9], intensity: 60, range: 30, radius: 0.6, inner: 0.25, outer: 0.6, castShadow: true, softness: 4 };
    const rim = { type: "point", position: [-4, 2.2, -4], color: [0.55, 0.8, 1.0], intensity: 25, range: 20, radius: 0.4 };
    R.lights.push(key, rim);

    // Products
    const loaded = [];
    async function setProduct(i) {
        if (!loaded[i]) {
            app.status(`loading ${PRODUCTS[i].name}...`);
            const t0 = performance.now();
            const gltf = await loadGLTF(`${ASSETS}/${PRODUCTS[i].path}`, { onProgress: (s) => app.status(`${PRODUCTS[i].name}: ${s}`) });
            const model = Model.fromGLTF(ctx, gltf);
            // On the floor, centered, at the size of the stage
            const b = gltf.box, size = box.size(b);
            const s = PRODUCTS[i].size / Math.max(size[0], size[1], size[2]);
            const c = box.center(b);
            // On the turntable (6 cm): the lowest point, or the bottom of the wheels when the model has parts under them
            const ground = PRODUCTS[i].groundY !== undefined ? PRODUCTS[i].groundY : b[0][1];
            model.base = m4.multiply(m4.translation(0, 0.06, 0), m4.multiply(m4.scaling(s, s, s), m4.translation(-c[0], -ground, -c[2])));
            model.radius = Math.hypot(size[0], size[2]) * s / 2;
            model.height = size[1] * s;
            loaded[i] = model;
            console.log(`[showroom] ${PRODUCTS[i].name}: ${gltf.triangles} triangles, ${gltf.materials.length} materials, variants: ${gltf.variants.join(", ") || "none"} (${(performance.now() - t0).toFixed(0)} ms)`);
        }
        if (state.model) R.remove(state.model);
        state.product = i;
        state.model = R.add(loaded[i]);
        state.radius = loaded[i].radius;
        state.height = Math.max(loaded[i].height, 0.6);
        const dr = state.radius * 1.12 + 0.2;
        disc.matrix = m4.scaling(dr, 1, dr);
        ring.matrix = m4.multiply(m4.translation(0, 0.05, 0), m4.scaling(dr + 0.02, 1, dr + 0.02));
        app.goal.target = [0, state.height * 0.45, 0];
        app.goal.distance = state.radius * 3.2;
        app.orbit.min = state.radius * 1.2;
        state.variant = -1;
        if (variantRow) {
            variantRow.options = ["DEFAULT", ...(loaded[i].variants || []).map((v) => v.toUpperCase())];
            variantRow.set(0);
        }
        R.historyValid = false;
        app.director.shots = SHOTS[i];
        app.director.index = -1;
        app.events.emit("product", { name: PRODUCTS[i].name });
    }

    let variantRow = null;
    await setProduct(args.num("product", 0) | 0);

    // Panels
    app.commonPanels();
    const P = app.hud.panel("product", { title: "PRODUCT // MATERIALS", anchor: "tr", x: 20, y: 66, w: 300 });
    const productRow = P.choice("MODEL", PRODUCTS.map((p) => p.name.split(" ").pop()), state.product, (i) => setProduct(i));
    variantRow = P.choice("FINISH", ["DEFAULT", ...(state.model.variants || []).map((v) => v.toUpperCase())], 0, (i) => setVariant(i - 1));
    P.slider("TURNTABLE", { min: 0, max: 0.6, step: 0.01, value: state.spin, format: (v) => v.toFixed(2) + " rad/s", onChange: (v) => { state.spin = v; app.events.emit("turntable", { speed: v }); } });
    P.text(() => PRODUCTS[state.product].credit);
    const L = app.hud.panel("light", { title: "STUDIO LIGHT", anchor: "tr", x: 20, y: 250, w: 300 });
    L.choice("HDRI", ENVS.map((e) => e.name), 0, (i) => setEnv(i));
    L.slider("HDRI ROTATION", { min: -3.14, max: 3.14, step: 0.01, value: S.envRotation, format: (v) => (v * 180 / Math.PI).toFixed(0) + " deg", onChange: (v) => (S.envRotation = v) });
    L.slider("HDRI INTENSITY", { min: 0, max: 3, step: 0.05, value: S.envIntensity, format: (v) => v.toFixed(2), onChange: (v) => (S.envIntensity = v) });
    L.slider("KEY LIGHT", { min: 0, max: 400, step: 5, value: key.intensity, format: (v) => v.toFixed(0) + " cd", onChange: (v) => (key.intensity = v) });
    L.toggle("HDRI SHADOWS", S.sun, (v) => (S.sun = v));
    L.slider("BACKDROP", { min: 0, max: 1, step: 0.01, value: S.skyIntensity, format: (v) => v.toFixed(2), onChange: (v) => (S.skyIntensity = v) });

    function setVariant(i) {
        state.variant = i;
        state.model.setVariant(i >= 0 ? i : null);
        const name = i >= 0 ? state.model.variants[i] : "default";
        app.events.emit("variant", { name });
    }

    app.onKey = (k) => {
        if (k >= 49 && k <= 51) { setProduct(k - 49); productRow.set(k - 49); }
        if (k === 86) { // V
            const n = (state.model.variants || []).length;
            if (n) { const i = ((state.variant + 2) % (n + 1)) - 1; setVariant(i); variantRow.set(i + 1); }
        }
    };
    // The cinematic mode changes the finish now and then
    app.events.on("cut", () => {
        const n = (state.model.variants || []).length;
        if (app.cinematic && n && Math.random() < 0.5) { const i = Math.floor(Math.random() * n); setVariant(i); variantRow.set(i + 1); }
    });

    app.run((dt, t) => {
        state.angle += dt * state.spin;
        const turn = m4.rotationY(state.angle);
        state.model.matrix = m4.multiply(turn, state.model.base);
        // The ring pulses slowly
        const p = 0.75 + 0.25 * Math.sin(t * 1.3);
        ringMat.emissive = [0.3 * p, 2.2 * p, 3.0 * p];
    });
}
