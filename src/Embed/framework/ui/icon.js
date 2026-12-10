/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-icon name="ion-heart" size="20" color="#ef4444">
    name  : a shape of window.fontShapes (ionicons "ion-...", FontAwesome "fa-...")
    color : a color, or a theme token ("primary", "mutedForeground"...), default "foreground"
*/
(function() {
    class Icon extends UI.Component {
        static get props() {
            return {
                name:  { type: String },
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
        paint(ctx, w, h) {
            const t = UI.theme;
            const color = !this.color ? t.foreground : (this.color in t ? t[this.color] : this.color);
            UI.drawIcon(ctx, this.name, w / 2, h / 2, this.size, color);
        }
    }
    UI.define("icon", Icon);
})();
