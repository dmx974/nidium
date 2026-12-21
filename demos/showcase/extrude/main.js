/*
 * Extrude: vector shapes turned into 3D meshes, live. A logo made of a Path2D (a ring and a bolt joined by a
 * boolean union) and SVG files, extruded with a round bevel by the Extrude module (src/Embed/lib/Extrude.js)
 * and drawn in polished chrome, glass, gold or paint by the PBR renderer of the photoreal showcase (image based
 * lighting from an HDRI, reflections on the floor, bloom, TAA).
 *
 * The editor (bottom right) moves the nodes of the bolt: the mesh is built again at each move.
 * WORD: the outlines of the glyphs of a TextLayout (TextLayout.outline()), a mesh per letter: point at the editor
 * and type, backspace erases.
 * Keys: C cinematic/orbit, H hides the overlay, M next material, 1-4 shapes.
 * Arguments: --logo=N, --material=N, --env=N (index in their row), --selftest (drags a node with simulated
 * mouse events, types a word, logs [extrude] lines), and those of photoreal (--orbit, --seconds=N, --scale=0.5).
 */

import { App, args } from "../photoreal/lib/app.js";
import { Environment } from "../photoreal/lib/ibl.js";
import { Model, Material, Geometry } from "../photoreal/lib/renderer.js";
import { computeTangents } from "../photoreal/lib/gltf.js";
import * as geo from "../photoreal/lib/geometry.js";
import { m4 } from "../photoreal/lib/math.js";
import Extrude from "Extrude";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const P = window.BezierPaths;
const log = (...a) => console.log("[extrude] " + a.join(" "));
const now = () => performance.now();

// {{{ Shapes

// A hexagon with round corners (path units, y down)
function roundHexagon(r, corner) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + i * Math.PI / 3;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const p = new Path2D();
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const m0 = mid(pts[5], pts[0]);
    p.moveTo(m0[0], m0[1]);
    for (let i = 0; i < 6; i++) {
        const c = pts[i], n = pts[(i + 1) % 6], m = mid(c, n);
        p.arcTo(c[0], c[1], m[0], m[1], corner);
    }
    p.closePath();
    return p;
}

const BOLT = [[14, -70], [-40, 10], [-5, 10], [-16, 70], [42, -14], [6, -14]];

const LOGOS = [
    { name: "BOLT", editable: true },
    { name: "ROCKET", svg: "../vector/samples/rocket.svg" },
    { name: "BADGE", svg: "../vector/samples/badge.svg" },
    { name: "WORD", word: true },
];

const LETTER_COLORS = ["#f97316", "#ec4899", "#a855f7", "#6366f1", "#0ea5e9", "#14b8a6", "#22c55e", "#eab308"];

/*
    The outlines of a word, a layer per letter (TextLayout.outline() : the glyphs
    where the layout puts them), centered, 100 units high at most 380 wide
*/
function wordLayers(word) {
    const layout = new TextLayout({ font: "Segoe UI, sans-serif", size: 100, weight: 900, width: 100000 });
    layout.setContent(word);
    const all = layout.outline();
    const b = all.getBounds();
    if (!(b.width > 0)) return [];
    const k = Math.min(1.25, 250 / b.width), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const layers = [];
    let c = 0;
    for (let i = 0; i < word.length; i++) {
        const path = layout.outline(i, i + 1);
        if (path.isEmpty()) continue;
        layers.push({ path: path.transformed(k, 0, 0, k, -cx * k, -cy * k), color: LETTER_COLORS[c++ % LETTER_COLORS.length], flat: true });
    }
    return layers;
}

