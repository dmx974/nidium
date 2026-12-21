/*
 * Neon Bay: an original sunset coastal city to drive around (WebGL through nidium).
 *
 * Arguments: --time=<hour> (start time, 18 by default), --hold (the time doesn't pass),
 * --timescale=<seconds per game hour> (20 by default), --rain, --camera=<0 chase, 1 side, 2 front>, --drive (no autopilot),
 * --stunt (a scripted run, logged), --log-events, --webgl1 (the WebGL 1 renderer), --no-volume (no light scattered by the air).
 * Keys: WASD or arrows to drive, space for the hand brake, B horn, P autopilot, T one hour later, R rain, C camera.
 *
 * Events for the sound (Neon.on(name, fn)), besides Neon.audio and the ones of the car (Neon.player.on()):
 *   "rain"   {intensity 0..1, target 0|1}               the rain starts or stops (target), and at each tenth on the way
 *   "horn"   {on, source: "player"|"traffic", id, x, y, z, duration}   on: true then false (duration: seconds, traffic)
 *   "crash"  {intensity 0..1, x, y, z, traffic: bool, id}   the car hits something hard enough (a wall, a car)
 *   "siren"  {on, id, kind: "police", x, y, z}             a police car of the traffic turns its siren on or off
 * Each car of Neon.audio.traffic also has siren and horn (bool).
 */
"use strict";

const arg = (name, def) => {
    const a = process.argv.find((s) => s.startsWith("--" + name + "="));
    return a ? parseFloat(a.split("=")[1]) : def;
};
const flag = (name) => process.argv.indexOf("--" + name) != -1;
const Neon = {
    listeners: {},
    on(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); },
    emit(name, e) {
        if (Neon.logEvents) console.log("[city] event " + name + " " + JSON.stringify(e));
        const l = this.listeners[name];
        if (l) for (let i = 0; i < l.length; i++) l[i](e);
    },
    logEvents: process.argv.indexOf("--log-events") != -1     // prints each event
};
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

