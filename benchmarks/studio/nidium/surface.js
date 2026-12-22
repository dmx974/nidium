/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What is painted with a gradient or a picture, on nidium: <light>, <reflection>, <grain>. The page has them as backgrounds */

import { GRADIENTS } from "../shared/styles.js";

const Elements = require("Elements");
const { ElementStyle } = require("ElementsStyles");

function painted({ round, stops }) {
    return class extends Elements.Element {
        paint(ctx, w, h) {
            const gradient = round ? ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2) : ctx.createLinearGradient(0, 0, w, 0);
            for (const [at, color] of stops) gradient.addColorStop(at, color);
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, w, h);
        }
    };
}

const picture = new Image();

class GrainElement extends Elements.Element {
    onload() {
        super.onload?.();
        picture.onload = () => this.requestPaint();
        picture.src = "../../console/shared/grain.png";
    }

    paint(ctx, w, h) {
        if (!picture.width) return;
        ctx.fillStyle = ctx.createPattern(picture, "repeat");
        ctx.fillRect(0, 0, w, h);
    }
}

export const PAINTED = { light: painted(GRADIENTS.light), reflection: painted(GRADIENTS.reflection), grain: GrainElement };

for (const [name, element] of Object.entries(PAINTED)) {
    Elements[name] = element;
    ElementStyle.Inherit(element);
}
