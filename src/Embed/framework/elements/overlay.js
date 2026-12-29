/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const Elements = require("Elements");
    const { StyleContainer, ElementStyle } = require("ElementsStyles");
    
    Elements.overlay = class extends Elements.Element {
        constructor(a={}) {
            super(a);

            this.style.position = "relative";
            this.style.left = 0;
            this.style.top = 0;
            this.style.width = "100%";
            this.style.height = "100%";
            this.style.backgroundColor = a.color || "black";
            this.style.opacity = 0.0;

            this.finalOpacity = a.opacity || 0.8;
        }

        show(opacity) {
            var opacity = opacity || this.finalOpacity;

            if (this.anim) this.anim.finish();
            this.style.opacity = opacity;
            this._opening = false;
            this._closing = false;
        }

        hide() {
            if (this.anim) this.anim.finish();
            this.style.opacity = this.finalOpacity;
            this._opening = false;
            this._closing = false;
        }

        open(duration=1200, easing=Animate.ease.outExpo) {
            if (this._opening) return false;

            this._closing = false;
            this.bringToFront();

            this._opening = true;
            this.anim = Animate(duration, easing, () => {
                this.opacity = this.finalOpacity;
            });

            /* (false when the other way took over) */
            this.anim.finished.then((finished) => {
                if (!finished) {
                    return;
                }
                this._opening = false;
            });
        }

        close(duration=1200, easing=Animate.ease.outExpo) {
            if (this._closing) return false;

            this._opening = false;
            this.bringToFront();
            this._closing = true;
            this.anim = Animate(duration, easing, () => {
                this.opacity = 0;
            });

            /* (false when the other way took over) */
            this.anim.finished.then((finished) => {
                if (!finished) {
                    return;
                }
                this._closing = false;
                this.sendToBack();
            });
        }
    }

    ElementStyle.Inherit(Elements.overlay);
})();
