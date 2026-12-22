/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* <light> and <grain>: what is over the whole console. The other versions have them as background images of CSS */

(function() {
    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");

    class LightElement extends Elements.Element {
        paint(ctx, w, h) {
            const light = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
            light.addColorStop(0, "rgba(255, 252, 244, 0.2)");
            light.addColorStop(0.28, "rgba(255, 252, 244, 0)");
            light.addColorStop(0.28, "rgba(16, 20, 32, 0)");
            light.addColorStop(1, "rgba(16, 20, 32, 0.6)");
            ctx.fillStyle = light;
            ctx.fillRect(0, 0, w, h);
        }
    }

    const grain = new Image();

    class GrainElement extends Elements.Element {
        onload() {
            super.onload && super.onload();
            grain.onload = () => this.requestPaint();
            grain.src = "../shared/grain.png";
        }

        paint(ctx, w, h) {
            if (!grain.width) return;
            ctx.fillStyle = ctx.createPattern(grain, "repeat");
            ctx.fillRect(0, 0, w, h);
        }
    }

    for (const [name, element] of Object.entries({ light: LightElement, grain: GrainElement })) {
        Elements[name] = element;
        ElementStyle.Inherit(element);
    }
})();
