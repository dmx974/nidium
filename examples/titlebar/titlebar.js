/*
    <windowbar> : a title bar drawn by the application, for a window with
    <titlebar>custom</titlebar>. The bar drags the window (the system does it,
    double click and snap included), but its buttons, which are given to
    window.setTitleBarArea() so that they get the mouse events.
*/
{
    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");

    const BUTTON = 30;   /* Size of a button */
    const GAP = 8;       /* Between the buttons */
    const MARGIN = 10;   /* After the last one */

    const BUTTONS = ["minimize", "maximize", "close"];

    Elements.windowbar = class extends Elements.Element {
        constructor(attributes = {}) {
            super(attributes);

            this.title = attributes.title || document.title || "nidium";

            /* Hover and press of each button, animated from 0 to 1 */
            this.hover = { minimize: 0, maximize: 0, close: 0 };
            this.target = { minimize: 0, maximize: 0, close: 0 };
            this.pressed = null;
            this.focused = true;
            this.rects = {};

            this.style.height = 44;
            this.style.flexShrink = 0;

            const root = document.canvas;

            root.on("mousemove", (e) => this.track(e.x, e.y));
            root.on("mousedown", (e) => {
                this.pressed = this.buttonAt(e.x, e.y);
                this.requestPaint();
            });
            root.on("mouseup", (e) => {
                const button = this.pressed;
                this.pressed = null;
                this.requestPaint();

                if (button && button == this.buttonAt(e.x, e.y)) {
                    this.action(button);
                }
            });

            window._onmouseleave = () => this.track(-1, -1);
            window._onfocus = () => { this.focused = true; this.requestPaint(); };
            window._onblur = () => { this.focused = false; this.track(-1, -1); };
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

        buttonAt(x, y) {
            for (const name of BUTTONS) {
                const r = this.rects[name];
                if (r && x >= r.left && x < r.left + r.width
                      && y >= r.top && y < r.top + r.height) {
                    return name;
                }
            }
            return null;
        }

        track(x, y) {
            const over = this.buttonAt(x, y);

            for (const name of BUTTONS) {
                this.target[name] = name == over ? 1 : 0;
            }
            this.animate();
        }

        /* One step towards the target of each button, until they are reached */
        animate() {
            if (this.animating) return;
            this.animating = true;

            const step = () => {
                let moving = false;

                for (const name of BUTTONS) {
                    const d = this.target[name] - this.hover[name];
                    if (Math.abs(d) > 0.01) {
                        this.hover[name] += d * 0.3;
                        moving = true;
                    } else {
                        this.hover[name] = this.target[name];
                    }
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
            let x = w - MARGIN - BUTTONS.length * BUTTON - (BUTTONS.length - 1) * GAP;
            const y = Math.round((h - BUTTON) / 2);

            for (const name of BUTTONS) {
                this.rects[name] = { left: x, top: y, width: BUTTON, height: BUTTON };
                x += BUTTON + GAP;
            }

            /* The bar drags the window, but the buttons */
            const key = w + "x" + h;
            if (key != this.areaKey && window.customTitleBar) {
                this.areaKey = key;
                window.setTitleBarArea(h, BUTTONS.map((name) => this.rects[name]));
                /* Not from paint() : what the listeners change would be lost */
                setTimeout(() => this.emit("windowsize", {
                    width: window.innerWidth, height: window.innerHeight
                }), 0);
            }
        }

        paint(ctx, w, h) {
            this.layoutButtons(w, h);

            const alpha = this.focused ? 1 : 0.45;

            /* A light sheen over the backdrop, and a line under it */
            const sheen = ctx.createLinearGradient(0, 0, 0, h);
            sheen.addColorStop(0, "rgba(255, 255, 255, 0.07)");
            sheen.addColorStop(1, "rgba(255, 255, 255, 0.02)");
            ctx.fillStyle = sheen;
            ctx.fillRect(0, 0, w, h);

            ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
            ctx.fillRect(0, h - 1, w, 1);

            /* The mark of the application */
            const mark = ctx.createLinearGradient(14, 12, 34, 32);
            mark.addColorStop(0, "#7c5cff");
            mark.addColorStop(1, "#00d4ff");
            ctx.globalAlpha = alpha;
            ctx.fillStyle = mark;
            ctx.shadowColor = "rgba(90, 140, 255, 0.8)";
            ctx.shadowBlur = this.focused ? 12 : 0;
            ctx.beginPath();
            ctx.arc(24, h / 2, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;

            /* The title */
            ctx.fontFamily = "Segoe UI Semibold";
            ctx.fontSize = 13;
            ctx.textBaseline = "middle";
            ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
            ctx.fillText(this.title, 42, h / 2);

            ctx.fontFamily = "Segoe UI";
            ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
            const tw = ctx.measureText(this.title).width;
            ctx.fillText("  ·  " + (window.maximized ? "maximized" : "drag me, double click me"),
                         42 + tw, h / 2);

            /* The buttons */
            for (const name of BUTTONS) {
                this.paintButton(ctx, name, this.rects[name]);
            }

            ctx.globalAlpha = 1;
        }

        paintButton(ctx, name, r) {
            const t = this.hover[name];
            const down = this.pressed == name && t > 0.5;
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            const radius = r.width / 2;

            /* The disc : glass, then the color of the button when hovered */
            ctx.beginPath();
            ctx.arc(cx, cy, radius - 1, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(255, 255, 255, " + (0.06 + 0.04 * t).toFixed(3) + ")";
            ctx.fill();

            if (t > 0) {
                const colors = {
                    minimize: ["#ffd25c", "#ff9f1c"],
                    maximize: ["#5cf2a0", "#18b46b"],
                    close:    ["#ff6b81", "#e5243b"]
                }[name];
                const g = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius);
                g.addColorStop(0, colors[0]);
                g.addColorStop(1, colors[1]);

                ctx.save();
                ctx.globalAlpha *= t;
                ctx.shadowColor = colors[1];
                ctx.shadowBlur = 14 * t;
                ctx.beginPath();
                ctx.arc(cx, cy, (radius - 1) * (down ? 0.88 : 0.9 + 0.1 * t), 0, Math.PI * 2);
                ctx.fillStyle = g;
                ctx.fill();
                ctx.restore();
            }

            /* The ring */
            ctx.beginPath();
            ctx.arc(cx, cy, radius - 1, 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(255, 255, 255, " + (0.14 * (1 - t)).toFixed(3) + ")";
            ctx.lineWidth = 1;
            ctx.stroke();

            /* The glyph */
            const s = 5;
            ctx.strokeStyle = t > 0.5 ? "rgba(20, 20, 30, 0.9)" : "rgba(255, 255, 255, 0.85)";
            ctx.lineWidth = 1.6;
            ctx.lineCap = "round";
            ctx.beginPath();

            switch (name) {
                case "minimize":
                    ctx.moveTo(cx - s, cy);
                    ctx.lineTo(cx + s, cy);
                    break;
                case "maximize":
                    if (window.maximized) {
                        ctx.rect(cx - s + 1, cy - s + 3, 2 * s - 3, 2 * s - 3);
                        ctx.moveTo(cx - s + 3, cy - s + 1);
                        ctx.lineTo(cx + s, cy - s + 1);
                        ctx.lineTo(cx + s, cy + s - 2);
                    } else {
                        ctx.rect(cx - s, cy - s, 2 * s, 2 * s);
                    }
                    break;
                case "close":
                    ctx.moveTo(cx - s, cy - s);
                    ctx.lineTo(cx + s, cy + s);
                    ctx.moveTo(cx + s, cy - s);
                    ctx.lineTo(cx - s, cy + s);
                    break;
            }
            ctx.stroke();
        }
    };

    ElementStyle.Inherit(Elements.windowbar);
}