/* A color of SVG (#rgb, #rrggbb, rgb()) in linear RGB */
function linearColor(c) {
    let r = 0.5, g = 0.5, b = 0.5;
    let m = /^#([0-9a-f]{3})$/i.exec(c || "");
    if (m) c = "#" + m[1].split("").map((x) => x + x).join("");
    if ((m = /^#([0-9a-f]{6})$/i.exec(c || ""))) {
        const v = parseInt(m[1], 16);
        r = (v >> 16) / 255; g = ((v >> 8) & 255) / 255; b = (v & 255) / 255;
    } else if ((m = /rgba?\(([^)]*)\)/.exec(c || ""))) {
        [r, g, b] = m[1].split(",").map((x) => parseFloat(x) / 255);
    }
    const lin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
    return [lin(r), lin(g), lin(b)];
}

/*
    The layers of an SVG file : each filled shape, and the outline of each stroke
    (Path2D.stroked()), in the order of the document, centered and about 200
    units wide. Extruded one in front of the other : a relief.
*/
function svgLayers(text) {
    const doc = P.fromSVG(text);
    const layers = [];
    for (const sh of doc.shapes) {
        if (sh.fill && !sh.fill.none) layers.push({ path: sh.path, color: sh.fill.a });
        if (sh.stroke && sh.stroke != "none" && sh.lineWidth > 0) layers.push({ path: sh.path.stroked(sh.lineWidth, "round", "round"), color: sh.stroke });
    }
    let all = null;
    for (const l of layers) {
        const b = l.path.getBounds();
        all = all ? [Math.min(all[0], b.left), Math.min(all[1], b.top), Math.max(all[2], b.right), Math.max(all[3], b.bottom)] : [b.left, b.top, b.right, b.bottom];
    }
    if (!all) return [];
    const k = 200 / Math.max(all[2] - all[0], all[3] - all[1]), cx = (all[0] + all[2]) / 2, cy = (all[1] + all[3]) / 2;
    return layers.map((l) => ({ path: l.path.transformed(k, 0, 0, k, -cx * k, -cy * k), color: l.color }));
}

// }}}

