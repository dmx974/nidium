/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-aspect-ratio ratio="16/9" radius="8"> ...anything... </ui-aspect-ratio>

    ratio  : "16/9", "4/3", "1" or a number (width / height)
    radius : rounds the corners of the background (0 : no background)
    The height follows the width (given by the parent, or by style.width) : it is set
    once the layout knows the width, and again when it changes.
    A child with width and height "100%" fills it.
*/
(function() {
    class AspectRatio extends UI.Component {
        static get props() {
            return {
                ratio:  { type: String, default: "16/9" },
                radius: { type: Number, default: 0 }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 100;
            this._w = 0;
        }

        value() {
            const [a, b] = String(this.ratio).split("/").map(parseFloat);
            const r = b ? a / b : a;
            return r > 0 ? r : 16 / 9;
        }

        propChanged(name) {
            this._w = 0;
        }

        paint(ctx, w, h) {
            const want = Math.round(w / this.value());
            if (w && want !== Math.round(h) && this._w !== w) {
                this._w = w;
                setTimeout(() => { this.style.height = want; }, 0);
            }
            if (this.radius) {
                ctx.fillStyle = UI.theme.muted;
                ctx.fillRect(0, 0, w, h, this.radius);
            }
        }
    }

    UI.define("aspect-ratio", AspectRatio);
})();
