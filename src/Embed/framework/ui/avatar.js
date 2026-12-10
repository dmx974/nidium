/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-avatar src="face.png" name="Ada Lovelace" size="40" status="online">
    Without a (loaded) image: the initials of the name on a color taken from the name.
    status : online, away, busy, offline (a dot on the corner)
*/
(function() {
    function hash(s) {
        let h = 0;
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return h;
    }
    class Avatar extends UI.Component {
        static get props() {
            return {
                src:    { type: String },
                name:   { type: String },
                size:   { type: Number, default: 40, layout: true },
                status: { type: String }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.measure();
        }
        measure() {
            this.style.width = this.size; this.style.height = this.size;
            this.coating = 3;
        }
        propChanged(name, value) {
            if (name == "src") {
                this._img = null;
                if (value) {
                    try {
                        const img = new Image();
                        img.onload = () => { this._img = img; this.requestPaint(); };
                        img.src = value;
                    } catch (e) { /* a path that can't be loaded: the initials stay */ }
                }
            }
        }
        initials() {
            const parts = (this.name || "").trim().split(/\s+/).filter(Boolean);
            if (!parts.length) return "?";
            return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
        }
        paint(ctx, w, h) {
            const t = UI.theme, r = w / 2;
            if (this._img) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(r, r, r, 0, Math.PI * 2);
                ctx.clip();
                ctx.drawImage(this._img, 0, 0, w, h);
                ctx.restore();
            } else {
                const hue = hash(this.name || "") % 360;
                ctx.fillStyle = `hsl(${hue}, 55, ${t.name == "light" ? 52 : 38})`;
                ctx.beginPath();
                ctx.arc(r, r, r, 0, Math.PI * 2);
                ctx.fill();
                UI.setFont(ctx, { fontSize: Math.round(w * 0.38), fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = "#ffffff";
                ctx.textBaseline = "middle";
                ctx.fillText(this.initials(), r - UI.measureText(this.initials(), { fontSize: Math.round(w * 0.38), fontFamily: t.fontFamilyStrong }) / 2, r + 1);
            }
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.beginPath();
            ctx.arc(r, r, r - 0.5, 0, Math.PI * 2);
            ctx.stroke();
            if (this.status) {
                const colors = { online: t.success, away: t.warning, busy: t.destructive, offline: t.mutedForeground };
                const d = Math.max(8, w * 0.26), cx = w - d / 2 - 1, cy = h - d / 2 - 1;
                ctx.fillStyle = t.background;
                ctx.beginPath();
                ctx.arc(cx, cy, d / 2 + 2, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = colors[this.status] || colors.offline;
                ctx.beginPath();
                ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    UI.define("avatar", Avatar);
})();
