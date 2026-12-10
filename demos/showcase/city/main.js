/*
 * Neon Bay: an original sunset coastal city to drive around (WebGL through nidium).
 *
 * Arguments: --time=<hour> (start time, 18 by default), --hold (the time doesn't pass),
 * --timescale=<seconds per game hour> (20 by default), --rain, --camera=<0 chase, 1 side, 2 front>, --drive (no autopilot),
 * --stunt (a scripted run, logged).
 * Keys: WASD or arrows to drive, space for the hand brake, P autopilot, T one hour later, R rain, C camera.
 */
"use strict";

const arg = (name, def) => {
    const a = process.argv.find((s) => s.startsWith("--" + name + "="));
    return a ? parseFloat(a.split("=")[1]) : def;
};
const flag = (name) => process.argv.indexOf("--" + name) != -1;
const Neon = {};
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

window.addEventListener("ready", () => {
    let W = window.innerWidth, H = window.innerHeight;
    World.build();
    const R = new Renderer(document.canvas, W, H);
    const gl = R.gl;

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
        if (e.keyCode == 82) state.rainTarget = 1 - state.rainTarget;
        if (e.keyCode == 67) state.camera = (state.camera + 1) % 3;
        if (e.keyCode == 80) { state.autopilot = !state.autopilot; if (state.autopilot) pilot.k = 0; }
    });
    window.on("keyup", (e) => { if (DRIVE[e.keyCode]) keys[DRIVE[e.keyCode]] = false; });
    function manual() {
        const back = keys.down && player.v < 0.5;
        return {
            steer: (keys.right ? 1 : 0) - (keys.left ? 1 : 0),
            throttle: keys.up ? 1 : back ? 0.6 : 0,
            brake: keys.down && !back ? 1 : 0,
            handbrake: !!keys.hand, reverse: back && !keys.up
        };
    }

    let stunt = null;
    if (flag("stunt")) {
        stunt = (t) => {
            if (t < 6) return { steer: 0, throttle: 1, brake: 0, handbrake: false };
            if (t < 6.8) return { steer: -1, throttle: 0.6, brake: 0, handbrake: true };
            if (t < 8.5) return { steer: 0.4, throttle: 1, brake: 0, handbrake: false };
            return { steer: 0, throttle: 1, brake: 0, handbrake: false };
        };
        player.on("collision", (e) => console.log("[city] collision, impulse " + e.impulse.toFixed(0)));
        player.on("gear", (e) => console.log("[city] gear " + e.gear));
    }

    // The light of the hour: which skies, where the sun is (its azimuth follows the hour, its height is the HDRI's)
    function lighting(hour) {
        const K = [[0, "night"], [5.5, "night"], [7, "sunset"], [8.5, "day"], [16, "day"], [17.5, "sunset"], [19, "sunset"], [20.5, "night"], [24, "night"]];
        let i = 0;
        while (i < K.length - 2 && hour >= K[i + 1][0]) i++;
        const [h0, a] = K[i], [h1, b] = K[i + 1];
        const t = h1 > h0 ? ss(h0, h1, hour) : 0;
        const A = skies[a], B = skies[b];
        const az = Math.atan2(0.8 * Math.cos((hour - 6) / 12 * Math.PI), -0.6);   // azimuth wanted: east to west over the sea
        const yawOf = (E) => Math.atan2(E.sunDir[0], -E.sunDir[2]) - az;
        // Each sky brought to a mean luminance: bright day, a darker sunset, a dark night
        const level = (E) => (E === skies.night ? 0.012 : E === skies.sunset ? 0.45 : 1.4);
        const gain = (E) => level(E) / E.mean;
        const sky = level(A) * (1 - t) + level(B) * t;
        ibl.mix(A, B, t, gain(A), gain(B), yawOf(A), yawOf(B));
        // The sun: elevation and color of the sky(s) that have one
        let el = 0, w = 0, col = [0, 0, 0];
        for (const [E, k] of [[A, 1 - t], [B, t]]) {
            if (E.noSun || k <= 0) continue;
            const e = Math.asin(E.sunDir[1]);
            el += e * k; w += k;
            const warm = ss(0.35, 0.05, e);
            const c = [1, 1 - 0.45 * warm, 1 - 0.75 * warm];
            for (let j = 0; j < 3; j++) col[j] += c[j] * k * (2.6 + 1.6 * (1 - warm));
        }
        el = w ? el / w : -0.2;
        const sunDir = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
        const night = (a == "night" ? 1 - t : 0) + (b == "night" ? t : 0);
        const golden = (a == "sunset" ? 1 - t : 0) + (b == "sunset" ? t : 0);
        return { sunDir, sunCol: col, night, sky, golden, envYaw: 0, envGain: 1, ibl, shadowOn: w > 0.05 && el > 0.01 };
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
    let lastCam = null;
    function audioState(dt) {
        const P = audio.player, L = audio.listener;
        const prevY = P.y;
        P.x = player.x; P.y = player.y; P.z = player.z;
        P.vx = player.vx; P.vz = player.vz; P.vy = dt > 0 ? (P.y - prevY) / dt : 0;
        P.speed = Math.hypot(player.vx, player.vz); P.rpm = player.rpm; P.gear = player.gear;
        P.throttle = player.throttle; P.slip = player.slip; P.brake = player.braking ? 1 : 0;
        P.handbrake = !!player.handbrakeOn;
        P.onGround = player.compression.some((c) => c > 0);
        const d = [cam.look[0] - cam.pos[0], cam.look[1] - cam.pos[1], cam.look[2] - cam.pos[2]], n = Math.hypot(...d) || 1;
        if (lastCam && dt > 0) { L.vx = (cam.pos[0] - lastCam[0]) / dt; L.vy = (cam.pos[1] - lastCam[1]) / dt; L.vz = (cam.pos[2] - lastCam[2]) / dt; }
        lastCam = cam.pos.slice();
        L.x = cam.pos[0]; L.y = cam.pos[1]; L.z = cam.pos[2]; L.fx = d[0] / n; L.fy = d[1] / n; L.fz = d[2] / n;
        audio.env.hour = state.hour; audio.env.rain = state.rain; audio.env.night = lastNight;
        if (Neon.onAudioFrame) Neon.onAudioFrame(audio);
    }
    let lastNight = 0;

    function camera(dt) {
        const f = player.forward();
        let want, look;
        if (state.camera == 0) {
            want = [player.x - f[0] * 7.2, player.y + 2.4, player.z - f[1] * 7.2];
            look = [player.x + f[0] * 4, player.y + 1.0, player.z + f[1] * 4];
        } else if (state.camera == 1) {
            want = [player.x + f[1] * 6 - f[0] * 2.5, player.y + 1.1, player.z - f[0] * 6 - f[1] * 2.5];
            look = [player.x, player.y + 0.7, player.z];
        } else {
            // In front, low, looking back at the car
            want = [player.x + f[0] * 6.5 + f[1] * 1.5, player.y + 0.9, player.z + f[1] * 6.5 - f[0] * 1.5];
            look = [player.x, player.y + 0.6, player.z];
        }
        if (!cam.pos) { cam.pos = want; cam.look = look; }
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
    function addLight(p, range, col, cone, dir, fog) {
        if (lights.n >= MAX_LIGHTS) return;
        const o = lights.n++ * 4;
        lights.pos.set([p[0], p[1], p[2], range], o);
        lights.col.set([col[0], col[1], col[2], cone], o);
        lights.dir.set([dir ? dir[0] : 0, dir ? dir[1] : -1, dir ? dir[2] : 0, fog], o);
    }
    let nearSigns = null;
    function gatherLights(env, body) {
        lights.n = 0;
        const on = Math.max(env.night, state.rain * 0.7);
        if (on > 0.02) {
            const f = player.forward();
            for (const s of [-0.62, 0.62]) {
                const p = M4.transform(body, [s, 0.75, 2.15]);
                addLight(p, 60, [260 * on, 270 * on, 300 * on], 0.84, [f[0], -0.1, f[1]], 0.5);
            }
            const tail = M4.transform(body, [0, 0.8, -2.2]);
            addLight(tail, 8, [6 * on, 0.2 * on, 0.1 * on], -2, null, 0.4);
            // The headlights of the 4 cars of the traffic nearest to the eye (one spot each, between its two lamps)
            const ec = cam.pos;
            const near4 = traffic.cars.map((c) => [c, (c.x - ec[0]) ** 2 + (c.z - ec[2]) ** 2]).filter((a) => a[1] < 90 * 90)
                .sort((a, b) => a[1] - b[1]).slice(0, 4);
            for (const [c] of near4) {
                const cf = c.forward();
                addLight([c.x + cf[0] * 2.3, 0.75, c.z + cf[1] * 2.3], 55, [420 * on, 430 * on, 460 * on], 0.8, [cf[0], -0.1, cf[1]], 0.35);
            }
            // The 8 lamps nearest to the eye
            const P = CITY.PITCH, Rd = CITY.ROAD, near = [];
            const e = cam.pos;
            const ix = Math.round(e[0] / P) * P, jz = Math.round(e[2] / P) * P;
            for (let k = -3; k <= 3; k++) {
                const z = Math.round(e[2] / 30) * 30 + k * 30, x = Math.round(e[0] / 30) * 30 + k * 30;
                const skip = (v) => Math.abs(v - Math.round(v / P) * P) < Rd + CITY.SIDEWALK + 1;
                if (!skip(z) && z < -1 && z > -CITY.ROWS * P) for (const sx of [-1, 1]) near.push([ix + sx * (Rd - 0.6), 6, z]);
                if (!skip(x) && Math.abs(x) <= CITY.COLS * P && jz <= 0) for (const sz of [-1, 1]) near.push([x, 6, jz + sz * (Rd - 0.6)]);
            }
            near.sort((a, b) => ((a[0] - e[0]) ** 2 + (a[2] - e[2]) ** 2) - ((b[0] - e[0]) ** 2 + (b[2] - e[2]) ** 2));
            // Only their glow in the fog: the lamps already light the surfaces (streetLights() in the shader)
            for (const p of near.slice(0, 6)) addLight(p, 0.01, [160 * env.night, 100 * env.night, 50 * env.night], -2, null, 1);
            // The neon signs nearest to the eye: colored light on the walls and the wet road, a glow in the fog
            // (sorted again when the eye has moved 5 m)
            if (!nearSigns || Math.hypot(e[0] - nearSigns.at[0], e[2] - nearSigns.at[2]) > 5) {
                nearSigns = World.signs.filter((s) => Math.abs(s.p[0] - e[0]) < 90 && Math.abs(s.p[2] - e[2]) < 90)
                    .sort((a, b) => ((a.p[0] - e[0]) ** 2 + (a.p[2] - e[2]) ** 2) - ((b.p[0] - e[0]) ** 2 + (b.p[2] - e[2]) ** 2));
                nearSigns.at = [e[0], e[2]];
            }
            for (const s of nearSigns.slice(0, MAX_LIGHTS - lights.n)) {
                const k = s.power * env.night * 0.3;
                addLight(s.p, 8 + Math.sqrt(s.power) * 1.5, [s.col[0] * k, s.col[1] * k, s.col[2] * k], -2, null, 0.6);
            }
        }
        env.lightPos = lights.pos; env.lightCol = lights.col; env.lightDir = lights.dir; env.lightCount = lights.n;
    }

    let lastHit = 0;
    // The signal of the next crossing of the autopilot, for the log
    const signalLog = () => {
        const s = pilot.route.stops.find((s) => s.k - pilot.k > -0.5);
        return s ? "  next signal " + ["red", "yellow", "green"][Signals.state(s.i, s.j, s.ew, (Date.now() - t0) / 1000)] + " in " + (s.k - pilot.k) + " m" : "";
    };
    const t0 = Date.now();
    let last = 0, frames = 0, fpsStart = 0, worst = 0, prev = 0;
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
                (isFinite(pilot.limit) ? pilot.limit.toFixed(1) : "-") + signalLog());
            frames = 0; fpsStart = t; worst = 0;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth; H = window.innerHeight;
            R.resize(W, H);
        }
        if (!state.hold) state.hour = (state.hour + dt / state.scale) % 24;
        state.rain += (state.rainTarget - state.rain) * Math.min(1, dt * 0.8);

        if (state.autopilot && !stunt && pilot.track() > 12) {
            const i = Math.max(-CITY.COLS, Math.min(CITY.COLS, Math.round(player.x / CITY.PITCH)));
            const j = Math.max(0, Math.min(CITY.ROWS, Math.round(-player.z / CITY.PITCH)));
            pilot.route = new Route(i, j, [Math.round(player.forward()[0]) || 1, 0], CITY.LANE[0], Date.now() & 0xffff, true);
            pilot.k = 0;
            const p = pilot.route.pts[0];
            player.x = p[0]; player.z = p[1]; player.vx = player.vz = player.r = 0;
        }
        // The autopilot obeys the signals and keeps its distance, like the traffic
        pilot.limit = traffic.limit(pilot.route, pilot.k, player.x, player.z, player.forward(), Math.max(0, player.v), t, player, null);
        player.step(stunt ? stunt(t) : state.autopilot ? pilot.control(dt) : manual(), dt);
        const camF = cam.pos ? [cam.look[0] - cam.pos[0], cam.look[2] - cam.pos[2]] : player.forward(), cl = Math.hypot(camF[0], camF[1]) || 1;
        traffic.update(dt, t, player, [camF[0] / cl, camF[1] / cl]);
        const hit = traffic.collide(player);
        if (hit > 0 && t - lastHit > 0.15) {
            lastHit = t;
            player.emit("collision", { impulse: hit, speed: hit / VEHICLE.mass, intensity: Math.min(1, hit / 25000), x: player.x, y: player.y + 0.5, z: player.z, traffic: true });
        }
        camera(dt);
        audioState(dt);

        const env = lighting(state.hour);
        lastNight = env.night;
        env.time = t; env.rain = state.rain; env.eye = cam.pos;
        env.exposure = 1.0 + 1.0 * env.night;
        env.fogDensity = 0.0012 + 0.003 * state.rain + 0.0015 * env.night;
        // The fog: lit by the sky by day, by the city at night (more with the rain)
        const n = env.night, r = state.rain;
        // By day the fog follows the light of the sky (warmer at sunset), at night the city lights it
        const lv = Math.min(env.sky / 1.4, 1) * (1 - n), g = env.golden;
        env.fogColor = [lv * (0.36 + 0.06 * g) + n * (0.025 + 0.03 * r), lv * (0.34 - 0.04 * g) + n * (0.02 + 0.022 * r), lv * (0.36 - 0.1 * g) + n * (0.025 + 0.02 * r)];
        const proj = M4.perspective(cam.fov * Math.PI / 180, W / H, 0.2, 12000);
        const view = M4.lookAt(cam.pos, cam.look, [0, 1, 0]);
        env.viewProj = M4.multiply(proj, view);
        env.invViewProj = M4.invert(env.viewProj);
        env.blur = Math.max(0, Math.min(1, (Math.abs(player.v) - 16) / 30)) * 0.02;
        env.bloom = 0.5 + 0.6 * env.night;

        // Shadows: an orthographic view from the sun, around the car
        if (env.shadowOn) {
            const c = [player.x, 0, player.z], d = env.sunDir, ext = 160;
            const sv = M4.lookAt([c[0] + d[0] * 600, c[1] + d[1] * 600, c[2] + d[2] * 600], c, [0, 1, 0]);
            env.shadowMat = M4.multiply(M4.ortho(-ext, ext, -ext, ext, 1, 1400), sv);
        } else env.shadowMat = M4.identity();

        const pose = car.pose(player);
        env.models = [{ model: car.model, world: pose.world, overrides: pose.overrides, lights: player.braking ? 2 : 1 }];
        env.cars = new Float32Array(24 * 4);
        env.carCount = 1;
        const f = player.forward();
        env.cars.set([player.x, player.z, f[0], f[1]], 0);
        // The traffic: drawn when in view, in the reflection and the shadows when near
        const vp = env.viewProj;
        audio.traffic.length = 0;
        for (const c of traffic.cars) {
            const dx = c.x - cam.pos[0], dz = c.z - cam.pos[2], dist = Math.hypot(dx, dz);
            if (dist > 240) continue;
            const cw = vp[3] * c.x + vp[7] * 0.7 + vp[11] * c.z + vp[15];
            const cx = vp[0] * c.x + vp[4] * 0.7 + vp[8] * c.z + vp[12], cy = vp[1] * c.x + vp[5] * 0.7 + vp[9] * c.z + vp[13];
            const visible = cw > -4 && Math.abs(cx) < cw * 1.05 + 4 && Math.abs(cy) < cw * 1.05 + 4;
            const shadow = env.shadowOn && Math.hypot(c.x - player.x, c.z - player.z) < 90;
            if (!visible && !shadow) continue;
            const p = trafficCar.pose(c);
            env.models.push({ model: trafficCar.model, world: p.world, overrides: p.overrides, lights: c.braking ? 2 : 1, paint: c.paint,
                visible, reflect: dist < 70, shadow });
            if (env.carCount < 24) { const cf = c.forward(); env.cars.set([c.x, c.z, cf[0], cf[1]], env.carCount++ * 4); }
        }
        for (const c of traffic.cars) {
            if (Math.hypot(c.x - player.x, c.z - player.z) > 150) continue;
            const cf = c.forward();
            audio.traffic.push({ id: c.id, x: c.x, y: 0.6, z: c.z, vx: cf[0] * c.v, vy: 0, vz: cf[1] * c.v });
        }
        gatherLights(env, player.matrix());
        hud.update(dt, { player, traffic, hour: state.hour, rain: state.rain, autopilot: state.autopilot, t });
        R.frame(env, []);
    }
    requestAnimationFrame(loop);
});
