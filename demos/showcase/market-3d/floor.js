/*
 * Meridian Exchange: the floor. One WebGL canvas for the three desks (the order book as a landscape, the candles
 * of glass, the sphere of 1024 tickers), the camera rig and the HDR frame of Helios Command, the market that
 * feeds them 20 times per second, and the 2D layers above.
 */
"use strict";

const DESKS = [
    { id: "book", name: "DEPTH", sub: "ORDER BOOK // L2", center: [10, -5, 8], at: [10, 0, 0], dist: 124, min: 44, max: 150, yaw: -0.42, pitch: 0.52, minPitch: 0.1, sway: 0.3, range: 16, fall: 80 },
    { id: "tape", name: "CANDLES", sub: "PRICE ACTION", center: [39, 20, -64], at: [30, 14, -64], dist: 82, min: 30, max: 125, yaw: 0.52, pitch: 0.2, minPitch: -0.06, sway: 0.3, range: 16, fall: 80 },
    { id: "globe", name: "HEAT MAP", sub: "1024 TICKERS", center: [-58, 6, -6], dist: 62, min: 26, max: 90, yaw: 0.35, pitch: 0.18, minPitch: -0.6, range: 9, fall: 60 },
    { id: "floor", name: "FLOOR", sub: "ALL DESKS", center: [-2, 3, -22], dist: 186, min: 130, max: 260, yaw: 0, pitch: 0.33, minPitch: 0.1, sway: 0.25, range: 90, fall: 240 }
];

// What is behind everything: a dark hall, a haze on the horizon, columns of figures far away
const HALL_FS = `
precision highp float;
uniform float u_time;
varying vec3 v_dir;
float hash11(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
    vec3 d = normalize(v_dir);
    float h = d.y;
    vec3 col = mix(vec3(0.008, 0.016, 0.032), vec3(0.0, 0.002, 0.005), smoothstep(-0.25, 0.7, h));
    col += vec3(0.015, 0.05, 0.10) * exp(-abs(h + 0.04) * 7.0);
    float a = atan(d.z, d.x) * 70.0, id = floor(a);
    float y = h * 130.0 + u_time * (0.4 + hash11(id + 7.0) * 1.6);
    float lit = step(0.5, hash11(id)) * step(0.45, hash21(vec2(id, floor(y))));
    float cell = step(abs(fract(a) - 0.5), 0.28) * step(abs(fract(y) - 0.5), 0.3);
    col += vec3(0.04, 0.32, 0.5) * lit * cell * 0.07 * exp(-abs(h - 0.05) * 5.0) * (0.5 + hash21(vec2(id, floor(y) + 3.0)));
    gl_FragColor = vec4(col, 1.0);
}
`;

