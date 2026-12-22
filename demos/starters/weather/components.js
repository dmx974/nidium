/*
 * The panels of Skyline. Each one is a UI.Component drawing a glass card over the sky and a model set by setModel()
 * (the city, the hour...). A model change restarts an entry animation (this._anim()), nothing else repaints.
 */
"use strict";
const OS = require("OS");
const { WX_LABELS, wxIcon, wxTemp, wxHour, wxClock } = require("./data.js");
{
    const FG = "#ffffff", DIM = "rgba(255,255,255,0.68)", LINE = "rgba(255,255,255,0.16)";
    const ICON_COLOR = { clear: "#ffd65c", partly: "#ffe08a", cloudy: "#e6ecf5", rain: "#8cc8ff", storm: "#ffd65c", snow: "#ffffff", fog: "#d5dbe5" };
    const font = (ctx, size, strong) => UI.setFont(ctx, { fontSize: size, fontFamily: strong ? UI.theme.fontFamilyStrong : UI.theme.fontFamily });
    const outCubic = (p) => 1 - Math.pow(1 - p, 3);
    const outBack = (p) => { const c = 1.9; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); };
    const right = (ctx, text, x, y, size, strong) => {
        const w = UI.measureText(text, { fontSize: size, fontFamily: strong ? UI.theme.fontFamilyStrong : UI.theme.fontFamily });
        ctx.fillText(text, x - w, y);
    };

    class Panel extends UI.Component {
        /* city: the model; hour: the time of day (only the panels that show it are given it); unit: "C" or "F".
           A new city restarts the entry animation, the other props only repaint. */
        static get props() {
            return {
                city: { type: Object, default: null },
                hour: { type: Number, default: -1 },
                unit: { type: String, default: "C" }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.t0 = Date.now();
        }
        propChanged(name, value, old, initial) {
            super.propChanged(name, value, old, initial);
            if (name == "city") {
                this.t0 = Date.now();
                this.cityChanged(value, old);
            }
        }
        cityChanged() {}
        /* The hour shown: the one of the slider, or the one of the city */
        hourOf(c) { return this.hour >= 0 ? this.hour : c.hour; }
        temp(v) { return wxTemp(v, this.unit); }
        /* 0..1 since the last model change, painting goes on until it reaches 1 */
        _anim(ms, delay = 0) {
            const p = Math.min(1, Math.max(0, (Date.now() - this.t0 - delay) / ms));
            if (Date.now() - this.t0 < ms + delay) this._uiRepaintSoon();
            return p;
        }
        _glass(ctx, w, h) {
            ctx.fillStyle = "rgba(14,22,42,0.34)";
            ctx.fillRect(0, 0, w, h, 22);
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "rgba(255,255,255,0.14)");
            g.addColorStop(1, "rgba(255,255,255,0.02)");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h, 22);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,0.22)";
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, 22);
        }
        _title(ctx, icon, text) {
            UI.drawIcon(ctx, icon, 30, 28, 14, DIM);
            font(ctx, 12, true);
            ctx.fillStyle = DIM;
            ctx.textBaseline = "middle";
            ctx.fillText(text.toUpperCase(), 46, 28.5);
        }
        paint(ctx, w, h) {
            this._glass(ctx, w, h);
            if (this.city) this._body(ctx, w, h, this.city);
        }
        _body() {}
    }

    require("ElementsStyles").ElementStyle.Inherit(Panel);

    /* The current weather */
    class Now extends Panel {
        _body(ctx, w, h, c) {
            const p = outCubic(this._anim(700));
            ctx.textBaseline = "middle";
            UI.drawIcon(ctx, "ion-ios-location", 36, 34, 18, FG);
            font(ctx, 20, true);
            ctx.fillStyle = FG;
            ctx.fillText(c.name, 54, 34.5);
            font(ctx, 13);
            ctx.fillStyle = DIM;
            ctx.fillText(c.region + "  -  " + wxClock(this.hourOf(c)), 54, 56);

            const temp = Math.round(this.temp(c.temp) * p);
            font(ctx, 92, true);
            ctx.fillStyle = FG;
            ctx.fillText(temp + "°", 30, 128);
            font(ctx, 16, true);
            ctx.fillText(WX_LABELS[c.condition], 34, 184);
            font(ctx, 13);
            ctx.fillStyle = DIM;
            const d = c.days[0];
            ctx.fillText("H " + this.temp(d.hi) + "°   L " + this.temp(d.lo) + "°   Feels like " + this.temp(c.feels) + "°", 34 + UI.measureText(WX_LABELS[c.condition], { fontSize: 16, fontFamily: UI.theme.fontFamilyStrong }) + 18, 184.5);

            const hour = this.hourOf(c), night = !(hour >= 6 && hour < 20);
            const s = outBack(this._anim(800));
            ctx.globalAlpha = Math.min(1, s);
            UI.drawIcon(ctx, wxIcon(c.condition, night ? 0 : 12), w - 96, 100, 96 * Math.max(0.2, s), ICON_COLOR[c.condition]);
            ctx.globalAlpha = 1;
        }
    }

    /* Next 24 hours: icons, a temperature curve, drag or wheel to scroll */
    class Hourly extends Panel {
        constructor(a) {
            super(a);
            this.off = 0;
            this.target = 0;
            this.interactive_ = true;
            /* The wheel scrolls the hours. On a phone a finger that goes up or down scrolls the page, and drags the hours sideways. */
            this.scrollableY = OS.platform != "ios";
            this.on("scroll", (e) => this.scrollTo(this.target + e.relY * 1.5));
            this.on("mousedown", (e) => { this.dragX = e.layerX; this.dragOff = this.target; });
            this.on("mousemove", (e) => {
                if (this.dragX === undefined) return;
                this.scrollTo(this.dragOff - (e.layerX - this.dragX), false);
            });
            const end = () => { this.dragX = undefined; };
            this.on("mouseup", end);
            this.on("mouseleave", end);
        }
        scrollTo(x) {
            const w = this.getDimensions().width;
            const max = Math.max(0, 24 * 76 + 24 - w);
            this.target = Math.min(max, Math.max(0, x));
            this._uiRepaintSoon();
        }
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-clock", "Hourly forecast");
            this.off += (this.target - this.off) * 0.3;
            if (Math.abs(this.target - this.off) > 0.4) this._uiRepaintSoon(); else this.off = this.target;
            const intro = this._anim(900);
            const hs = c.hourly;
            let lo = 1e9, hi = -1e9;
            for (const e of hs) { lo = Math.min(lo, e.temp); hi = Math.max(hi, e.temp); }
            const yOf = (t) => 156 - ((t - lo) / Math.max(1, hi - lo)) * 34;
            ctx.save();
            ctx.beginPath();
            ctx.rect(1, 44, w - 2, h - 46);
            ctx.clip();
            const x0 = 24 - this.off, cw = 76;
            // Curve
            ctx.beginPath();
            hs.forEach((e, i) => {
                const x = x0 + i * cw + cw / 2, y = yOf(e.temp);
                if (i == 0) ctx.moveTo(x, y);
                else { const px = x - cw; ctx.bezierCurveTo(px + cw / 2, yOf(hs[i - 1].temp), x - cw / 2, y, x, y); }
            });
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = "rgba(255,255,255,0.75)";
            ctx.stroke();
            hs.forEach((e, i) => {
                const x = x0 + i * cw + cw / 2;
                if (x < -cw || x > w + cw) return;
                const k = outCubic(Math.min(1, Math.max(0, intro * 2 - i * 0.04)));
                ctx.globalAlpha = k;
                ctx.textBaseline = "middle";
                font(ctx, 13, i == 0);
                ctx.fillStyle = i == 0 ? FG : DIM;
                const label = i == 0 ? "Now" : wxHour(e.hour);
                ctx.fillText(label, x - UI.measureText(label, { fontSize: 13 }) / 2, 60);
                UI.drawIcon(ctx, wxIcon(e.cond, e.hour), x, 90, 28, ICON_COLOR[e.cond]);
                if (e.rain >= 30) {
                    font(ctx, 11, true);
                    ctx.fillStyle = "#8cc8ff";
                    const r = e.rain + "%";
                    ctx.fillText(r, x - UI.measureText(r, { fontSize: 11 }) / 2, 112);
                }
                const y = yOf(e.temp);
                ctx.beginPath();
                ctx.arc(x, y, 4, 0, Math.PI * 2);
                ctx.fillStyle = FG;
                ctx.fill();
                font(ctx, 14, true);
                const t = this.temp(e.temp) + "°";
                ctx.fillText(t, x - UI.measureText(t, { fontSize: 14, fontFamily: UI.theme.fontFamilyStrong }) / 2, y - 14 < 128 ? y + 17 : y - 14);
                ctx.globalAlpha = 1;
            });
            ctx.restore();
        }
    }

    /* Ten days, with the range of the day inside the range of the period */
    class Days extends Panel {
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-calendar", "10-day forecast");
            let lo = 1e9, hi = -1e9;
            for (const d of c.days) { lo = Math.min(lo, d.lo); hi = Math.max(hi, d.hi); }
            // On a phone the bar takes what the columns can leave
            const small = w < 460, icon = small ? 88 : 112, bx = small ? 156 : 190, bw = w - bx - (small ? 66 : 112);
            c.days.forEach((d, i) => {
                const y = 64 + i * 44 + 22;
                const k = outCubic(this._anim(500, i * 50));
                ctx.globalAlpha = k;
                ctx.fillStyle = LINE;
                ctx.fillRect(24, y - 22, w - 48, 1);
                ctx.textBaseline = "middle";
                font(ctx, 15, i == 0);
                ctx.fillStyle = FG;
                ctx.fillText(d.name, 28, y + 0.5);
                UI.drawIcon(ctx, wxIcon(d.cond, 12), icon, y, 24, ICON_COLOR[d.cond]);
                font(ctx, 14);
                ctx.fillStyle = DIM;
                right(ctx, this.temp(d.lo) + "°", bx - 12, y + 0.5, 14);
                // Range
                ctx.fillStyle = "rgba(255,255,255,0.16)";
                ctx.fillRect(bx, y - 3, bw, 6, 3);
                const a = (d.lo - lo) / (hi - lo), b = (d.hi - lo) / (hi - lo);
                const x1 = bx + bw * a, x2 = bx + bw * (a + (b - a) * k);
                const g = ctx.createLinearGradient(x1, 0, Math.max(x1 + 2, x2), 0);
                g.addColorStop(0, UI.mix("#6cc4ff", "#ffb347", a));
                g.addColorStop(1, UI.mix("#6cc4ff", "#ffb347", b));
                ctx.fillStyle = g;
                ctx.fillRect(x1, y - 3, Math.max(6, x2 - x1), 6, 3);
                if (i == 0) {
                    const cx = bx + bw * Math.min(1, Math.max(0, (c.temp - lo) / (hi - lo)));
                    ctx.beginPath();
                    ctx.arc(cx, y, 5, 0, Math.PI * 2);
                    ctx.fillStyle = FG;
                    ctx.fill();
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = "rgba(14,22,42,0.6)";
                    ctx.stroke();
                }
                font(ctx, 14, true);
                ctx.fillStyle = FG;
                ctx.fillText(this.temp(d.hi) + "°", bx + bw + 16, y + 0.5);
                ctx.globalAlpha = 1;
            });
        }
    }

    /* Wind: a compass whose needle swings to the direction */
    class Wind extends Panel {
        cityChanged(c, old) {
            this.from = old ? old.dir : c.dir - 120;
        }
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-ios-flag", "Wind");
            const cx = 96, cy = 138, r = 66;
            const p = outBack(this._anim(1100));
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = "rgba(255,255,255,0.28)";
            ctx.stroke();
            for (let i = 0; i < 36; i++) {
                const a = (i / 36) * Math.PI * 2, big = i % 9 == 0, l = big ? 9 : (i % 3 == 0 ? 6 : 3);
                ctx.beginPath();
                ctx.moveTo(cx + Math.sin(a) * (r - 2), cy - Math.cos(a) * (r - 2));
                ctx.lineTo(cx + Math.sin(a) * (r - 2 - l), cy - Math.cos(a) * (r - 2 - l));
                ctx.lineWidth = big ? 2 : 1;
                ctx.strokeStyle = big ? FG : "rgba(255,255,255,0.4)";
                ctx.stroke();
            }
            ctx.textBaseline = "middle";
            font(ctx, 12, true);
            [["N", 0], ["E", 90], ["S", 180], ["W", 270]].forEach(([n, d]) => {
                const a = d * Math.PI / 180;
                ctx.fillStyle = n == "N" ? "#ff7a6b" : DIM;
                ctx.fillText(n, cx + Math.sin(a) * (r - 24) - 4, cy - Math.cos(a) * (r - 24));
            });
            // The needle points to where the wind goes
            const deg = (this.from || 0) + (c.dir - (this.from || 0)) * p;
            const a = (deg + 180) * Math.PI / 180;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(a);
            ctx.beginPath();
            ctx.moveTo(0, -(r - 22));
            ctx.lineTo(7, 6);
            ctx.lineTo(0, 0);
            ctx.lineTo(-7, 6);
            ctx.closePath();
            ctx.fillStyle = FG;
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, r - 28);
            ctx.lineWidth = 2;
            ctx.strokeStyle = "rgba(255,255,255,0.35)";
            ctx.stroke();
            ctx.restore();
            ctx.beginPath();
            ctx.arc(cx, cy, 4, 0, Math.PI * 2);
            ctx.fillStyle = "#ff7a6b";
            ctx.fill();

            const names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
            const dir = names[Math.round(c.dir / 45) % 8];
            font(ctx, 38, true);
            ctx.fillStyle = FG;
            ctx.fillText(String(Math.round(c.wind * p)), 200, 112);
            font(ctx, 14);
            ctx.fillStyle = DIM;
            ctx.fillText("km/h from " + dir, 200, 144);
            ctx.fillText("Gusts " + c.gust + " km/h", 200, 168);
            font(ctx, 12);
            ctx.fillText(c.wind < 12 ? "Light air" : c.wind < 30 ? "Breezy" : c.wind < 50 ? "Strong wind" : "Gale", 200, 192);
        }
    }

    /* Sunrise and sunset: an arc and the sun */
    class Sun extends Panel {
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-ios-sunny", "Sunrise and sunset");
            const hour = this.hourOf(c);
            const x0 = 36, x1 = w - 36, base = 168, rad = (x1 - x0) / 2, hgt = 84;
            const cx = (x0 + x1) / 2;
            const k = c.set - c.rise;
            const frac = Math.min(1, Math.max(0, (hour - c.rise) / k));
            const day = hour >= c.rise && hour <= c.set;
            const p = this._anim(1100);
            const f = frac * outCubic(p);
            const pt = (u) => ({ x: x0 + (x1 - x0) * u, y: base - Math.sin(u * Math.PI) * hgt });
            // Horizon and the arc (dashed by segments)
            ctx.fillStyle = LINE;
            ctx.fillRect(x0 - 12, base, x1 - x0 + 24, 1);
            for (let i = 0; i < 40; i += 2) {
                const a = pt(i / 40), b = pt((i + 1) / 40);
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.lineWidth = 2;
                ctx.strokeStyle = "rgba(255,255,255,0.3)";
                ctx.stroke();
            }
            // The part already travelled
            if (day) {
                ctx.beginPath();
                for (let i = 0; i <= 40; i++) {
                    const q = pt(Math.min(f, i / 40 * f));
                    if (i == 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
                }
                ctx.lineWidth = 3;
                ctx.strokeStyle = "#ffd65c";
                ctx.stroke();
            }
            const s = day ? pt(f) : pt(hour < c.rise ? 0 : 1);
            if (day) {
                const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 26);
                g.addColorStop(0, "rgba(255,214,92,0.55)");
                g.addColorStop(1, "rgba(255,214,92,0)");
                ctx.fillStyle = g;
                ctx.fillRect(s.x - 26, s.y - 26, 52, 52);
            }
            ctx.beginPath();
            ctx.arc(s.x, s.y, 7, 0, Math.PI * 2);
            ctx.fillStyle = day ? "#ffe08a" : "rgba(200,210,235,0.9)";
            ctx.fill();
            ctx.textBaseline = "middle";
            font(ctx, 22, true);
            ctx.fillStyle = FG;
            ctx.fillText(wxClock(c.rise), x0 - 12, 198);
            right(ctx, wxClock(c.set), x1 + 12, 198, 22, true);
            font(ctx, 12);
            ctx.fillStyle = DIM;
            ctx.fillText("Sunrise", x0 - 12, 218);
            right(ctx, "Sunset", x1 + 12, 218, 12);
            const len = Math.floor(k) + "h " + String(Math.round((k % 1) * 60)).padStart(2, "0") + "m of daylight";
            ctx.fillText(len, cx - UI.measureText(len, { fontSize: 12 }) / 2, 218);
        }
    }

    /* UV index, with a gradient scale */
    class UV extends Panel {
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-ios-flame", "UV index");
            const p = outCubic(this._anim(800));
            const uv = c.uv;
            const label = uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";
            ctx.textBaseline = "middle";
            font(ctx, 38, true);
            ctx.fillStyle = FG;
            ctx.fillText(String(Math.round(uv * p)), 26, 72);
            font(ctx, 14, true);
            ctx.fillText(label, 26 + 52, 72);
            const x = 26, bw = w - 52, y = 108;
            const g = ctx.createLinearGradient(x, 0, x + bw, 0);
            g.addColorStop(0, "#4ade80");
            g.addColorStop(0.35, "#facc15");
            g.addColorStop(0.65, "#fb923c");
            g.addColorStop(1, "#c026d3");
            ctx.fillStyle = g;
            ctx.fillRect(x, y - 3, bw, 6, 3);
            const mx = x + bw * Math.min(1, uv / 11) * p;
            ctx.beginPath();
            ctx.arc(mx, y, 7, 0, Math.PI * 2);
            ctx.fillStyle = FG;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = "rgba(14,22,42,0.55)";
            ctx.stroke();
            font(ctx, 12);
            ctx.fillStyle = DIM;
            ctx.fillText(uv < 3 ? "No protection needed" : uv < 6 ? "Sunscreen advised" : "Avoid midday sun", 26, 132);
        }
    }

    /* Humidity as a glass filling up, with pressure and visibility under it */
    class Humidity extends Panel {
        _body(ctx, w, h, c) {
            this._title(ctx, "ion-waterdrop", "Humidity");
            const p = outCubic(this._anim(900));
            ctx.textBaseline = "middle";
            font(ctx, 38, true);
            ctx.fillStyle = FG;
            ctx.fillText(Math.round(c.humidity * p) + "%", 26, 72);
            const dew = Math.round(c.temp - (100 - c.humidity) / 5);
            font(ctx, 12);
            ctx.fillStyle = DIM;
            ctx.fillText("Dew point " + this.temp(dew) + "°", 26, 104);
            ctx.fillText(c.pressure + " hPa   -   " + c.vis + " km", 26, 128);
            // The drop, filled to the level
            const dx = w - 38, dy = 88, dr = 15;
            const drop = () => {
                ctx.beginPath();
                ctx.moveTo(dx, dy - dr * 1.9);
                ctx.bezierCurveTo(dx + dr * 0.2, dy - dr * 1.2, dx + dr, dy - dr * 0.5, dx + dr, dy + dr * 0.25);
                ctx.arc(dx, dy + dr * 0.25, dr, 0, Math.PI, false);
                ctx.bezierCurveTo(dx - dr, dy - dr * 0.5, dx - dr * 0.2, dy - dr * 1.2, dx, dy - dr * 1.9);
                ctx.closePath();
            };
            ctx.save();
            drop();
            ctx.clip();
            ctx.fillStyle = "rgba(255,255,255,0.14)";
            ctx.fillRect(dx - dr, dy - dr * 2, dr * 2, dr * 3.4);
            const top = dy + dr * 1.25 - (dr * 3.1) * (c.humidity / 100) * p;
            ctx.fillStyle = "#6cc4ff";
            ctx.fillRect(dx - dr, top, dr * 2, dr * 3);
            ctx.restore();
            drop();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = "rgba(255,255,255,0.7)";
            ctx.stroke();
        }
    }

    /* A line of the city list of the switcher */
    class CityRow extends UI.Component {
        get interactive() { return true; }
        constructor(attributes) {
            super(attributes);
            this.style.width = "100%";
            this.style.height = 64;
            this.style.flexShrink = 0;
        }
        /* city, selected, unit. Event: pick ({ city }) */
        static get props() {
            return { city: { type: Object, default: null }, selected: { type: Boolean }, unit: { type: String, default: "C" } };
        }
        temp(v) { return wxTemp(v, this.unit); }
        onPress() { this.emit("pick", { city: this.city }); }
        paint(ctx, w, h) {
            const c = this.city, t = UI.theme;
            if (!c) return;
            const hv = this.tween("h", this.hovered ? 1 : 0, 120);
            const cur = this.selected;
            ctx.fillStyle = UI.alpha(t.accent, 0.4 + 0.6 * hv);
            if (cur || hv > 0.01) ctx.fillRect(0, 0, w, h, t.radius);
            ctx.textBaseline = "middle";
            UI.drawIcon(ctx, wxIcon(c.condition, c.hour), 30, h / 2, 28, ICON_COLOR[c.condition]);
            font(ctx, 15, true);
            ctx.fillStyle = t.foreground;
            ctx.fillText(c.name, 58, h / 2 - 9);
            font(ctx, 12);
            ctx.fillStyle = t.mutedForeground;
            ctx.fillText(WX_LABELS[c.condition] + "  -  " + c.region, 58, h / 2 + 11);
            font(ctx, 22, true);
            ctx.fillStyle = t.foreground;
            right(ctx, this.temp(c.temp) + "°", w - 14, h / 2 + 0.5, 22, true);
        }
    }

    UI.define("sky-now", Now);
    UI.define("sky-hourly", Hourly);
    UI.define("sky-days", Days);
    UI.define("sky-wind", Wind);
    UI.define("sky-sun", Sun);
    UI.define("sky-uv", UV);
    UI.define("sky-humidity", Humidity);
    UI.define("sky-city-row", CityRow);
}
