/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    UI.toast("Saved", { description, variant, action: { label, onPress }, duration })
        variant  : default, success, error (or destructive), warning, info
        duration : ms before it leaves (4000 ; 0 : stays until dismissed)
        Returns { dismiss() }.
    UI.toast.success(title, options), .error(), .warning(), .info()
    UI.toast.dismissAll()

    Stacked at the bottom right, the newest at the bottom. A toast slides in
    from the right, the others move up with a spring ; the pointer over any
    toast pauses all the timers (time to read), and a click on its close
    button (shown on hover) or its action dismisses it. 5 at most.
*/
(function() {
    const O = UI.Overlays;
    const WIDTH = 360;
    const MARGIN = 18;
    const GAP = 10;
    const MAX = 5;

    const ICONS = {
        success: ["ion-checkmark-circled", "success"],
        error: ["ion-alert-circled", "destructive"],
        destructive: ["ion-alert-circled", "destructive"],
        warning: ["ion-alert-circled", "warning"],
        info: ["ion-information-circled", "info"]
    };

    const titleFont = () => ({ fontSize: 14, fontFamily: UI.theme.fontFamilyStrong });
    const descFont = () => ({ fontSize: 13, fontFamily: UI.theme.fontFamily });
    const actionFont = () => ({ fontSize: 13, fontFamily: UI.theme.fontFamilyStrong });

    const s_Toasts = [];
    let s_Paused = false;
    let s_Driving = false;

    class Toast extends UI.Component {
        cursorStyle() { return "default"; }

        constructor(attributes) {
            super(attributes);
            this.coating = 40;
            this.style.position = "absolute";
            this.style.width = WIDTH;
            /* Given by UI.toast() : an empty toast until then */
            this.options = { title: "", variant: "default" };
            this.titleLines = [];
            this.descLines = [];
            this.x = WIDTH + MARGIN;    /* offset from its place (slides in) */
            this.y = 0;
            this.vy = 0;
            this.targetY = 0;
            this.leaving = false;
            this.on("mousemove", (e) => {
                const over = this._overAction(e.layerX, e.layerY);
                if (over != this._hot) {
                    this._hot = over;
                    this.requestPaint();
                }
            });
            this.on("mouseenter", () => setPaused(true));
            this.on("mouseleave", () => {
                this._hot = null;
                setPaused(s_Toasts.some(t => t !== this && t.hovered));
            });
        }

        setup(title, options) {
            this.title = title;
            this.options = options;
            const icon = ICONS[options.variant];
            this.iconX = icon ? 40 : 16;
            const right = 16 + 24 + (options.action ? UI.measureText(options.action.label, actionFont()) + 24 + 8 : 0);
            this.textWidth = WIDTH - this.iconX - right;
            this.titleLines = UI.wrapText(title, this.textWidth, titleFont());
            this.descLines = options.description ? UI.wrapText(options.description, this.textWidth, descFont()) : [];
            this.height = Math.max(56, 16 * 2 + this.titleLines.length * 20 + (this.descLines.length ? 3 + this.descLines.length * 18 : 0));
            this.style.height = this.height;
        }

        _actionRect() {
            if (!this.options.action) {
                return null;
            }
            const w = UI.measureText(this.options.action.label, actionFont()) + 24;
            return { x: WIDTH - 40 - w, y: (this.height - 30) / 2, w, h: 30 };
        }

        _overAction(x, y) {
            const a = this._actionRect();
            if (a && x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) {
                return "action";
            }
            if (x >= WIDTH - 36 && x <= WIDTH - 8 && y >= 8 && y <= 36) {
                return "close";
            }
            return null;
        }

        onPress(e) {
            const b = UI.bounds(this);
            const over = this._overAction(e.x - b.left, e.y - b.top);
            if (over == "action") {
                this.options.action.onPress && this.options.action.onPress();
                dismiss(this);
            } else if (over == "close") {
                dismiss(this);
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            O.paintCard(ctx, w, h, { radius: t.radius + 2, shadow: 20 });

            const icon = ICONS[this.options.variant];
            let y = 16;
            if (icon) {
                UI.drawIcon(ctx, icon[0], 24, y + 10, 18, t[icon[1]]);
            }
            ctx.textBaseline = "middle";
            UI.setFont(ctx, titleFont());
            ctx.fillStyle = t.popoverForeground;
            for (const line of this.titleLines) {
                ctx.fillText(line, this.iconX, y + 10);
                y += 20;
            }
            y += 3;
            UI.setFont(ctx, descFont());
            ctx.fillStyle = t.mutedForeground;
            for (const line of this.descLines) {
                ctx.fillText(line, this.iconX, y + 9);
                y += 18;
            }

            const a = this._actionRect();
            if (a) {
                const hot = this.tween("action", this._hot == "action" ? 1 : 0, 100);
                ctx.fillStyle = t.primary;
                ctx.fillRect(a.x, a.y, a.w, a.h, t.radius - 2);
                if (hot > 0) {
                    ctx.globalAlpha = hot;
                    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
                    ctx.fillRect(a.x, a.y, a.w, a.h, t.radius - 2);
                    ctx.globalAlpha = 1;
                }
                UI.setFont(ctx, actionFont());
                ctx.fillStyle = t.primaryForeground;
                ctx.fillText(this.options.action.label, a.x + 12, a.y + a.h / 2 + 0.5);
            }

            /* The close button, on hover */
            const shown = this.tween("close", this.hovered ? 1 : 0, 120);
            if (shown > 0.01) {
                ctx.globalAlpha = shown;
                if (this._hot == "close") {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(WIDTH - 34, 10, 24, 24, 6);
                }
                UI.drawIcon(ctx, "ion-close-round", WIDTH - 22, 22, 11, t.mutedForeground);
                ctx.globalAlpha = 1;
            }

            /* The time left : a thin line at the bottom */
            if (this.duration > 0 && !this.leaving) {
                const left = this.remaining();
                ctx.globalAlpha = 0.5;
                ctx.fillStyle = icon ? t[icon[1]] : t.primary;
                ctx.fillRect(t.radius, h - 2, (w - t.radius * 2) * Math.max(0, left / this.duration), 2);
                ctx.globalAlpha = 1;
                if (!s_Paused) {
                    this._uiRepaintSoon();
                }
            }
        }

        remaining() {
            if (this.pausedLeft !== undefined) {
                return this.pausedLeft;
            }
            return Math.max(0, this.deadline - Date.now());
        }

        startTimer(ms) {
            clearTimeout(this.timer);
            this.pausedLeft = undefined;
            this.deadline = Date.now() + ms;
            this.timer = setTimeout(() => dismiss(this), ms);
        }

        pause() {
            if (this.duration > 0 && this.pausedLeft === undefined && !this.leaving) {
                this.pausedLeft = this.remaining();
                clearTimeout(this.timer);
                this.requestPaint();
            }
        }

        resume() {
            if (this.duration > 0 && this.pausedLeft !== undefined && !this.leaving) {
                /* A little more time after reading */
                this.startTimer(Math.max(this.pausedLeft, 1200));
            }
        }
    }
    UI.define("toast-item", Toast);

    function setPaused(paused) {
        if (paused == s_Paused) {
            return;
        }
        s_Paused = paused;
        for (const t of s_Toasts) {
            paused ? t.pause() : t.resume();
        }
    }

    /* Where each toast goes : the newest at the bottom */
    function restack() {
        const win = O.windowSize();
        let bottom = win.height - MARGIN;
        for (let i = s_Toasts.length - 1; i >= 0; i--) {
            const t = s_Toasts[i];
            if (t.leaving) {
                continue;
            }
            t.targetY = bottom - t.height;
            bottom -= t.height + GAP;
        }
        drive();
    }

    /* The corner of the window they're in moves with it */
    window.on("resize", () => {
        if (s_Toasts.length) {
            restack();
        }
    });

    /* One loop moves all of them (springs), and stops when they rest */
    function drive() {
        if (s_Driving) {
            return;
        }
        s_Driving = true;
        let last = Date.now();
        const step = () => {
            const now = Date.now();
            const dt = Math.min(0.032, (now - last) / 1000);
            last = now;
            const win = O.windowSize();
            let moving = false;
            for (const t of s_Toasts.slice()) {
                /* y : a spring (stiffness 420, damping 34 : a small overshoot) */
                const a = 420 * (t.targetY - t.y) - 34 * t.vy;
                t.vy += a * dt;
                t.y += t.vy * dt;
                const tx = t.leaving ? WIDTH + MARGIN * 2 : 0;
                t.x += (tx - t.x) * Math.min(1, dt * (t.leaving ? 16 : 13));
                if (Math.abs(t.targetY - t.y) < 0.3 && Math.abs(t.vy) < 2) {
                    t.y = t.targetY;
                    t.vy = 0;
                } else {
                    moving = true;
                }
                if (Math.abs(tx - t.x) < 0.5) {
                    t.x = tx;
                } else {
                    moving = true;
                }
                t.style.left = Math.round(win.width - MARGIN - WIDTH + t.x);
                t.style.top = Math.round(t.y);
                t.style.opacity = Math.max(0, Math.min(1, 1 - t.x / (WIDTH * 0.8)));
                if (t.leaving && t.x == tx) {
                    s_Toasts.splice(s_Toasts.indexOf(t), 1);
                    t.getParent() && t.removeFromParent();
                }
            }
            if (moving) {
                requestAnimationFrame(step);
            } else {
                s_Driving = false;
            }
        };
        step();
    }

    function dismiss(toast) {
        if (toast.leaving) {
            return;
        }
        clearTimeout(toast.timer);
        toast.leaving = true;
        toast.options.onDismiss && toast.options.onDismiss();
        if (toast.hovered) {
            setPaused(s_Toasts.some(t => t !== toast && t.hovered && !t.leaving));
        }
        restack();
    }

    UI.toast = function(title, options = {}) {
        const toast = new Toast({});
        toast.setup(title, options);
        toast.duration = options.duration === undefined ? 4000 : options.duration;

        const win = O.windowSize();
        /* It starts at its place, out of the window on the right */
        toast.y = win.height - MARGIN - toast.height;
        toast.targetY = toast.y;
        toast.style.left = win.width;
        toast.style.top = toast.y;
        O.host().add(toast);
        s_Toasts.push(toast);

        const alive = s_Toasts.filter(t => !t.leaving);
        if (alive.length > MAX) {
            dismiss(alive[0]);
        }
        if (toast.duration > 0) {
            toast.startTimer(toast.duration);
            s_Paused && toast.pause();
        }
        restack();
        return { dismiss: () => dismiss(toast), toast };
    };

    for (const variant of ["success", "error", "warning", "info"]) {
        UI.toast[variant] = (title, options = {}) => UI.toast(title, Object.assign({ variant }, options));
    }

    UI.toast.dismissAll = function() {
        for (const t of s_Toasts.slice()) {
            dismiss(t);
        }
    };
})();
