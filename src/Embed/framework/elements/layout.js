/*
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const Elements = require("Elements");
    const { StyleContainer, ElementStyle } = require("ElementsStyles");
    
    Elements.layout = class extends Elements.Element {
        constructor(attr) {
            super(attr);
            this.style.flexGrow = 1;
            /* The size of the window, whatever it has : "100%" and flex: 1 in it are of that size */
            this.style.flexShrink = 1;
            this.style.flexDirection = "column";
        }
    }

    ElementStyle.Inherit(Elements.layout);
})();