window.addEventListener("ready", () => {
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;
    const canvas = new Canvas(W, H);
    Object.assign(canvas, { position: "relative", left: 0, top: 0 });
    root.add(canvas);
    const gl = GX.context(canvas);

    const market = new Market(11);
    const cam = new Camera();
    console.log("[market] " + (GX.gl2 ? "WebGL 2" : "WebGL 1") + (GX.samples ? ", " + GX.samples + " samples" : "") + (GX.instancing ? "" : ", no instances"));
    const post = new Post(gl);
    const space = new Space(gl);
    space.buildDeck(DESKS.filter((d) => d.id != "floor"));
    const hall = GX.program(gl, SKY_VS, HALL_FS, "hall");
    const book = new BookView(gl, market, DESKS[0].at);
    const candles = new CandleView(gl, market, DESKS[1].at);
    const sphere = new HeatSphere(gl, market, DESKS[2].center, 15);
    sphere.sel = market.focus.id;
    const frame = { cam, time: 0, dt: 0, res: [W, H] };

    function resize() {
        canvas.width = W;
        canvas.height = H;
        // In points: what is a size on the screen has the same one whatever the pixels of the display (GX.ratio)
        frame.res = [W, H];
        post.resize(gl.drawingBufferWidth, gl.drawingBufferHeight);
        cam.w = W;
        cam.h = H;
        cam.aspect = W / H;
    }
    resize();

    let desk = null;
    const rig = new Rig(root, cam, post, DESKS, { move: (x, y) => desk.onMove(x, y), click: (x, y) => desk.onClick(x, y) });
    rig.update(0);
    const room = { cam, post, market, book, candles, sphere, view: rig, stations: DESKS, flyTo: (id) => rig.flyTo(id), time: 0, fps: 0 };
    desk = new Desk(root, room);
    Helios.room = room;
    Helios.market = market;
    Helios.flyTo = room.flyTo;
    Helios.station = () => rig.station.id;

    // --station=globe starts on a desk
    const arg = (name) => { const a = process.argv.find((s) => s.startsWith("--" + name + "=")); return a ? a.slice(name.length + 3) : ""; };
    if (arg("station")) setTimeout(() => rig.flyTo(arg("station")), 300);
    // --selftest: clicks through the floor with simulated mouse events and prints what the bus says
    if (process.argv.indexOf("--selftest") != -1) {
        Helios.on("*", (e) => { if (!/hover|trade|candle|wall/.test(e.type)) console.log("[market] event " + e.type + " " + JSON.stringify(e).slice(0, 150)); });
        const click = (x, y) => { window.simulateMouse("move", x, y); window.simulateMouse("down", x, y, 0); window.simulateMouse("up", x, y, 0); };
        const button = (i) => click(desk.bar.buttons[i].x + 40, desk.bar.buttons[i].y + 20);
        const on = (pos) => { const p = cam.project(pos); click(Math.round(p[0]), Math.round(p[1])); };
        const sizes = () => [["scene", canvas.width, canvas.height], ["overlay", desk.overlay.canvas.width, desk.overlay.canvas.height],
            ["camera", cam.w, cam.h], ["post", Math.round(post.w / GX.ratio), Math.round(post.h / GX.ratio)]];
        const steps = [[1500, () => rig.exercise("market", sizes)], [5500, () => button(1)], [9500, () => on(candles.world(40, market.candles[40].c, 0))],
            [11000, () => button(2)], [15000, () => click(Math.round(W / 2 + 20), Math.round(H / 2))], [17000, () => button(3)],
            [21000, () => on(DESKS[0].at)], [25500, () => console.log("[market] selftest done on " + rig.station.id + ", focus " + market.focus.sym)]];
        for (const s of steps) setTimeout(s[1], s[0]);
    }

    let frames = 0, fpsStart = 0, last = 0, acc = 0;
    const t0 = Date.now(), quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

    function loop() {
        requestAnimationFrame(loop);
        const t = (Date.now() - t0) / 1000;
        const dt = last ? Math.min(0.1, t - last) : 1 / 60;
        last = t;
        frames++;
        if (t - fpsStart >= 1) {
            room.fps = Math.round(frames / (t - fpsStart));
            console.log("[market] fps " + room.fps);
            frames = 0;
            fpsStart = t;
        }
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            resize();
        }
        // The market: 20 ticks per second, whatever the frame rate
        acc += dt;
        for (let n = 0; acc >= TICK && n < 4; n++, acc -= TICK) market.tick();
        if (acc > TICK) acc = 0;

        rig.update(dt);
        room.time = frame.time = t;
        frame.dt = dt;
        const see = { book: cam.sees(book.center, 60), tape: cam.sees(candles.center, 45), globe: cam.sees(sphere.center, 24) };
        book.update(t, dt, acc / TICK);
        candles.update(t, dt, see.tape);
        sphere.update(t, dt);

        post.begin();
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.depthMask(false);
        gl.useProgram(hall.p);
        GX.set(gl, hall, { u_invVP: cam.invViewProj, u_time: t });
        GX.draw(gl, hall, quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);
        gl.depthMask(true);
        if (see.book) book.drawOpaque(frame);
        if (see.tape) candles.drawOpaque(frame);
        if (see.globe) sphere.drawOpaque(frame);

        // Everything that glows: added, tested against the depth of what is opaque, without writing its own
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        space.drawDeck(frame);
        if (see.book) book.drawGlow(frame);
        if (see.tape) candles.drawGlow(frame);
        if (see.globe) sphere.drawGlow(frame);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        post.flash = Math.max(0, post.flash - dt * 1.6);
        post.end(cam, t);
        desk.update(t, dt);
    }
    Helios.emit("boot", {});
    requestAnimationFrame(loop);
});
