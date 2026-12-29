/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const Elements = require("Elements");
    const { StyleContainer, ElementStyle } = require("ElementsStyles");

    Elements.nodeoverlay = class extends Elements.Element {
        constructor(attributes) {
            super(attributes);

            this.style.position = "absolute";
        }

        paint(ctx, width, height) {
            ctx.fillStyle = "rgba(111, 108, 220, 0.6)";
            ctx.strokeStyle = "rgba(111, 108, 220, 1.0)";
            ctx.fillRect(0, 0, width, height);
            ctx.strokeRect(0.5, 0.5, width-1, height-1);
        }

        goto(elem) {
            let { aleft, atop, width, height } = elem.getDimensions();

            Animate(200, Animate.ease.outExpo, () => {
                this.left   = aleft;
                this.top    = atop;
                this.width  = width;
                this.height = height;
            });
        }
    }

    ElementStyle.Inherit(Elements.nodeoverlay);
})();