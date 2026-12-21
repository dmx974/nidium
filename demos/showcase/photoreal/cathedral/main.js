/*
 * PHOTOREAL // Cathedral: a gothic nave at sunset. The sun goes through the rose window of the west facade and
 * throws its colors on the floor and in the haze of incense (the rose is the cookie of the sun: a projector for the
 * lighting and the volumetric pass), a polished marble floor reflects the nave (planar reflection), and 250 candles
 * light it from below: small point lights binned in clusters (froxels of the view), each pixel loops on the few
 * lights of its cluster only.
 *
 * The architecture is procedural (gothic.js): clustered piers, pointed arcades, triforium, clerestory, rib vaults,
 * the rose and its tracery; the stained glass is painted in JS (glass.js). Poly Haven (CC0): the HDRI, the stone,
 * marble and wood textures, the candleholders, the chandeliers, the statues and the door. See ASSETS.md.
 *
 * Mouse: drag the camera, wheel to zoom. Keys: C cinematic/orbit, space next shot, T time-lapse, K the clusters
 * (heat map), H hides the overlay.
 * Events (globalThis.Photoreal): cut, control, sun ({ elevation }), candles ({ level }), haze ({ density }),
 * timelapse ({ on }), bell ({}) at the start of the crane shot.
 */

import { App, args, assetsInstalled } from "../lib/app.js";
import { loadGLTF } from "../lib/gltf.js";
import { loadImage } from "../lib/gltf.js";
import { Environment } from "../lib/ibl.js";
import { Model, Material } from "../lib/renderer.js";
import * as geo from "../lib/geometry.js";
import { m4, v3 } from "../lib/math.js";
import { Kit } from "../lib/kit.js";
import * as G from "./gothic.js";
import { ROSE, roseImage, lancetImage } from "./glass.js";

const DIR = import.meta.dirname.replace(/\\/g, "/").replace(/\/$/, "");
const PH = (File.statSync("assets/polyhaven")?.isDir ? DIR + "/assets" : DIR + "/../assets") + "/polyhaven";

// The plan (meters): the nave along -z, the west facade at z = 0, the east wall at z = -LENGTH
const BAY = 7, BAYS = 8, LENGTH = BAY * BAYS;
const NAVE = 5.5, WALL = 1.0, PIER = 6, AISLE = 12, OUTER = 1.2;
const ARCADE = { hw: 2.5, spring: 9, p: 0.8 };
const TRIFORIUM = { hw: 0.6, sill: 16, spring: 17.6, offsets: [-2.55, -0.85, 0.85, 2.55] };
const CLERESTORY = { hw: 0.95, sill: 20, spring: 24.2, offsets: [-1.4, 1.4] };
const VAULT = { spring: 26.5, rise: 6.5, p: 0.6 }, AISLE_VAULT = { spring: 12.5, rise: 3, p: 0.8 };
const TOP = 34;
const ROSE_C = { y: 20.8, r: 4.6, depth: 0.5 };
const ALTAR_Z = -51.5;

window.addEventListener("ready", () => {
    main().catch((e) => console.log(`[cathedral] ${e.message}\n${e.stack}`));
});

// What install.bat and sh install.sh download (the entries of this showcase in tools/fetch-assets.js)
const ASSET_DIRS = [
    "polyhaven/belfast_sunset_puresky", "polyhaven/large_sandstone_blocks", "polyhaven/marble_01",
    "polyhaven/dark_wooden_planks", "polyhaven/brass_candleholders", "polyhaven/Chandelier_03",
    "polyhaven/gothic_statue", "polyhaven/large_castle_door",
];

