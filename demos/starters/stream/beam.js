/*
    Beam, a live-streaming starter: channels, a procedural "live video"
    (a parallax runner scene drawn by one canvas), a fast generated chat,
    clips and a raid.
*/
{
    const Elements = require("Elements");

    let seed = 77;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const hash = (n) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
    const fmtN = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

    /* ------------------------------------------------------------ channels */

    const THEMES = [
        { skyTop: "#1b1464", skyBot: "#ff8a5c", sun: "#ffd27a", far: "#5b3b8c", mid: "#3d2a6b", near: "#2a1d4d", ground: "#1d1236", top: "#7a5cff", acc: "#ffd54a", hero: "#ff5c8a", stars: 0 },
        { skyTop: "#020617", skyBot: "#1e3a8a", sun: "#e2e8f0", far: "#1e293b", mid: "#172033", near: "#0f172a", ground: "#0b1120", top: "#38bdf8", acc: "#fde047", hero: "#a5f3fc", stars: 1 },
        { skyTop: "#38bdf8", skyBot: "#fef3c7", sun: "#fde047", far: "#a3d9a5", mid: "#6bbf73", near: "#3f9b52", ground: "#2f7d44", top: "#22c55e", acc: "#f59e0b", hero: "#ef4444", stars: 0 },
        { skyTop: "#fb923c", skyBot: "#fde68a", sun: "#fff7ed", far: "#d97706", mid: "#b45309", near: "#92400e", ground: "#78350f", top: "#f97316", acc: "#fef08a", hero: "#1d4ed8", stars: 0 },
        { skyTop: "#0f0524", skyBot: "#be185d", sun: "#f0abfc", far: "#4c1d95", mid: "#3b0764", near: "#2e1065", ground: "#1a0536", top: "#e879f9", acc: "#67e8f9", hero: "#facc15", stars: 1 },
        { skyTop: "#0c4a6e", skyBot: "#bae6fd", sun: "#ffffff", far: "#cbd5e1", mid: "#94a3b8", near: "#64748b", ground: "#e2e8f0", top: "#7dd3fc", acc: "#f43f5e", hero: "#0f172a", stars: 0 }
    ];
    const CHANNELS = [
        ["Pixelwave", "Sunset Sprint", 12840], ["NightOwlGG", "Midnight Marathon", 8412], ["MossyTV", "Green Hills Speedrun", 5120],
        ["DustyBoots", "Desert Dash 100%", 3321], ["NeonVibes", "Synth City Run", 2987], ["FrostByte", "Glacier Gauntlet", 1544],
        ["CobaltCat", "Chill Runner", 903], ["Lumenfox", "Hard Mode Attempt", 411]
    ].map((c, i) => ({ id: i, name: c[0], title: c[1], viewers: c[2], theme: THEMES[i % THEMES.length], game: "Runner Quest", t0: i * 37 }));

    /* ------------------------------------------------------------- scene */

    /* The picture at time t (seconds): a pure function, so a clip can redraw its frames */
    function scene(ctx, w, h, t, th, hud) {
        const u = h / 460, v = 150 * u;
        const gy = h * 0.78;
        const g = ctx.createLinearGradient(0, 0, 0, gy);
        g.addColorStop(0, th.skyTop); g.addColorStop(1, th.skyBot);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        if (th.stars) {
            ctx.fillStyle = "#ffffff";
            for (let i = 0; i < 40; i++) {
                const tw = 0.5 + 0.5 * Math.sin(t * 2 + i * 7);
                ctx.globalAlpha = 0.3 + tw * 0.6;
                ctx.fillRect(hash(i) * w, hash(i + 99) * gy * 0.7, 1.6 * u + 0.5, 1.6 * u + 0.5);
            }
            ctx.globalAlpha = 1;
        }
        /* Sun or moon with its glow */
        const sx = w * 0.72, sy = h * 0.28;
        ctx.fillStyle = th.sun;
        for (let k = 3; k >= 1; k--) { ctx.globalAlpha = 0.1 * (4 - k); ctx.beginPath(); ctx.arc(sx, sy, 44 * u * (1 + k * 0.45), 0, Math.PI * 2); ctx.fill(); }
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(sx, sy, 40 * u, 0, Math.PI * 2); ctx.fill();
        /* Clouds */
        ctx.fillStyle = "rgba(255,255,255,0.16)";
        for (let i = 0; i < 4; i++) {
            const cx = ((hash(i + 5) * w * 1.4 - t * v * 0.06 * (1 + i * 0.2)) % (w * 1.4) + w * 1.4) % (w * 1.4) - w * 0.2;
            ctx.fillRect(cx, h * (0.12 + i * 0.07), 90 * u, 14 * u, 7 * u);
            ctx.fillRect(cx + 20 * u, h * (0.12 + i * 0.07) - 8 * u, 50 * u, 14 * u, 7 * u);
        }
        /* Three layers of mountains, each scrolling at its own speed */
        const layers = [[th.far, 0.1, 0.62, 70, 0.006], [th.mid, 0.25, 0.7, 55, 0.009], [th.near, 0.5, 0.78, 38, 0.013]];
        layers.forEach(([col, sp, base, amp, f], k) => {
            const off = t * v * sp;
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(0, gy);
            for (let x = 0; x <= w + 24; x += 24) {
                const xx = (x + off) / u;
                const y = h * base - u * amp * (Math.sin(xx * f * 5) + 0.6 * Math.sin(xx * f * 11 + k) + 1.1) * 0.5;
                ctx.lineTo(x, y);
            }
            ctx.lineTo(w + 24, gy);
            ctx.closePath();
            ctx.fill();
        });
        /* Ground */
        ctx.fillStyle = th.ground;
        ctx.fillRect(0, gy, w, h - gy);
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        const tile = 60 * u, goff = (t * v) % (tile * 2);
        for (let x = -goff; x < w; x += tile * 2) ctx.fillRect(x, gy, tile, h - gy);
        ctx.fillStyle = th.near;
        ctx.fillRect(0, gy - 3 * u, w, 5 * u);
        /* The runner, the crates it jumps over and the coins */
        const rx = w * 0.26, dist = t * v;
        let jump = 0;
        const gap = 430 * u;
        for (let n = Math.floor((dist - 200 * u) / gap); n < Math.floor((dist + w) / gap) + 2; n++) {
            const wx = n * gap + hash(n) * 160 * u + 300 * u;
            const sxo = wx - dist + rx * 0;
            const d = sxo - rx;
            if (d > -50 * u && d < 140 * u) jump = Math.max(jump, Math.sin(Math.PI * (140 * u - d) / (190 * u)) * 92 * u);
            /* Crate or spike */
            if (sxo > -60 * u && sxo < w + 60 * u) {
                const s = 34 * u;
                if (hash(n + 50) < 0.5) {
                    ctx.fillStyle = th.acc;
                    ctx.fillRect(sxo, gy - s, s, s, 4 * u);
                    ctx.strokeStyle = th.ground; ctx.lineWidth = 2 * u;
                    ctx.beginPath(); ctx.moveTo(sxo + 3 * u, gy - s + 3 * u); ctx.lineTo(sxo + s - 3 * u, gy - 3 * u); ctx.moveTo(sxo + s - 3 * u, gy - s + 3 * u); ctx.lineTo(sxo + 3 * u, gy - 3 * u); ctx.stroke();
                } else {
                    ctx.fillStyle = th.top;
                    ctx.beginPath(); ctx.moveTo(sxo, gy); ctx.lineTo(sxo + s / 2, gy - s * 1.2); ctx.lineTo(sxo + s, gy); ctx.closePath(); ctx.fill();
                }
            }
            /* A row of coins after it */
            for (let c = 0; c < 4; c++) {
                const cx = wx + (90 + c * 34) * u - dist;
                if (cx < rx - 10 * u || cx > w + 20 * u) continue;
                const cy = gy - (62 + Math.sin(c * 0.9 + t * 4) * 8 + Math.sin(c / 3 * Math.PI) * 34) * u;
                const sq = Math.abs(Math.cos(t * 5 + c));
                ctx.fillStyle = "#fde047";
                ctx.beginPath(); ctx.ellipse ? ctx.ellipse(cx, cy, 8 * u * Math.max(0.2, sq), 8 * u, 0, 0, Math.PI * 2) : ctx.arc(cx, cy, 8 * u, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        const run = jump > 1 ? 0 : 1;
        const ry = gy - jump;
        /* Shadow, legs, body, head, scarf */
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.fillRect(rx - 14 * u * (1 - jump / (200 * u)), gy - 2 * u, 28 * u * (1 - jump / (200 * u)), 4 * u, 2 * u);
        ctx.strokeStyle = th.ground; ctx.lineWidth = 6 * u; ctx.lineCap = "round";
        const sw = Math.sin(t * 15) * 10 * u * run;
        ctx.beginPath(); ctx.moveTo(rx - 4 * u, ry - 14 * u); ctx.lineTo(rx - 4 * u - sw, ry); ctx.moveTo(rx + 4 * u, ry - 14 * u); ctx.lineTo(rx + 4 * u + sw, ry); ctx.stroke();
        ctx.fillStyle = th.hero;
        ctx.fillRect(rx - 11 * u, ry - 42 * u, 22 * u, 30 * u, 8 * u);
        ctx.fillStyle = "#fde7c8";
        ctx.beginPath(); ctx.arc(rx, ry - 52 * u, 10 * u, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#111";
        ctx.fillRect(rx + 3 * u, ry - 54 * u, 3 * u, 3 * u);
        ctx.strokeStyle = th.acc; ctx.lineWidth = 5 * u;
        ctx.beginPath(); ctx.moveTo(rx - 9 * u, ry - 40 * u);
        ctx.lineTo(rx - 30 * u, ry - 36 * u + Math.sin(t * 12) * 5 * u); ctx.stroke();
        /* Dust */
        ctx.fillStyle = "rgba(255,255,255,0.25)";
        if (!jump) for (let i = 0; i < 5; i++) { const q = (t * 3 + i * 0.2) % 1; ctx.beginPath(); ctx.arc(rx - 14 * u - q * 50 * u, gy - 4 * u - q * 12 * u, (1 - q) * 4 * u, 0, Math.PI * 2); ctx.fill(); }
        if (hud) {
            const score = Math.max(0, Math.floor((dist - 300 * u) / gap)) * 4;
            ctx.fillStyle = "rgba(0,0,0,0.35)";
            ctx.fillRect(w - 130 * u, 14 * u, 116 * u, 28 * u, 8 * u);
            UI.setFont(ctx, { fontSize: Math.max(10, 14 * u), fontFamily: UI.theme.fontFamilyStrong });
            ctx.fillStyle = "#fde047";
            ctx.textBaseline = "middle";
            ctx.fillText("COINS " + score, w - 120 * u, 28 * u);
        }
    }

    /* ---------------------------------------------------------- the video */

    class Video extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.ch = CHANNELS[0];
            this.t0 = Date.now();
            this.raid = null; this.flash = 0; this.live = true;
            this.style.flexShrink = 0;
        }
        time() { return (Date.now() - this.t0) / 1000 + this.ch.t0; }
        paint(ctx, w, h) {
            const t = this.time();
            scene(ctx, w, h, t, this.ch.theme, true);
            const now = Date.now(), u = h / 460;
            /* LIVE badge and viewers */
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#e91916";
            ctx.fillRect(14 * u, 14 * u, 52 * u, 24 * u, 5 * u);
            UI.setFont(ctx, { fontSize: Math.max(10, 13 * u), fontFamily: UI.theme.fontFamilyStrong });
            ctx.fillStyle = "#fff";
            ctx.fillText("LIVE", 24 * u, 26.5 * u);
            ctx.fillStyle = "rgba(0,0,0,0.5)";
            const vs = fmtN(this.ch.viewers);
            ctx.fillRect(72 * u, 14 * u, 30 * u + ctx.measureText(vs).width + 8, 24 * u, 5 * u);
            ctx.fillStyle = "#fff";
            ctx.fillText(vs, 100 * u, 26.5 * u);
            ctx.fillStyle = "#e91916";
            ctx.beginPath(); ctx.arc(87 * u, 26 * u, 4 * u, 0, Math.PI * 2); ctx.fill();
            /* The raid */
            if (this.raid) {
                const r = this.raid, k = (now - r.t0) / 5200;
                if (k >= 1) { this.raid = null; this.emit("raidend", r); }
                else {
                    const dim = k < 0.1 ? k * 10 : k > 0.9 ? (1 - k) * 10 : 1;
                    ctx.fillStyle = "rgba(10,6,24," + (0.45 * dim).toFixed(3) + ")";
                    ctx.fillRect(0, 0, w, h);
                    /* The raiders cross the screen along arcs */
                    for (let i = 0; i < 70; i++) {
                        const delay = hash(i) * 0.45, q = Math.max(0, Math.min(1, (k - delay * 0.8) / 0.55));
                        if (q <= 0 || q >= 1) continue;
                        const px = -30 + (w + 60) * q, py = h * (0.25 + hash(i + 20) * 0.55) - Math.sin(q * Math.PI) * h * 0.18 * (0.4 + hash(i + 40));
                        for (let tr = 4; tr >= 1; tr--) {
                            ctx.globalAlpha = 0.12 * (5 - tr);
                            ctx.fillStyle = THEMES[i % THEMES.length].top;
                            ctx.beginPath(); ctx.arc(px - tr * 9 * u, py + Math.sin(tr) * 2, (9 - tr) * u, 0, Math.PI * 2); ctx.fill();
                        }
                        ctx.globalAlpha = 1;
                        ctx.fillStyle = THEMES[(i + 2) % THEMES.length].hero;
                        ctx.beginPath(); ctx.arc(px, py, 10 * u, 0, Math.PI * 2); ctx.fill();
                        ctx.fillStyle = "#fff";
                        ctx.fillRect(px - 4 * u, py - 3 * u, 3 * u, 4 * u); ctx.fillRect(px + 2 * u, py - 3 * u, 3 * u, 4 * u);
                    }
                    /* Shock rings and the title */
                    for (let i = 0; i < 3; i++) {
                        const q = (k * 2.2 + i / 3) % 1;
                        ctx.strokeStyle = "rgba(255,255,255," + (0.5 * (1 - q) * dim).toFixed(3) + ")";
                        ctx.lineWidth = 4 * u;
                        ctx.beginPath(); ctx.arc(w / 2, h * 0.42, 40 * u + q * 220 * u, 0, Math.PI * 2); ctx.stroke();
                    }
                    const pop = 1 + 0.12 * Math.sin(k * 30) * Math.max(0, 1 - k * 3);
                    const fs = Math.max(16, 50 * u * pop * (k < 0.08 ? k / 0.08 : 1));
                    UI.setFont(ctx, { fontSize: fs, fontFamily: UI.theme.fontFamilyStrong });
                    ctx.globalAlpha = dim;
                    const title = "RAID!";
                    ctx.fillStyle = "#fff";
                    ctx.fillText(title, w / 2 - ctx.measureText(title).width / 2, h * 0.38);
                    UI.setFont(ctx, { fontSize: Math.max(11, 18 * u), fontFamily: UI.theme.fontFamilyStrong });
                    const sub = r.name + " is raiding with " + fmtN(r.count) + " viewers";
                    ctx.fillText(sub, w / 2 - ctx.measureText(sub).width / 2, h * 0.38 + 46 * u);
                    ctx.globalAlpha = 1;
                }
            }
            /* The flash of a clip */
            if (this.flash > 0) {
                const f = Math.max(0, 1 - (now - this.flash) / 450);
                if (f <= 0) this.flash = 0;
                else {
                    ctx.fillStyle = "rgba(255,255,255," + (0.7 * f).toFixed(3) + ")";
                    ctx.fillRect(0, 0, w, h);
                    UI.setFont(ctx, { fontSize: Math.max(12, 20 * u), fontFamily: UI.theme.fontFamilyStrong });
                    ctx.fillStyle = "rgba(20,20,20," + f.toFixed(3) + ")";
                    ctx.fillText("CLIP SAVED", w / 2 - ctx.measureText("CLIP SAVED").width / 2, h / 2);
                }
            }
            this._uiRepaintSoon && this._uiRepaintSoon();
        }
    }

    /* ---------------------------------------------------------------- chat */

    const NAMES = ["pixelpanda", "xXrunnerXx", "mossy_moss", "calicocat", "QuietStorm", "bytebard", "nova_nine", "toastybun", "lagwizard", "frostbyte42", "cosmicCarl", "mellowmango", "dashdan", "tinyTitan", "owlette", "zenzebra", "jumpy_joe", "gigaGnome", "brewbird", "sleepyfox"];
    const COLORS = ["#ff6b6b", "#4ecdc4", "#ffd93d", "#a78bfa", "#60a5fa", "#f472b6", "#34d399", "#fb923c", "#c084fc", "#38bdf8"];
    const LINES = ["gg", "LOL :kek:", ":pog: that jump", "nice run :fire:", "let's gooo", ":heart: love this stream", "first time here, this is great", "how many coins is that", "no way he made it", ":kek: :kek: :kek:", "the music is so good", "W streamer", "clip that!", ":pog:", "this level is cursed :kek:", "chat is moving so fast", "ok that was clean", "hi from the other side of the world :smile:", "speedrun pace?", ":fire: :fire:", "do the next one blind", "ez", "monkaS the spikes", "the parallax is so pretty", ":smile: good vibes only", "unreal :pog: :pog:", "back to back!", "I can't look :kek:", "mods, ban the crates", "wait what", "more coins please :heart:"];
    const BADGES = ["mod", "sub", "vip"];

    function drawEmote(ctx, kind, x, y, s) {
        const r = s / 2, cx = x + r, cy = y + r;
        if (kind == "heart") {
            ctx.fillStyle = "#ff4d6d";
            ctx.beginPath(); ctx.arc(cx - r * 0.5, cy - r * 0.2, r * 0.55, 0, Math.PI * 2); ctx.arc(cx + r * 0.5, cy - r * 0.2, r * 0.55, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.moveTo(cx - r * 0.98, cy + r * 0.02); ctx.lineTo(cx, cy + r * 0.95); ctx.lineTo(cx + r * 0.98, cy + r * 0.02); ctx.closePath(); ctx.fill();
            return;
        }
        if (kind == "fire") {
            ctx.fillStyle = "#ff7a1a";
            ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.8, cy + r * 0.2); ctx.lineTo(cx + r * 0.4, cy + r); ctx.lineTo(cx - r * 0.4, cy + r); ctx.lineTo(cx - r * 0.8, cy + r * 0.2); ctx.closePath(); ctx.fill();
            ctx.fillStyle = "#ffd23f";
            ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.2); ctx.lineTo(cx + r * 0.4, cy + r * 0.45); ctx.lineTo(cx + r * 0.2, cy + r * 0.9); ctx.lineTo(cx - r * 0.2, cy + r * 0.9); ctx.lineTo(cx - r * 0.4, cy + r * 0.45); ctx.closePath(); ctx.fill();
            return;
        }
        ctx.fillStyle = "#ffcf33";
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#3b2a05"; ctx.strokeStyle = "#3b2a05"; ctx.lineWidth = Math.max(1, s * 0.08);
        if (kind == "pog") {
            ctx.beginPath(); ctx.arc(cx - r * 0.38, cy - r * 0.25, r * 0.17, 0, Math.PI * 2); ctx.arc(cx + r * 0.38, cy - r * 0.25, r * 0.17, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.ellipse ? ctx.ellipse(cx, cy + r * 0.42, r * 0.26, r * 0.36, 0, 0, Math.PI * 2) : ctx.arc(cx, cy + r * 0.42, r * 0.3, 0, Math.PI * 2);
            ctx.fill();
        } else if (kind == "kek") {
            ctx.beginPath(); ctx.moveTo(cx - r * 0.6, cy - r * 0.3); ctx.lineTo(cx - r * 0.2, cy - r * 0.1); ctx.moveTo(cx + r * 0.6, cy - r * 0.3); ctx.lineTo(cx + r * 0.2, cy - r * 0.1); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(cx - r * 0.6, cy + r * 0.2); ctx.lineTo(cx + r * 0.6, cy + r * 0.2); ctx.lineTo(cx, cy + r * 0.8); ctx.closePath(); ctx.fill();
            ctx.fillStyle = "#38bdf8";
            ctx.beginPath(); ctx.arc(cx - r * 0.85, cy + r * 0.1, r * 0.16, 0, Math.PI * 2); ctx.arc(cx + r * 0.85, cy + r * 0.1, r * 0.16, 0, Math.PI * 2); ctx.fill();
        } else {
            ctx.beginPath(); ctx.arc(cx - r * 0.35, cy - r * 0.25, r * 0.14, 0, Math.PI * 2); ctx.arc(cx + r * 0.35, cy - r * 0.25, r * 0.14, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(cx, cy + r * 0.05, r * 0.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        }
    }

    function drawBadge(ctx, kind, x, y, s) {
        if (kind == "mod") {
            ctx.fillStyle = "#00ad03"; ctx.fillRect(x, y, s, s, 3);
            ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x + s * 0.25, y + s * 0.78); ctx.lineTo(x + s * 0.75, y + s * 0.22); ctx.stroke();
        } else if (kind == "sub") {
            ctx.fillStyle = "#9146ff"; ctx.fillRect(x, y, s, s, 3);
            ctx.fillStyle = "#fff"; ctx.beginPath();
            for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? s * 0.18 : s * 0.38; ctx[i ? "lineTo" : "moveTo"](x + s / 2 + Math.cos(a) * rr, y + s / 2 + Math.sin(a) * rr); }
            ctx.closePath(); ctx.fill();
        } else {
            ctx.fillStyle = "#e91e8c"; ctx.fillRect(x, y, s, s, 3);
            ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.moveTo(x + s / 2, y + s * 0.2); ctx.lineTo(x + s * 0.8, y + s / 2); ctx.lineTo(x + s / 2, y + s * 0.8); ctx.lineTo(x + s * 0.2, y + s / 2); ctx.closePath(); ctx.fill();
        }
    }

    const LH = 21, EM = 18;
    class Chat extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.msgs = [];
            this.offset = 0; this.newCount = 0; this.slide = 0;
            this._w = 340; this._h = 600; this._t = Date.now();
            this.scrollableY = true;
            this.on("scroll", (e) => { this.scrollTop = 0; this.scrollBy(-(e.relY || 0)); });
            this.style.flexGrow = 1; this.style.flexShrink = 1; this.style.flexBasis = 0;
        }
        total() { let s = 0; for (const m of this.msgs) s += m.h; return s; }
        scrollBy(dy) {
            const max = Math.max(0, this.total() - this._h + 20);
            this.offset = Math.max(0, Math.min(max, this.offset + dy));
            if (this.offset == 0) this.newCount = 0;
            this.requestPaint();
        }
        /* Wraps the message to the width of the chat */
        layout(m, ctx) {
            const maxW = this._w - 24;
            const lines = [[]];
            let x = 0;
            const f = UI.theme.fontFamily, fs = UI.theme.fontFamilyStrong;
            let prefix = 0;
            for (const b of m.badges) prefix += 17;
            if (m.user) {
                prefix += UI.measureText(m.user, { fontSize: 14, fontFamily: fs }) + UI.measureText(": ", { fontSize: 14, fontFamily: f });
            }
            x = prefix;
            m.prefix = prefix;
            for (const part of m.parts) {
                if (part.e) {
                    if (x + EM > maxW) { lines.push([]); x = 0; }
                    lines[lines.length - 1].push({ e: part.e, x });
                    x += EM + 3;
                } else {
                    for (const word of part.t.split(/(\s+)/)) {
                        if (!word) continue;
                        const wd = UI.measureText(word, { fontSize: 14, fontFamily: f });
                        if (x + wd > maxW && x > 0) { if (!word.trim()) continue; lines.push([]); x = 0; }
                        lines[lines.length - 1].push({ w: word, x });
                        x += wd;
                    }
                }
            }
            m.lines = lines;
            m.h = lines.length * LH + 6;
            m.lw = this._w;
        }
        add(m) {
            this.layout(m);
            this.msgs.push(m);
            if (this.msgs.length > 260) this.msgs.shift();
            if (this.offset > 0) { this.offset += m.h; this.newCount++; }
            else this.slide += m.h;
            this.requestPaint();
        }
        onPointerDown(e) {
            if (this.offset > 0 && e.layerY > this._h - 70) { this.offset = 0; this.newCount = 0; this.requestPaint(); }
        }
        paint(ctx, w, h) {
            const t = UI.theme, now = Date.now(), dt = Math.min(0.05, (now - this._t) / 1000);
            this._t = now;
            if (w !== this._w) { this._w = w; for (const m of this.msgs) this.layout(m); }
            this._h = h;
            this.slide *= Math.exp(-dt * 16);
            if (this.slide < 0.3) this.slide = 0;
            const f = t.fontFamily, fs = t.fontFamilyStrong;
            let y = h - 8 + this.offset + this.slide;
            ctx.textBaseline = "middle";
            for (let i = this.msgs.length - 1; i >= 0; i--) {
                const m = this.msgs[i], top = y - m.h;
                y = top;
                if (top > h) continue;
                if (top + m.h < 0) break;
                if (m.system) { ctx.fillStyle = UI.alpha(m.color, 0.16); ctx.fillRect(6, top, w - 12, m.h - 2, 6); ctx.fillStyle = m.color; ctx.fillRect(6, top, 3, m.h - 2); }
                let bx = 12;
                if (m.user) {
                    for (const b of m.badges) { drawBadge(ctx, b, bx, top + 5, 14); bx += 17; }
                    UI.setFont(ctx, { fontSize: 14, fontFamily: fs });
                    ctx.fillStyle = m.color;
                    ctx.fillText(m.user, bx, top + 3 + LH / 2);
                    bx += UI.measureText(m.user, { fontSize: 14, fontFamily: fs });
                    UI.setFont(ctx, { fontSize: 14, fontFamily: f });
                    ctx.fillStyle = t.mutedForeground;
                    ctx.fillText(": ", bx, top + 3 + LH / 2);
                }
                UI.setFont(ctx, { fontSize: 14, fontFamily: f });
                ctx.fillStyle = m.system ? t.foreground : "#e4e4e7";
                m.lines.forEach((ln, li) => {
                    const ly = top + 3 + li * LH;
                    for (const tk of ln) {
                        if (tk.e) drawEmote(ctx, tk.e, 12 + tk.x, ly + (LH - EM) / 2, EM);
                        else { ctx.fillStyle = m.system ? t.foreground : "#e4e4e7"; ctx.fillText(tk.w, 12 + tk.x, ly + LH / 2); }
                    }
                });
            }
            /* The pill of a paused chat */
            if (this.offset > 0) {
                const label = this.newCount ? (this.newCount > 99 ? "99+" : this.newCount) + " new messages" : "Chat paused";
                UI.setFont(ctx, { fontSize: 13, fontFamily: fs });
                const pw = ctx.measureText(label).width + 44;
                const px = w / 2 - pw / 2, py = h - 52;
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                ctx.fillRect(px - 1, py + 2, pw + 2, 36, 18);
                ctx.fillStyle = t.primary;
                ctx.fillRect(px, py, pw, 34, 17);
                UI.drawIcon(ctx, "ion-arrow-down-c", px + 18, py + 17, 15, "#fff");
                ctx.fillStyle = "#fff";
                ctx.fillText(label, px + 32, py + 17.5);
            }
        }
    }

    function makeMessage(raidName) {
        const text = pick(LINES);
        const parts = [];
        for (const w of text.split(" ")) {
            const em = /^:(\w+):$/.exec(w);
            if (em) parts.push({ e: em[1] }, { t: " " }); else parts.push({ t: w + " " });
        }
        const badges = [];
        if (rnd() < 0.12) badges.push("mod");
        if (rnd() < 0.35) badges.push("sub");
        if (rnd() < 0.06) badges.push("vip");
        return { user: pick(NAMES), color: pick(COLORS), badges, parts };
    }

    /* ----------------------------------------------------------- channels */

    class Channels extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.sel = 0;
            this.style.width = "100%"; this.style.flexGrow = 1; this.style.flexShrink = 1; this.style.flexBasis = 0;
        }
        onPointerDown(e) {
            const i = Math.floor((e.layerY - 40) / 58);
            if (i >= 0 && i < CHANNELS.length && i !== this.sel) { this.sel = i; this.emit("pick", { channel: CHANNELS[i] }); this.requestPaint(); }
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText("RECOMMENDED CHANNELS", 18, 20);
            CHANNELS.forEach((c, i) => {
                const y = 40 + i * 58;
                if (i == this.sel) { ctx.fillStyle = t.accent; ctx.fillRect(8, y, w - 16, 54, 8); }
                ctx.fillStyle = c.theme.top;
                ctx.beginPath(); ctx.arc(36, y + 27, 18, 0, Math.PI * 2); ctx.fill();
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = "#fff";
                ctx.fillText(c.name[0], 36 - ctx.measureText(c.name[0]).width / 2, y + 27.5);
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText(c.name, 64, y + 18);
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(c.game, 64, y + 38);
                ctx.fillStyle = "#e91916";
                ctx.beginPath(); ctx.arc(w - 66, y + 27, 4, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = t.foreground;
                UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                const s = fmtN(c.viewers);
                ctx.fillText(s, w - 20 - ctx.measureText(s).width, y + 27.5);
            });
        }
    }

    /* The clips: frames of the last seconds, redrawn from the scene function */
    class Clips extends UI.Component {
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.clips = [];
            this.style.width = "100%"; this.style.height = 220; this.style.flexShrink = 0;
        }
        add(clip) { this.clips.unshift(clip); if (this.clips.length > 2) this.clips.pop(); this.requestPaint(); }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText("Clips", 20, 18);
            if (!this.clips.length) {
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText("Press Clip to keep the last 6 seconds as a filmstrip.", 20, 52);
                return;
            }
            const fw = Math.floor((w - 40 - 5 * 6) / 6), fh = Math.round(fw * 9 / 16);
            this.clips.forEach((c, k) => {
                const y = 34 + k * (fh + 20);
                UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(c.label, 20, y - 4);
                c.times.forEach((tm, i) => {
                    const x = 20 + i * (fw + 6);
                    ctx.save();
                    ctx.beginPath(); ctx.rect(x, y + 6, fw, fh); ctx.clip();
                    ctx.translate(x, y + 6);
                    scene(ctx, fw, fh, tm, c.theme, false);
                    ctx.restore();
                    ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1;
                    ctx.strokeRect(x + 0.5, y + 6.5, fw - 1, fh - 1);
                });
            });
        }
    }

    window.Beam = { CHANNELS, THEMES, makeMessage, fmtN, rnd, pick, NAMES, COLORS };
    UI.define("beam-video", Video);
    UI.define("beam-chat", Chat);
    UI.define("beam-channels", Channels);
    UI.define("beam-clips", Clips);
}
