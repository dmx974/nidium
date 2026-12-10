/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-tooltip content="Save the file" side="top" delay="500" shortcut="Ctrl+S">
    (text="..." works too ; in JS |tooltip.content|, open() / close() show it at once)
        <ui-button>Save</ui-button>
    </ui-tooltip>

    Shown when the pointer stays on the child for |delay| ms, with a fade and
    a little scale from its arrow. Once a tooltip was shown, the next one
    within 600 ms shows at once (moving along a toolbar), like the menus of
    macOS. A press on the child hides it.

    UI.tooltip(el, text, { side, delay, shortcut }) adds one to any element.
*/
(function() {
    const WARM_MS = 600;
    let s_LastHidden = 0;
    let s_Current = null;

    const FONT = () => ({ fontSize: 12, fontFamily: UI.theme.fontFamily });

    class TooltipBubble extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.coating = 20;
            /* Never takes the hover (nor a click) from its anchor */
            this.pointerEvents = false;
            this.label = "";
            this.shortcut = "";
            this.side = "top";
            this.shown = 0;
            this.style.position = "absolute";
            this.style.left = -10000;
            this.style.top = -10000;
        }

        size() {
            const lines = UI.wrapText(this.label, 240, FONT());
            let w = 0;
            for (const l of lines) {
                w = Math.max(w, UI.measureText(l, FONT()));
            }
            const kw = this.shortcut ? UI.measureText(this.shortcut, { fontSize: 11, fontFamily: UI.theme.fontFamily }) + 18 : 0;
            if (lines.length == 1) {
                w += kw;
            }
            return { lines, width: Math.ceil(w + 20), height: lines.length * 16 + 12 + (lines.length > 1 && kw ? 20 : 0) };
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const p = this.tween("show", this.shown, this.shown ? 140 : 90);
            if (p <= 0.001) {
                return;
            }
            const scale = 0.92 + 0.08 * p;
            /* Grows from the side of its anchor */
            const ox = this.side == "left" ? w : this.side == "right" ? 0 : w / 2;
            const oy = this.side == "top" ? h : this.side == "bottom" ? 0 : h / 2;
            ctx.translate(ox, oy);
            ctx.scale(scale, scale);
            ctx.translate(-ox, -oy);
            ctx.globalAlpha = p;

            const light = t.name == "light";
            const bg = light ? "#18181b" : "#fafafa";
            const fg = light ? "#fafafa" : "#09090b";
            ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
            ctx.shadowBlur = 12;
            ctx.shadowOffsetY = 4;
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h, 6);
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.shadowColor = "rgba(0, 0, 0, 0)";

            /* The arrow */
            ctx.beginPath();
            if (this.side == "top") {
                ctx.moveTo(ox - 5, h); ctx.lineTo(ox, h + 5); ctx.lineTo(ox + 5, h);
            } else if (this.side == "bottom") {
                ctx.moveTo(ox - 5, 0); ctx.lineTo(ox, -5); ctx.lineTo(ox + 5, 0);
            } else if (this.side == "left") {
                ctx.moveTo(w, oy - 5); ctx.lineTo(w + 5, oy); ctx.lineTo(w, oy + 5);
            } else {
                ctx.moveTo(0, oy - 5); ctx.lineTo(-5, oy); ctx.lineTo(0, oy + 5);
            }
            ctx.closePath();
            ctx.fill();

            const { lines } = this.size();
            UI.setFont(ctx, FONT());
            ctx.fillStyle = fg;
            ctx.textBaseline = "middle";
            lines.forEach((line, i) => ctx.fillText(line, 10, 14 + i * 16));

            if (this.shortcut) {
                const sf = { fontSize: 11, fontFamily: t.fontFamily };
                const sw = UI.measureText(this.shortcut, sf) + 10;
                const x = w - 10 - sw + 2, y = lines.length > 1 ? h - 22 : 4;
                ctx.globalAlpha = p * 0.6;
                ctx.lineWidth = 1;
                ctx.strokeStyle = fg;
                ctx.strokeRect(x + 0.5, y + 0.5, sw - 1, 17, 4);
                UI.setFont(ctx, sf);
                ctx.fillText(this.shortcut, x + 5, y + 9.5);
            }

            if (!this.shown && p <= 0.01 && this.getParent()) {
                this.removeFromParent();
            }
        }

        showAt(anchor, side) {
            const O = UI.Overlays;
            const size = this.size();
            this.style.width = size.width;
            this.style.height = size.height;
            const pos = O.place(anchor, size.width, size.height, { side, align: "center", gap: 9 });
            this.side = pos.side;
            this.style.left = pos.left;
            this.style.top = pos.top;
            if (!this.getParent()) {
                O.host().add(this);
            } else {
                O.host();
            }
            this.shown = 1;
            this.requestPaint();
        }

        fadeOut() {
            this.shown = 0;
            this.requestPaint();
        }
    }
    UI.define("tooltip-bubble", TooltipBubble);

    /* Shows the tooltips of |el| : options { text, side, delay, shortcut } (a function for live values) */
    function attach(el, options) {
        let timer = null;
        let bubble = null;
        const get = (k) => typeof options[k] == "function" ? options[k]() : options[k];

        const show = () => {
            timer = null;
            const text = get("text");
            if (!text || !el.getParent()) {
                return;
            }
            if (s_Current && s_Current !== hide) {
                s_Current();
            }
            bubble = bubble || new TooltipBubble({});
            bubble.label = text;
            bubble.shortcut = get("shortcut") || "";
            bubble.showAt(el, get("side") || "top");
            s_Current = hide;
        };

        const hide = () => {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            if (bubble && bubble.shown) {
                bubble.fadeOut();
                s_LastHidden = Date.now();
            }
            if (s_Current === hide) {
                s_Current = null;
            }
        };

        el._uiHover = true;
        el.on("mouseenter", () => {
            if (timer) {
                return;
            }
            const warm = Date.now() - s_LastHidden < WARM_MS || (s_Current && s_Current !== hide);
            const delay = warm ? 0 : (get("delay") === undefined ? 500 : get("delay"));
            if (delay <= 0) {
                show();
            } else {
                timer = setTimeout(show, delay);
            }
        });
        el.on("mouseleave", hide);
        el.on("mousedown", hide);

        return { show, hide };
    }

    UI.tooltip = function(el, text, options = {}) {
        return attach(el, Object.assign({}, options, { text }));
    };

    class Tooltip extends UI.Component {
        static get props() {
            return {
                content:  { type: String },
                side:     { type: String, default: "top" },
                delay:    { type: Number, default: 500 },
                shortcut: { type: String }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.alignSelf = "flex-start";
            /* text="..." also works (|text| is taken on the elements, the prop is |content|) */
            if (attributes && attributes.text !== undefined && attributes.content === undefined) {
                this.content = attributes.text;
            }
            this._tip = attach(this, {
                text: () => this.content,
                side: () => this.side,
                delay: () => this.delay,
                shortcut: () => this.shortcut
            });
        }

        /* Hovered, without being interactive itself (the child takes the press) */
        _uiInit() {
            super._uiInit && super._uiInit();
            this._uiHover = true;
        }

        onload() {
            super.onload();
            this._uiHover = true;
        }

        /* Shows / hides it at once (show() and hide() are taken on the elements) */
        open() { this._tip.show(); }
        close() { this._tip.hide(); }
    }

    UI.define("tooltip", Tooltip);
})();