async function main() {
    if (!assetsInstalled("Cathedral", ASSET_DIRS)) return;

    const shot = (name, duration, p0, p1, t0, t1, fov, aperture) => ({ name, duration, from: { position: p0, target: t0, fov, aperture }, to: { position: p1, target: t1 || t0, fov, aperture } });
    const shots = [
        shot("Crane down the nave", 14, [0.8, 24, -3], [0.6, 2.2, -27], [0, 14, -56], [0, 4, -56], 52, 0.3),
        shot("Rose", 10, [-4.0, 1.6, -12], [-3.0, 1.9, -17], [1, 17, 0], [1, 18.5, 0], 50, 0.3),
        shot("Votives", 8, [-9.3, 1.45, -1.6], [-9.6, 1.3, -5.2], [-11.4, 1.0, -3.0], [-11.4, 1.0, -3.9], 34, 3),
        shot("Light on the floor", 9, [0.4, 0.45, -14], [-0.3, 0.4, -24], [-1, 0.6, -40], [-1, 0.8, -44], 40, 0.6),
        shot("Side aisle", 10, [9.3, 1.7, -2.5], [9.0, 1.8, -36], [7.5, 5, -56], [8, 4, -56], 55, 0.5),
        shot("Vault", 10, [0, 1.7, -17], [0, 1.7, -27], [0.3, 30, -30], [-0.3, 30, -40], 72, 0),
    ];
    const app = new App({
        name: "cathedral", title: "PHOTOREAL // CATHEDRAL", subtitle: "rose window cookie / incense haze / 250 clustered candles", accent: "#c9a2ff",
        orbit: { target: [0, 6, -24], distance: 16, yaw: 0.35, pitch: 0.12, min: 2, max: 30, fov: 55, minPitch: -0.3, maxPitch: 1.3 },
        shots,
        settings: {
            exposure: 1.2, bloom: 0.06, envIntensity: 0.12, skyIntensity: 1, sun: true, sunAngle: 0.01,
            shadowDistance: 90, shadowSize: 2048, shadowSoftness: 1.2, shadowBias: 0.0003,
            volumetric: 0.035, volumetricAnisotropy: 0.7, volumetricAmbient: 0.01, volumetricDistance: 70, volumetricNoise: [0.03, 0.01, 0.25, 0.7],
            fog: 0, fogHeight: 0, fogFalloff: 0.035, ssaoRadius: 1.0, ssaoIntensity: 1.2, vignette: 0.35, contrast: 1.05, saturation: 1.05, grain: 0.012,
            planeHeight: 0, clustered: true, clusterFar: 90, sharpen: 0.25, gpuTiming: args.flag("gpu-timing") || args.num("lights", 0) > 0,
        },
    });
    await app.start();
    const R = app.renderer, ctx = R.ctx, S = R.settings;

    app.status("HDRI...");
    R.env = await Environment.load(ctx, `${PH}/belfast_sunset_puresky/belfast_sunset_puresky_4k.hdr`);
    const envSun = R.env.sun.direction;
    console.log(`[cathedral] sun of the HDRI: ${envSun.map((v) => v.toFixed(2))}, color ${R.env.sun.color.map((v) => v.toFixed(2))}`);
    let sunElevation = args.num("sun", 0.5), sunPower = 1;
    const sunAzimuth = 0.05;  // from the west (+z), a little to the south (+x)
    function setSun() {
        const d = [Math.sin(sunAzimuth) * Math.cos(sunElevation), Math.sin(sunElevation), Math.cos(sunAzimuth) * Math.cos(sunElevation)];
        S.sunDirection = d;
        S.envRotation = Math.atan2(envSun[0], envSun[2]) - sunAzimuth;
        // Lower, redder and weaker
        const k = Math.min(1, Math.max(0, (sunElevation - 0.08) / 0.3));
        S.sunColor = [9 * sunPower, (4.3 + 2.9 * k) * sunPower, (1.6 + 2.5 * k) * sunPower];
    }
    setSun();

    // ------------------------------------------------------------------------------------------- materials
    app.status("textures...");
    const tex = async (n, kind, srgb) => ctx.texture({ image: await loadImage(`${PH}/${n}/${n}_${kind}_2k.jpg`), srgb });
    const maps = async (n) => { const [d, nm, a] = await Promise.all([tex(n, "diff", true), tex(n, "nor_gl", false), tex(n, "arm", false)]); return { d, n: nm, a }; };
    const [sand, marble, wood] = await Promise.all([maps("large_sandstone_blocks"), maps("marble_01"), maps("dark_wooden_planks")]);
    const stone = new Material({ name: "stone", baseColor: [3.5, 3.75, 4.3, 1], baseMap: sand.d, normalMap: sand.n, mrMap: sand.a, occlusionMap: sand.a, triplanar: 0.17, roughness: 0.9 });
    const carved = new Material({ name: "carved", baseColor: [3.7, 3.9, 4.5, 1], baseMap: sand.d, normalMap: sand.n, mrMap: sand.a, triplanar: 1.1, roughness: 0.85, normalScale: 0.5 });
    const vaultMat = new Material({ name: "vault", baseColor: [4.2, 4.4, 5.0, 1], baseMap: sand.d, normalMap: sand.n, mrMap: sand.a, triplanar: 0.22, roughness: 0.95, normalScale: 0.7 });
    const floorW = new Material({ name: "marble-white", baseColor: [1.6, 1.9, 3.1, 1], baseMap: marble.d, normalMap: marble.n, mrMap: marble.a, roughness: 0.35, planar: 0.8, normalScale: 0.3 });
    const floorB = new Material({ name: "marble-black", baseColor: [0.12, 0.15, 0.26, 1], baseMap: marble.d, normalMap: marble.n, mrMap: marble.a, roughness: 0.3, planar: 0.85, normalScale: 0.3 });
    const dais = new Material({ name: "dais", baseColor: [1.5, 1.8, 2.9, 1], baseMap: marble.d, normalMap: marble.n, mrMap: marble.a, triplanar: 0.5, roughness: 0.4 });
    const woodMat = new Material({ name: "pew", baseColor: [0.55, 0.45, 0.38, 1], baseMap: wood.d, normalMap: wood.n, mrMap: wood.a, triplanar: 1.2, roughness: 0.6, clearcoat: { factor: 0.4, roughness: 0.3 } });
    const iron = new Material({ name: "iron", baseColor: [0.04, 0.04, 0.04, 1], metallic: 0.8, roughness: 0.5 });
    const gold = new Material({ name: "gold", baseColor: [1.0, 0.76, 0.36, 1], metallic: 1, roughness: 0.28 });
    const wax = new Material({ name: "wax", baseColor: [0.93, 0.88, 0.78, 1], roughness: 0.45, sheen: { color: [1, 0.8, 0.6], roughness: 0.4 } });
    const flame = new Material({ name: "flame", baseColor: [0, 0, 0, 1], emissive: [7, 3.2, 1.0], unlit: true, castShadow: false });
    const votiveGlass = new Material({ name: "votive", baseColor: [0.3, 0.015, 0.02, 1], emissive: [0.55, 0.04, 0.02], roughness: 0.05, castShadow: false });
    const dark = new Material({ name: "passage", baseColor: [0.05, 0.05, 0.05, 1], roughness: 1 });

    // The stained glass: unlit, the sky behind it. The rose is also the cookie of the sun
    app.status("stained glass...");
    const roseTex = ctx.texture({ width: 1024, height: 1024, data: roseImage(1024), internalFormat: 0x8C43, mipmaps: true });
    const lancetTex = [0, 1].map((k) => ctx.texture({ width: 256, height: 1024, data: lancetImage(256, 1024, k), internalFormat: 0x8C43, mipmaps: true }));
    const roseMat = new Material({ name: "rose", baseColor: [0, 0, 0, 1], emissive: [6, 6, 6], emissiveMap: roseTex, unlit: true, castShadow: false });
    const lancetMat = lancetTex.map((t, k) => new Material({ name: "lancet" + k, baseColor: [0, 0, 0, 1], emissive: [0.6, 0.62, 0.68], emissiveMap: t, unlit: true, castShadow: false }));
    S.sunCookie = { texture: roseTex, origin: [-ROSE_C.r, ROSE_C.y + ROSE_C.r, ROSE_C.depth], u: [2 * ROSE_C.r, 0, 0], v: [0, -2 * ROSE_C.r, 0] };

    // ------------------------------------------------------------------------------------------- architecture
    app.status("architecture...");
    const parts = new Map();
    const part = (name, mat) => { if (!parts.has(name)) parts.set(name, { b: new G.Builder(), mat }); return parts.get(name).b; };
    const bayOf = (z) => Math.max(0, Math.min(BAYS - 1, Math.floor(-z / BAY)));
    const box = (b, x0, y0, z0, x1, y1, z1) => {
        const P = (x, y, z) => [x, y, z];
        b.quad(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), [0, 0, 1], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
        b.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), [0, 0, -1], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
        b.quad(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), [-1, 0, 0], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
        b.quad(P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0), [1, 0, 0], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
        b.quad(P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1), [0, 1, 0], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
        b.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), [0, -1, 0], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
    };
    const circle = (r, n = 20) => { const p = []; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; p.push([Math.cos(a) * r, Math.sin(a) * r]); } return p; };
    const bar = (w, d, c = 0.04) => [[w - c, -d], [w, -d + c], [w, d - c], [w - c, d], [-w + c, d], [-w, d - c], [-w, -d + c], [-w + c, -d]];
    const RIB = [[-0.13, 0.08], [0.13, 0.08], [0.13, -0.12], [0.09, -0.22], [0.05, -0.3], [0, -0.33], [-0.05, -0.3], [-0.09, -0.22], [-0.13, -0.12]];
    const CORNICE = [[-0.05, -0.14], [0.05, -0.14], [0.09, -0.08], [0.16, -0.02], [0.2, 0.06], [0.14, 0.13], [-0.05, 0.13]];

    // The side walls of the nave and of the aisles, bay by bay
    for (const sx of [-1, 1]) {
        const fNave = G.frame([sx * NAVE, 0, 0], [0, 0, -1], [-sx, 0, 0]);
        const fAisle = G.frame([sx * AISLE, 0, 0], [0, 0, -1], [-sx, 0, 0]);
        for (let k = 0; k < BAYS; k++) {
            const sc = k * BAY + BAY / 2;
            const arcade = G.lancet(sc, ARCADE.hw, 0, ARCADE.spring, ARCADE.p);
            const tri = TRIFORIUM.offsets.map((o) => G.lancet(sc + o, TRIFORIUM.hw, TRIFORIUM.sill, TRIFORIUM.spring, 1));
            const cle = CLERESTORY.offsets.map((o) => G.lancet(sc + o, CLERESTORY.hw, CLERESTORY.sill, CLERESTORY.spring, 1));
            const wb = part(`wall${k}${sx}`, stone);
            G.wallPanel(wb, fNave, { s0: k * BAY, s1: (k + 1) * BAY, y0: 0, top: TOP, thickness: WALL, holes: [arcade, ...tri, ...cle] });
            const mb = part(`mold${k}${sx}`, carved);
            for (const d of [0, -WALL]) G.sweep(mb, circle(0.15, 14), G.openingPath(fNave, arcade, d, 48), { up: fNave.n });
            G.sweep(mb, circle(0.2, 14), G.openingPath(fNave, arcade, -WALL / 2, 48), { up: fNave.n });
            for (const h of tri) G.sweep(mb, circle(0.07, 10), G.openingPath(fNave, h, 0, 20), { up: fNave.n });
            for (const h of cle) {
                G.sweep(mb, circle(0.1, 12), G.openingPath(fNave, h, 0, 24), { up: fNave.n });
                G.openingGlass(part(`glass${k % 2}`, lancetMat[k % 2]), fNave, h, -WALL / 2, [h.s0, h.sill, h.s1, h.apex]);
            }
            // The aisle: its outer wall with a window, the wall of the passage behind the triforium
            const win = G.lancet(sc, 1.3, 4.5, 9.5, 1);
            G.wallPanel(part(`aisle${k}${sx}`, stone), fAisle, { s0: k * BAY, s1: (k + 1) * BAY, y0: 0, top: 17, thickness: OUTER, holes: [win] });
            G.sweep(mb, circle(0.12, 12), G.openingPath(fAisle, win, 0, 32), { up: fAisle.n });
            G.openingGlass(part(`glass${(k + 1) % 2}`, lancetMat[(k + 1) % 2]), fAisle, win, -OUTER / 2, [win.s0, win.sill, win.s1, win.apex]);
            const px = sx * (NAVE + WALL + 0.6);
            box(part(`passage`, dark), Math.min(px, px + sx * 0.8), 15.6, -(k + 1) * BAY, Math.max(px, px + sx * 0.8), 19.2, -k * BAY);
        }
        // String courses under the triforium and the clerestory
        const path = sx < 0 ? [[sx * NAVE, 0, 0], [sx * NAVE, 0, -LENGTH]] : [[sx * NAVE, 0, -LENGTH], [sx * NAVE, 0, 0]];
        for (const y of [15.75, 19.7]) G.sweep(part(`course${sx}`, carved), CORNICE, path.map((p) => [p[0], y, p[2]]), { up: [0, 1, 0] });
    }

    // The piers, the vaulting shafts and the responds of the aisles
    const lobed = (a) => G.lobedRadius(a, 0.8, [0, 1, 2, 3].map((i) => ({ angle: i * Math.PI / 2, d: 0.82, r: 0.26 })).concat([0, 1, 2, 3].map((i) => ({ angle: (i + 0.5) * Math.PI / 2, d: 0.9, r: 0.15 }))));
    const oct = G.octagon(1.42);
    for (const sx of [-1, 1]) for (let k = 0; k <= BAYS; k++) {
        const z = -k * BAY, o = { cx: sx * PIER, cz: z, segments: 128 };
        const b = part(`pier${Math.min(k, BAYS - 1)}${sx}`, stone);
        G.lathe(b, [[0, 1, 0], [0.55, 1, 0]], oct, o);
        G.latheCap(b, 0.55, oct, o);
        G.lathe(b, [[0.55, 1, 0.2], [0.62, 1, 0.23], [0.7, 1, 0.19], [0.76, 1, 0.08], [0.84, 1, 0.13], [0.92, 1, 0.04], [1.0, 1, 0]], lobed, o);
        G.lathe(b, [[1.0, 1, 0], [8.1, 1, 0]], lobed, o);
        G.lathe(b, [[8.1, 1, 0], [8.14, 1, 0.06], [8.22, 1, 0.03], [8.32, 1, 0.04], [8.55, 1, 0.12], [8.75, 1, 0.24], [8.85, 1, 0.32]], lobed, o);
        G.latheCap(b, 8.85, (a) => lobed(a) + 0.32, o, -1);
        G.lathe(b, [[8.85, 1, 0], [9.0, 1, 0]], oct, o);
        G.latheCap(b, 9.0, oct, o);
        // The shaft up to the vault, against the nave wall
        const so = { cx: sx * (NAVE - 0.12), cz: z, segments: 48 }, r = () => 0.17;
        G.lathe(b, [[9.0, 1, 0], [25.9, 1, 0], [25.95, 1, 0.04], [26.05, 1, 0.02], [26.3, 1, 0.14], [26.4, 1, 0.2]], r, so);
        G.lathe(b, [[26.4, 1, 0.25], [26.5, 1, 0.25]], r, so);
        G.latheCap(b, 26.5, () => 0.42, so);
        // The respond on the outer wall of the aisle
        const ro = { cx: sx * AISLE, cz: z, segments: 64 };
        G.lathe(b, [[0, 1, 0.12], [0.5, 1, 0.12], [0.5, 1, 0], [11.9, 1, 0], [12.2, 1, 0.12], [12.5, 1, 0.18]], () => 0.3, ro);
    }

    // The vaults: the nave and the aisles, their ribs and bosses
    const ribs = (b, x0, x1, z0, z1, V, scale) => {
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2, n = 64;
        const prof = RIB.map(([a, c]) => [a * scale, c * scale]);
        const y = (t) => V.spring + V.rise * G.pointed(t, V.p);
        for (const dz of [1, -1]) {
            const path = [];
            for (let i = 0; i <= n; i++) { const t = i / n * 2 - 1; path.push([cx + t * hx, y(t), cz + dz * t * hz]); }
            G.sweep(b, prof, path, { up: [0, 1, 0] });
        }
        // The transverse arch (at z0), the wall ribs, the ridges
        const tr = [];
        for (let i = 0; i <= n; i++) { const t = i / n * 2 - 1; tr.push([cx + t * hx, y(t), z0]); }
        G.sweep(b, prof.map(([a, c]) => [a * 1.3, c * 1.3]), tr, { up: [0, 1, 0] });
        for (const x of [x0, x1]) {
            const wr = [];
            for (let i = 0; i <= n; i++) { const t = i / n * 2 - 1; wr.push([x, y(t), cz + t * hz]); }
            G.sweep(b, prof.map(([a, c]) => [a * 0.7, c * 0.7]), wr, { up: [0, 1, 0] });
        }
        const top = V.spring + V.rise;
        G.sweep(b, prof.map(([a, c]) => [a * 0.6, c * 0.6]), [[cx, top, z0], [cx, top, z1]], { up: [0, 1, 0] });
        G.sweep(b, prof.map(([a, c]) => [a * 0.6, c * 0.6]), [[x0, top, cz], [x1, top, cz]], { up: [0, 1, 0] });
        return [cx, top - 0.25 * scale, cz];
    };
    const bosses = [];
    for (let k = 0; k < BAYS; k++) {
        const z0 = -k * BAY, z1 = -(k + 1) * BAY;
        G.groinVault(part(`vault${k}`, vaultMat), -NAVE, NAVE, z1, z0, VAULT.spring, VAULT.rise, { pointed: VAULT.p, across: 64, depth: 40 });
        bosses.push({ p: ribs(part(`ribs${k}`, carved), -NAVE, NAVE, z0, z1, VAULT, 1.3), s: 0.45 });
        for (const sx of [-1, 1]) {
            const xa = sx * (NAVE + WALL), xb = sx * AISLE;
            G.groinVault(part(`avault${k}${sx}`, vaultMat), Math.min(xa, xb), Math.max(xa, xb), z1, z0, AISLE_VAULT.spring, AISLE_VAULT.rise, { pointed: AISLE_VAULT.p, across: 40, depth: 28 });
            bosses.push({ p: ribs(part(`aribs${k}${sx}`, carved), Math.min(xa, xb), Math.max(xa, xb), z0, z1, AISLE_VAULT, 0.9), s: 0.3 });
        }
    }
    // The last transverse arch (at the east wall)
    {
        const tr = [];
        for (let i = 0; i <= 64; i++) { const t = i / 32 - 1; tr.push([t * NAVE, VAULT.spring + VAULT.rise * G.pointed(t, VAULT.p), -LENGTH]); }
        G.sweep(part("ribs7", carved), RIB.map(([a, c]) => [a * 1.7, c * 1.7]), tr, { up: [0, 1, 0] });
    }

    // The west facade: the rose, its tracery, the door
    {
        const f = G.frame([0, 0, 0], [1, 0, 0], [0, 0, -1]);
        const rose = G.circle(0, ROSE_C.y, ROSE_C.r);
        const door = { s0: -1.85, s1: 1.85, bottom: () => 0, top: () => 5.4 };
        G.wallPanel(part("west", stone), f, { s0: -AISLE - OUTER, s1: AISLE + OUTER, y0: 0, top: (s) => (Math.abs(s) < NAVE + WALL ? TOP : 17.5), thickness: 1.5, holes: [door, rose], step: 0.1 });
        const t = part("tracery", carved), d = -ROSE_C.depth, r = ROSE_C.r, cy = ROSE_C.y;
        const prof = bar(0.12, 0.22);
        for (const rr of [ROSE.hub, ROSE.petals]) G.sweep(t, prof, G.arcPath(f, 0, cy, rr * r, 0, Math.PI * 2, 160, d), { up: f.n });
        G.sweep(t, bar(0.2, 0.4), G.arcPath(f, 0, cy, r - 0.05, 0, Math.PI * 2, 192, d), { up: f.n });
        for (let i = 0; i < ROSE.spokes; i++) {
            const a = i / ROSE.spokes * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
            G.sweep(t, prof, [G.framePoint(f, c * ROSE.hub * r, cy + s * ROSE.hub * r, d), G.framePoint(f, c * ROSE.petals * r, cy + s * ROSE.petals * r, d)], { up: f.n });
            G.sweep(t, prof, [G.framePoint(f, c * ROSE.petals * r, cy + s * ROSE.petals * r, d), G.framePoint(f, c * r, cy + s * r, d)], { up: f.n });
            const ao = (i + 0.5) / ROSE.spokes * Math.PI * 2;
            G.sweep(t, bar(0.09, 0.2), G.arcPath(f, Math.cos(ao) * ROSE.oculus.r * r, cy + Math.sin(ao) * ROSE.oculus.r * r, ROSE.oculus.size * r, 0, Math.PI * 2, 48, d), { up: f.n });
        }
        // Moldings around the rose (two rings) and a blind arch over the door
        for (const [rr, dd, w] of [[r + 0.15, 0, 0.18], [r + 0.5, 0, 0.12]]) G.sweep(t, circle(w, 14), G.arcPath(f, 0, cy, rr, 0, Math.PI * 2, 192, dd), { up: f.n });
        const arch = G.lancet(0, 2.3, 0, 5.6, 1);
        for (const [dd, w] of [[0, 0.16], [0, 0.1]]) G.sweep(t, circle(w, 12), G.openingPath(f, arch, dd, 40), { up: f.n });
        G.openingGlass(part("roseglass", roseMat), f, rose, d, [-r, cy - r, r, cy + r]);
    }
    // The east wall: three lancets over the altar
    {
        const f = G.frame([0, 0, -LENGTH], [1, 0, 0], [0, 0, 1]);
        const ls = [G.lancet(0, 1.4, 9, 22, 1), G.lancet(-3.5, 1.15, 10, 19, 1), G.lancet(3.5, 1.15, 10, 19, 1)];
        G.wallPanel(part("east", stone), f, { s0: -AISLE - OUTER, s1: AISLE + OUTER, y0: 0, top: (s) => (Math.abs(s) < NAVE + WALL ? TOP : 17.5), thickness: 1.5, holes: ls, step: 0.1 });
        const t = part("easttracery", carved);
        ls.forEach((h, i) => {
            G.sweep(t, circle(0.14, 12), G.openingPath(f, h, 0, 40), { up: f.n });
            G.openingGlass(part("eastglass", lancetMat[i % 2]), f, h, -0.75, [h.s0, h.sill, h.s1, h.apex]);
        });
    }

    // The floor: a checker of white and black marble, polished (planar reflection), and the dais of the altar
    {
        const W = part("floorW", floorW), B = part("floorB", floorB), T = 1.0;
        for (let i = -AISLE; i < AISLE; i += T) for (let j = 0; j < LENGTH; j += T) {
            const b = ((i + AISLE) / T + j / T) % 2 ? B : W;
            const x0 = i, x1 = i + T, z0 = -j - T, z1 = -j;
            b.quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1], [0, 1, 0], [[x0 * 0.5, z0 * 0.5], [x1 * 0.5, z0 * 0.5], [x1 * 0.5, z1 * 0.5], [x0 * 0.5, z1 * 0.5]]);
        }
        const d = part("dais", dais);
        for (let s = 0; s < 3; s++) box(d, -NAVE, s * 0.18, -LENGTH, NAVE, (s + 1) * 0.18, -45 - s);
        box(d, -1.7, 0.54, ALTAR_Z - 0.6, 1.7, 1.48, ALTAR_Z + 0.6);
        box(d, -1.85, 1.48, ALTAR_Z - 0.7, 1.85, 1.56, ALTAR_Z + 0.7);
        box(d, -1.6, 1.56, ALTAR_Z - 0.68, 1.6, 1.74, ALTAR_Z - 0.4);  // the gradine
    }
    // Corbels for the statues
    for (const sx of [-1, 1]) for (let k = 1; k < BAYS; k++) {
        const b = part(`pier${k}${sx}`, stone), x = sx * (PIER - 1.08), z = -k * BAY;
        G.lathe(b, [[3.6, 0, 0], [3.6, 1, 0.05], [3.9, 1, 0.22], [4.15, 1, 0.42], [4.2, 1, 0.42]], () => 1, { cx: x, cz: z, segments: 48 });
        G.latheCap(b, 4.2, () => 0.42, { cx: x, cz: z, segments: 48 });
    }
    // The bosses: gilded
    {
        const b = part("bosses", gold);
        for (const { p, s } of bosses) G.lathe(b, [[p[1] + s * 0.4, 0.001, 0], [p[1] + s * 0.25, 0.75, 0], [p[1], 1, 0], [p[1] - s * 0.25, 0.75, 0], [p[1] - s * 0.5, 0.2, 0], [p[1] - s * 0.55, 0.001, 0]], () => s, { cx: p[0], cz: p[2], segments: 32 });
    }

    let triangles = 0;
    for (const [name, { b, mat }] of parts) {
        if (!b.idx.length) continue;
        triangles += b.triangles;
        const m = R.add(Model.fromPrimitive(ctx, b.mesh(), mat));
        m.name = name;
        if (mat.unlit || mat === dark) m.castShadow = mat === dark;
    }
    console.log(`[cathedral] architecture: ${(triangles / 1e6).toFixed(2)} M triangles in ${parts.size} meshes`);

    // ------------------------------------------------------------------------------------------- furniture
    app.status("furniture...");
    const [holdersG, chandelierG, statueG, doorG] = await Promise.all(["brass_candleholders/brass_candleholders_2k", "Chandelier_03/Chandelier_03_2k", "gothic_statue/gothic_statue_2k", "large_castle_door/large_castle_door_2k"].map((n) => loadGLTF(`${PH}/${n}.gltf`)));
    const put = (src, x, y, z, a = 0, s = 1) => {
        const m = R.add(src.clone());
        m.matrix = m4.multiply(m4.translation(x, y, z), m4.multiply(m4.rotationY(a), m4.scaling(s, s, s)));
        return m;
    };
    const statue = Model.fromGLTF(ctx, statueG), door = Model.fromGLTF(ctx, doorG), chandelier = Model.fromGLTF(ctx, chandelierG);
    for (const sx of [-1, 1]) for (let k = 1; k < BAYS; k++) put(statue, sx * (PIER - 1.08), 4.2, -k * BAY, -sx * Math.PI / 2 + (k % 2 ? 0.25 : -0.25) * sx, 1.15);
    put(door, 0, 0, 0.6, Math.PI, 1.8);

    // Instanced: pews, candles, the stands and racks
    const kit = new Kit(ctx, null);
    kit.define("seat", geo.cube(3.1, 0.05, 0.42, 1), woodMat).define("back", geo.cube(3.1, 0.5, 0.04, 1), woodMat).define("end", geo.cube(0.07, 0.95, 0.62, 1), woodMat)
        .define("kneeler", geo.cube(3.0, 0.06, 0.14, 1), woodMat)
        .define("candle", geo.cylinder(1, 1, 16, true), wax).define("flame", geo.sphere(1, 8), flame).define("cup", geo.cylinder(1, 1, 16, true), votiveGlass)
        .define("iron", geo.cube(1, 1, 1, 1), iron).define("rod", geo.cylinder(1, 1, 8, false), iron).define("pan", geo.cylinder(1, 1, 24, true), gold);
    const T = (x, y, z, sx = 1, sy = 1, sz = 1) => m4.multiply(m4.translation(x, y, z), m4.scaling(sx, sy, sz));
    for (const sx of [-1, 1]) for (let r = 0; r < 18; r++) {
        const x = sx * 2.5, z = -8 - r * 1.0;
        kit.place("seat", T(x, 0.45, z));
        kit.place("back", m4.multiply(T(x, 0.75, z + 0.22), m4.rotationX(-0.12)));
        kit.place("kneeler", T(x, 0.12, z - 0.42));
        for (const e of [-1.58, 1.58]) kit.place("end", T(x + e, 0.475, z));
    }
    // The candles: each one a light of the clusters
    const candles = [];
    const candle = (x, y, z, r, h, level = 1) => {
        kit.place("candle", T(x, y, z, r, h, r));
        kit.place("flame", T(x, y + h + 0.022, z, 0.008 + r * 0.05, 0.022, 0.008 + r * 0.05));
        candles.push({ position: [x, y + h + 0.035, z], color: [1.0, 0.55, 0.22], intensity: 0, base: 0.22 * level, range: 1.4 + 1.2 * level, radius: 0.015, seed: candles.length * 1.7 });
    };
    // Votive racks: 3 tiers of 12 in red glass, in the aisles
    for (const [sx, k] of [[-1, 0], [-1, 3], [1, 1], [1, 4]]) {
        const zc = -k * BAY - BAY / 2, xw = sx * (AISLE - 0.45);
        kit.place("iron", T(xw, 0.42, zc, 0.6, 0.84, 1.8));
        for (let t = 0; t < 3; t++) {
            const x = xw - sx * (0.22 - t * 0.2), y = 0.86 + t * 0.14;
            kit.place("iron", T(x, y - 0.02, zc, 0.2, 0.04, 1.8));
            for (let i = 0; i < 12; i++) {
                const z = zc - 0.82 + i * 0.149;
                kit.place("cup", T(x, y, z, 0.034, 0.07, 0.034));
                candle(x, y + 0.012, z, 0.026, 0.045, 0.8);
            }
        }
    }
    // A tall pricket stand at each pier of the nave, sconces on the walls of the aisles
    for (const sx of [-1, 1]) for (let k = 1; k < BAYS; k++) {
        const x = sx * (PIER - 1.65), z = -k * BAY;
        kit.place("pan", T(x, 0, z, 0.2, 0.04, 0.2));
        kit.place("rod", T(x, 0, z, 0.022, 1.35, 0.022));
        kit.place("pan", T(x, 1.35, z, 0.11, 0.02, 0.11));
        candle(x, 1.37, z, 0.04, 0.38, 1.6);
        for (const dz of [-1.5, 1.5]) {
            const xs = sx * (AISLE - 0.18), zs = -k * BAY + dz + (k % 2 ? 0.4 : -0.4) * 0;
            kit.place("iron", T(xs, 2.0, zs, 0.06, 0.4, 0.06));
            kit.place("rod", m4.multiply(T(xs, 2.15, zs), m4.multiply(m4.rotationZ(sx * Math.PI / 2), m4.scaling(0.012, 0.18, 0.012))));
            kit.place("pan", T(xs - sx * 0.18, 2.12, zs, 0.06, 0.015, 0.06));
            candle(xs - sx * 0.18, 2.135, zs, 0.025, 0.22, 1.0);
        }
        // Tea lights at the foot of the statue
        for (const dz of [-0.25, 0.25]) candle(sx * (PIER - 1.08 + 0.05), 4.21, -k * BAY + dz, 0.02, 0.03, 0.6);
    }
    // The altar: candles on the gradine, a row of tea lights on the steps
    for (let i = 0; i < 6; i++) candle(-1.25 + i * 0.5, 1.74, ALTAR_Z - 0.54, 0.035, 0.42 + (i === 2 || i === 3 ? 0.08 : 0), 1.4);
    for (const s of [0, 1, 2]) for (let i = 0; i < 9; i++) {
        const x = (i - 4) * 1.15 + (s % 2) * 0.57, z = -45 - s + 0.22;
        if (Math.abs(x) < 1.2 && s === 2) continue;
        candle(x, (s + 1) * 0.18, z, 0.03, 0.05, 0.7);
    }
    // --lights=<n>: a stress test of the clusters, tea lights on the floor of the nave and of the aisles up to n lights
    {
        const n = args.num("lights", 0) - candles.length - 4;
        let seed = 7;
        const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296;
        for (let i = 0; i < n; i++) {
            const x = rnd() < 0.3 ? (rnd() - 0.5) * 1.6 : (rnd() < 0.5 ? -1 : 1) * (6.8 + rnd() * 4.6), z = -2 - rnd() * 42;
            candle(x, 0, z, 0.02, 0.03, 0.6);
        }
    }
    R.add(kit.build("furniture", { cell: 14 }));
    // The candelabras of the altar (Poly Haven), each flame a light
    const holders = new Kit(ctx, holdersG);
    for (const sx of [-1, 1]) {
        holders.place("brass_candleholder_03", T(sx * 1.45, 1.56, ALTAR_Z, 1.1, 1.1, 1.1));
        candles.push({ position: [sx * 1.45, 1.56 + 0.8, ALTAR_Z], color: [1.0, 0.55, 0.22], intensity: 0, base: 0.6, range: 5, radius: 0.1, seed: 11 * sx });
        holders.place("brass_candleholder_02", T(sx * 4.2, 0.54, -46.6, 1.3, 1.3, 1.3));
        candles.push({ position: [sx * 4.2, 0.54 + 0.5, -46.6], color: [1.0, 0.55, 0.22], intensity: 0, base: 0.45, range: 4, radius: 0.1, seed: 13 * sx });
    }
    R.add(holders.build("candelabras"));
    R.smallLights = candles;
    console.log(`[cathedral] ${candles.length} candles`);

    // Chandeliers over the nave (main lights: they light the haze), on chains from the vault
    const chains = part("chains", iron);
    const mainLights = [];
    for (let i = 0; i < 6; i++) {
        const z = -10.5 - i * BAY, y = 8.2;
        put(chandelier, 0, y, z, i * 0.4, 1.7);
        const l = { type: "point", position: [0, y - 0.55, z], color: [1.0, 0.62, 0.3], intensity: 0, base: 3.5, range: 13, radius: 0.35, seed: i * 3.1 };
        R.lights.push(l);
        mainLights.push(l);
    }
    // The light of the sky through the clerestory, and the bounce of the sun on the floor
    for (let k = 0; k < BAYS; k++) R.lights.push({ type: "point", position: [0, 16, -k * BAY - BAY / 2], color: [0.5, 0.62, 0.95], intensity: 14, range: 26, radius: 4, diffuse: true, halo: false });
    const altarGlow = { type: "point", position: [0, 2.6, ALTAR_Z + 0.6], color: [1.0, 0.6, 0.3], intensity: 0, base: 2.5, range: 9, radius: 1, seed: 5 };
    const bounce = { type: "point", position: [0, 0.6, -38], color: [0.8, 0.45, 0.6], intensity: 4, range: 18, radius: 3, diffuse: true, halo: false };
    R.lights.push(altarGlow, bounce);
    mainLights.push(altarGlow);
    {
        const b = new G.Builder();
        for (let i = 0; i < 6; i++) G.lathe(b, [[8.2, 1, 0], [VAULT.spring + VAULT.rise - 0.3, 1, 0]], () => 0.018, { cx: 0, cz: -10.5 - i * BAY, segments: 8 });
        R.add(Model.fromPrimitive(ctx, b.mesh(), iron)).castShadow = false;
    }
    // Where the light of the rose lands on the floor
    function placeBounce() {
        const d = S.sunDirection, t = ROSE_C.y / d[1];
        bounce.position = [-d[0] * t, 0.8, Math.max(-LENGTH + 2, -d[2] * t)];
        bounce.intensity = 6 * sunPower * Math.min(1, Math.max(0, (sunElevation - 0.1) * 3));
    }
    placeBounce();

    // ------------------------------------------------------------------------------------------- panels
    app.commonPanels();
    const L = app.hud.panel("light", { title: "NAVE // LIGHT", anchor: "tr", x: 20, y: 66, w: 300 });
    const sunRow = L.slider("SUN", { min: 0.15, max: 0.85, step: 0.01, value: sunElevation, format: (v) => `${(v * 180 / Math.PI).toFixed(0)} deg`, onChange: (v) => { sunElevation = v; setSun(); placeBounce(); app.events.emit("sun", { elevation: v }); } });
    L.slider("HAZE", { min: 0, max: 0.1, step: 0.001, value: S.volumetric, format: (v) => v.toFixed(3), onChange: (v) => { S.volumetric = v; app.events.emit("haze", { density: v }); } });
    let candleLevel = 1;
    L.slider("CANDLES", { min: 0, max: 3, step: 0.01, value: candleLevel, format: (v) => v.toFixed(2), onChange: (v) => { candleLevel = v; app.events.emit("candles", { level: v }); } });
    L.slider("ROSE GLASS", { min: 0, max: 20, step: 0.1, value: roseMat.emissive[0], format: (v) => v.toFixed(1), onChange: (v) => (roseMat.emissive = [v, v, v]) });
    let timelapse = false;
    const lapseRow = L.toggle("TIME-LAPSE", timelapse, (v) => setLapse(v));
    const heatRow = L.toggle("CLUSTERS (HEAT)", false, (v) => (S.debugView = v ? 7 : 0));
    L.stat("CANDLES", () => `${candles.length} + ${R.lights.length} main`);
    L.stat("CLUSTERS", () => (R.clusters ? `${R.clusters.stats.lights} lit / ${R.clusters.stats.entries} refs` : "-"));
    L.stat("MOST IN ONE", () => (R.clusters ? R.clusters.stats.maxPerCluster : "-"));
    L.stat("BINNING (CPU)", () => `${(R.timings.clusters || 0).toFixed(2)} ms`);
    if (S.gpuTiming) L.stat("MAIN PASS (GPU)", () => `${(R.gpuTimings && R.gpuTimings.main || 0).toFixed(2)} ms`);
    function setLapse(v) { timelapse = v; app.events.emit("timelapse", { on: v }); }
    app.onKey = (k) => {
        if (k === 84) { setLapse(!timelapse); lapseRow.set(timelapse); }
        if (k === 75) { const on = S.debugView !== 7; S.debugView = on ? 7 : 0; heatRow.set(on); }
    };
    R.on("cut", (e) => { if (e && /Crane/.test(e.name)) app.events.emit("bell", {}); });
    if (args.flag("heat")) { S.debugView = 7; heatRow.set(true); }

    // Flicker: two sines and a slow drift per flame
    const flicker = (t, s) => 0.78 + 0.1 * Math.sin(t * 9.1 + s) + 0.07 * Math.sin(t * 15.7 + s * 2.3) + 0.05 * Math.sin(t * 2.3 + s * 0.7);
    let lapseDir = 1, binSum = 0, binN = 0, nextLog = performance.now() + 5000;
    app.run((dt, t) => {
        const time = performance.now() / 1000;
        binSum += R.timings.clusters || 0; binN++;
        if (performance.now() > nextLog) {
            const st = R.clusters ? R.clusters.stats : {};
            const main = S.gpuTiming && R.gpuTimings ? `main pass ${(R.gpuTimings.main || 0).toFixed(2)} ms (GPU)` : "main pass -";
            if (!S.clustered) console.log(`[cathedral] ${candles.length} candles, clusters off, ${main}`);
            else console.log(`[cathedral] ${candles.length} clustered lights: binning ${(binSum / binN).toFixed(2)} ms (CPU), ${main}, ${st.lights} in view, ${st.entries} refs, most in one cluster ${st.maxPerCluster}`);
            binSum = binN = 0;
            nextLog = performance.now() + 5000;
        }
        for (const c of candles) c.intensity = c.base * candleLevel * flicker(time, c.seed);
        for (const l of mainLights) l.intensity = l.base * Math.min(candleLevel, 1.5) * (0.9 + 0.1 * flicker(time * 0.7, l.seed));
        if (timelapse) {
            sunElevation += dt * 0.05 * lapseDir;
            if (sunElevation > 0.85 || sunElevation < 0.15) lapseDir = -lapseDir;
            sunRow.set(sunElevation);
            setSun();
            placeBounce();
        }
    });
}
