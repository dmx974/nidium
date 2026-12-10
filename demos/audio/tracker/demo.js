/*
 * The strip at the top: a starfield, copper bars that follow the channels, the logo and a sine scroller. All of
 * it is drawn again at every frame with the 2D context: rectangles, strokes and text, no image.
 */
"use strict";

(function() {

const C = TK.C;

class Demo {
    constructor(parent) {
        this.canvas = TK.layer(parent);
        this.x = 0; this.y = 0; this.w = 1; this.h = 1;
        this.stars = [];
        for (let i = 0; i < 220; i++) this.stars.push(this.star(Math.random()));
        this.bars = [];
        this.levels = new Float32Array(8);       // what the channels play, smoothed: one bar each
        this.energy = 0;                         // the level of the whole song, 0..1
        this.kick = 0;                           // a pulse at each beat
        this.text = "";
        this.scroll = 0;
        this.charW = 0;
        this.setText("NIDIUM TRACKER");
        this.logoRight = 420;
        this.limit = 0;                          // the scroller stops there (the panel of the song is at its right)
        this.frames = 0;
    }

    star(z) {
        return { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: 0.05 + z * 0.95 };
    }

    setText(s) {
        this.text = s.toUpperCase() + "      •      ";
        this.scroll = 0;
    }

    layout(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        TK.place(this.canvas, x, y, w, h);
    }

    // levels: what each channel plays (0..1), n of them; beat: true on the frame a beat starts
    frame(t, dt, levels, n, beat) {
        const w = this.w, h = this.h, ctx = TK.begin(this.canvas);
        this.frames++;
        let sum = 0;
        const B = Math.min(8, Math.max(3, n));
        for (let i = 0; i < B; i++) {
            // more channels than bars: each bar takes the loudest of its share
            let v = 0;
            for (let c = i; c < n; c += B) v = Math.max(v, levels[c]);
            this.levels[i] += (v - this.levels[i]) * (v > this.levels[i] ? 0.5 : Math.min(1, dt * 5));
            sum += this.levels[i];
        }
        const energy = Math.min(1, sum / B * 1.6);
        this.energy += (energy - this.energy) * Math.min(1, dt * 6);
        if (beat) this.kick = 1;
        this.kick *= Math.exp(-dt * 7);

        // the night
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, "#02030a");
        sky.addColorStop(0.6, "#070a1c");
        sky.addColorStop(1, "#0b1030");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);

        this.drawStars(ctx, w, h, dt);
        this.drawCopper(ctx, w, h, t, B);
        this.drawLogo(ctx, h, t);
        this.drawScroller(ctx, this.limit > 0 ? Math.min(w, this.limit) : w, h, t, dt);

        // the edge under the strip
        const edge = ctx.createLinearGradient(0, 0, w, 0);
        edge.addColorStop(0, C.copper[0]);
        edge.addColorStop(0.5, C.copper[1]);
        edge.addColorStop(1, C.fx);
        ctx.fillStyle = edge;
        ctx.fillRect(0, h - 2, w, 1);
        ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
        ctx.fillRect(0, h - 1, w, 1);
    }

    drawStars(ctx, w, h, dt) {
        const cx = w * 0.32, cy = h * 0.5, f = w * 0.42, speed = (0.11 + this.energy * 0.55 + this.kick * 0.25) * dt;
        // three passes, one per brightness: the fill style changes three times, not once per star
        const near = [], mid = [], far = [];
        for (const s of this.stars) {
            s.z -= speed;
            let sx = cx + s.x / s.z * f, sy = cy + s.y / s.z * f * 0.5;
            if (s.z <= 0.02 || sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) {
                const n = this.star(1);
                s.x = n.x; s.y = n.y; s.z = 0.7 + Math.random() * 0.3;
                sx = cx + s.x / s.z * f; sy = cy + s.y / s.z * f * 0.5;
            }
            // a streak toward the center: longer when the song is loud
            const len = Math.min(26, (1 / s.z) * (0.6 + this.energy * 5 + this.kick * 3));
            (s.z < 0.25 ? near : s.z < 0.55 ? mid : far).push(sx, sy, len, (sx - cx), (sy - cy));
        }
        const pass = (list, color, size) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = size;
            ctx.beginPath();
            for (let i = 0; i < list.length; i += 5) {
                const d = Math.hypot(list[i + 3], list[i + 4]) || 1, len = Math.max(size, list[i + 2]);
                ctx.moveTo(list[i], list[i + 1]);
                ctx.lineTo(list[i] - list[i + 3] / d * len, list[i + 1] - list[i + 4] / d * len);
            }
            ctx.stroke();
        };
        pass(far, "rgba(120, 140, 220, 0.45)", 1);
        pass(mid, "rgba(190, 205, 255, 0.75)", 1.3);
        pass(near, "#ffffff", 1.8);
    }

    drawCopper(ctx, w, h, t, B) {
        // each bar bobs on its own sine; the ones in front are drawn last, as the copper list of an Amiga would
        const order = [];
        for (let i = 0; i < B; i++) {
            const phase = t * 1.3 + i * (Math.PI * 2 / B);
            order.push({ i: i, y: h * 0.5 + Math.sin(phase) * h * 0.3, depth: Math.cos(phase) });
        }
        order.sort((a, b) => a.depth - b.depth);
        for (const b of order) {
            const level = this.levels[b.i], hue = 20 + b.i * (300 / B), half = 8 + level * 11;
            const a = Math.min(1, 0.3 + level * 0.9);
            const g = ctx.createLinearGradient(0, b.y - half, 0, b.y + half);
            g.addColorStop(0, TK.alpha(TK.hsl(hue, 1, 0.12), 0));
            g.addColorStop(0.3, TK.alpha(TK.hsl(hue, 1, 0.42), a));
            g.addColorStop(0.5, TK.alpha(TK.hsl(hue, 0.9, 0.62 + level * 0.3), Math.min(1, a + 0.1)));
            g.addColorStop(0.7, TK.alpha(TK.hsl(hue, 1, 0.42), a));
            g.addColorStop(1, TK.alpha(TK.hsl(hue, 1, 0.12), 0));
            ctx.fillStyle = g;
            ctx.fillRect(0, b.y - half, w, half * 2);
        }
    }

    drawLogo(ctx, h, t) {
        const u = Math.max(5, Math.min(9.5, (h - 62) / 6)), x = 28, y = 30, skew = 0.22, gap = u * 1.5;
        const word = "TRACKER";
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        // the shadow, then the body in copper with a light that sweeps across, then a line of light on top
        ctx.beginPath();
        const width = TK.wordPath(ctx, word, x + 3, y + 4, u, skew, gap);
        ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
        ctx.lineWidth = u * 1.25;
        ctx.stroke();

        ctx.beginPath();
        TK.wordPath(ctx, word, x, y, u, skew, gap);
        ctx.strokeStyle = "#3a1200";
        ctx.lineWidth = u * 1.25;
        ctx.stroke();
        const sweep = ((t * 0.45) % 1.6) - 0.3;
        const g = ctx.createLinearGradient(x, 0, x + width + u * 2, 0);
        const stop = (p, c) => g.addColorStop(Math.max(0, Math.min(1, p)), c);
        stop(0, C.copper[0]);
        stop(sweep - 0.12, C.copper[0]);
        stop(sweep, "#ffffff");
        stop(sweep + 0.12, C.copper[1]);
        stop(1, C.fx);
        ctx.strokeStyle = g;
        ctx.lineWidth = u * (0.78 + this.kick * 0.12);
        ctx.stroke();

        ctx.beginPath();
        TK.wordPath(ctx, word, x - 1, y - 1.5, u, skew, gap);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // "nidium", small, above the end of the word
        ctx.beginPath();
        const su = u * 0.26;
        TK.wordPath(ctx, "NIDIUM", x + u * 1.6, y - su * 6 - 7, su, skew, su * 2.2);
        ctx.strokeStyle = C.play;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        this.logoRight = x + width + u * 2.5;
        this.logoBottom = y + u * 6;
    }

    drawScroller(ctx, w, h, t, dt) {
        const size = 21, base = h - 14;
        TK.font(ctx, size, TK.MONO);
        if (!this.charW) this.charW = TK.charWidth(ctx, size) + 2;
        ctx.fontSize = size;
        const cw = this.charW, total = this.text.length * cw;
        this.scroll = (this.scroll + dt * 150) % total;
        const first = Math.floor(this.scroll / cw), count = Math.ceil(w / cw) + 2, n = this.text.length;
        for (let i = 0; i < count; i++) {
            const ch = this.text[(first + i) % n];
            if (ch === " ") continue;
            const x = i * cw - (this.scroll % cw);
            const y = base + Math.sin(t * 4.2 + x * 0.012) * 6;
            // copper letters: the hue turns along the line, the edges of the strip fade
            const fade = Math.min(1, x / 60, (w - x) / 60);
            if (fade <= 0) continue;
            ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
            ctx.fillText(ch, x + 2, y + 2);
            ctx.fillStyle = TK.alpha(TK.hsl(28 + 26 * Math.sin(t * 1.7 + x * 0.006), 1, 0.62 + 0.14 * Math.sin(t * 5 + i)), fade);
            ctx.fillText(ch, x, y);
        }
    }
}

TK.Demo = Demo;

})();
