/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
/*
    <ui-accordion multiple="false">
        <ui-accordion-item label="Question" open="true">Content...</ui-accordion-item>
    </ui-accordion>
    Items are bordered collapsibles; with multiple="false" opening one closes the others.
*/
(function() {
    if (!UI.Collapsible) {
        load("embed://framework/ui/collapsible.js");
    }
    class AccordionItem extends UI.Collapsible {
        constructor(attributes) {
            super(attributes);
            this.bordered = true;
        }
        setOpen(v) {
            super.setOpen(v);
            const parent = this.getParent();
            if (v && parent instanceof Accordion && !parent.multiple) {
                for (const other of parent.getChildren()) {
                    if (other !== this && other.open) other.setOpen(false);
                }
            }
        }
    }
    class Accordion extends UI.Component {
        static get props() {
            return { multiple: { type: Boolean, default: false } };
        }
        get interactive() { return false; }
        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.alignSelf = "stretch";
            this.style.flexShrink = 0;
            this.style.rowGap = 6;
            this.style.columnGap = 6;
        }
    }
    UI.define("accordion", Accordion);
    UI.define("accordion-item", AccordionItem);
})();
