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

/*
    <titlebar>nidium</titlebar> (what a window has unless its meta says
    otherwise) : the framework draws a translucent title bar above the
    application, unless it has its own <windowbar>. The acrylic backdrop and
    the rounded corners come from the meta.

    The bar isn't in the document : it's in the root canvas of the window, and
    the document takes what is left under it. For the application that area is
    the window (window.contentTop is the height of the bar) : innerHeight, the
    mouse events and the places of the canvases are relative to it, as with a
    title bar of the system. So a canvas a script adds at (0, 0) with the size
    of the window is under the bar too, not behind it.

    Added before the scripts of the application run : they read innerHeight.
*/
const __nidiumWindowBar = (function() {
    let bar = null;

    function hasTag(list, name) {
        if (!Array.isArray(list)) {
            return false;
        }

        return list.some((node) => node && (node.type == name || hasTag(node.children, name)));
    }

    return {
        /* |layout| : the tree of the <layout>, as __nidiumPreload() gets it */
        add(layout) {
            if (window.titleBarStyle != "nidium" || !window.customTitleBar
                    || hasTag(layout, "windowbar")) {
                return;
            }

            try {
                bar = require("Elements").Create("windowbar", { id: "nidium-windowbar" });

                bar.style.backgroundColor = "rgba(18, 20, 28, 0.58)";
                bar.style.borderColor = "rgba(255, 255, 255, 0.08)";
                bar.style.buttons = "right";
                /* Out of the flow of the root canvas, at the top of the window */
                bar.style.position = "relative";
                bar.style.left = 0;
                bar.style.top = 0;
                bar.style.width = "100%";

                /* After the document : over it, and over what is added to it later */
                document.addToRootCanvas(bar);

                /* The root canvas keeps the height of the bar free : the document follows */
                document.canvas.style.position = "default";
                window.contentTop = bar.style.height || 32;
            } catch (e) {
                bar = null;
                console.error("<titlebar>nidium</titlebar> : " + e.message);
            }
        },

        /* A <windowbar> made by a script of the application : not the one of the framework */
        removeIfOwn() {
            /* The bar of the framework is an element of the document too, without being in it */
            if (!bar || !document.getElementsByTagName("windowbar").some((other) => other !== bar)) {
                return;
            }

            bar.removeFromParent();
            bar = null;

            window.contentTop = 0;
            document.canvas.style.position = "relative";
        }
    };
})();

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

        __nidiumWindowBar.removeIfOwn();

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
    const args = typeof process != "undefined" && process.argv || [];
    const inspect = args.find(a => /^--inspect(=|$)/.test(a));
    const resume = window._inspectorSession?.();
    const waiting = !resume && !args.some(a => /^--target=/.test(a)) && window._inspectorSession?.("waiting");
    if (options.debug || inspect || resume || waiting) {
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
        // A refresh gets a new global and token, but the same window and port.
        // A newly launched app can take over a waiting native inspector.
        if (resume || (waiting && (!port || port === waiting) && (!inspect || open === "nidium" || !open))) {
            port = resume || waiting;
            open = false;
        }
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

    __nidiumWindowBar.add(lst);
}
