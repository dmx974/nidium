/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    What a finger that comes down may scroll. A finger that moves over something that scrolls
    scrolls it, and what it pressed is let go : what is dragged says otherwise with touchAction,
    as in CSS, a property of any element or canvas, or a style :

        "none"    a finger scrolls nothing from here : it drags (a knob, a node of an editor)
        "pan-y"   it scrolls up and down, and drags sideways (a slider, a carousel)
        "pan-x"   the other way
        "auto"    what is around decides (the default)

    What an element and its parents say is put together, up to the first that scrolls : a drawer
    that is dragged has a list that scrolls. A control that is scrollable for the wheel alone
    says "none".
    A <ui-scroll-area> that has nothing to scroll leaves the finger to what is in it.
*/
(function() {
    function actionOf(node) {
        const style = node._styleDefault;

        return node.touchAction || (style && style.touchAction) || "auto";
    }

    window.addEventListener("finger", (e) => {
        if (e.phase != "start") {
            return;
        }

        const pans = { x: true, y: true }, scrolls = { x: false, y: false };
        let nothing = false;

        for (let node = document.getCanvasAt(e.x, e.y); node; node = node.getParent()) {
            const action = actionOf(node);

            if (action == "none" || action == "pan-y") {
                pans.x = pans.x && scrolls.x;
            }
            if (action == "none" || action == "pan-x") {
                pans.y = pans.y && scrolls.y;
            }
            scrolls.x = scrolls.x || !!node.scrollableX;
            if (node.scrollableY) {
                if (node.uiScroller && node.uiScroller.max <= 0) {
                    nothing = true;
                } else {
                    scrolls.y = true;
                }
            }
        }

        if (nothing && !scrolls.y) {
            pans.y = false;
        }
        if (!pans.x || !pans.y) {
            e.pan = pans.x ? "x" : pans.y ? "y" : "none";
        }
    });
})();
