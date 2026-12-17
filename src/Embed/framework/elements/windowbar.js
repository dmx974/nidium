/**
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <windowbar> : a title bar drawn by the application, for a window with
    <titlebar>custom</titlebar> in its <meta>. The bar drags the window (the
    system does it, double click and snap included), but its buttons, which
    are given to window.setTitleBarArea().

    Its style (NSS or element.style) :
        height             32
        backgroundColor    "rgba(255, 255, 255, 0.04)"   any color, translucent or not
        color              "rgba(255, 255, 255, 0.9)"    the title
        borderColor        "rgba(255, 255, 255, 0.08)"   the line under the bar ("" : none)
        fontSize           12
        buttons            "right" or "left"
        buttonSize         12
        textAlign          "center" or "left"
    Its attribute title, or the title of the window.
*/
(function() {
    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");

    const BUTTONS = ["minimize", "maximize", "close"];
    const COLORS = {
        minimize: ["#ffd25c", "#f5a524"],
        maximize: ["#5ce69a", "#1fb86a"],
        close:    ["#ff7a8a", "#ec3b50"]
    };

    Elements.windowbar = class extends Elements.Element {
        constructor(attributes = {}) {
            super(attributes);

            this.title = attributes.title || "";

            this.setDefaultStyle({
                height: 32,
                backgroundColor: "rgba(22, 24, 30, 0.84)",
                color: "rgba(255, 255, 255, 0.92)",
                borderColor: "rgba(255, 255, 255, 0.08)",
                fontSize: 12,
                buttons: "right",
                buttonSize: 12,
                textAlign: "center"
            });
            this.style.flexShrink = 0;

            /* Hover of the group (glyphs) and of each button (glow), 0 to 1 */
            this.group = 0;
            this.hover = { minimize: 0, maximize: 0, close: 0 };
            this.target = { group: 0, minimize: 0, maximize: 0, close: 0 };
            this.pressed = null;
            this.focused = true;
            this.rects = {};
            this.groupRect = null;

            /*
                The mouse in the coordinates of the bar, wherever the bar is :
                in the document (its events come up to the root of it), or
                over it in the root canvas of the window when it's the bar of
                the framework (preload.js), whose events only the bar gets.
                The mouse over the rest of the document ends the hover. A bar
                in the document gets each event twice : the second changes
                nothing.
            */
            const at = (e) => [e.x - this.__left, e.y - this.__top];

            for (const target of [document.canvas, this]) {
                target.on("mousemove", (e) => this.track(...at(e)));
                target.on("mousedown", (e) => {
                    this.pressed = this.buttonAt(...at(e));
                    this.requestPaint();
                });
                target.on("mouseup", (e) => {
                    const button = this.pressed;
                    this.pressed = null;
                    this.requestPaint();

                    if (button && button == this.buttonAt(...at(e))) {
                        this.action(button);
                    }
                });
            }

            /* Also called when the mouse goes to the part that drags the window */
            const leave = window._onmouseleave;
            window._onmouseleave = () => {
                this.track(-1, -1);
                leave && leave();
            };
            const focus = window._onfocus, blur = window._onblur;
            window._onfocus = () => {
                this.focused = true;
                this.requestPaint();
                focus && focus();
            };
            window._onblur = () => {
                this.focused = false;
                this.track(-1, -1);
                blur && blur();
            };
        }

        action(button) {
            this.track(-1, -1);

            switch (button) {
                case "minimize":
                    window.minimize();
                    break;
                case "maximize":
                    window.maximized ? window.restore() : window.maximize();
                    break;
                case "close":
                    window.quit();
                    break;
            }
        }

        inside(r, x, y) {
            return r && x >= r.left && x < r.left + r.width
                      && y >= r.top && y < r.top + r.height;
        }

        buttonAt(x, y) {
            return BUTTONS.find((name) => this.inside(this.rects[name], x, y)) || null;
        }

        track(x, y) {
            const over = this.buttonAt(x, y);

            this.target.group = this.inside(this.groupRect, x, y) ? 1 : 0;
            for (const name of BUTTONS) {
                this.target[name] = name == over ? 1 : 0;
            }
            this.animate();
        }

        /* One step towards the targets, until they are reached */
        animate() {
            if (this.animating) return;
            this.animating = true;

            const approach = (value, target) => {
                const d = target - value;
                return Math.abs(d) < 0.02 ? target : value + d * 0.35;
            };

            const step = () => {
                let moving = false;

                this.group = approach(this.group, this.target.group);
                moving = this.group != this.target.group;

                for (const name of BUTTONS) {
                    this.hover[name] = approach(this.hover[name], this.target[name]);
                    moving = moving || this.hover[name] != this.target[name];
                }

                this.requestPaint();

                if (moving) {
                    window.requestAnimationFrame(step);
                } else {
                    this.animating = false;
                }
            };

            window.requestAnimationFrame(step);
        }

        layoutButtons(w, h) {
            const size = this.style.buttonSize;
            /* What catches the mouse is bigger than the button */
            const hit = Math.max(size + 8, 20);
            const gap = size * 0.7;
            const total = BUTTONS.length * size + (BUTTONS.length - 1) * gap;
            const margin = (h - size) / 2 + 4;
            const left = this.style.buttons == "left";
            /* Left as on macOS : close first */
            const order = left ? BUTTONS.slice().reverse() : BUTTONS;
            let x = left ? margin : w - margin - total;
            const y = (h - size) / 2;

            for (const name of order) {
                const pad = (hit - size) / 2;
                this.rects[name] = {
                    left: Math.floor(x - pad), top: Math.floor(y - pad),
                    width: Math.ceil(hit), height: Math.ceil(hit),
                    cx: x + size / 2, cy: y + size / 2
                };
                x += size + gap;
            }

            const first = this.rects[order[0]], last = this.rects[order[order.length - 1]];
            this.groupRect = {
                left: first.left, top: first.top,
                width: last.left + last.width - first.left, height: first.height
            };

            /* The bar drags the window, but the buttons */
            const key = w + "x" + h + ":" + this.style.buttons + ":" + size;
            if (key != this.areaKey && window.customTitleBar) {
                this.areaKey = key;
                window.setTitleBarArea(h, BUTTONS.map((name) => this.rects[name]));
                /* Not from paint() : what the listeners change would be lost */
                setTimeout(() => this.emit("windowsize", {
                    width: window.innerWidth, height: window.innerHeight
                }), 0);
            }

            return { left, total, margin };
        }

        paint(ctx, w, h) {
            const s = this.style;
            const { left, total, margin } = this.layoutButtons(w, h);

            if (s.backgroundColor) {
                ctx.fillStyle = s.backgroundColor;
                ctx.fillRect(0, 0, w, h);
            }
            if (s.borderColor) {
                ctx.fillStyle = s.borderColor;
                ctx.fillRect(0, h - 1, w, 1);
            }

            /* The title, centered in the window or after the buttons */
            const title = this.title || window.title || "";
            ctx.fontSize = s.fontSize;
            ctx.textBaseline = "middle";
            ctx.fillStyle = s.color;
            ctx.globalAlpha = this.focused ? 1 : 0.5;

            const tw = ctx.measureText(title).width;
            let tx;
            if (s.textAlign == "left") {
                tx = left ? margin + total + 16 : 14;
            } else {
                tx = (w - tw) / 2;
            }
            ctx.fillText(title, tx, h / 2 + 1);
            ctx.globalAlpha = 1;

            for (const name of BUTTONS) {
                this.paintButton(ctx, name, this.rects[name], s.buttonSize);
            }
        }

        paintButton(ctx, name, r, size) {
            const t = this.hover[name];
            const g = this.group;
            const down = this.pressed == name && t > 0.5;
            const radius = size / 2 * (down ? 0.9 : 1);
            const { cx, cy } = r;

            ctx.save();

            if (this.focused || g > 0) {
                /* The color of the button, a glow when it's hovered */
                const colors = COLORS[name];
                const grad = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius);
                grad.addColorStop(0, colors[0]);
                grad.addColorStop(1, colors[1]);

                ctx.shadowColor = colors[1];
                ctx.shadowBlur = 10 * t;
                ctx.fillStyle = grad;
            } else {
                ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
            }

            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;

            /* A thin ring, and a light on the top */
            ctx.strokeStyle = "rgba(0, 0, 0, 0.18)";
            ctx.lineWidth = 0.6;
            ctx.stroke();

            /* The glyph, while the mouse is over the buttons */
            if (g > 0) {
                const k = radius * 0.42;

                ctx.globalAlpha = g;
                ctx.strokeStyle = "rgba(60, 20, 10, 0.75)";
                ctx.fillStyle = "rgba(60, 20, 10, 0.75)";
                ctx.lineWidth = 1.2;
                ctx.lineCap = "round";
                ctx.beginPath();

                switch (name) {
                    case "minimize":
                        ctx.moveTo(cx - k, cy);
                        ctx.lineTo(cx + k, cy);
                        ctx.stroke();
                        break;
                    case "maximize":
                        /* Two triangles, apart when maximized */
                        const o = window.maximized ? -k * 0.35 : 0;
                        ctx.moveTo(cx - k - o, cy + k + o);
                        ctx.lineTo(cx - k - o, cy - k * 0.2 + o);
                        ctx.lineTo(cx + k * 0.2 - o, cy + k + o);
                        ctx.closePath();
                        ctx.moveTo(cx + k + o, cy - k - o);
                        ctx.lineTo(cx + k + o, cy + k * 0.2 - o);
                        ctx.lineTo(cx - k * 0.2 + o, cy - k - o);
                        ctx.closePath();
                        ctx.fill();
                        break;
                    case "close":
                        ctx.moveTo(cx - k, cy - k);
                        ctx.lineTo(cx + k, cy + k);
                        ctx.moveTo(cx + k, cy - k);
                        ctx.lineTo(cx - k, cy + k);
                        ctx.stroke();
                        break;
                }
            }

            ctx.restore();
        }
    };

    ElementStyle.Inherit(Elements.windowbar);
})();
