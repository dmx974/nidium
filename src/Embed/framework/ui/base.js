/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The UI kit of nidium : what every component of framework/ui uses.

    - UI.theme : the tokens (colors, radius, fonts), reactive. UI.setTheme("light").
    - UI.Component : the base class of the components (<ui-button>...) :
        static props    : the properties, typed, set from the NML attributes,
                          from JS, or bound to a ref / computed
        static textProp : the property that gets the text of the element
        paint(ctx, w, h) : draws it (the element paints itself, nidium only
                          composes it)
      with the states hovered, pressed, focused, disabled, the keyboard of
      the focused component, tweens (this.tween()) and a focus ring.
    - UI.drag(), UI.measureText(), UI.layer(), UI.focus()...

    A component is an element : it's laid out by Yoga (style.width...), it can
    have children (slots), and NSS classes apply to it.
*/
(function() {
    const Elements = require("Elements");
    const { ElementStyle, StyleContainer } = require("ElementsStyles");
    const R = require("Reactive");
    const { ElementShadowRoot } = require("../../Symbols.js");

    const UI = globalThis.UI = {};

    /* Reactivity, also as globals for the scripts of the applications */
    UI.R = R;
    for (const name of ["ref", "computed", "reactive", "watch", "watchEffect", "batch",
                        "nextTick", "isRef", "unref", "toValue", "untrack", "effectScope"]) {
        if (!(name in globalThis)) {
            globalThis[name] = R[name];
        }
    }

    /* {{{ Theme */

    const FONT = "Segoe UI";

    UI.themes = {
        dark: {
            name: "dark",
            background: "#09090b",
            foreground: "#fafafa",
            card: "#111113",
            cardForeground: "#fafafa",
            popover: "#18181b",
            popoverForeground: "#fafafa",
            primary: "#8b5cf6",
            primaryForeground: "#ffffff",
            secondary: "#27272a",
            /* The empty part of a switch, a slider, a progress bar, a skeleton */
            track: "#27272a",
            secondaryForeground: "#fafafa",
            muted: "#1c1c1f",
            mutedForeground: "#a1a1aa",
            accent: "#2a2a30",
            accentForeground: "#fafafa",
            destructive: "#ef4444",
            destructiveForeground: "#ffffff",
            success: "#22c55e",
            warning: "#f59e0b",
            info: "#3b82f6",
            border: "rgba(255, 255, 255, 0.10)",
            input: "rgba(255, 255, 255, 0.14)",
            ring: "#a78bfa",
            shadow: "rgba(0, 0, 0, 0.55)",
            radius: 8,
            fontSize: 14,
            fontFamily: FONT,
            fontFamilyStrong: FONT + " Semibold",
            fontFamilyMono: "Consolas"
        },
        light: {
            name: "light",
            background: "#ffffff",
            foreground: "#09090b",
            card: "#ffffff",
            cardForeground: "#09090b",
            popover: "#ffffff",
            popoverForeground: "#09090b",
            primary: "#7c3aed",
            primaryForeground: "#ffffff",
            secondary: "#f4f4f5",
            /* Darker than secondary : visible on a white page */
            track: "#e4e4e7",
            secondaryForeground: "#18181b",
            muted: "#f4f4f5",
            mutedForeground: "#71717a",
            accent: "#f4f4f5",
            accentForeground: "#18181b",
            destructive: "#dc2626",
            destructiveForeground: "#ffffff",
            success: "#16a34a",
            warning: "#d97706",
            info: "#2563eb",
            border: "rgba(0, 0, 0, 0.10)",
            input: "rgba(0, 0, 0, 0.16)",
            ring: "#8b5cf6",
            shadow: "rgba(0, 0, 0, 0.18)",
            radius: 8,
            fontSize: 14,
            fontFamily: FONT,
            fontFamilyStrong: FONT + " Semibold",
            fontFamilyMono: "Consolas"
        }
    };

    UI.theme = R.reactive(Object.assign({}, UI.themes.dark));

    /* A name of UI.themes, or tokens to change */
    UI.setTheme = function(theme) {
        const tokens = typeof theme == "string" ? UI.themes[theme] : theme;
        if (!tokens) {
            throw new Error(`Unknown theme "${theme}"`);
        }
        R.batch(() => Object.assign(UI.theme, tokens));
    };

    /*
        Binds styles of an element to the theme (or to any reactive value) :
            UI.bind(page, { backgroundColor: "background", color: "foreground" })
            UI.bind(page, "height", () => rows.value.length * 32)
        Returns the function that stops it.
    */
    UI.bind = function(el, prop, getter) {
        if (typeof prop == "object") {
            const tokens = prop;
            return R.watchEffect(() => {
                for (const key in tokens) {
                    el.style[key] = UI.theme[tokens[key]];
                }
            });
        }
        return R.watchEffect(() => {
            el.style[prop] = R.toValue(getter);
        });
    };

    /* "#rrggbb" or "rgba()" with another alpha */
    UI.alpha = function(color, alpha) {
        if (color[0] == "#" && color.length == 7) {
            const n = parseInt(color.slice(1), 16);
            return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
        }
        const m = color.match(/rgba?\(([^,]+),([^,]+),([^,)]+)/);
        if (m) {
            return `rgba(${m[1].trim()}, ${m[2].trim()}, ${m[3].trim()}, ${alpha})`;
        }
        return color;
    };

    /* [r, g, b, a] of "#rgb", "#rrggbb", "rgb()" or "rgba()" */
    UI.parseColor = function(color) {
        color = String(color).trim();
        if (color[0] == "#") {
            let hex = color.slice(1);
            if (hex.length == 3) {
                hex = hex.replace(/./g, "$&$&");
            }
            const n = parseInt(hex.slice(0, 6), 16);
            const a = hex.length == 8 ? parseInt(hex.slice(6), 16) / 255 : 1;
            return [n >> 16, (n >> 8) & 255, n & 255, a];
        }
        const m = color.match(/rgba?\(([^)]*)\)/);
        if (m) {
            const v = m[1].split(",").map(parseFloat);
            return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
        }
        return [0, 0, 0, 1];
    };

    /* Mixes two colors (any form of UI.parseColor) : 0 gives a, 1 gives b */
    UI.mix = function(a, b, t) {
        const ca = UI.parseColor(a), cb = UI.parseColor(b);
        const c = (i) => Math.round(ca[i] * (1 - t) + cb[i] * t);
        const alpha = ca[3] * (1 - t) + cb[3] * t;
        if (alpha >= 1) {
            return "#" + ((1 << 24) | (c(0) << 16) | (c(1) << 8) | c(2)).toString(16).slice(1);
        }
        return `rgba(${c(0)}, ${c(1)}, ${c(2)}, ${+alpha.toFixed(3)})`;
    };

    /* }}} */
    /* {{{ Text */

    let s_MeasureCtx = null;

    /*
        Width of |text| : font is { fontSize, fontFamily, fontStyle }
        (defaults : the theme)
    */
    UI.measureText = function(text, font = {}) {
        if (!s_MeasureCtx) {
            s_MeasureCtx = new Canvas(1, 1).getContext("2d");
        }
        const ctx = s_MeasureCtx;
        UI.setFont(ctx, font);
        return ctx.measureText(String(text)).width;
    };

    UI.setFont = function(ctx, font = {}) {
        ctx.fontSize   = font.fontSize || UI.theme.fontSize;
        ctx.fontFamily = font.fontFamily || UI.theme.fontFamily;
        ctx.fontStyle  = font.fontStyle || "normal";
    };

    /* Breaks |text| in lines of |width| at most (words, then characters) */
    UI.wrapText = function(text, width, font = {}) {
        const lines = [];
        for (const paragraph of String(text).split("\n")) {
            let line = "";
            for (const word of paragraph.split(/(\s+)/)) {
                const candidate = line + word;
                if (line && UI.measureText(candidate.trimEnd(), font) > width) {
                    lines.push(line.trimEnd());
                    line = word.trimStart();
                } else {
                    line = candidate;
                }
            }
            lines.push(line);
        }
        return lines;
    };

    // The paths are loaded only by applications using Lucide. Cache geometry,
    // not bitmaps, so a change of size, scale or theme never needs a new path.
    let lucide;
    const vectors = new Map();
    function catalogue() {
        return lucide || (lucide = JSON.parse(File.readSync("embed://framework/icons/lucide.json", { encoding: "utf8" })));
    }

    UI.iconNames = function(collection = "lucide") {
        if (collection === "lucide") return Object.keys(catalogue().paths).map(name => "lucide:" + name);
        if (collection === "fa" || collection === "ion") {
            return Object.keys(window.fontShapes).filter(name => name.startsWith(collection + "-")).sort();
        }
        return [];
    };

    // Center in logical pixels, as for the original FontAwesome and Ionicons glyphs.
    UI.drawIcon = function(ctx, shape, x, y, size, color) {
        if (typeof shape === "string" && shape.startsWith("lucide:")) {
            const data = catalogue();
            let name = shape.slice(7);
            if (Object.hasOwn(data.aliases, name)) name = data.aliases[name];
            if (!Object.hasOwn(data.paths, name) || !(size > 0)) return false;
            let vector = vectors.get(name);
            if (!vector) {
                vector = { stroke: new Path2D(data.paths[name]), fill: data.fills[name] && new Path2D(data.fills[name]) };
                vectors.set(name, vector);
            }
            ctx.save();
            ctx.translate(x - size / 2, y - size / 2);
            ctx.scale(size / 24, size / 24);
            ctx.lineWidth = 2;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.strokeStyle = color || ctx.fillStyle;
            ctx.stroke(vector.stroke);
            if (vector.fill) {
                if (color) ctx.fillStyle = color;
                ctx.fill(vector.fill);
            }
            ctx.restore();
            return true;
        }
        const glyph = window.fontShapes && window.fontShapes[shape];
        if (!glyph) {
            return false;
        }
        /* The font, the baseline and the color of the caller are left as they were */
        ctx.save();
        ctx.fontFamily = shape.startsWith("fa-") ? "fontAwesome" : "ionicons";
        ctx.fontSize = size;
        ctx.fontStyle = "normal";
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        if (color) {
            ctx.fillStyle = color;
        }
        ctx.fillText(glyph, x - ctx.measureText(glyph).width / 2, y);
        ctx.restore();
        return true;
    };

    /* }}} */
    /* {{{ Pointer : hover, drag */

    let s_Installed = false;
    let s_Hovered   = new Set();
    let s_Drag      = null;
    let s_Mouse     = null;    /* where the mouse is, null out of the window */
    let s_Rehover   = new Set();

    function isInside(parent, el) {
        for (let node = el; node; node = node.getParent && node.getParent()) {
            if (node === parent) {
                return true;
            }
        }
        return false;
    }
    UI.isInside = isInside;

    function updateHover(target) {
        const now = new Set();
        for (let node = target; node; node = node.getParent && node.getParent()) {
            if (node._uiHover) {
                now.add(node);
            }
        }
        for (const el of s_Hovered) {
            if (!now.has(el)) {
                el._setState("hovered", false);
                el.emit("mouseleave", {});
            }
        }
        for (const el of now) {
            if (!s_Hovered.has(el)) {
                el._setState("hovered", true);
                el.emit("mouseenter", {});
            }
        }
        s_Hovered = now;
    }

    /* The deepest displayed canvas of |node| under (x, y), the last child first (it's on top) */
    function hitIn(node, x, y) {
        if (node.visible === false || node.hidden) {
            return null;
        }
        const r = UI.windowRect(node);
        if (!(x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height)) {
            return null;
        }
        const children = node.getChildren ? node.getChildren() : [];
        for (let i = children.length - 1; i >= 0; i--) {
            const hit = hitIn(children[i], x, y);
            if (hit) {
                return hit;
            }
        }
        return node.pointerEvents === false ? null : node;
    }

    /*
        The content of |container| moved under a mouse that didn't (a scroll) :
        what is hovered there is found again, once the frame has placed it.
        Without it the component that was under the mouse stays hovered, and
        the one that comes under it isn't.
    */
    UI.contentMoved = function(container) {
        if (!s_Mouse || s_Drag) {
            return;
        }
        const first = s_Rehover.size == 0;
        s_Rehover.add(container);
        if (!first) {
            return;
        }
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const list = [...s_Rehover];
            s_Rehover.clear();
            if (!s_Mouse || s_Drag) {
                return;
            }
            for (const c of list) {
                const target = hitIn(c, s_Mouse.x, s_Mouse.y);
                if (target) {
                    updateHover(target);
                    return;
                }
            }
        }));
    };

    function install() {
        if (s_Installed) {
            return;
        }
        s_Installed = true;

        const root = document.canvas;

        root.on("mousemove", (e) => {
            if (s_Drag) {
                s_Drag.move(e.x - s_Drag.x, e.y - s_Drag.y, e);
            }
            s_Mouse = { x: e.x, y: e.y };
            updateHover(e.target);
        });

        root.on("mouseup", (e) => {
            if (s_Drag) {
                const drag = s_Drag;
                s_Drag = null;
                drag.end(e.x - drag.x, e.y - drag.y, e);
            }
            if (e.touch) {
                /*
                    The mouse a finger made (a touch screen) : once it lifts
                    there is no pointer anymore, and nothing stays hovered
                */
                s_Mouse = null;
                updateHover(null);
            }
        });

        root.on("mousedown", (e) => {
            /* A click out of the focused component takes the focus from it */
            if (s_Focused && !isInside(s_Focused, e.target)) {
                UI.blur();
            }
        });

        const previousLeave = window._onmouseleave;
        window._onmouseleave = function(e) {
            s_Mouse = null;
            updateHover(null);
            previousLeave && previousLeave.call(this, e);
        };

        window.on("keydown", (e) => {
            /* Tab moves the focus, but in a component that takes it (wantsTab : an editor) */
            if (e.keyCode == 9 && !e.ctrlKey && !e.altKey && !(s_Focused && s_Focused.wantsTab)) {
                UI.focusNext(e.shiftKey ? -1 : 1);
                return;
            }
            if (s_Focused) {
                s_Focused.onKeyDown(e);
            }
            /* A component that keeps Escape for itself doesn't stop the overlays */
            if (e.keyCode == 27) {
                UI.escape(e);
            }
        });

        const previousText = window._ontextinput;
        window._ontextinput = function(e) {
            if (s_Focused && s_Focused.acceptsText) {
                s_Focused.onText(e.val);
            } else if (previousText) {
                previousText.call(this, e);
            }
        };

        /* What is being composed (a dead key, an input method), until it's typed : { val, start } */
        const previousEdit = window._ontextedit;
        window._ontextedit = function(e) {
            if (s_Focused && s_Focused.onCompose) {
                s_Focused.onCompose(e.val, e.start);
            } else if (previousEdit) {
                previousEdit.call(this, e);
            }
        };
    }
    UI.install = install;

    /*
        Follows the mouse from a mousedown until the button is released, out of
        the element too : move(dx, dy, e), end(dx, dy, e), the distances from
        where it started.
    */
    UI.drag = function(e, move, end = () => {}) {
        install();
        s_Drag = { x: e.x, y: e.y, move, end };
    };

    /* }}} */
    /* {{{ Escape */

    const s_Escapes = [];

    /*
        |fn(e)| is called on Escape, the last one given first : it returns
        false if it has nothing to close, and the next one is asked. Returns
        the function that removes it. The overlays (menus, dialogs) use it.
    */
    UI.onEscape = function(fn) {
        s_Escapes.push(fn);
        return () => {
            const i = s_Escapes.lastIndexOf(fn);
            if (i >= 0) {
                s_Escapes.splice(i, 1);
            }
        };
    };

    /* Closes what the last Escape handler closes : once per event */
    UI.escape = function(e = { keyCode: 27 }) {
        if (e._uiEscaped) {
            return true;
        }
        for (let i = s_Escapes.length - 1; i >= 0; i--) {
            if (s_Escapes[i](e) !== false) {
                e._uiEscaped = true;
                return true;
            }
        }
        return false;
    };

    /* }}} */
    /* {{{ Focus */

    let s_Focused = null;
    let s_Typing  = false;    /* the system was asked for its keyboard */

    /*
        Where the keyboard is on the screen (a phone), it comes when what has
        the focus takes text, made for what the component says
        (textInputOptions() : see window.startTextInput()), and goes when it
        doesn't. With a keyboard, neither does anything.
    */
    function askKeyboard(el) {
        const typing = Boolean(el && el.acceptsText);

        if (typing && typeof window.startTextInput == "function") {
            window.startTextInput(el.textInputOptions());
        } else if (s_Typing && !typing && typeof window.stopTextInput == "function") {
            window.stopTextInput();
        }
        s_Typing = typing;
    }

    UI.focus = function(el) {
        install();
        if (s_Focused === el) {
            return;
        }
        const previous = s_Focused;
        s_Focused = el;
        if (previous) {
            previous._setState("focused", false);
            previous.onBlur();
            previous.emit("blur", {});
        }
        if (el) {
            el._setState("focused", true);
            el.onFocus();
            el.emit("focus", {});
        }
        /* What the listeners left focused */
        askKeyboard(s_Focused);
    };

    UI.blur = function() {
        UI.focus(null);
    };

    UI.focused = function() {
        return s_Focused;
    };

    /* The focusable components in the order of the tree */
    function focusables() {
        const list = [];
        (function walk(node) {
            if (node._uiFocusable && !node.disabled && node.isVisible && node.isVisible() !== false) {
                list.push(node);
            }
            for (const child of node.getChildren ? node.getChildren() : []) {
                walk(child);
            }
        })(document.canvas);
        return list;
    }

    UI.focusNext = function(direction = 1) {
        const list = focusables();
        if (!list.length) {
            return;
        }
        let i = list.indexOf(s_Focused);
        i = i < 0 ? (direction > 0 ? 0 : list.length - 1)
                  : (i + direction + list.length) % list.length;
        UI.focus(list[i]);
        s_Keyboard = true;
    };

    /* The focus ring is drawn when the focus came from the keyboard */
    let s_Keyboard = false;
    UI.keyboardFocus = () => s_Keyboard;

    /* }}} */
    /* {{{ Layers : what floats above the application (dialogs, menus, tooltips, toasts) */

    let s_Layer = null;

    /* A full window element above everything, created once */
    UI.layer = function() {
        if (!s_Layer || !s_Layer.getParent()) {
            s_Layer = new Elements.element({});
            s_Layer.style.position = "absolute";
            s_Layer.style.left = 0;
            s_Layer.style.top = 0;
            s_Layer.style.width = "100%";
            s_Layer.style.height = "100%";
            /* The mouse goes through it, to what is under it : only its
               children (menus, dialogs, backdrops) get it */
            s_Layer.pointerEvents = false;
            document.canvas.add(s_Layer);
        }
        s_Layer.bringToFront();
        return s_Layer;
    };

    /*
        A detached column for what the tag |owner| has, which goes in an overlay and comes back : its
        bindings go on when it's removed from there, and end with |owner| (lib/Template.js)
    */
    UI.bodyOf = function(owner, gap) {
        const body = Elements.Create("element", {}, owner[ElementShadowRoot]);
        body.style.flexDirection = "column";
        body.style.gap = gap;
        body._bodyOf = owner;
        owner._keptBody = body;
        return body;
    };

    /* Where |el| is in the window : { left, top, width, height } */
    UI.bounds = function(el) {
        let left = 0, top = 0;
        const d = el.getDimensions();
        for (let node = el; node && node !== document.canvas; node = node.getParent()) {
            const n = node.getDimensions();
            left += n.left;
            top += n.top;
            const parent = node.getParent();
            if (parent && parent !== document.canvas && node.style && node.style.position == "absolute") {
                break;
            }
        }
        return { left, top, width: d.width, height: d.height };
    };

    /*
        Where |el| is on the window, the scroll of its parents included (as it
        was at the last frame : known once it was displayed). Transformed (a
        scale, a rotate of it or of its parents), the box that contains it,
        with the matrix the frame composed it with.
    */
    UI.windowRect = function(el) {
        if (el.__windowRect) {
            return el.__windowRect;
        }
        const d = el.getDimensions();
        return { left: el.__left, top: el.__top, width: d.width, height: d.height };
    };

    /* }}} */
    /* {{{ Animation */

    const now = () => Date.now();

    UI.ease = {
        linear: t => t,
        out:    t => 1 - Math.pow(1 - t, 3),
        inOut:  t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
        spring: t => 1 - Math.cos(t * Math.PI * 2.5) * Math.exp(-6 * t)
    };

    /* }}} */
    /* {{{ Component */

    const s_Components = new Set();

    function coerce(def, value) {
        const type = def.type;
        if (value === undefined || value === null) {
            return value;
        }
        if (typeof value != "string") {
            return value;
        }
        switch (type) {
            case Number:  return value === "" ? def.default : parseFloat(value);
            case Boolean: return value === "" || value === "true" || value === "1";
            case Array:
            case Object:
                try { return JSON.parse(value); } catch (e) { return def.default; }
            default:      return value;
        }
    }

    function camel(name) {
        return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    }

    /* Names that the elements, the canvases or UI.Component already use */
    const RESERVED = new Set(["width", "height", "left", "top", "right", "bottom", "id", "text",
        "style", "attributes", "opacity", "visible", "coating", "position", "children", "parent",
        "hovered", "pressed", "focused", "interactive", "focusable", "acceptsText",
        "show", "hide", "clear", "shader", "paint", "measure",
        /*
            Native properties of the canvas : a prop would hide them. "gap" is
            allowed : <ui-stack> and <ui-grid> forward it to style.rowGap and
            style.columnGap, a component naming a prop so must do the same.
        */
        "overflow", "pointerEvents", "ownSurface", "scrollable", "scrollableX", "scrollableY",
        "scrollLeft", "scrollTop", "allowNegativeScroll", "maxWidth", "maxHeight", "minWidth",
        "minHeight", "display", "marginLeft", "marginRight", "marginTop", "marginBottom",
        "paddingLeft", "paddingRight", "paddingTop", "paddingBottom", "cursor", "flexDirection",
        "flexWrap", "justifyContent", "alignItems", "alignContent", "rowGap", "columnGap",
        "flexGrow", "flexShrink", "flexBasis", "alignSelf", "aspectRatio", "idx", "clientWidth",
        "clientHeight", "clientTop", "clientLeft", "innerWidth", "innerHeight", "ctx",
        "scale", "scaleX", "scaleY", "rotate", "translateX", "translateY", "originX", "originY"]);

    /* The props of a class and of its parents */
    function propsOf(cls) {
        if (Object.prototype.hasOwnProperty.call(cls, "_uiProps")) {
            return cls._uiProps;
        }
        const parent = Object.getPrototypeOf(cls);
        const props = Object.assign({}, parent && parent !== Elements.Element ? propsOf(parent) : {},
                                    Object.prototype.hasOwnProperty.call(cls, "props") ? cls.props : {});
        for (const name in props) {
            if (RESERVED.has(name)) {
                throw new Error(`${cls.name} : "${name}" can't be a prop, the elements or UI.Component use it`);
            }
            if (typeof props[name] == "function") {
                props[name] = { type: props[name] };
            }
            if (!("default" in props[name])) {
                const t = props[name].type;
                props[name].default = t === Number ? 0 : t === Boolean ? false : t === String ? "" : undefined;
            }
        }
        cls._uiProps = props;

        /* The accessors, on the prototype of the class */
        for (const name in props) {
            if (Object.prototype.hasOwnProperty.call(cls.prototype, name)) {
                continue;
            }
            Object.defineProperty(cls.prototype, name, {
                configurable: true,
                /* A ref : what reads it in an effect or a computed follows it */
                get() { return this._uiValues[name].value; },
                set(value) { this._setProp(name, value); }
            });
        }
        return props;
    }

    /*
        A class that extends a component without going through UI.define()
        was never given the style properties of its parents (ElementStyle.Inherit()):
        its sizes and numeric styles are ignored. It is repaired for the next
        instances (this one is already built), and reported once.
    */
    const s_Reported = new Set();
    /* The container of a class that was never Inherit'ed has no style property (the element creates it empty) */
    function hasStyles(proto) {
        const sc = StyleContainer.Get(proto);
        return !!sc && "width" in sc.prototype;
    }

    function ensureStyles(cls, el) {
        if (!cls || hasStyles(cls.prototype)) {
            return;
        }
        const chain = [];
        for (let p = cls.prototype; p && !hasStyles(p); p = Object.getPrototypeOf(p)) {
            chain.unshift(p);
        }
        for (const p of chain) {
            ElementStyle.Inherit(p.constructor);
        }
        if (!s_Reported.has(cls)) {
            s_Reported.add(cls);
            console.error("UI: the class " + cls.name + " extends UI.Component but was not registered with UI.define(\"name\", " +
                cls.name + ") : its sizes and styles are ignored for the first element. Register it, or call " +
                "require(\"ElementsStyles\").ElementStyle.Inherit(" + cls.name + ") once after the class.");
        }
    }

    UI.Component = class extends Elements.Element {
        /*
            name : { type: Number|String|Boolean|Array|Object|Function, default,
                     layout: true (this.measure() when it changes) }
        */
        static get props() {
            return {
                disabled: { type: Boolean, default: false }
            };
        }

        /* The property that gets the text of the element (<ui-button>Save</ui-button>) */
        static get textProp() {
            return null;
        }

        constructor(attributes = {}) {
            super(attributes);
            install();
            ensureStyles(new.target, this);

            this._uiValues   = {};
            /* The props set before the end of the constructors : given to
               propChanged() once the subclasses are constructed */
            this._uiPending  = new Map();
            this._uiBindings = {};
            this._uiTweens   = {};
            this.hovered     = false;
            this.pressed     = false;
            this.focused     = false;

            const props = propsOf(this.constructor);

            for (const name in props) {
                this._uiValues[name] = R.ref(props[name].default);
            }

            /* The attributes of the element (kebab-case too) */
            for (const key of Object.keys(attributes)) {
                const name = camel(key);
                if (name in props) {
                    this._setProp(name, coerce(props[name], attributes[key]), true);
                }
            }

            s_Components.add(new WeakRef(this));

            this.on("mousedown", (e) => this._onMouseDown(e));

            /* Once the constructors of the subclasses ran */
            Promise.resolve().then(() => this._uiInit());
        }

        _uiInit() {
            if (this._uiInitialized) {
                return;
            }
            this._uiInitialized = true;
            const pending = this._uiPending;
            if (pending) {
                this._uiPending = null;
                for (const [name, old] of pending) {
                    this.propChanged(name, this[name], old, true);
                }
            }
            this._uiHover     = this.interactive;
            this._uiFocusable = this.focusable;
            if (this.interactive && !this.disabled && !this.style.cursor) {
                this.style.cursor = this.cursorStyle();
            }
            this.measure();
        }

        /* {{{ Props */

        _setProp(name, value, initial = false) {
            const def = propsOf(this.constructor)[name];

            if (this._uiBindings[name]) {
                this._uiBindings[name]();
                delete this._uiBindings[name];
            }

            if (R.isRef(value)) {
                /* Bound : follows the ref */
                this._uiBindings[name] = R.watch(value, (v) => this._setProp2(name, def, v), { immediate: true });
                return;
            }

            this._setProp2(name, def, value, initial);
        }

        _setProp2(name, def, value, initial = false) {
            value = coerce(def, value);
            const old = this._uiValues[name].peek();
            if (Object.is(old, value)) {
                return;
            }
            this._uiValues[name].value = value;

            if (this._uiPending) {
                /* Still in the constructors : the subclass isn't ready */
                if (!this._uiPending.has(name)) {
                    this._uiPending.set(name, old);
                }
                return;
            }

            if (name == "disabled") {
                this.style.cursor = value ? "default" : this.cursorStyle();
            }

            if (def.layout) {
                this.measure();
            }
            this.propChanged(name, value, old, initial);
            this.requestPaint();
        }

        /*
            Called when a property changes. The values given before the end of
            the constructor (attributes, JS) come once it ended, with
            |initial| true.
        */
        propChanged(name, value, old, initial) {}

        /* A ref of a property : two-way (n-model of the templates) */
        model(name) {
            return R.computed({
                get: () => this[name],
                set: (v) => { this[name] = v; }
            });
        }

        /* }}} */
        /* {{{ Children */

        createTree(children) {
            const textProp = this.constructor.textProp;
            if (!textProp || !children) {
                return super.createTree(children);
            }

            const text = [];
            const rest = [];
            for (const child of children) {
                if (child.type == "textNode") {
                    const t = child.text.trim();
                    t && text.push(t);
                } else {
                    rest.push(child);
                }
            }
            if (text.length) {
                this._setProp(textProp, text.join(" "));
            }
            return super.createTree(rest);
        }

        /* }}} */
        /* {{{ States */

        /* The component gets hovered, pressed (and focused if focusable) */
        get interactive() { return true; }
        get focusable() { return false; }
        /* The focused component gets the typed text (onText()) */
        get acceptsText() { return false; }
        /*
            What the keyboard of a screen is made for while the component has
            the focus : { type, enterKey, autocapitalize, autocorrect,
            multiline } of window.startTextInput(), all optional
        */
        textInputOptions() { return {}; }

        cursorStyle() {
            return this.interactive ? "pointer" : "default";
        }

        onload() {
            super.onload();
            this._uiInit();
            this.measure();
        }

        _setState(name, value) {
            if (this[name] === value) {
                return;
            }
            this[name] = value;
            this.stateChanged(name, value);
            this.requestPaint();
        }

        stateChanged(name, value) {}

        _onMouseDown(e) {
            if (!this.interactive || this.disabled) {
                return;
            }
            /* The innermost interactive component takes the press */
            if (e.target !== this && this._childTakesPress(e.target)) {
                return;
            }

            s_Keyboard = false;
            this._setState("pressed", true);
            if (this.focusable) {
                UI.focus(this);
            }
            this.onPointerDown(e);

            UI.drag(e, (dx, dy, ev) => {
                this.onPointerMove(dx, dy, ev);
            }, (dx, dy, ev) => {
                this._setState("pressed", false);
                this.onPointerUp(dx, dy, ev);
                if (isInside(this, ev.target)) {
                    this.onPress(ev);
                    this.emit("press", { x: ev.x, y: ev.y });
                }
            });
        }

        _childTakesPress(target) {
            for (let node = target; node && node !== this; node = node.getParent()) {
                if (node instanceof UI.Component && node.interactive && !node.disabled) {
                    return true;
                }
            }
            return false;
        }

        /* The pointer : pressed on the component, moved while pressed, released */
        onPointerDown(e) {}
        onPointerMove(dx, dy, e) {}
        onPointerUp(dx, dy, e) {}
        /* Pressed and released on it (and Enter / Space when focused) */
        onPress(e) {}

        onFocus() {}
        onBlur() {}
        onText(text) {}
        onKeyDown(e) {
            if ((e.keyCode == 13 || e.keyCode == 32) && this.interactive && !this.disabled) {
                this.onPress(e);
                this.emit("press", {});
            } else if (e.keyCode == 27 && !UI.escape(e)) {
                UI.blur();
            }
        }

        /* }}} */
        /* {{{ Size and painting */

        /* Gives the component its size from its content (style.width/height) */
        measure() {}

        /*
            A value going to |target| in |ms| : called by paint(), it paints
            again until the value is reached.
        */
        tween(key, target, ms = 150, ease = UI.ease.out) {
            let t = this._uiTweens[key];
            const time = now();
            if (!t) {
                t = this._uiTweens[key] = { value: target, from: target, target, start: time };
            }
            if (t.target !== target) {
                t.from = t.value;
                t.target = target;
                t.start = time;
            }
            const p = ms > 0 ? Math.min(1, (time - t.start) / ms) : 1;
            t.value = t.from + (t.target - t.from) * ease(p);
            if (p < 1) {
                this._uiRepaintSoon();
            }
            return t.value;
        }

        _uiRepaintSoon() {
            if (this._uiRaf) {
                return;
            }
            this._uiRaf = true;
            requestAnimationFrame(() => {
                this._uiRaf = false;
                this.requestPaint();
            });
        }

        /* The ring of the focused component, outside (needs a coating of 3) */
        paintFocusRing(ctx, w, h, radius = UI.theme.radius) {
            if (!this.focused || !UI.keyboardFocus()) {
                return;
            }
            ctx.lineWidth = 2;
            ctx.strokeStyle = UI.theme.ring;
            ctx.strokeRect(-2, -2, w + 4, h + 4, radius + 2);
        }

        /* }}} */
    };

    ElementStyle.Inherit(UI.Component);

    /* The components paint again when the theme changes */
    R.watch(UI.theme, () => {
        for (const weak of Array.from(s_Components)) {
            const el = weak.deref();
            if (!el) {
                s_Components.delete(weak);
            } else {
                el.measure();
                el.requestPaint();
            }
        }
    });

    /*
        Registers a component : <ui-name> in NML, Elements["ui-name"] and
        UI.Name in JS.
    */
    UI.define = function(name, cls) {
        /* Ends the construction as soon as the constructors ran (the
           microtask of the constructor is for the classes that extend it) */
        const defined = new Proxy(cls, {
            construct(target, args, newTarget) {
                const el = Reflect.construct(target, args, newTarget);
                if (newTarget === defined) {
                    el._uiInit();
                }
                return el;
            }
        });
        cls = defined;
        Elements["ui-" + name] = cls;
        ElementStyle.Inherit(cls);
        UI[name.replace(/(^|-)([a-z])/g, (_, d, c) => c.toUpperCase())] = cls;
        return cls;
    };

    /* Creates a component from JS : UI.create("button", { variant: "outline" }, "Save") */
    UI.create = function(name, props = {}, text) {
        const el = Elements.Create("ui-" + name, {});
        for (const key in props) {
            el[key] = props[key];
        }
        const cls = Elements["ui-" + name];
        if (text !== undefined && cls.textProp) {
            el[cls.textProp] = text;
        }
        return el;
    };

    /* }}} */
})();
