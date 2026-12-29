/*
   Copyright 2017 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The first module of an application (NML::loadDefaultItems()), before the
    scripts of its <assets>.

    The document is the one of the web (src/Embed/dom), filled with the
    <layout> of the NML file once the assets are loaded. <application dom="none">
    gives none: the document of nidium alone, with a canvas that fills the
    window (document.canvas), for what draws its canvases itself.
*/

/* What the window has whatever the document is : events, navigator... */
import "./dom/index.js";
/* The DOM of the web (25 files, 20 ms) is only read for dom="standard" */

import "./additions/Context.js";
import "./additions/HTTP.js";
import "./additions/console.js";
import "./additions/animate.js";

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
/*
    The document of the framework is out of the flow of the root canvas, which has the size of the window.
    Once something keeps the top of the window free (window.contentTop : the bar, or the status bar of a
    phone), the root canvas leaves it out of what is in its flow : the document goes there, or it would be
    as high as the window and end under its bottom by what is kept.
*/
const __nidiumFollowTop = (function() {
    let inFlow = false;

    return function() {
        const kept = window.contentTop > 0;

        if (kept !== inFlow) {
            inFlow = kept;
            document.canvas.style.position = kept ? "default" : "relative";
        }
    };
})();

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
                window.contentTop = bar.style.height || 32;
                __nidiumFollowTop();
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
            __nidiumFollowTop();
        }
    };
})();

/*
    The assets are loaded : the layout is made (NML::onAssetsBlockReady()), then the module scripts of
    <assets> run, as the deferred scripts of HTML do, then the document is loaded
*/
Object.defineProperty(window, "_onready", {
    configurable: false,
    writable: false,
    value: function(lst) {
        if (standardDocument !== null) {
            standardDocument.ready(lst);
            return;
        }

        /* The framework of 2016 : the layout is injected in the root canvas */
        if (document.canvas && document.canvas.inject) {
            document.canvas.inject(lst);

            __nidiumWindowBar.removeIfOwn();
        }
    }
});

Object.defineProperty(window, "_onloaded", {
    configurable: false,
    writable: false,
    value: function() {
        if (standardDocument !== null) {
            /* Fires "ready" itself, as an event of the DOM */
            standardDocument.loaded();
            return;
        }

        document.readyState = "complete";

        window.emit("ready", {});
    }
});

/*
    The framework of 2016 (the default of this fork) : elements that are canvases, NSS, components.
    <application dom="standard"> gets the DOM of src/Embed/dom instead, <application dom="none"> nothing.
*/
function legacy(options, lst) {
    document.readyState = "loading";

    /*
        Load document.js first because it create document.canvas object
    */
    load("embed://additions/document.js");

    if (options.html5) load("embed://html5.js");
    /*
        DevTools (lib/RemoteDebug.js) : --inspect[=port][,edge|nidium|noopen] serves them and
        opens a window (Edge by default, or the inspector of nidium), <application debug="true">
        only serves them. NIDIUM_INSPECT_OPEN=edge|nidium|none overrides what opens.
        On an engine without the Debugger API (V8) RemoteDebug refuses to start, with a message.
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
     * Additions (Context.js, HTTP.js and console.js are imported above)
     */
    load("embed://additions/Canvas.js");
    load("embed://additions/NML.js");
    load("embed://additions/window.js");

    /*
     * Native UI Controls and NML tags
     */
    load("embed://framework/index.js");

    __nidiumWindowBar.add(lst);

    /*
        What the system covers at the top of the window (the status bar of a phone) stays out of the
        application, as the title bar of the framework does : the window an application of the framework
        sees starts under it. One that draws there says <application safearea="manual"> and reads
        window.safeAreaInsets itself. A desktop covers nothing : nothing changes there.
    */
    if (options.safearea != "manual") {
        window.keepSafeArea();
    }

    /* What is covered changes : a phone that turns (the window fires "resize" when its top moves) */
    __nidiumFollowTop();
    window.addEventListener("resize", __nidiumFollowTop);
}

/* A canvas of the size of the window, which follows it : what an application without DOM draws in */
function bare() {
    const root = new Canvas(window.innerWidth, window.innerHeight);

    root.position = "absolute";
    root.left = 0;
    root.top = 0;
    root.right = 0;
    root.bottom = 0;

    document.addToRootCanvas(root);
    document.readyState = "loading";

    Object.defineProperty(document, "canvas", {
        enumerable: false, configurable: false, writable: false, value: root
    });
}

/* Called by NML.cpp once this module ran, with the attributes of <application> */
Object.defineProperty(globalThis, "__nidiumPreload", {
    configurable: false,
    writable: false,
    enumerable: false,
    value: function(options, lst) {
        if (options.dom == "none") {
            bare();
            /* The control channel of agents and tools, when it's asked for (--control) */
            if (process.argv.some((arg) => String(arg).startsWith("--control"))) {
                require("RemoteInput").autoStart();
            }
            return;
        }

        if (options.dom == "standard") {
            standardDocument = require("./dom/standard.js");
            standardDocument.install();
            return;
        }

        legacy(options, lst);
    }
});
