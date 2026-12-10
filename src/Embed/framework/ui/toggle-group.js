/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-toggle-group mode="single|multiple" value='["bold"]'>
        <ui-toggle value="bold">B</ui-toggle> ...
    </ui-toggle-group>
    value : the array of the values pressed.
    selected : the value pressed, as a string, for "single" ("" when none). In a template n-model binds to it
    ("single"), or to the array with mode="multiple".
    required : with "single", one stays pressed.
    Events : input { values, value } (value: the first one, "" when none)
*/
(function() {
    class ToggleGroup extends UI.Component {
        static get props() {
            return {
                mode:  { type: String, default: "single" },
                value: { type: Array, default: [] },
                selected: { type: String, default: "" },
                /* "single": pressing the one that is on keeps it on (like radio buttons) */
                required: { type: Boolean, default: false }
            };
        }

        /* What n-model binds to (see Template.js) */
        nModel() {
            return this.mode == "single"
                ? { prop: "selected", events: ["input"], read: (e) => e.value }
                : { prop: "value", events: ["input"], read: (e) => e.values };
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
            else if (name == "selected" && this.mode == "single") {
                this.value = value === "" || value === undefined || value === null ? [] : [value];
            }
        }

        sync() {
            let v = Array.isArray(this.value) ? this.value : [this.value];
            if (this.mode == "single" && this.selected !== "" && !v.length) v = [this.selected];
            for (const tg of this.toggles()) tg.active = v.indexOf(tg.value) >= 0;
        }

        childChanged(tg) {
            let v = Array.isArray(this.value) ? this.value.slice() : [];
            if (this.mode == "single" && this.required && !tg.active) {
                tg.active = true;
                return;
            }
            if (this.mode == "single") {
                v = tg.active ? [tg.value] : [];
            } else {
                v = v.filter(x => x !== tg.value);
                if (tg.active) v.push(tg.value);
            }
            this.value = v;
            if (this.mode == "single") this.selected = v.length ? String(v[0]) : "";
            this.emit("input", { values: v, value: v.length ? v[0] : "" });
        }
    }
    UI.define("toggle-group", ToggleGroup);
})();
