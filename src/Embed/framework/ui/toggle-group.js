/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-toggle-group mode="single|multiple" value='["bold"]'>
        <ui-toggle value="bold">B</ui-toggle> ...
    </ui-toggle-group>
    value : the array of the values pressed (a string for "single" in JS too: use values())
    Events : input { values }
*/
(function() {
    class ToggleGroup extends UI.Component {
        static get props() {
            return {
                mode:  { type: String, default: "single" },
                value: { type: Array, default: [] }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "row";
            this.style.flexShrink = 0;
            this.style.gap = 4;
            this._hooked = false;
        }

        toggles() {
            return this.getChildren().filter(c => c instanceof UI.Toggle);
        }

        onload() {
            super.onload();
            for (const tg of this.toggles()) {
                tg.on("input", () => this.childChanged(tg));
            }
            this.sync();
        }

        propChanged(name, value, old, initial) {
            if (initial) return;
            if (name == "value") this.sync();
        }

        sync() {
            const v = Array.isArray(this.value) ? this.value : [this.value];
            for (const tg of this.toggles()) tg.active = v.indexOf(tg.value) >= 0;
        }

        childChanged(tg) {
            let v = Array.isArray(this.value) ? this.value.slice() : [];
            if (this.mode == "single") {
                v = tg.active ? [tg.value] : [];
            } else {
                v = v.filter(x => x !== tg.value);
                if (tg.active) v.push(tg.value);
            }
            this.value = v;
            this.emit("input", { values: v });
        }
    }
    UI.define("toggle-group", ToggleGroup);
})();