window.addEventListener("ready", () => {
    let W = window.innerWidth, H = window.innerHeight;
    World.build();
    const R = new Renderer(document.canvas, W, H);
    const gl = R.gl;

    // Without its assets (install.bat, sh install.sh) the city is plainer : said in the window
    if (process.argv.indexOf("--no-assets") == -1) {
        require("AssetNotice").check({
            name: "Neon Bay",
            files: ["khronos/CarConcept", "polyhaven/kloofendal_48d_partly_cloudy_puresky", "polyhaven/belfast_sunset_puresky",
                    "polyhaven/kloppenheim_02_puresky", "polyhaven/asphalt_02", "polyhaven/brushed_concrete",
                    "polyhaven/coast_sand_01", "polyhaven/concrete_wall_008"].map((n) => ASSETS + n),
            detail: "A car of boxes, gradient skies and plain walls stand for the real ones meanwhile.",
        });
    }

    // The skies (Poly Haven, CC0): their sun gives the direction and the color of the light
    const HDRI = ASSETS + "polyhaven/";
    const skies = {
        day: new Environment(gl, HDRI + "kloofendal_48d_partly_cloudy_puresky/kloofendal_48d_partly_cloudy_puresky_4k.hdr",
            { zenith: [0.2, 0.4, 0.85], horizon: [0.75, 0.8, 0.85], sun: 50 }),
        sunset: new Environment(gl, HDRI + "belfast_sunset_puresky/belfast_sunset_puresky_4k.hdr",
            { zenith: [0.15, 0.2, 0.4], horizon: [1.0, 0.55, 0.3], sun: 3 }),
        night: new Environment(gl, HDRI + "kloppenheim_02_puresky/kloppenheim_02_puresky_4k.hdr",
            { zenith: [0.01, 0.015, 0.04], horizon: [0.04, 0.035, 0.045], sun: null })
    };
    skies.night.noSun = true;
    const ibl = new EnvMixer(gl, skies.day);

    // The car (Khronos glTF sample, CC BY 4.0)
    const car = new CarModel(gl, ASSETS + "khronos/CarConcept/glTF-JPG/", "CarConcept.gltf", "Carmine Candy");
    car.fit(VEHICLE);
    // The traffic: the same car, merged by material (few draws), in other colors
    const trafficCar = new CarModel(gl, { model: GLTF.merge(gl, car.model, (n) => /^Wheel(Front|Rear)(L|R)$/.test(n.name)) });
    const traffic = new Traffic(4242);
    Neon.traffic = traffic;
    const hud = new CityHUD(document.canvas);

    const state = {
        hour: arg("time", 18), hold: flag("hold"), scale: arg("timescale", 20),
        rain: flag("rain") ? 1 : 0, rainTarget: flag("rain") ? 1 : 0, camera: arg("camera", 0)
    };
    const player = new Vehicle(0, 0, 0);
    const pilot = new Driver(player, new Route(4, 0, [-1, 0], CITY.LANE[0], 7, true), 17);
    state.autopilot = !flag("drive");
    Neon.player = player; Neon.state = state;     // for the sound (state.rain, state.hour): player.on("tick" | "skid" | "collision" | "gear", fn)

    const keys = {};
    const DRIVE = { 87: "up", 38: "up", 83: "down", 40: "down", 65: "left", 37: "left", 68: "right", 39: "right", 32: "hand" };
    window.on("keydown", (e) => {
        if (DRIVE[e.keyCode]) { keys[DRIVE[e.keyCode]] = true; state.autopilot = false; }
        if (e.keyCode == 84) state.hour = (state.hour + 1) % 24;
        if (e.keyCode == 82) { state.rainTarget = 1 - state.rainTarget; Neon.emit("rain", { intensity: state.rain, target: state.rainTarget }); }
        if (e.keyCode == 66 && !horn.on) { horn.on = true; hornEvent(true); }
        if (e.keyCode == 67) state.camera = (state.camera + 1) % 3;
        if (e.keyCode == 80) { state.autopilot = !state.autopilot; if (state.autopilot) pilot.k = 0; }
    });
    window.on("keyup", (e) => {
        if (DRIVE[e.keyCode]) keys[DRIVE[e.keyCode]] = false;
        if (e.keyCode == 66 && horn.on) { horn.on = false; hornEvent(false); }
    });
    // The horn of the car (B)
    const horn = { on: false };
    const hornEvent = (on) => Neon.emit("horn", { on, source: "player", id: -1, x: player.x, y: player.y + 0.6, z: player.z, duration: 0 });
    // A crash: a collision of the car hard enough to be heard as one
    player.on("collision", (e) => {
        if (e.intensity < 0.15) return;
        Neon.emit("crash", { intensity: e.intensity, x: e.x, y: e.y, z: e.z, traffic: !!e.traffic, id: e.id === undefined ? -1 : e.id });
    });

    // The horns of the traffic: a car hit by the player, or stopped behind it in the middle of a block (nothing
    // else stops a car there), honks
    const honk = (c, duration, t) => {
        c.horn = t + duration; c.nextHonk = t + 4 + Math.random() * 3;
        Neon.emit("horn", { on: true, source: "traffic", id: c.id, x: c.x, y: 0.6, z: c.z, duration });
    };
    const midBlock = (x, z) => {
        const P = CITY.PITCH, m = CITY.ROAD + CITY.SIDEWALK + 8;
        return Math.abs(x - Math.round(x / P) * P) > m && Math.abs(z - Math.round(z / P) * P) > m;
    };
    function horns(t) {
        for (let i = 0; i < traffic.cars.length; i++) {
            const c = traffic.cars[i];
            if (c.horn && t > c.horn) { c.horn = 0; Neon.emit("horn", { on: false, source: "traffic", id: c.id, x: c.x, y: 0.6, z: c.z, duration: 0 }); }
            if (c.horn || (c.nextHonk && t < c.nextHonk)) continue;
            const dx = player.x - c.x, dz = player.z - c.z, d = Math.hypot(dx, dz);
            if (d > 12) { c.behind = 0; continue; }
            // Hit: a long angry one, a moment after
            if (c.stunned > 2.2 && !c.hitHonk) { c.hitHonk = true; c.horn = 0; c.nextHonk = 0; honk(c, 1.1, t + 0.4); continue; }
            if (c.stunned <= 0) c.hitHonk = false;
            const behind = c.v < 0.3 && Math.abs(player.v) < 0.5 && (dx * c.fx + dz * c.fz) > d * 0.85 && midBlock(player.x, player.z);
            c.behind = behind ? (c.behind || t) : 0;
            if (behind && t - c.behind > 3) honk(c, 0.45, t);
        }
    }

    // The police: now and then a car of the traffic near the player turns its lights and its siren on for 40 s
    // (--siren: from the start). Its light bar: two boxes on its roof, lit in turn (city meshes, emissive)
    const police = { car: null, until: 0, next: flag("siren") ? 4 : 30 + Math.random() * 30, first: flag("siren"), objects: [] };
    {
        const box = (x0, x1, r, g, b, style) => {
            const v = [], y0 = 0, y1 = 0.09, z0 = -0.12, z1 = 0.12;
            const quad = (a, b2, c, d, n) => { for (const p of [a, b2, c, a, c, d]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], r, g, b, style); };
            quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
            quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
            quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1]);
            quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
            quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]);
            return new Float32Array(v);
        };
        R.addMesh("barRedOn", box(-0.36, -0.02, 9, 0.3, 0.3, -1));
        R.addMesh("barRedOff", box(-0.36, -0.02, 0.08, 0.01, 0.01, 0));
        R.addMesh("barBlueOn", box(0.02, 0.36, 0.3, 0.8, 9, -1));
        R.addMesh("barBlueOff", box(0.02, 0.36, 0.01, 0.02, 0.1, 0));
        police.red = { mesh: null, model: new Float32Array(16) };
        police.blue = { mesh: null, model: police.red.model };
        police.paint = [0.02, 0.025, 0.05];
    }
    // Red then blue, each a double flash
    const flash = (t, k) => { const f = (t * 1.6 + k * 0.5) % 1; return f < 0.14 || (f > 0.22 && f < 0.36) ? 1 : 0; };
    function policeUpdate(t) {
        const p = police;
        if (p.car && (t > p.until || traffic.cars.indexOf(p.car) < 0)) {
            const c = p.car;
            c.siren = false; p.car = null; p.next = t + 50 + Math.random() * 40;
            Neon.emit("siren", { on: false, id: c.id, kind: "police", x: c.x, y: 1.2, z: c.z });
        }
        if (!p.car && t > p.next) {
            let best = null, bd = 1e9;
            for (let i = 0; i < traffic.cars.length; i++) {
                const c = traffic.cars[i], d = Math.hypot(c.x - player.x, c.z - player.z);
                // Ahead of the player: it will be seen
                const ahead = (c.x - player.x) * Math.sin(player.yaw) + (c.z - player.z) * Math.cos(player.yaw) > d * 0.5;
                if ((ahead || p.first) && d > (p.first ? 10 : 35) && d < (p.first ? 45 : 160) && d < bd) { best = c; bd = d; }
            }
            if (best) {
                p.car = best; best.siren = true; p.until = t + 40; p.first = false;
                console.log("[city] siren: car " + best.id + " at " + bd.toFixed(0) + " m");
                Neon.emit("siren", { on: true, id: best.id, kind: "police", x: best.x, y: 1.2, z: best.z });
            } else p.next = t + (p.first ? 0.5 : 5);
        }
        p.objects.length = 0;
        if (p.car) {
            const c = p.car, m = c.matrix();
            for (let i = 0; i < 16; i++) p.red.model[i] = m[i];
            p.red.model[13] += 1.2;
            p.red.mesh = R.meshes[flash(t, 0) ? "barRedOn" : "barRedOff"];
            p.blue.mesh = R.meshes[flash(t, 1) ? "barBlueOn" : "barBlueOff"];
            p.objects.push(p.red, p.blue);
        }
    }
    // The input of the car: one object, filled again each frame
    const input = { steer: 0, throttle: 0, brake: 0, handbrake: false, reverse: false };
    function manual() {
        const back = keys.down && player.v < 0.5;
        input.steer = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
        input.throttle = keys.up ? 1 : back ? 0.6 : 0;
        input.brake = keys.down && !back ? 1 : 0;
        input.handbrake = !!keys.hand; input.reverse = back && !keys.up;
        return input;
    }

    let stunt = null;
    if (flag("stunt")) {
        stunt = (t) => {
            const turn = t >= 6 && t < 6.8, out = t >= 6.8 && t < 8.5;
            input.steer = turn ? -1 : out ? 0.4 : 0; input.throttle = turn ? 0.6 : 1; input.brake = 0;
            input.handbrake = turn; input.reverse = false;
            return input;
        };
        player.on("collision", (e) => console.log("[city] collision, impulse " + e.impulse.toFixed(0)));
        player.on("gear", (e) => console.log("[city] gear " + e.gear));
    }

    // The light of the hour: which skies, where the sun is (its azimuth follows the hour, its height is the HDRI's).
    // Everything a frame needs is in |env|, one object filled again each frame (no allocation in the loop)
    const KEY_HOURS = [0, 5.5, 7, 8.5, 16, 17.5, 19, 20.5, 24];
    const KEY_SKIES = ["night", "night", "sunset", "day", "day", "sunset", "sunset", "night", "night"];
    // Each sky brought to a mean luminance: bright day, a darker sunset, a dark night
    const level = (E) => (E === skies.night ? 0.012 : E === skies.sunset ? 0.45 : 1.4);
    const env = {
        sunDir: [0, 1, 0], sunCol: [0, 0, 0], night: 0, sky: 0, golden: 0, envYaw: 0, envGain: 1, ibl, shadowOn: false,
        fogColor: [0, 0, 0], time: 0, rain: 0, eye: null, exposure: 1, fogDensity: 0, blur: 0, bloom: 0,
        proj: new Float32Array(16), view: new Float32Array(16), viewProj: new Float32Array(16), invViewProj: new Float32Array(16),
        shadowMat: M4.identity(), shadowView: new Float32Array(16), shadowProj: M4.ortho(-160, 160, -160, 160, 1, 1400),
        shadowEye: [0, 0, 0], shadowAt: [0, 0, 0], camVel: [0, 0, 0], wind: 0,
        models: [], cars: new Float32Array(24 * 4), carCount: 0,
        lightPos: null, lightCol: null, lightDir: null, lightCount: 0
    };
    const UP = [0, 1, 0], noVolume = flag("no-volume");
    function lighting(hour) {
        let i = 0;
        while (i < KEY_HOURS.length - 2 && hour >= KEY_HOURS[i + 1]) i++;
        const h0 = KEY_HOURS[i], h1 = KEY_HOURS[i + 1], a = KEY_SKIES[i], b = KEY_SKIES[i + 1];
        const t = h1 > h0 ? ss(h0, h1, hour) : 0;
        const A = skies[a], B = skies[b];
        const az = Math.atan2(0.8 * Math.cos((hour - 6) / 12 * Math.PI), -0.6);   // azimuth wanted: east to west over the sea
        env.sky = level(A) * (1 - t) + level(B) * t;
        ibl.mix(A, B, t, level(A) / A.mean, level(B) / B.mean,
            Math.atan2(A.sunDir[0], -A.sunDir[2]) - az, Math.atan2(B.sunDir[0], -B.sunDir[2]) - az);
        // The sun: elevation and color of the sky(s) that have one
        let el = 0, w = 0;
        const col = env.sunCol;
        col[0] = col[1] = col[2] = 0;
        for (let s = 0; s < 2; s++) {
            const E = s ? B : A, k = s ? t : 1 - t;
            if (E.noSun || k <= 0) continue;
            const e = Math.asin(E.sunDir[1]);
            el += e * k; w += k;
            const warm = ss(0.35, 0.05, e), g = k * (2.6 + 1.6 * (1 - warm));
            col[0] += g; col[1] += (1 - 0.45 * warm) * g; col[2] += (1 - 0.75 * warm) * g;
        }
        el = w ? el / w : -0.2;
        env.sunDir[0] = Math.cos(el) * Math.sin(az); env.sunDir[1] = Math.sin(el); env.sunDir[2] = -Math.cos(el) * Math.cos(az);
        env.night = (a == "night" ? 1 - t : 0) + (b == "night" ? t : 0);
        env.golden = (a == "sunset" ? 1 - t : 0) + (b == "sunset" ? t : 0);
        env.shadowOn = w > 0.05 && el > 0.01;
        return env;
    }

    // The chase camera: behind the car, late on its turns, wider with the speed
    const cam = { pos: null, look: null, fov: 60 };
    // What the sound reads each frame (fable-sound): Neon.audio, refreshed before Neon.onAudioFrame(Neon.audio) is
    // called. The one-shot events are the ones of the car: Neon.player.on("collision" | "gear" | "skid", fn).
    const audio = Neon.audio = {
        player: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, rpm: 0, gear: 1, throttle: 0, slip: 0, brake: 0, handbrake: false, onGround: true },
        listener: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, fx: 0, fy: 0, fz: -1 },
        traffic: [],                // { id, x, y, z, vx, vy, vz } once there is traffic
        env: { hour: 0, night: 0, rain: 0, wind: 0, tunnel: false },
    };
    const lastCam = [0, 0, 0];
    let hasLastCam = false;
    function audioState(dt) {
        const P = audio.player, L = audio.listener;
        const prevY = P.y;
        P.x = player.x; P.y = player.y; P.z = player.z;
        P.vx = player.vx; P.vz = player.vz; P.vy = dt > 0 ? (P.y - prevY) / dt : 0;
        P.speed = Math.hypot(player.vx, player.vz); P.rpm = player.rpm; P.gear = player.gear;
        P.throttle = player.throttle; P.slip = player.slip; P.brake = player.braking ? 1 : 0;
        P.handbrake = !!player.handbrakeOn;
        P.onGround = player.compression[0] > 0 || player.compression[1] > 0 || player.compression[2] > 0 || player.compression[3] > 0;
        const dx = cam.look[0] - cam.pos[0], dy = cam.look[1] - cam.pos[1], dz = cam.look[2] - cam.pos[2], n = Math.hypot(dx, dy, dz) || 1;
        if (hasLastCam && dt > 0) { L.vx = (cam.pos[0] - lastCam[0]) / dt; L.vy = (cam.pos[1] - lastCam[1]) / dt; L.vz = (cam.pos[2] - lastCam[2]) / dt; }
        lastCam[0] = cam.pos[0]; lastCam[1] = cam.pos[1]; lastCam[2] = cam.pos[2]; hasLastCam = true;
        L.x = cam.pos[0]; L.y = cam.pos[1]; L.z = cam.pos[2]; L.fx = dx / n; L.fy = dy / n; L.fz = dz / n;
        audio.env.hour = state.hour; audio.env.rain = state.rain; audio.env.night = lastNight;
        if (Neon.onAudioFrame) Neon.onAudioFrame(audio);
    }
    let lastNight = 0;

    const want = [0, 0, 0], look = [0, 0, 0];
    const set3 = (v, x, y, z) => { v[0] = x; v[1] = y; v[2] = z; };
    function camera(dt) {
        const f0 = Math.sin(player.yaw), f1 = Math.cos(player.yaw);
        if (state.camera == 0) {
            set3(want, player.x - f0 * 7.2, player.y + 2.4, player.z - f1 * 7.2);
            set3(look, player.x + f0 * 4, player.y + 1.0, player.z + f1 * 4);
        } else if (state.camera == 1) {
            set3(want, player.x + f1 * 6 - f0 * 2.5, player.y + 1.1, player.z - f0 * 6 - f1 * 2.5);
            set3(look, player.x, player.y + 0.7, player.z);
        } else {
            // In front, low, looking back at the car
            set3(want, player.x + f0 * 6.5 + f1 * 1.5, player.y + 0.9, player.z + f1 * 6.5 - f0 * 1.5);
            set3(look, player.x, player.y + 0.6, player.z);
        }
        if (!cam.pos) { cam.pos = want.slice(); cam.look = look.slice(); }
        const k = 1 - Math.exp(-dt * 5), kl = 1 - Math.exp(-dt * 12);
        for (let i = 0; i < 3; i++) { cam.pos[i] += (want[i] - cam.pos[i]) * k; cam.look[i] += (look[i] - cam.look[i]) * kl; }
        cam.pos[1] = Math.max(cam.pos[1], CITY.groundY(cam.pos[2]) + 0.4);
        for (let i = 0; i < 20; i++) {
            const b = World.hit(cam.pos[0], cam.pos[2], 0.8);
            if (!b || cam.pos[1] > b[4]) break;
            cam.pos[0] += (player.x - cam.pos[0]) * 0.15; cam.pos[2] += (player.z - cam.pos[2]) * 0.15;
        }
        const fov = 55 + Math.min(30, Math.abs(player.v) * 0.55);
        cam.fov += (fov - cam.fov) * k;
    }

    // The local lights: headlights (spots), tail lights, and the street lamps nearest to the eye (for the fog)
    const lights = { pos: new Float32Array(MAX_LIGHTS * 4), col: new Float32Array(MAX_LIGHTS * 4), dir: new Float32Array(MAX_LIGHTS * 4), n: 0 };
    // A light at p, its range, color, cone (-2: a point light), direction and share of the fog
    function addLight(px, py, pz, range, r, g, b, cone, dx, dy, dz, fog) {
        if (lights.n >= MAX_LIGHTS) return;
        const o = lights.n++ * 4;
        lights.pos[o] = px; lights.pos[o + 1] = py; lights.pos[o + 2] = pz; lights.pos[o + 3] = range;
        lights.col[o] = r; lights.col[o + 1] = g; lights.col[o + 2] = b; lights.col[o + 3] = cone;
        lights.dir[o] = dx; lights.dir[o + 1] = dy; lights.dir[o + 2] = dz; lights.dir[o + 3] = fog;
    }
    // Scratch for the choice of the nearest cars and lamps
    const nearCars = [null, null, null, null], nearD = [0, 0, 0, 0];
    const lampX = new Float64Array(32), lampZ = new Float64Array(32), lampD = new Float64Array(32);
    const onRoad = (v) => Math.abs(v - Math.round(v / CITY.PITCH) * CITY.PITCH) < CITY.ROAD + CITY.SIDEWALK + 1;
    let nearSigns = null;
    function gatherLights(env, body) {
        lights.n = 0;
        const on = Math.max(env.night, state.rain * 0.7);
        if (on > 0.02) {
            const f0 = Math.sin(player.yaw), f1 = Math.cos(player.yaw);
            for (let s = -0.62; s < 1; s += 1.24) {
                // body * (s, 0.75, 2.15)
                addLight(body[0] * s + body[4] * 0.75 + body[8] * 2.15 + body[12], body[1] * s + body[5] * 0.75 + body[9] * 2.15 + body[13],
                    body[2] * s + body[6] * 0.75 + body[10] * 2.15 + body[14], 60, 260 * on, 270 * on, 300 * on, 0.84, f0, -0.1, f1, 0.3);
            }
            addLight(body[4] * 0.8 - body[8] * 2.2 + body[12], body[5] * 0.8 - body[9] * 2.2 + body[13], body[6] * 0.8 - body[10] * 2.2 + body[14],
                8, 6 * on, 0.2 * on, 0.1 * on, -2, 0, -1, 0, 0.4);
            // The headlights of the 4 cars of the traffic nearest to the eye (one spot each, between its two lamps)
            const e = cam.pos;
            let nc = 0;
            for (let i = 0; i < traffic.cars.length; i++) {
                const c = traffic.cars[i], d = (c.x - e[0]) ** 2 + (c.z - e[2]) ** 2;
                if (d >= 90 * 90) continue;
                // Insertion in the sorted list of the 4 nearest
                let k = Math.min(nc, 3);
                if (nc == 4 && d >= nearD[3]) continue;
                while (k > 0 && nearD[k - 1] > d) { nearD[k] = nearD[k - 1]; nearCars[k] = nearCars[k - 1]; k--; }
                nearD[k] = d; nearCars[k] = c;
                if (nc < 4) nc++;
            }
            for (let i = 0; i < nc; i++) {
                const c = nearCars[i];
                addLight(c.x + c.fx * 2.3, 0.75, c.z + c.fz * 2.3, 55, 420 * on, 430 * on, 460 * on, 0.8, c.fx, -0.1, c.fz, 0.35);
                nearCars[i] = null;
            }
            // The light bar of the police car: red and blue in turn, on the street and in the fog
            if (police.car && Math.hypot(police.car.x - e[0], police.car.z - e[2]) < 150) {
                const c = police.car, k = 0.3 + 0.7 * env.night;
                if (flash(env.time, 0)) addLight(c.x - c.fz * 0.2, 1.35, c.z + c.fx * 0.2, 24, 140 * k, 5 * k, 5 * k, -2, 0, -1, 0, 0.5);
                if (flash(env.time, 1)) addLight(c.x + c.fz * 0.2, 1.35, c.z - c.fx * 0.2, 24, 6 * k, 24 * k, 190 * k, -2, 0, -1, 0, 0.5);
            }
            // The 6 lamps nearest to the eye
            const P = CITY.PITCH, Rd = CITY.ROAD;
            const ix = Math.round(e[0] / P) * P, jz = Math.round(e[2] / P) * P;
            let nl = 0;
            for (let k = -3; k <= 3; k++) {
                const z = Math.round(e[2] / 30) * 30 + k * 30, x = Math.round(e[0] / 30) * 30 + k * 30;
                if (!onRoad(z) && z < -1 && z > -CITY.ROWS * P) for (let sx = -1; sx <= 1; sx += 2) { lampX[nl] = ix + sx * (Rd - 0.6); lampZ[nl++] = z; }
                if (!onRoad(x) && Math.abs(x) <= CITY.COLS * P && jz <= 0) for (let sz = -1; sz <= 1; sz += 2) { lampX[nl] = x; lampZ[nl++] = jz + sz * (Rd - 0.6); }
            }
            for (let i = 0; i < nl; i++) lampD[i] = (lampX[i] - e[0]) ** 2 + (lampZ[i] - e[2]) ** 2;
            // Only their glow in the fog: the lamps already light the surfaces (streetLights() in the shader)
            for (let n = 0; n < 6 && n < nl; n++) {
                let best = -1;
                for (let i = 0; i < nl; i++) if (lampD[i] >= 0 && (best < 0 || lampD[i] < lampD[best])) best = i;
                lampD[best] = -1;
                addLight(lampX[best], 6, lampZ[best], 0.01, 160 * env.night, 100 * env.night, 50 * env.night, -2, 0, -1, 0, 1);
            }
            // The neon signs nearest to the eye: colored light on the walls and the wet road, a glow in the fog
            // (sorted again when the eye has moved 5 m: that allocates, but rarely)
            if (!nearSigns || Math.hypot(e[0] - nearSigns.at[0], e[2] - nearSigns.at[2]) > 5) {
                nearSigns = World.signs.filter((s) => Math.abs(s.p[0] - e[0]) < 90 && Math.abs(s.p[2] - e[2]) < 90)
                    .sort((a, b) => ((a.p[0] - e[0]) ** 2 + (a.p[2] - e[2]) ** 2) - ((b.p[0] - e[0]) ** 2 + (b.p[2] - e[2]) ** 2));
                nearSigns.at = [e[0], e[2]];
            }
            for (let i = 0; i < nearSigns.length && lights.n < MAX_LIGHTS; i++) {
                const s = nearSigns[i], k = s.power * env.night * 0.3;
                addLight(s.p[0], s.p[1], s.p[2], 8 + Math.sqrt(s.power) * 1.5, s.col[0] * k, s.col[1] * k, s.col[2] * k, -2, 0, -1, 0, 0.6);
            }
        }
        env.lightPos = lights.pos; env.lightCol = lights.col; env.lightDir = lights.dir; env.lightCount = lights.n;
    }

    let lastHit = 0, rainTenth = Math.round(state.rain * 10);
    const camFwd = [0, 1], prevEye = [0, 0, 0];
    const hudState = { player, traffic, hour: 0, rain: 0, autopilot: false, t: 0 };
    const playerEntry = { model: car.model, world: null, overrides: null, lights: 1 };
    // The signal of the next crossing of the autopilot, for the log
    const signalLog = () => {
        const s = pilot.route.stops.find((s) => s.k - pilot.k > -0.5);
        return s ? "  next signal " + ["red", "yellow", "green"][Signals.state(s.i, s.j, s.ew, (Date.now() - t0) / 1000)] + " in " + (s.k - pilot.k) + " m" : "";
    };
    const t0 = Date.now();
    let last = 0, frames = 0, fpsStart = 0, worst = 0, prev = 0, lastRecord = -1;
    // The garbage collector over the last frames (document.getFrameRecords()): its time, and how much the heap grew
    const gcLog = () => {
        if (!document.getFrameRecords) return "";
        const recs = document.getFrameRecords(lastRecord);
        let gc = 0, grew = 0, n = 0;
        for (let i = 0; i < recs.length; i++) {
            gc += recs[i].gcMs;
            if (i > 0 && recs[i].heap > recs[i - 1].heap) grew += recs[i].heap - recs[i - 1].heap;
            if (recs[i].gcMs > 0) n++;
        }
        if (recs.length) lastRecord = recs[recs.length - 1].frame;
        return "  gc " + gc.toFixed(1) + " ms in " + n + " frames, heap +" + (grew / 1048576).toFixed(1) + " MB";
    };
    function loop() {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000, dt = last ? Math.min(0.05, t - last) : 1 / 60;
        last = t;
        frames++;
        if (prev) worst = Math.max(worst, t - prev);
        prev = t;
        if (t - fpsStart >= 2) {
            console.log("[city] fps " + Math.round(frames / (t - fpsStart)) + "  worst " + (worst * 1000).toFixed(1) +
                " ms  hour " + state.hour.toFixed(2) + "  speed " + (player.v * 3.6).toFixed(0) + " km/h  textures " + car.model.pending +
                "  traffic " + traffic.cars.length + " (" + traffic.cars.filter((c) => c.v < 0.3).length + " stopped)  autopilot limit " +
                (isFinite(pilot.limit) ? pilot.limit.toFixed(1) : "-") + signalLog() + gcLog());
            frames = 0; fpsStart = t; worst = 0;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth; H = window.innerHeight;
            R.resize(W, H);
        }
        if (!state.hold) state.hour = (state.hour + dt / state.scale) % 24;
        state.rain += (state.rainTarget - state.rain) * Math.min(1, dt * 0.8);
        // Each tenth of the way, then the end
        const tenth = Math.abs(state.rain - state.rainTarget) < 0.005 ? Math.round(state.rain * 10) : Math.floor(state.rain * 10 + (state.rainTarget > state.rain ? 0 : 0.999));
        if (tenth != rainTenth) { rainTenth = tenth; Neon.emit("rain", { intensity: Math.round(state.rain * 100) / 100, target: state.rainTarget }); }

        if (state.autopilot && !stunt && pilot.track() > 12) {
            const i = Math.max(-CITY.COLS, Math.min(CITY.COLS, Math.round(player.x / CITY.PITCH)));
            const j = Math.max(0, Math.min(CITY.ROWS, Math.round(-player.z / CITY.PITCH)));
            pilot.route = new Route(i, j, [Math.round(player.forward()[0]) || 1, 0], CITY.LANE[0], Date.now() & 0xffff, true);
            pilot.k = 0;
            const p = pilot.route.pts[0];
            player.x = p[0]; player.z = p[1]; player.vx = player.vz = player.r = 0;
        }
        // The autopilot obeys the signals and keeps its distance, like the traffic
        pilot.limit = traffic.limit(pilot.route, pilot.k, player.x, player.z, Math.sin(player.yaw), Math.cos(player.yaw), Math.max(0, player.v), t, player, null);
        player.step(stunt ? stunt(t) : state.autopilot ? pilot.control(dt) : manual(), dt);
        if (cam.pos) { camFwd[0] = cam.look[0] - cam.pos[0]; camFwd[1] = cam.look[2] - cam.pos[2]; }
        else { camFwd[0] = Math.sin(player.yaw); camFwd[1] = Math.cos(player.yaw); }
        const cl = Math.hypot(camFwd[0], camFwd[1]) || 1;
        camFwd[0] /= cl; camFwd[1] /= cl;
        traffic.update(dt, t, player, camFwd);
        const hit = traffic.collide(player);
        if (hit > 0 && t - lastHit > 0.15) {
            lastHit = t;
            player.emit("collision", { impulse: hit, speed: hit / VEHICLE.mass, intensity: Math.min(1, hit / 25000), x: player.x, y: player.y + 0.5, z: player.z, traffic: true, id: traffic.hitCar ? traffic.hitCar.id : -1 });
        }
        horns(t);
        policeUpdate(t);
        camera(dt);
        audioState(dt);

        lighting(state.hour);
        lastNight = env.night;
        env.time = t; env.rain = state.rain; env.eye = cam.pos;
        // For the streaks of the rain: how the eye moves (smoothed), and a wind that comes and goes
        for (let i = 0; i < 3; i++) env.camVel[i] += ((dt > 0 ? (cam.pos[i] - prevEye[i]) / dt : 0) - env.camVel[i]) * Math.min(1, dt * 10);
        prevEye[0] = cam.pos[0]; prevEye[1] = cam.pos[1]; prevEye[2] = cam.pos[2];
        env.wind = 1.2 + 1.0 * Math.sin(t * 0.21) + 0.4 * Math.sin(t * 1.3);
        env.exposure = 1.0 + 1.0 * env.night;
        env.fogDensity = 0.0012 + 0.003 * state.rain + 0.0015 * env.night;
        // WebGL 2: the light of the lamps and headlights scattered by the air, ray marched (more in the rain)
        env.volumeOn = !noVolume && (env.night > 0.05 || state.rain > 0.05);
        env.volume = 4 - 1.6 * state.rain;
        // The fog: lit by the sky by day, by the city at night (more with the rain)
        const n = env.night, r = state.rain;
        // By day the fog follows the light of the sky (warmer at sunset), at night the city lights it
        const lv = Math.min(env.sky / 1.4, 1) * (1 - n), g = env.golden;
        set3(env.fogColor, lv * (0.36 + 0.06 * g) + n * (0.025 + 0.03 * r), lv * (0.34 - 0.04 * g) + n * (0.02 + 0.022 * r), lv * (0.36 - 0.1 * g) + n * (0.025 + 0.02 * r));
        M4.perspective(cam.fov * Math.PI / 180, W / H, 0.2, 12000, env.proj);
        M4.lookAt(cam.pos, cam.look, UP, env.view);
        M4.multiply(env.proj, env.view, env.viewProj);
        M4.invert(env.viewProj, env.invViewProj);
        env.blur = Math.max(0, Math.min(1, (Math.abs(player.v) - 16) / 30)) * 0.02;
        env.bloom = 0.5 + 0.6 * env.night;

        // Shadows: an orthographic view from the sun, around the car
        if (env.shadowOn) {
            const d = env.sunDir;
            set3(env.shadowAt, player.x, 0, player.z);
            set3(env.shadowEye, player.x + d[0] * 600, d[1] * 600, player.z + d[2] * 600);
            M4.multiply(env.shadowProj, M4.lookAt(env.shadowEye, env.shadowAt, UP, env.shadowView), env.shadowMat);
        } else M4.identity(env.shadowMat);

        const pose = car.pose(player);
        playerEntry.world = pose.world; playerEntry.overrides = pose.overrides; playerEntry.lights = player.braking ? 2 : 1;
        env.models.length = 0;
        env.models.push(playerEntry);
        env.cars.fill(0);
        env.carCount = 1;
        env.cars[0] = player.x; env.cars[1] = player.z; env.cars[2] = Math.sin(player.yaw); env.cars[3] = Math.cos(player.yaw);
        // The traffic: drawn when in view, in the reflection and the shadows when near
        const vp = env.viewProj;
        audio.traffic.length = 0;
        for (let i = 0; i < traffic.cars.length; i++) {
            const c = traffic.cars[i];
            const dx = c.x - cam.pos[0], dz = c.z - cam.pos[2], dist = Math.hypot(dx, dz);
            if (dist > 240) continue;
            const cw = vp[3] * c.x + vp[7] * 0.7 + vp[11] * c.z + vp[15];
            const cx = vp[0] * c.x + vp[4] * 0.7 + vp[8] * c.z + vp[12], cy = vp[1] * c.x + vp[5] * 0.7 + vp[9] * c.z + vp[13];
            const visible = cw > -4 && Math.abs(cx) < cw * 1.05 + 4 && Math.abs(cy) < cw * 1.05 + 4;
            const shadow = env.shadowOn && Math.hypot(c.x - player.x, c.z - player.z) < 90;
            if (!visible && !shadow) continue;
            const p = trafficCar.pose(c);
            // One entry per car, kept on it
            const m = c.entry || (c.entry = { model: trafficCar.model, world: null, overrides: null, lights: 1, paint: c.paint, visible: true, reflect: true, shadow: true });
            m.world = p.world; m.overrides = p.overrides; m.lights = c.braking ? 2 : 1; m.visible = visible; m.reflect = dist < 70; m.shadow = shadow;
            m.paint = c.siren ? police.paint : c.paint;
            env.models.push(m);
            if (env.carCount < 24) {
                const o = env.carCount++ * 4;
                env.cars[o] = c.x; env.cars[o + 1] = c.z; env.cars[o + 2] = c.fx; env.cars[o + 3] = c.fz;
            }
        }
        for (let i = 0; i < traffic.cars.length; i++) {
            const c = traffic.cars[i];
            if (Math.hypot(c.x - player.x, c.z - player.z) > 150) continue;
            const a = c.sound || (c.sound = { id: c.id, x: 0, y: 0.6, z: 0, vx: 0, vy: 0, vz: 0 });
            a.x = c.x; a.z = c.z; a.vx = c.fx * c.v; a.vz = c.fz * c.v; a.siren = !!c.siren; a.horn = !!c.horn;
            audio.traffic.push(a);
        }
        gatherLights(env, player.matrix());
        hudState.hour = state.hour; hudState.rain = state.rain; hudState.autopilot = state.autopilot; hudState.t = t;
        hud.update(dt, hudState);
        R.frame(env, police.objects);
    }
    requestAnimationFrame(loop);
});
