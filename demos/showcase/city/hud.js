/*
 * Neon Bay: the HUD. Three panels of frosted glass (2D canvases whose fragment shader reads the city under them,
 * n_backdrop, blurred by its mipmaps): the minimap (bottom left, turning with the car), the speedometer (bottom
 * right: speed, an arc for the engine speed, the gear) and the clock (top left: time, weather, district, mode).
 * H hides it.
 */
"use strict";

const HUD_COL = { neon: "#ff3fd2", cyan: "#3fe8ff", text: "rgba(240, 246, 255, 0.95)", dim: "rgba(210, 225, 240, 0.55)", font: "Bahnschrift" };
const HUD_SIGNAL = ["#ff3030", "#ffb020", "#30ff90"];
const HUD_NUMBERS = Array.from({ length: 400 }, (_, i) => String(i));      // the strings of the speeds: none made per frame

// The glass: the backdrop blurred, darkened, tinted toward the neon of the city, a sheen at the top and a thin
// lit edge; what the 2D context drew goes over it, and its alpha gives the shape of the panel
const HUD_FROST = `
#ifdef GL_ES
precision highp float;
#endif
uniform vec3 u_tint;
void main(void) {
    vec2 px = 1.0 / n_BackdropRect.zw;
    vec2 q = n_BackdropCoord;
    vec3 b = texture2D(n_backdrop, q, 4.5).rgb * 0.4;
    b += texture2D(n_backdrop, q + vec2(7.0, 5.0) * px, 5.0).rgb * 0.15;
    b += texture2D(n_backdrop, q + vec2(-7.0, -5.0) * px, 5.0).rgb * 0.15;
    b += texture2D(n_backdrop, q + vec2(-5.0, 7.0) * px, 5.0).rgb * 0.15;
    b += texture2D(n_backdrop, q + vec2(5.0, -7.0) * px, 5.0).rgb * 0.15;
    vec4 ui = texture2D(n_texture, n_TexCoord);
    float inside = step(0.003, ui.a);
    vec3 glass = b * 0.5 + u_tint * 0.035 + vec3(0.03, 0.035, 0.05) * (1.0 - n_TexCoord.y);
    gl_FragColor = vec4(glass * (1.0 - ui.a) + ui.rgb, 1.0) * inside;
}`;

class HUDPanel {
    constructor(root, w, h, anchor, x, y, tint) {
        this.w = w; this.h = h; this.anchor = anchor; this.x = x; this.y = y;
        const c = this.canvas = new Canvas(w, h);
        c.position = "relative";
        root.add(c);
        this.ctx = c.getContext("2d");
        this.ctx.fontFamily = HUD_COL.font;
        try {
            const p = this.ctx.attachFragmentShader(HUD_FROST, { backdropMargin: 24 });
            p.uniform3f(p.getUniformLocation("u_tint"), tint[0], tint[1], tint[2]);
        } catch (e) { /* no backdrop (Metal): the panels are plain dark glass */ this.plain = true; }
        this.place();
    }
    place() {
        const W = window.innerWidth, H = window.innerHeight;
        this.canvas.left = Math.round(this.anchor[1] == "r" ? W - this.x - this.w : this.x);
        this.canvas.top = Math.round(this.anchor[0] == "b" ? H - this.y - this.h : this.y);
    }
    // The shape of the panel (its alpha), and its edge
    begin(r) {
        const ctx = this.ctx, w = this.w, h = this.h;
        ctx.clearRect(0, 0, w, h);
        this.round(1, 1, w - 2, h - 2, r);
        ctx.fillStyle = this.plain ? "rgba(10, 12, 20, 0.7)" : "rgba(255, 255, 255, 0.015)";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
        ctx.stroke();
    }
    round(x, y, w, h, r) {
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
        ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
        ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
        ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
    }
    text(s, x, y, size, color, align) {
        const ctx = this.ctx;
        ctx.fontSize = size;
        ctx.fillStyle = color;
        ctx.textAlign = align || "left";
        ctx.fillText(s, x, y);
    }
    show(on) { this.canvas.opacity = on ? 1 : 0; }
}

