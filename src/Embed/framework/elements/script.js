/*
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const VM            = require("VM");
    const Elements      = require("Elements");
    const s_ShadowRoot  = require("../../Symbols.js").ElementShadowRoot;

    /*
        The name of the code in the stacks and in DevTools : its src, "component:<name>" in a
        <component>, or the NML of the application followed by #script-N (VM.run() otherwise)
    */
    let inlineScripts = 0;
    function nmlName() {
        const argv = typeof process != "undefined" && process.argv || [];
        const nml = argv.slice(1).find(a => /\.nml$/i.test(a));
        return nml ? String(nml).replace(/\\/g, "/") : "application.nml";
    }

    Elements.script = class extends Elements.Node {
        constructor(attributes) {
            super(attributes);
            this.hide();
            if (attributes.src) {
                this.data = Elements.Loader(attributes);
                this.filename = attributes.src;
            }
        }

        createTree(children) {
            let code = this.data;
            if (!code) {
                code = children[0].text;
            }
            const root = this[s_ShadowRoot];
            const component = root && /^Component-(.+)$/.exec(root.name || "");
            const filename = this.filename ||
                (component ? `component:${component[1]}` : `${nmlName()}#script-${++inlineScripts}`);
            VM.run(code, {"scope": this[s_ShadowRoot].getJSScope(), "filename": filename})
        }
    }
})();
