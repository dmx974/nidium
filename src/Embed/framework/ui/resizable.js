/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-resizable direction="horizontal" ratio="0.3" style="height: 200px">
        <section>first pane</section>
        <section>second pane</section>
    </ui-resizable>

    direction : "horizontal" (side by side) or "vertical" (stacked)
    ratio     : the share of the first pane (0 to 1)
    min       : the least share of a pane (default 0.1)
    Drag the handle between the panes; double click on it centers it.
    Events : input { ratio } while dragging, commit { ratio } when released
*/
(function() {
    class Handle extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.touchAction = "none";
            this.style.flexShrink = 0;
            this.owner = null;
        }

        onPointerDown() {
            this._start = this.owner.ratio;
        }

        onPointerMove(dx, dy) {
            const o = this.owner;
            const d = o.getDimensions();
            const total = (o.direction == "vertical" ? d.height : d.width) - 8;
            o.setRatio(this._start + (o.direction == "vertical" ? dy : dx) / total);
            o.emit("input", { ratio: o.ratio });
        }

        onPointerUp() {
            this.owner.emit("commit", { ratio: this.owner.ratio });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const v = this.owner && this.owner.direction == "vertical";
            const a = this.tween("a", this.hovered || this.pressed ? 1 : 0, 150);
            ctx.fillStyle = this.pressed ? t.primary : UI.mix(t.border.startsWith("#") ? t.border : (t.name == "dark" ? "#27272a" : "#e4e4e7"), t.primary, a);
            if (v) {
                ctx.fillRect(0, h / 2 - 0.5 - a, w, 1 + a * 2);
            } else {
                ctx.fillRect(w / 2 - 0.5 - a, 0, 1 + a * 2, h);
            }
            /* The grip */
            const gw = 4, gh = 22;
            ctx.fillStyle = t.mutedForeground;
            ctx.globalAlpha = 0.5 + a * 0.5;
            if (v) {
                ctx.fillRect(w / 2 - gh / 2, h / 2 - gw / 2, gh, gw, 2);
            } else {
                ctx.fillRect(w / 2 - gw / 2, h / 2 - gh / 2, gw, gh, 2);
            }
            ctx.globalAlpha = 1;
        }
    }

    class Resizable extends UI.Component {
        static get props() {
            return {
                direction: { type: String, default: "horizontal" },
                ratio:     { type: Number, default: 0.5 },
                min:       { type: Number, default: 0.1 }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = attributes.direction == "vertical" ? "column" : "row";
            this.handle = new Handle({});
            this.handle.owner = this;
        }

        panes() {
            return this.getChildren().filter((c) => c !== this.handle);
        }

        onload() {
            super.onload();
            const panes = this.panes();
            if (panes.length >= 2 && !this.handle.getParent()) {
                /* Re-added after the first pane : the handle goes between the two */
                panes[1].removeFromParent();
                this.add(this.handle);
                this.add(panes[1]);
            }
            this.applyRatio();
        }

        propChanged(name) {
            if (!this.handle) {
                return;
            }
            if (name == "direction") {
                this.style.flexDirection = this.direction == "vertical" ? "column" : "row";
                this.applyHandle();
            }
            this.applyRatio();
        }

        applyHandle() {
            const v = this.direction == "vertical";
            this.handle.style.width = v ? "100%" : 8;
            this.handle.style.height = v ? 8 : "100%";
            this.handle.style.cursor = v ? "ns-resize" : "ew-resize";
        }

        setRatio(r) {
            this.ratio = Math.min(1 - this.min, Math.max(this.min, r));
        }

        applyRatio() {
            const panes = this.panes();
            if (panes.length < 2) {
                return;
            }
            this.applyHandle();
            panes[0].style.flexGrow = this.ratio;
            panes[0].style.flexShrink = 1;
            panes[0].style.flexBasis = "0%";
            panes[1].style.flexGrow = 1 - this.ratio;
            panes[1].style.flexShrink = 1;
            panes[1].style.flexBasis = "0%";
            if (this.direction == "vertical") {
                panes[0].style.width = panes[1].style.width = "100%";
            } else {
                panes[0].style.height = panes[1].style.height = "100%";
            }
        }

        paint() {}
    }

    UI.define("resizable-handle", Handle);
    UI.define("resizable", Resizable);
})();
