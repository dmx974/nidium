/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    UI.drawer({ side, size, snapPoints, title, description, body, dismissible, onClose })
        side       : bottom (default), top, left, right
        size       : its height (or width), default 45% of the window (380 on a side)
        snapPoints : the shares of |size| it can rest at, e.g. [0.5, 1] (default [1])
        Returns { panel, backdrop, close(value), result, snapTo(i) }

    <ui-drawer side="bottom" title="Filters" size="420">... the body</ui-drawer>
    Methods : open(), close(). Events : open, close { value }, snap { index }.

    A panel over a dimmed layer that follows the finger : drag it (from any
    place that isn't a control), and once released it goes on with its speed,
    then rests at the nearest snap point or leaves when it was thrown far
    enough (past half of the smallest snap point, or fast enough). Dragged the
    other way it resists (rubber band). The layer dims with its position.
*/
(function() {
    const Elements = require("Elements");
    const O = UI.Overlays;
    const GRIP = 28;

    class DrawerPanel extends UI.Component {
        get interactive() { return true; }
        cursorStyle() { return "grab"; }

        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this.style.position = "absolute";
            this.style.flexDirection = "column";
            this.coating = 30;
            this.side = "bottom";
            this.title = "";
            this.description = "";
            this.ctl = null;
        }

        headerHeight() {
            return (this.side == "bottom" || this.side == "top" ? GRIP : 16) +
                (this.title ? 30 : 0) + (this.description ? 22 : 0) + (this.title || this.description ? 10 : 0);
        }

        onPointerDown(e) { this.ctl && this.ctl.dragStart(e); }
        onPointerMove(dx, dy) { this.ctl && this.ctl.dragMove(dx, dy); }
        onPointerUp() { this.ctl && this.ctl.dragEnd(); }

        paint(ctx, w, h) {
            const t = UI.theme, r = 16;
            ctx.save();
            ctx.shadowBlur = 30;
            ctx.shadowColor = t.shadow;
            ctx.fillStyle = t.popover;
            /* Rounded on the side that faces the window */
            const s = this.side;
            ctx.fillRect(s == "right" ? 0 : s == "left" ? -r : 0, s == "bottom" ? 0 : s == "top" ? -r : 0,
                w + (s == "left" || s == "right" ? r : 0), h + (s == "top" || s == "bottom" ? r : 0), r);
            ctx.restore();
            ctx.strokeStyle = t.border;
            ctx.lineWidth = 1;
            if (s == "bottom") ctx.fillStyle = t.border, ctx.fillRect(r, 0, w - r * 2, 1);
            /* The grip */
            ctx.fillStyle = t.mutedForeground;
            ctx.globalAlpha = 0.5;
            if (s == "bottom") ctx.fillRect(w / 2 - 24, 12, 48, 5, 2.5);
            else if (s == "top") ctx.fillRect(w / 2 - 24, h - 17, 48, 5, 2.5);
            else if (s == "right") ctx.fillRect(10, h / 2 - 24, 5, 48, 2.5);
            else ctx.fillRect(w - 15, h / 2 - 24, 5, 48, 2.5);
            ctx.globalAlpha = 1;
            let y = (s == "bottom" ? GRIP : 16) + 4;
            const x = s == "right" ? 32 : 24;
            ctx.textBaseline = "middle";
            if (this.title) {
                UI.setFont(ctx, { fontSize: 18, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.foreground;
                ctx.fillText(this.title, x, y + 13);
                y += 30;
            }
            if (this.description) {
                UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.description, x, y + 10);
            }
        }
    }
    UI.define("drawer-panel", DrawerPanel);

    UI.drawer = function(options = {}) {
        const side = options.side || "bottom";
        const vertical = side == "bottom" || side == "top";
        let win = O.windowSize();
        const size = options.size || (vertical ? Math.round(win.height * 0.45) : 380);
        const snaps = (options.snapPoints && options.snapPoints.length ? options.snapPoints : [1])
            .map((p) => Math.round(size * p)).sort((a, b) => a - b);
        const dismissible = options.dismissible !== false;

        /* The backdrop stays opaque (the panel is in it), the dimmed layer is its first child */
        const backdrop = O.backdrop();
        const dim = O.backdrop();
        backdrop.style.backgroundColor = "rgba(0, 0, 0, 0)";
        backdrop.style.opacity = 1;
        backdrop.add(dim);
        const panel = new UI.DrawerPanel({});
        panel.side = side;
        panel.title = options.title || "";
        panel.description = options.description || "";
        const s = panel.style;
        s.width = vertical ? win.width : size;
        s.height = vertical ? size : win.height;
        const pad = panel.headerHeight();
        s.paddingTop = side == "top" ? 16 : pad;
        s.paddingBottom = side == "top" ? pad : 16;
        s.paddingLeft = side == "right" ? 32 : 24;
        s.paddingRight = side == "left" ? 32 : 24;
        if (side == "top") s.paddingTop = 16 + (panel.title ? 40 : 0) + (panel.description ? 22 : 0);

        let body = options.body;
        if (typeof body == "string") {
            body = O.textBody(body);
            body.style.height = UI.wrapText(options.body, (vertical ? win.width : size) - 56, { fontSize: 14 }).length * 21;
        }
        if (body) {
            body.style.flexShrink = 1;
            panel.add(body);
        }
        backdrop.add(panel);

        /* |shown| : how much of the panel is in the window (0 : away, size : open) */
        let shown = 0, target = snaps[snaps.length - 1], velocity = 0, raf = 0, closing = false;
        const stop = () => {
            if (raf) cancelAnimationFrame(raf);
            raf = 0;
        };
        let value = null, resolve;
        const result = new Promise((r) => { resolve = r; });

        const place = () => {
            const out = size - shown;
            s.left = side == "right" ? win.width - size + out : side == "left" ? -out : 0;
            s.top = side == "bottom" ? win.height - size + out : side == "top" ? -out : 0;
            dim.style.opacity = Math.max(0, Math.min(1, shown / snaps[0]));
        };

        /* A spring toward |target|, from the current speed (px/ms) */
        const run = (done) => {
            stop();
            let last = Date.now();
            const step = () => {
                const now = Date.now();
                let dt = Math.min(32, now - last);
                last = now;
                while (dt > 0) {
                    const h = Math.min(dt, 4);
                    const a = -0.00045 * (shown - target) - 0.042 * velocity;
                    velocity += a * h;
                    shown += velocity * h;
                    dt -= h;
                }
                if (closing && shown <= 0) {
                    shown = 0;
                    place();
                    raf = 0;
                    return done && done();
                }
                place();
                if (Math.abs(shown - target) < 0.4 && Math.abs(velocity) < 0.01) {
                    shown = target;
                    velocity = 0;
                    place();
                    raf = 0;
                    return done && done();
                }
                raf = requestAnimationFrame(step);
            };
            raf = requestAnimationFrame(step);
        };

        /* The window has another size (a phone that turns): the drawer keeps its own and goes along its side */
        const fit = () => {
            win = O.windowSize();
            s.width = vertical ? win.width : size;
            s.height = vertical ? size : win.height;
            if (typeof options.body == "string") {
                body.style.height = UI.wrapText(options.body, (vertical ? win.width : size) - 56, { fontSize: 14 }).length * 21;
            }
            place();
        };

        const entry = O.open(backdrop, {
            inside: panel, modal: true, trapFocus: true,
            closeOnEscape: dismissible, closeOnOutside: dismissible,
            onResize: fit,
            onClose: () => {
                closing = true;
                target = -40;
                if (velocity > -0.5) velocity = Math.min(velocity, -0.8);
                run(() => backdrop.getParent() && backdrop.removeFromParent());
                options.onClose && options.onClose(value);
                ctl.emit && ctl.emit("close", { value });
                resolve(value);
            }
        });

        const close = (v = null) => {
            value = v;
            if (!entry.closed) entry.close("close");
        };

        /* The drag : a positive move closes (down for a bottom drawer) */
        const sign = side == "bottom" || side == "right" ? 1 : -1;
        let start = 0, samples = [];
        const ctl = {
            dragStart() {
                /* It goes on closing : nothing would start it again */
                if (closing) return;
                stop();
                start = shown;
                samples = [{ t: Date.now(), v: shown }];
                panel.style.cursor = "grabbing";
            },
            dragMove(dx, dy) {
                if (closing) return;
                const d = (vertical ? dy : dx) * sign;
                let v = start - d;
                const max = snaps[snaps.length - 1];
                if (v > max) v = max + (v - max) / (1 + (v - max) / 60) ; /* rubber band */
                shown = Math.max(0, v);
                place();
                const t = Date.now();
                samples.push({ t, v: shown });
                while (samples.length > 2 && t - samples[0].t > 100) samples.shift();
            },
            dragEnd() {
                if (closing) return;
                panel.style.cursor = "grab";
                const a = samples[0], b = samples[samples.length - 1];
                velocity = b && a && b.t > a.t ? (b.v - a.v) / (b.t - a.t) : 0;
                /* Held still before the release : no throw */
                if (b && Date.now() - b.t > 90) velocity = 0;
                /* Where it would go with its speed */
                const projected = shown + velocity * 180;
                if (dismissible && (projected < snaps[0] / 2 || velocity < -1.4)) {
                    return close(null);
                }
                let best = snaps[0];
                for (const p of snaps) if (Math.abs(p - projected) < Math.abs(best - projected)) best = p;
                target = best;
                run();
                const index = snaps.indexOf(best);
                ctl.emit && ctl.emit("snap", { index });
            },
            emit: null
        };
        panel.ctl = ctl;

        const snapTo = (i) => {
            target = snaps[Math.max(0, Math.min(snaps.length - 1, i))];
            run();
        };

        place();
        target = snaps[snaps.length - 1];
        velocity = 0;
        run();

        setTimeout(() => {
            if (!entry.closed) {
                const first = O.focusablesIn(panel)[0];
                first && UI.focus(first);
            }
        }, 0);

        return {
            panel, backdrop, dim, close, result, entry, snapTo, ctl,
            get shown() { return shown; },
            get snapPoints() { return snaps.slice(); }
        };
    };

    class Drawer extends UI.Component {
        static get props() {
            return {
                side:        { type: String, default: "bottom" },
                title:       { type: String },
                description: { type: String },
                size:        { type: Number, default: 0 },
                dismissible: { type: Boolean, default: true }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.position = "relative";
            this.style.width = 0;
            this.style.height = 0;
            this.style.visible = false;
            this._handle = null;
            this._body = null;
            const sp = attributes["snap-points"] || attributes.snapPoints;
            this.snapPoints = sp ? String(sp).split(/[ ,]+/).map(Number) : null;
        }

        /* As a <ui-sheet> : the children of the tag are created in a detached column, which comes with open(),
           so the n-for, n-if and bindings of a template go on */
        createTree(children) {
            this._body = UI.bodyOf(this, 12);
            return this._body.createTree(children);
        }

        onload() {
            super.onload();
            this._takeBody();
        }

        /* Children a script added */
        _takeBody() {
            const children = this.getChildren();
            if (children.length && !this._body) {
                this._body = UI.bodyOf(this, 12);
            }
            for (const child of children) {
                child.removeFromParent();
                this._body.add(child);
            }
            return this._body;
        }

        get isOpen() { return !!this._handle; }

        open() {
            if (this._handle) return this._handle;
            const body = this._takeBody();
            this._handle = UI.drawer({
                side: this.side, title: this.title, description: this.description,
                size: this.size || undefined, dismissible: this.dismissible,
                snapPoints: this.snapPoints, body,
                onClose: (value) => {
                    body && body.getParent() && body.removeFromParent();
                    this._handle = null;
                    this.emit("close", { value });
                }
            });
            this._handle.ctl.emit = (name, data) => name != "close" && this.emit(name, data);
            this.emit("open", {});
            return this._handle;
        }

        close(value = null) {
            this._handle && this._handle.close(value);
        }
    }

    UI.define("drawer", Drawer);
})();
