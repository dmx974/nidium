/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-icon name="ion-heart" size="20" color="#ef4444">
    <ui-icon src="icons/logo.svg" size="32">
    name  : a shape of window.fontShapes (ionicons "ion-...", FontAwesome "fa-...")
    src   : an image instead, relative to the application. An SVG stays a vector
            image : sharp at any size and under the scale of the element. It is
            drawn in its own colors, centered in the square (its ratio is kept).
    color : a color, or a theme token ("primary", "mutedForeground"...), default
            "foreground" (for name)
    The element emits "imageload" ({ width, height }) or "imageerror" once its src
    is loaded ("load" is taken by the elements).
*/
(function() {
    class Icon extends UI.Component {
        static get props() {
            return {
                name:  { type: String },
                src:   { type: String },
                size:  { type: Number, default: 20, layout: true },
                color: { type: String }
            };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.measure();
        }
        measure() {
            this.style.width = this.style.height = this.size;
        }
        propChanged(name, value) {
            if (name != "src") {
                return;
            }
            this._img = null;
            this.requestPaint();
            if (!value) {
                return;
            }
            const img = new Image();
            img.onload = () => {
                if (this.src !== value) {
                    return;
                }
                this._img = img;
                this.requestPaint();
                this.emit("imageload", { width: img.width, height: img.height });
            };
            img.onerror = (err) => {
                if (this.src === value) {
                    this.emit("imageerror", { error: err });
                }
            };
            try {
                img.src = value;
            } catch (e) {
                this.emit("imageerror", { error: e });
            }
        }
        /* The image once loaded (null before) */
        get image() {
            return this._img || null;
        }
        paint(ctx, w, h) {
            if (this.src) {
                const img = this._img;
                if (img && img.width > 0 && img.height > 0) {
                    const k = Math.min(w / img.width, h / img.height);
                    const iw = img.width * k, ih = img.height * k;
                    ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
                }
                return;
            }
            const t = UI.theme;
            const color = !this.color ? t.foreground : (this.color in t ? t[this.color] : this.color);
            UI.drawIcon(ctx, this.name, w / 2, h / 2, this.size, color);
        }
    }
    UI.define("icon", Icon);
})();