const MATERIALS = {
    CHROME: () => new Material({ name: "chrome", baseColor: [0.96, 0.96, 0.97, 1], metallic: 1, roughness: 0.035 }),
    GLASS: () => new Material({
        // A solid: thickness is the depth of the logo (30 units * SCALE), in meters
        name: "glass", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.0, ior: 1.5, dispersion: 1,
        transmission: { factor: 1 }, volume: { thickness: 0.3, attenuationColor: [0.8, 0.93, 1.0], attenuationDistance: 0.8 },
    }),
    GOLD: () => new Material({ name: "gold", baseColor: [1.0, 0.77, 0.34, 1], metallic: 1, roughness: 0.12 }),
    /* The colors of the shapes, as a lacquer (clearcoat) */
    PAINT: null,
    OBSIDIAN: () => new Material({ name: "obsidian", baseColor: [0.012, 0.012, 0.016, 1], metallic: 0, roughness: 0.05, clearcoat: { factor: 1, roughness: 0.02 } }),
};
const MATERIAL_NAMES = Object.keys(MATERIALS);

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[extrude] ${e.message}\n${e.stack}`));
});

async function main() {
    const state = {
        logo: 0, material: 0, word: "NIDIUM", depth: 30, bevel: 5, segments: 4, relief: 8, curves: false, spin: 0.35, angle: 0.4,
        bolt: BOLT.map((p) => p.slice()), grow: 0, rebuildMs: 0, vertices: 0, triangles: 0, svg: [],
    };
    const SCALE = 0.01;   // path units -> meters

    const app = new App({
        name: "extrude", title: "EXTRUDE", subtitle: "Path2D / SVG -> 3D mesh, live", accent: "#7dd3fc",
        orbit: { target: [0, 1.25, 0], distance: 5.2, yaw: 0.35, pitch: 0.12, min: 2, max: 14, fov: 35 },
        shots: [
            { name: "Front", duration: 7, from: { position: [1.2, 1.3, 5.0], target: [0, 1.2, 0], fov: 32, aperture: 2 }, to: { position: [-1.0, 1.5, 4.8], target: [0, 1.25, 0], fov: 32, aperture: 2 } },
            { name: "Bevel macro", duration: 6, from: { position: [1.6, 1.9, 1.9], target: [0.4, 1.6, 0], fov: 22, aperture: 10 }, to: { position: [1.9, 1.6, 1.5], target: [0.45, 1.5, 0], fov: 22, aperture: 10 } },
            { name: "Low", duration: 7, from: { position: [-3.4, 0.35, 3.0], target: [0, 1.0, 0], fov: 30, aperture: 3 }, to: { position: [-2.0, 0.3, 4.0], target: [0, 1.1, 0], fov: 30, aperture: 3 } },
        ],
        settings: { exposure: 0.0, bloom: 0.04, envIntensity: 1.1, skyBlur: 5, skyIntensity: 0.18, shadowDistance: 14, shadowSoftness: 3.0, ssaoRadius: 0.3, vignette: 0.3, grain: 0.008 },
        info: [() => ["SHAPE", LOGOS[state.logo].name], () => ["MESH", `${state.vertices} v / ${state.triangles} t`]],
    });
    await app.start();
    const R = app.renderer, ctx = R.ctx, gl = ctx.gl, S = R.settings;

    // The light : an HDRI (prefiltered for the reflections), loaded when it's chosen
    const ENVS = [
        { name: "LOFT", path: "photo_studio_loft_hall/photo_studio_loft_hall_4k.hdr", rotation: 1.2 },
        { name: "STUDIO", path: "studio_small_09/studio_small_09_4k.hdr", rotation: 0 },
        { name: "SUNSET", path: "venice_sunset/venice_sunset_2k.hdr", rotation: 2.4 },
        { name: "NIGHT", path: "modern_buildings_night/modern_buildings_night_2k.hdr", rotation: 0.6 },
    ];
    // The skies come apart (install.bat, sh install.sh) : nothing is lit without them
    if (!require("AssetNotice").check({
        name: "Extrude", required: true,
        files: ENVS.map((e) => ["assets/polyhaven/" + e.path, "../photoreal/assets/polyhaven/" + e.path]),
        detail: "Missing: the four HDRI skies of Poly Haven (CC0) that light the scene.",
    })) {
        app.status("Assets not installed");
        return;
    }

    const envs = [];
    async function setEnv(i) {
        if (!envs[i]) {
            app.status(`HDRI ${ENVS[i].name}...`);
            envs[i] = await Environment.load(ctx, `${DIR}/${File.statSync("assets/polyhaven")?.isDir ? "assets" : "../photoreal/assets"}/polyhaven/${ENVS[i].path}`);
        }
        R.env = envs[i];
        S.envRotation = ENVS[i].rotation;
        R.historyValid = false;
        app.events.emit("environment", { name: ENVS[i].name });
    }
    await setEnv(args.num("env", 0) | 0);

    // The stage: a black polished floor that reflects the logo
    const floorMat = new Material({ name: "floor", baseColor: [0.02, 0.021, 0.024, 1], metallic: 0, roughness: 0.18, planar: 1 });
    const floor = R.add(Model.fromPrimitive(ctx, geo.plane(80, 80, 1, 1), floorMat));
    floor.castShadow = false;
    const key = { type: "spot", position: [3, 7, 5], direction: [-3, -7, -5], color: [1, 0.97, 0.92], intensity: 70, range: 30, radius: 0.5, inner: 0.25, outer: 0.6, castShadow: true, softness: 3 };
    const rim = { type: "point", position: [-3.5, 2.6, -3], color: [0.5, 0.75, 1.0], intensity: 30, range: 20, radius: 0.4 };
    R.lights.push(key, rim);

    for (const l of LOGOS) {
        if (l.svg) l.text = await new Promise((resolve) => File.read(`${DIR}/${l.svg}`, { encoding: "utf8" }, (err, t) => resolve(err ? "" : t)));
    }

    // {{{ The mesh

    const materials = MATERIAL_NAMES.map((n) => MATERIALS[n] && MATERIALS[n]());
    const paints = {};
    const paint = (color) => paints[color] || (paints[color] = new Material({
        name: "paint " + color, baseColor: [...linearColor(color), 1], metallic: 0.05, roughness: 0.32, clearcoat: { factor: 1, roughness: 0.03 },
    }));
    const logo = R.add(new Model("logo"));
    /* [{ path, color, prepared, item }] : one mesh per layer */
    let layers = [];

    // The layers of the current shape (path units, y down)
    function logoLayers() {
        const l = LOGOS[state.logo];
        if (l.word) return wordLayers(state.word);
        if (!l.editable) return (l.layers || (l.layers = svgLayers(l.text))).map((x) => ({ path: x.path, color: x.color }));
        const ring = roundHexagon(100, 16).op(roundHexagon(80, 9), "difference");
        const nodes = state.curves ? P.smoothNodes(state.bolt, true) : state.bolt.map((p) => P.node(p[0], p[1]));
        return [{ path: ring.op(P.toPath([{ closed: true, nodes }]), "union"), color: "#38bdf8" }];
    }

    // The 2D part again (the shape changed)
    function reshape() {
        const t0 = now();
        for (const l of layers) disposeGeometry(l.item.geometry);
        logo.items = [];
        layers = logoLayers();
        for (const l of layers) {
            l.prepared = Extrude.prepare(l.path, { scale: SCALE, tolerance: 0.15 });
            l.item = logo.add(null, materialFor(l));
        }
        state.prepareMs = now() - t0;
        rebuild();
    }

    function materialFor(layer) {
        return MATERIAL_NAMES[state.material] == "PAINT" ? paint(layer.color) : materials[state.material];
    }

    function disposeGeometry(g) {
        if (!g) return;
        for (const b of g.buffers) gl.deleteBuffer(b);
        gl.deleteVertexArray(g.vao);
    }

    /*
        The 3D part again (depth, bevel). Layer i is deeper by i x relief : its back
        stays on the plane of the others, its front is in front of the layers before it.
    */
    function rebuild() {
        const t0 = now();
        const k = state.grow < 1 ? 1 - Math.pow(1 - state.grow, 3) : 1;
        const depth = Math.max(0.5, state.depth * k), bevel = state.bevel * Math.min(1, k * 1.5), relief = state.relief * k;
        state.vertices = state.triangles = 0;
        layers.forEach((l, index) => {
            const i = l.flat ? 0 : index;
            const d = depth + i * relief;
            const m = Extrude.mesh(l.prepared, { depth: d * SCALE, bevel: Math.min(bevel, d / 2) * SCALE, bevelSegments: state.segments });
            const T = computeTangents(m.positions, m.normals, m.uvs, m.indices);
            const prim = { mode: 4, attributes: { POSITION: m.positions, NORMAL: m.normals, TEXCOORD_0: m.uvs, TANGENT: T }, indices: m.indices, box: [m.bounds.min, m.bounds.max] };
            disposeGeometry(l.item.geometry);
            l.item.geometry = new Geometry(ctx, prim);
            /* The back at -depth / 2 for all */
            l.item.local = m4.translation(0, 0, ((d - depth) / 2 + i * 0.03) * SCALE);
            state.vertices += m.vertexCount;
            state.triangles += m.triangleCount;
        });
        state.rebuildMs = (state.prepareMs || 0) + now() - t0;
        state.prepareMs = 0;
        if (editor) editor.dirty = true;
    }

    function setLogo(i) {
        state.logo = i;
        state.grow = 0;
        reshape();
        /* meshes : one per layer (or letter), for the sound */
        app.events.emit("logo", { name: LOGOS[i].name, meshes: layers.length });
    }

    function setMaterial(i) {
        state.material = i;
        for (const l of layers) {
            l.item.material = materialFor(l);
            l.item.programs = {};
        }
        R.historyValid = false;
        if (editor) editor.dirty = true;
        app.events.emit("material", { name: MATERIAL_NAMES[i] });
    }

    // }}}
    // {{{ The editor : the shape seen from the front, the nodes of the bolt can be dragged

    const editor = { size: 240, dirty: true, drag: -1, hover: -1 };
    {
        const c = editor.canvas = new Canvas(editor.size, editor.size);
        c.position = "relative";
        const place = () => {
            /* Above the letterbox of the cinematic mode (its caption is on the right), see hud.js */
            c.left = window.innerWidth - editor.size - 20;
            c.top = window.innerHeight - editor.size - Math.round(Math.min(window.innerHeight * 0.075, 66)) - 12;
        };
        place();
        window.addEventListener("resize", place);
        document.canvas.add(c);
        editor.ctx = c.getContext("2d");
        const K = editor.size / 260;
        editor.toPath = (x, y) => [(x - editor.size / 2) / K, (y - editor.size / 2) / K];
        editor.toScreen = (x, y) => [x * K + editor.size / 2, y * K + editor.size / 2];
        const nodeAt = (x, y) => {
            if (!LOGOS[state.logo].editable) return -1;
            for (let i = 0; i < state.bolt.length; i++) {
                const [sx, sy] = editor.toScreen(state.bolt[i][0], state.bolt[i][1]);
                if (Math.abs(sx - x) < 9 && Math.abs(sy - y) < 9) return i;
            }
            return -1;
        };
        c.addEventListener("mousedown", (e) => {
            editor.drag = nodeAt(e.layerX, e.layerY);
            e.stopPropagation && e.stopPropagation();
        });
        c.addEventListener("mousemove", (e) => {
            if (editor.drag >= 0) {
                const [x, y] = editor.toPath(e.layerX, e.layerY);
                state.bolt[editor.drag] = [Math.max(-125, Math.min(125, x)), Math.max(-125, Math.min(125, y))];
                reshape();
            } else {
                const h = nodeAt(e.layerX, e.layerY);
                if (h != editor.hover) { editor.hover = h; editor.dirty = true; }
            }
        });
        c.addEventListener("mouseup", () => { editor.drag = -1; });
        /* The word is typed while the pointer is over the editor */
        c.addEventListener("mousemove", () => { if (!editor.over) { editor.over = true; editor.dirty = true; } });
        c.addEventListener("mouseout", () => { editor.over = false; editor.dirty = true; });
        window._ontextinput = (e) => {
            if (!LOGOS[state.logo].word || !editor.over || !e.val) return;
            state.word = (state.word + e.val).slice(0, 16);
            reshape();
        };
    }

    function drawEditor() {
        if (!editor.dirty) return;
        editor.dirty = false;
        const g = editor.ctx, W = editor.size, K = W / 260;
        g.clearRect(0, 0, W, W);
        g.fillStyle = "rgba(8,10,14,0.78)";
        g.fillRect(0, 0, W, W);
        g.strokeStyle = "rgba(125,211,252,0.35)";
        g.lineWidth = 1;
        g.strokeRect(0.5, 0.5, W - 1, W - 1);
        // Grid
        g.strokeStyle = "rgba(255,255,255,0.05)";
        const grid = new Path2D();
        for (let i = 1; i < 13; i++) {
            grid.moveTo(i * W / 13, 0); grid.lineTo(i * W / 13, W);
            grid.moveTo(0, i * W / 13); grid.lineTo(W, i * W / 13);
        }
        g.stroke(grid);
        // The shape, at the scale of the editor
        /* The bolt at a fixed scale (its nodes are dragged), the others to fit */
        let fit = K;
        if (!LOGOS[state.logo].editable && layers.length) {
            let e = 0;
            for (const l of layers) {
                const b = l.path.getBounds();
                e = Math.max(e, Math.abs(b.left), Math.abs(b.right), Math.abs(b.top), Math.abs(b.bottom));
            }
            fit = (W / 2 - 18) / Math.max(e, 1);
        }
        g.save();
        g.translate(W / 2, W / 2);
        g.scale(fit, fit);
        const paintMode = MATERIAL_NAMES[state.material] == "PAINT";
        g.lineWidth = 1.2 / fit;
        g.strokeStyle = "#7dd3fc";
        for (const l of layers) {
            g.globalAlpha = paintMode ? 0.85 : 0.18;
            g.fillStyle = paintMode ? l.color : "#7dd3fc";
            g.fill(l.path);
            g.globalAlpha = 1;
            g.stroke(l.path);
        }
        g.restore();
        // The nodes of the bolt
        if (LOGOS[state.logo].editable) {
            const nodes = new Path2D(), hot = new Path2D();
            state.bolt.forEach((p, i) => {
                const [x, y] = editor.toScreen(p[0], p[1]);
                (i == editor.hover || i == editor.drag ? hot : nodes).rect(x - 4.5, y - 4.5, 9, 9);
            });
            g.fillStyle = "#0b0d12";
            g.fill(nodes);
            g.fillStyle = "#7dd3fc";
            g.fill(hot);
            g.strokeStyle = "#7dd3fc";
            g.lineWidth = 1.5;
            g.stroke(nodes);
        }
        g.fillStyle = "rgba(226,232,240,0.75)";
        g.font = "11px Consolas";
        g.textBaseline = "top";
        const lg = LOGOS[state.logo];
        g.fillText(lg.editable ? "DRAG THE NODES OF THE BOLT" : lg.word ? "POINT HERE AND TYPE" + (editor.over ? " _" : "") : "SVG : " + lg.svg.split("/").pop(), 10, 9);
        g.fillText(`${state.vertices} vertices  ${state.rebuildMs.toFixed(2)} ms`, 10, W - 20);
    }

    // }}}
    // {{{ Panels

    app.commonPanels();
    const panel = app.hud.panel("extrude", { title: "EXTRUDE // PATH2D", anchor: "tr", x: 20, y: 66, w: 300 });
    const logoRow = panel.choice("SHAPE", LOGOS.map((l) => l.name), state.logo, (i) => setLogo(i));
    const matRow = panel.choice("MATERIAL", MATERIAL_NAMES, state.material, (i) => setMaterial(i));
    panel.slider("DEPTH", { min: 2, max: 120, step: 1, value: state.depth, format: (v) => (v * SCALE * 100).toFixed(0) + " cm", onChange: (v) => { state.depth = v; rebuild(); } });
    panel.slider("BEVEL", { min: 0, max: 14, step: 0.25, value: state.bevel, format: (v) => (v * SCALE * 1000).toFixed(0) + " mm", onChange: (v) => { state.bevel = v; rebuild(); } });
    panel.slider("RELIEF (SVG LAYERS)", { min: 0, max: 30, step: 0.5, value: state.relief, format: (v) => (v * SCALE * 100).toFixed(1) + " cm", onChange: (v) => { state.relief = v; rebuild(); } });
    panel.slider("BEVEL SEGMENTS", { min: 1, max: 10, step: 1, value: state.segments, format: (v) => v.toFixed(0), onChange: (v) => { state.segments = v; rebuild(); } });
    panel.toggle("CURVED BOLT", state.curves, (v) => { state.curves = v; reshape(); });
    panel.slider("TURNTABLE", { min: 0, max: 1.5, step: 0.01, value: state.spin, format: (v) => v.toFixed(2) + " rad/s", onChange: (v) => (state.spin = v) });
    panel.stat("REBUILD", () => state.rebuildMs.toFixed(2) + " ms");
    const light = app.hud.panel("light", { title: "LIGHT", anchor: "tr", x: 20, y: 446, w: 300 });
    light.choice("HDRI", ENVS.map((e) => e.name), args.num("env", 0) | 0, (i) => setEnv(i));
    light.slider("HDRI ROTATION", { min: -3.14, max: 3.14, step: 0.01, value: S.envRotation, format: (v) => (v * 180 / Math.PI).toFixed(0) + " deg", onChange: (v) => (S.envRotation = v) });

    app.onKey = (k) => {
        if (LOGOS[state.logo].word && editor.over) {
            /* Typing : the shortcuts of the letters are undone, backspace erases */
            if (k === 67) app.setCinematic(!app.cinematic);
            if (k === 72) app.hud.toggle();
            if (k === 8 && state.word.length) { state.word = state.word.slice(0, -1); reshape(); }
            return;
        }
        if (k >= 49 && k <= 52) { setLogo(k - 49); logoRow.set(k - 49); }
        if (k === 77) { const i = (state.material + 1) % materials.length; setMaterial(i); matRow.set(i); }  // M
    };

    // }}}

    setLogo(args.num("logo", 0) | 0);
    logoRow.set(state.logo);
    setMaterial(args.num("material", 0) | 0);
    matRow.set(state.material);

    app.run((dt, t) => {
        if (state.grow < 1) {
            state.grow = Math.min(1, state.grow + dt / 1.4);
            rebuild();
        }
        state.angle += dt * state.spin;
        logo.matrix = m4.multiply(m4.translation(0, 1.3, 0), m4.multiply(m4.rotationY(Math.sin(state.angle) * 0.6), m4.identity()));
        drawEditor();
    });

    if (args.flag("selftest")) selfTest();

    // {{{ Self test

    function selfTest() {
        const at = (ms, fn) => setTimeout(fn, ms);
        const mat = (name) => { const i = MATERIAL_NAMES.indexOf(name); setMaterial(i); matRow.set(i); };
        const c = editor.canvas;
        const scr = (i) => {
            const [x, y] = editor.toScreen(state.bolt[i][0], state.bolt[i][1]);
            return [c.left + x, c.top + y];
        };
        at(1800, () => log("grown :", state.vertices, "vertices,", state.triangles, "triangles, rebuild", state.rebuildMs.toFixed(2), "ms"));
        at(2000, () => {
            const before = state.bolt[1].slice();
            const [x, y] = scr(1);
            window.simulateMouse("move", x, y);
            window.simulateMouse("down", x, y, 1);
            for (let i = 1; i <= 10; i++) window.simulateMouse("move", x - i * 6, y + i * 3);
            window.simulateMouse("up", x - 60, y + 30, 1);
            at(400, () => log("drag : node 1", before.join(","), "->", state.bolt[1].map((v) => v.toFixed(0)).join(","), ", rebuild", state.rebuildMs.toFixed(2), "ms,", state.vertices, "vertices"));
        });
        at(3000, () => { mat("GLASS"); log("material GLASS"); });
        at(5000, () => { setLogo(1); logoRow.set(1); mat("GOLD"); });
        at(6600, () => log("logo ROCKET :", state.vertices, "vertices, rebuild", state.rebuildMs.toFixed(2), "ms"));
        at(7000, () => { mat("PAINT"); setLogo(2); logoRow.set(2); });
        at(8000, () => { setLogo(3); logoRow.set(3); mat("CHROME"); });
        at(9300, () => {
            log("word", JSON.stringify(state.word), ":", layers.length, "letters,", state.vertices, "vertices, rebuild", state.rebuildMs.toFixed(2), "ms");
            mat("PAINT");
            /* Typing, as the window gives the text */
            editor.over = true;
            for (const ch of " 3D") window._ontextinput({ val: ch });
            log("typed :", JSON.stringify(state.word), layers.length, "letters, rebuild", state.rebuildMs.toFixed(2), "ms");
        });
        at(10800, () => {
            // The cost of a rebuild, alone
            const t0 = now();
            for (let i = 0; i < 20; i++) rebuild();
            log("20 rebuilds :", ((now() - t0) / 20).toFixed(2), "ms each,", state.vertices, "vertices");
            log("frames", JSON.stringify(document.getFrameStats()));
            log("selftest done");
        });
    }

    // }}}
}