class CityHUD {
    constructor(root) {
        const pink = [1, 0.25, 0.82], cyan = [0.25, 0.9, 1];
        this.map = new HUDPanel(root, 230, 230, "bl", 22, 22, cyan);
        this.speed = new HUDPanel(root, 250, 170, "br", 22, 22, pink);
        this.clock = new HUDPanel(root, 250, 92, "tl", 22, 22, cyan);
        this.panels = [this.map, this.speed, this.clock];
        this.visible = true;
        this.clockT = 0;
        window.on("keydown", (e) => {
            if (e.keyCode == 72) { this.visible = !this.visible; for (const p of this.panels) p.show(this.visible); }
        });
        window.on("resize", () => { for (const p of this.panels) p.place(); });
    }
    // s: { player, traffic, hour, rain, autopilot, t }
    update(dt, s) {
        if (!this.visible) return;
        this.drawMap(s);
        this.drawSpeed(s);
        this.clockT -= dt;
        if (this.clockT <= 0) { this.clockT = 0.25; this.drawClock(s); }
    }

    drawMap(s) {
        const P = this.map, ctx = P.ctx, w = P.w, h = P.h, cx = w / 2, cy = h / 2 + 30, car = s.player;
        P.begin(18);
        ctx.save();
        P.round(6, 6, w - 12, h - 12, 13);
        ctx.clip();
        // Heading up: the map turns by yaw + pi around the car; 1 px = 1.4 m
        ctx.translate(cx, cy);
        ctx.rotate(car.yaw + Math.PI);
        const k = 1 / 1.4;
        ctx.scale(k, k);
        ctx.translate(-car.x, -car.z);
        const view = 260, x0 = car.x - view, x1 = car.x + view, z0 = car.z - view, z1 = car.z + view;
        // The sea and the beach
        ctx.fillStyle = "rgba(40, 120, 190, 0.35)";
        ctx.fillRect(x0, 40, x1 - x0, Math.max(0, z1 - 40));
        ctx.fillStyle = "rgba(230, 200, 150, 0.16)";
        ctx.fillRect(x0, 8, x1 - x0, 32);
        // The roads
        const Rd = CITY.ROAD, Pc = CITY.PITCH, wE = CITY.COLS * Pc, nN = -CITY.ROWS * Pc;
        ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
        for (let i = -CITY.COLS; i <= CITY.COLS; i++) ctx.fillRect(i * Pc - Rd, nN - Rd, 2 * Rd, -nN + 2 * Rd);
        for (let j = 0; j <= CITY.ROWS; j++) ctx.fillRect(-wE - Rd, -j * Pc - Rd, 2 * wE + 2 * Rd, 2 * Rd);
        // The buildings
        ctx.fillStyle = "rgba(160, 200, 255, 0.18)";
        for (let i = 0; i < World.colliders.length; i++) {
            const b = World.colliders[i];
            if (b[2] < x0 || b[0] > x1 || b[3] < z0 || b[1] > z1) continue;
            ctx.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
        }
        // The signals of the crossings near, in the color the car sees, and the traffic
        const ew = Math.abs(Math.sin(car.yaw)) > Math.abs(Math.cos(car.yaw));
        for (let i = -CITY.COLS; i <= CITY.COLS; i++) for (let j = 0; j <= CITY.ROWS; j++) {
            const nx = i * Pc, nz = -j * Pc;
            if (Math.abs(nx - car.x) > view || Math.abs(nz - car.z) > view || !Signals.has(i, j)) continue;
            ctx.fillStyle = HUD_SIGNAL[Signals.state(i, j, ew, s.t)];
            ctx.beginPath(); ctx.arc(nx, nz, 5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = HUD_COL.cyan;
        for (let i = 0; i < s.traffic.cars.length; i++) {
            const c = s.traffic.cars[i];
            if (Math.abs(c.x - car.x) > view || Math.abs(c.z - car.z) > view) continue;
            ctx.beginPath(); ctx.arc(c.x, c.z, 3.5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
        // The car: an arrow pointing up, and north
        ctx.fillStyle = HUD_COL.neon;
        ctx.beginPath(); ctx.moveTo(cx, cy - 10); ctx.lineTo(cx + 7, cy + 7); ctx.lineTo(cx, cy + 3); ctx.lineTo(cx - 7, cy + 7); ctx.closePath(); ctx.fill();
        // North (-z) turned like the map: R(yaw + pi) (0, -1) = (sin, -cos)
        const th = car.yaw + Math.PI, r = 80, ox = cx + Math.sin(th) * r, oy = cy - Math.cos(th) * r;
        if (ox > 16 && ox < w - 16 && oy > 18 && oy < h - 10) P.text("N", ox, oy + 5, 13, HUD_COL.dim, "center");
    }

    drawSpeed(s) {
        const P = this.speed, ctx = P.ctx, w = P.w, h = P.h, car = s.player;
        P.begin(18);
        const kmh = Math.abs(car.v) * 3.6, rpm = car.rpm, red = 6500, max = 7500;
        // The arc of the engine speed, red at the end
        const cx = 78, cy = 92, r = 56, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
        ctx.lineWidth = 7;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
        ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
        ctx.strokeStyle = "rgba(255, 60, 80, 0.45)";
        ctx.beginPath(); ctx.arc(cx, cy, r, a0 + (a1 - a0) * red / max, a1); ctx.stroke();
        const ar = a0 + (a1 - a0) * Math.min(1, rpm / max);
        ctx.strokeStyle = rpm > red ? "#ff4060" : HUD_COL.neon;
        ctx.beginPath(); ctx.arc(cx, cy, r, a0, ar); ctx.stroke();
        for (let k = 0; k <= 7; k++) {
            const a = a0 + (a1 - a0) * k / 7.5, c = Math.cos(a), sn = Math.sin(a);
            ctx.lineWidth = 2; ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
            ctx.beginPath(); ctx.moveTo(cx + c * (r - 13), cy + sn * (r - 13)); ctx.lineTo(cx + c * (r - 7), cy + sn * (r - 7)); ctx.stroke();
        }
        P.text(car.v < -0.3 ? "R" : HUD_NUMBERS[car.gear], cx, cy + 14, 40, HUD_COL.text, "center");
        P.text("x1000 RPM", cx, cy + 46, 10, HUD_COL.dim, "center");
        // The speed
        P.text(HUD_NUMBERS[Math.min(399, Math.round(kmh))], w - 22, 88, 58, HUD_COL.text, "right");
        P.text("KM/H", w - 24, 110, 13, HUD_COL.dim, "right");
        // Throttle and brake
        const bx = 150, bw = w - 22 - bx;
        ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
        ctx.fillRect(bx, 128, bw, 4); ctx.fillRect(bx, 140, bw, 4);
        ctx.fillStyle = HUD_COL.cyan; ctx.fillRect(bx, 128, bw * Math.max(0, Math.min(1, car.throttle)), 4);
        ctx.fillStyle = "#ff4060"; ctx.fillRect(bx, 140, car.braking ? bw : 0, 4);
        P.text(s.autopilot ? "AUTOPILOT" : "MANUAL", w - 22, 160, 11, s.autopilot ? HUD_COL.cyan : HUD_COL.dim, "right");
    }

    drawClock(s) {
        const P = this.clock, w = P.w;
        P.begin(16);
        const hh = Math.floor(s.hour), mm = Math.floor((s.hour - hh) * 60);
        P.text((hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm, 18, 48, 36, HUD_COL.text);
        const night = s.hour < 6 || s.hour > 20, dusk = !night && (s.hour < 8 || s.hour > 17);
        P.text(s.rain > 0.5 ? "RAIN" : night ? "CLEAR NIGHT" : dusk ? "GOLDEN HOUR" : "SUNNY", w - 18, 34, 13, HUD_COL.cyan, "right");
        const car = s.player;
        const district = car.z > -25 ? "SEAFRONT" : Math.hypot(car.x, car.z + 270) < 200 ? "DOWNTOWN" : car.x < 0 ? "WEST HILLS" : "EAST DOCKS";
        P.text(district, w - 18, 54, 13, HUD_COL.text, "right");
        P.text("WASD drive  B horn  P auto  R rain  T time  C cam  H hud", 18, 78, 10, HUD_COL.dim);
    }
}
