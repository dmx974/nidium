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
                bar.style.backgroundColor = "rgba(18, 20, 28, 0.58)";
                bar.style.borderColor = "rgba(255, 255, 255, 0.08)";
                bar.style.buttons = "right";
                const barH = bar.style.height || 32;
                /* Over the layout, which is moved down by its height so acrylic shows through the bar */
                bar.style.position = "absolute";
                bar.style.left = 0;
                bar.style.top = 0;
                bar.style.right = 0;
                const existing = document.canvas.getChildren ? document.canvas.getChildren() : [];
                document.canvas.style.paddingTop = barH;
                /* <view> defaults to position:"absolute" (window-anchored atop=0) while taking
                   its height from <layout> (H - barH), which leaves a barH gap at the bottom.
                   Switching a single root <view> inside <layout> to normal flex flow ("default")
                   anchors it cleanly at y = barH..H with full acrylic behind the titlebar. */
                for (const child of existing) {
                    if (!child || child.nodeName !== "layout" || !child.getChildren) continue;
                    child.style.flexShrink = 1;
                    child.style.minHeight = 0;
                    child.style.height = "100%";
                    const views = child.getChildren();
                    if (views.length === 1 && views[0] && views[0].nodeName === "view" && views[0].style) {
                        const v = views[0];
                        v.style.position = "default";
                        v.style.flexGrow = 1;
                        v.style.flexShrink = 1;
                        v.style.minHeight = 0;
                        v.style.width = "100%";
                        v.style.height = "100%";
                        v.style.left = undefined;
                        v.style.top = undefined;
                        v.style.right = undefined;
                        v.style.bottom = undefined;
                    }
                }
                document.canvas.add(bar);
                /* Keep the framework windowbar above raw canvases added later in window.on("ready") (e.g. DAW) */
                const origAdd = document.canvas.add.bind(document.canvas);
                let liftingBar = false;
                document.canvas.add = function(child) {
                    const ret = origAdd(child);
                    if (!liftingBar && child && child !== bar && bar.getParent() === document.canvas) {
                        liftingBar = true;
                        try {
                            bar.removeFromParent();
                            origAdd(bar);
                        } finally {
                            liftingBar = false;
                        }
                    }
                    return ret;
                };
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
}
