/*
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/**
 * Defer creation of the layout once all assets are ready
 */
document.readyState = "loading";

/* <application dom="standard"> : the document is the one of src/Embed/dom */
let standardDocument = null;

Object.defineProperty(window, "_onready", {
    configurable: false,
    writable: false,
    value: function(lst) {
        if (standardDocument !== null) {
            /* Fires "ready" itself, as an event of the DOM */
            standardDocument.ready(lst);
            return;
        }

        document.canvas.inject(lst);

        /*
            <titlebar>nidium</titlebar> : the framework adds a translucent title
            bar (the acrylic backdrop and the rounded corners come from the meta),
            unless the application has its own <windowbar>
        */
        if (window.titleBarStyle == "nidium" && window.customTitleBar
                && document.getElementsByTagName("windowbar").length == 0) {
            try {
                const bar = require("Elements").Create("windowbar", { id: "nidium-windowbar" });
                bar.style.backgroundColor = "rgba(30, 32, 44, 0.55)";
                bar.style.borderColor = "rgba(255, 255, 255, 0.08)";
                /* Over the layout (a <view> is absolute and would cover it), which is moved down by its height */
                bar.style.position = "absolute";
                bar.style.left = 0;
                bar.style.top = 0;
                bar.style.right = 0;
                document.canvas.style.paddingTop = bar.style.height;
                document.canvas.add(bar);
            } catch (e) {
                console.error("<titlebar>nidium</titlebar> : " + e.message);
            }
        }
        document.readyState = "complete";

        window.emit("ready", {});
    }
});

/*
    What the window has whatever the document is : events, navigator...
*/
require("./dom/index.js");

/*
 * Preload and class extends
 */
function __nidiumPreload(options, lst) {
    if (options.dom == "standard") {
        /* Neither the elements of the framework nor its components : they need its document */
        standardDocument = require("./dom/standard.js");
        standardDocument.install();

        load("embed://additions/Context.js");
        load("embed://additions/HTTP.js");
        load("embed://additions/console.js");

        return;
    }

    /*
        Load document.js first because it create document.canvas object
    */
    load("embed://additions/document.js");

    if (options.html5) load("embed://html5.js");
    /*
        DevTools (lib/RemoteDebug.js) : --inspect[=port][,edge|nidium|noopen] serves them and
        opens a window (Edge by default, or the inspector of nidium), <application debug="true">
        only serves them. NIDIUM_INSPECT_OPEN=edge|nidium|none overrides what opens.
    */
    const inspect = (typeof process != "undefined" && process.argv || [])
                        .find(a => /^--inspect(=|$)/.test(a));
    if (options.debug || inspect) {
        let port;
        let open = inspect ? "edge" : false;
        if (inspect && inspect.indexOf("=") > 0) {
            for (const part of inspect.slice(inspect.indexOf("=") + 1).split(",")) {
                if (/^\d+$/.test(part)) port = parseInt(part);
                else if (part == "edge" || part == "nidium") open = part;
                else if (part == "noopen" || part == "none") open = false;
            }
        }
        const env = typeof process != "undefined" && process.env ? process.env.NIDIUM_INSPECT_OPEN : undefined;
        if (inspect && env) open = (env == "none" || env == "noopen") ? false : env;
        try {
            require("RemoteDebug").start({ port, open });
        } catch (e) {
            console.error("[DevTools] can't start : " + e.message);
        }
    }

    /**
     * Additions
     */
    load("embed://additions/Canvas.js");
    load("embed://additions/Context.js");
    load("embed://additions/NML.js");
    load("embed://additions/HTTP.js");
    load("embed://additions/console.js");
    load("embed://additions/window.js");

    /*
     * Native UI Controls and NML tags
     */
    load("embed://framework/index.js");
}
