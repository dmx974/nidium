/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const { StyleContainer, ElementStyle } = require("ElementsStyles");
    const { setAnimation, Easing } = require("AnimationBlock");
    const Elements = require("Elements");
    const drawer = require("../core/drawer.js");
    const VM = require("VM");
    const inline = require("../core/inline.js");

    const defineStyleProperty = function(target, property, descriptor){
        let styler = new ElementStyle(property, descriptor);
        ElementStyle.Implement(target, styler);
    };
    const s_ShadowRoot  = require("../../Symbols.js").ElementShadowRoot;

    /*
        Asked for once, when the first element has a class. A require() from a
        file that was load()ed looks its caller up and resolves the name again
        at each call (50 us) : in processClasses() that was nine tenths of what
        an element with a class costs to make.
    */
    let tailwind = null;

    /*
        The elements that are pressed (enableActiveElement()). One listener
        on the root releases them, whatever the number of elements : until
        December 2026 each element added its own, which was never removed
        and kept the element alive.
    */
    const pressed = new Set();
    let releasedBy = null;

    const listenForRelease = function() {
        if (releasedBy === document.canvas) {
            return;
        }

        releasedBy = document.canvas;
        releasedBy.on("mouseup", () => {
            for (const element of Array.from(pressed)) {
                element.releaseElement();
            }
        });
    };

    /*
        Native painting : an element that doesn't paint itself (no paint(),
        onpaint(), paintBefore() nor paintAfter() of its own) gives its box
        (background, border, radius, shadow) to nidium, which draws it
        without a 2D context nor a paint event (Canvas.setBox()). The boxes
        that changed are given once, after the script that changed them.

        Painting by hand is unchanged : a paint() anywhere in the class of
        the element (or assigned to the element) takes the JS path, as do
        getContext(), the |_ctx| of the element, "nativePaint: false" in its
        style and Elements.nativePaint = false for the elements created after.
    */
    Elements.nativePaint = true;

    const s_PendingBoxes = new Set();
    let s_BoxesScheduled = false;

    function FlushBoxes() {
        s_BoxesScheduled = false;

        let elements = Array.from(s_PendingBoxes);
        s_PendingBoxes.clear();

        let error = null;
        for (let el of elements) {
            try {
                el._syncBox();
                if (el.__backdrop) {
                    /* Its corners are the ones of the box */
                    el._syncBackdrop();
                }
            } catch (e) {
                error = error || e;
            }
        }

        if (error) {
            throw error;
        }
    }

    function ScheduleBox(el) {
        s_PendingBoxes.add(el);

        if (!s_BoxesScheduled) {
            s_BoxesScheduled = true;
            Promise.resolve().then(FlushBoxes);
        }
    }

    /*
        style.backdropFilter : what the window shows under the element, blurred
        or with other colors, behind what the element paints. The filter
        functions of CSS ("blur(20px) saturate(140%)"), "none", or a
        BackgroundEffect of nidium (a shader, corners of its own), which the
        frame draws. The effect of a text is made once for the elements that
        have the same corners.
    */
    const s_Backdrops = new Map();

    function BackdropOf(filter, radius) {
        const key = radius + "|" + filter;
        let effect = s_Backdrops.get(key);

        if (effect === undefined) {
            try {
                effect = new BackgroundEffect({ filter, radius });
            } catch (e) {
                /* The rest of the application is still styled */
                console.error("Invalid backdropFilter \"" + filter + "\" : " + e.message);
                effect = null;
            }

            if (s_Backdrops.size >= 256) {
                s_Backdrops.clear();
            }
            s_Backdrops.set(key, effect);
        }

        return effect;
    }

    /*
        style.boxShadow : any number of shadows, around the box and inside it,
        the first one above, as in CSS ("0 2px 4px rgba(0, 0, 0, 0.4), inset
        0 1px 0 white"), or a list of { x, y, blur, spread, color, inset }.
        The box is then a BoxStyle, made once for the elements that look the
        same : the ones that have the same text, or the same list.
    */
    const s_BoxStyles = new Map();
    const s_ListedBoxStyles = new WeakMap();

    /* The parts of a text between separators that aren't in parentheses */
    function SplitOut(text, separator) {
        const parts = [];
        let depth = 0, part = "";

        for (const c of text) {
            depth += c === "(" ? 1 : c === ")" ? -1 : 0;
            if (depth === 0 && separator.test(c)) {
                parts.push(part);
                part = "";
            } else {
                part += c;
            }
        }
        parts.push(part);

        return parts.map((one) => one.trim()).filter(Boolean);
    }

    function ShadowsOf(text) {
        return SplitOut(text, /,/).map((one) => {
            const lengths = [];
            let color = "black", inset = false;

            for (const word of SplitOut(one, /\s/)) {
                if (word === "inset") {
                    inset = true;
                } else if (/^[-+.\d]/.test(word)) {
                    lengths.push(parseFloat(word));
                } else {
                    color = word;
                }
            }

            if (lengths.length < 2 || lengths.some(isNaN)) {
                throw new TypeError("boxShadow is \"x y blur spread color\", \"inset\" for one inside the box, or \"none\" : " + one);
            }

            const [x, y, blur = 0, spread = 0] = lengths;

            return { x, y, blur, spread, color, inset };
        });
    }

    /* How far around a box its shadows go : the room its canvas needs when JS paints it */
    function ReachOf(shadows) {
        return shadows.reduce((reach, { x, y, blur = 0, spread = 0, inset }) => (inset ? reach :
            Math.max(reach, Math.ceil(blur + spread + Math.max(Math.abs(x), Math.abs(y))))), 0);
    }

    /* The list of a boxShadow, empty without any */
    function ListOf(shadows) {
        return !shadows || shadows === "none" ? [] : typeof shadows == "string" ? ShadowsOf(shadows) : shadows;
    }

    /* The numbers of the colors of the shadows : BoxStyle.color() */
    const s_ShadowColors = new Map();
    /* One array per number of shadows, filled again each time : a BoxStyle reads it at once */
    const s_Packed = [];

    /* A list of shadows as the numbers a BoxStyle takes : it's made at each frame when a light moves */
    function PackShadows(shadows) {
        const packed = s_Packed[shadows.length] || (s_Packed[shadows.length] = new Float64Array(shadows.length * 6));

        for (let i = 0, at = 0; i < shadows.length; i++, at += 6) {
            const { x = 0, y = 0, blur = 0, spread = 0, color = "black", inset } = shadows[i];
            let number = color;

            if (typeof color != "number") {
                number = s_ShadowColors.get(color);

                if (number === undefined) {
                    if (s_ShadowColors.size >= 1024) {
                        s_ShadowColors.clear();
                    }
                    s_ShadowColors.set(color, number = BoxStyle.color(color));
                }
            }

            packed[at] = x;
            packed[at + 1] = y;
            packed[at + 2] = blur;
            packed[at + 3] = spread;
            packed[at + 4] = number;
            packed[at + 5] = inset ? 1 : 0;
        }

        return packed;
    }

    function BoxStyleOf(shadows, background, borderColor, borderWidth, radius) {
        const listed = typeof shadows != "string";
        let made = s_BoxStyles;

        if (listed) {
            made = s_ListedBoxStyles.get(shadows);
            if (!made) {
                s_ListedBoxStyles.set(shadows, made = new Map());
            }
        }

        const key = background + "|" + borderColor + "|" + borderWidth + "|" + radius + (listed ? "" : "|" + shadows);
        let style = made.get(key);

        if (!style) {
            style = new BoxStyle({
                background, radius,
                shadows: PackShadows(listed ? shadows : ShadowsOf(shadows)),
                /* The border of an element is around it */
                outline: borderWidth ? { width: borderWidth, offset: 0, color: borderColor } : null
            });

            if (made.size >= 1024) {
                made.clear();
            }
            made.set(key, style);
        }

        return style;
    }

    /* A color nidium can parse : the other values (a gradient...) are painted by JS */
    function IsColor(value) {
        return value === undefined || value === null || value === "" || typeof value == "string";
    }

    function ToNumber(value, none) {
        if (value === undefined || value === null || value === "") {
            return none;
        }

        value = +value;

        return isNaN(value) ? none : value;
    }

    Elements.Element = class extends Elements.Node {
        constructor(attributes = {}) {
            super(attributes);

            /*
                An element is painted again as a whole (onpaint()) : it
                doesn't need to keep its pixels in a surface of its own.
                What it paints is recorded, and drawn in the window at each
                frame. It still gets a surface if it uses what needs one
                (reading pixels, a shader, clearing a part of itself...).
            */
            this.ownSurface = false;

            if (attributes.opacity !== undefined) {
                this.opacity = attributes.opacity;
            }

            let self = Object.getPrototypeOf(this);
            this.style = new (StyleContainer.Create(self))(this);

            this.__nativeBox = Elements.nativePaint !== false
                               && this.paint === s_BoxPaint
                               && this.onpaint === s_BoxOnPaint
                               && !this.paintBefore && !this.paintAfter;

            attributes.class && this.processClasses(attributes.class);
            attributes.style && this.processInlineStyle(attributes.style);

            if (this.__nativeBox) {
                /* Even without box : no paint event */
                ScheduleBox(this);
            }
        }

        requestPaint() {
            if (this.__nativeBox) {
                ScheduleBox(this);
                return;
            }

            if (this.__backdrop) {
                /* The style that changes can be its radius */
                ScheduleBox(this);
            }

            super.requestPaint();
        }

        /* Gives nidium what the element has behind it (style.backdropFilter) */
        _syncBackdrop() {
            const filter = this._styleDefault ? this._styleDefault.backdropFilter : undefined;
            let effect = null;

            /* Only a text follows the corners of the element */
            this.__backdrop = false;

            if (filter && typeof filter == "object") {
                effect = filter;
            } else if (filter && filter !== "none") {
                this.__backdrop = true;
                effect = BackdropOf(String(filter), Math.max(ToNumber(this.style.radius, 0), 0));
            }

            if (this.backgroundEffect !== effect) {
                this.backgroundEffect = effect;
            }
        }

        /* Painted by JS : its canvas needs room for the shadows, before it's painted */
        _syncReach() {
            const reach = ReachOf(ListOf(this.style.boxShadow));

            if (this.__reach !== reach && (reach || this.__reach)) {
                this.__reach = reach;
                this.coating = reach;
                this.requestPaint();
            }
        }

        /* Gives the box of the element to nidium (see Elements.nativePaint) */
        _syncBox() {
            if (!this.__nativeBox) {
                this._syncReach();
                return;
            }

            let s = this.style;
            let background = s.backgroundColor, borderColor = s.borderColor;

            if (s.nativePaint === false || !IsColor(background) || !IsColor(borderColor)
                || !IsColor(s.shadowColor)) {
                this._leaveNativeBox();
                return;
            }

            let borderWidth = ToNumber(s.borderWidth, 0);
            let border      = !!(borderColor && borderWidth);
            let shadowBlur  = ToNumber(s.shadowBlur, 0);
            let shadow      = !!(background && shadowBlur && s.shadowColor);
            let shadows     = s.boxShadow;

            if (shadows && shadows !== "none") {
                if (!this.__styledBox) {
                    /* It had the one of the other properties */
                    this.__styledBox = true;
                    super.clearBox();
                }
                this.setBox(BoxStyleOf(shadows, background || "transparent", border ? borderColor : "",
                                       border ? borderWidth : 0, Math.max(ToNumber(s.radius, 0), 0)));
                return;
            }

            this._dropStyledBox();
            this.setBox(
                background || "",
                border ? borderColor : "",
                border ? borderWidth : 0,
                ToNumber(s.radius, -1),
                shadow ? s.shadowColor : "",
                shadow ? shadowBlur : 0,
                ToNumber(s.shadowOffsetX, 0),
                ToNumber(s.shadowOffsetY, 0)
            );
        }

        /* The box isn't the one of a boxShadow anymore */
        _dropStyledBox() {
            if (this.__styledBox) {
                this.__styledBox = false;
                this.setBox(null);
            }
        }

        /* Painted by JS from now on */
        _leaveNativeBox() {
            if (!this.__nativeBox) {
                return;
            }

            this.__nativeBox = false;
            s_PendingBoxes.delete(this);
            if (this.__backdrop) {
                ScheduleBox(this);
            }
            this._dropStyledBox();
            /* Also asks for a paint event */
            this.clearBox();
            this._syncReach();
        }

        processClasses(classes) {
            let nss;

            // If element is a ShadowRoot, we need to get the styling
            // information from the parent ShadowRoot
            // A reactive :class may run before the component is attached.
            if (this.shadowRoot && this.getParent()) {
                nss = this.getParent()[s_ShadowRoot].getNSS();
            } else {
                nss = this[s_ShadowRoot].getNSS();
            }

            const str = String(classes || "");
            if (!str) return;

            // Resolve each class via NSS first, falling back to Tailwind v4 utility classes.
            // Keep this.style as the single source of truth so _syncBox(), inline style="",
            // component <nss>, :host, reactive :class, and hover:/active:/focus: stay coherent.
            let tmp = [];
            const Tailwind = tailwind || (tailwind = require("Tailwind"));
            const variants = [];
            let leading = null;
            for (let c of str.split(/\s+/)) {
                if (!c) continue;
                if (nss && nss[c]) {
                    tmp.push(nss[c]);
                } else if (c.startsWith("hover:") || c.startsWith("active:") || c.startsWith("focus:")) {
                    variants.push(c);
                } else {
                    const tw = Tailwind.resolve(c);
                    if (tw) tmp.push(tw);
                    if (c in Tailwind.LEADING) leading = c;
                }
            }

            if (leading !== null) {
                /* With the size of the text, wherever its class is in the list */
                let size = this.style.fontSize;
                for (const styles of tmp) {
                    size = styles.fontSize || size;
                }
                tmp.push({ lineHeight: Tailwind.leadingOf(leading, size) });
            }

            // Merge all style into |this.style|
            this._mergeStyle(tmp);

            // Attach interactive Tailwind variants (hover:, active:, focus:) after base styles are merged
            if (variants.length) {
                Tailwind.resolveClasses(variants.join(" "), this);
            }
        }

        processInlineStyle(nss) {
            /* style="{width: 10}" or, without the braces, style="width: 10, height: 4" */
            nss = String(nss).trim();
            if (nss[0] != "{") {
                nss = "{" + nss.replace(/;\s*$/, "").replace(/;/g, ",") + "}";
            }
            /* "height: 200px" as in CSS : nidium's sizes are pixels */
            nss = nss.replace(/(\d)px\b/g, "$1");

            var style = inline.literalStyle(nss);

            if (!style) try {
                style = VM.run("(" + nss + ")", {
                    scope: this[s_ShadowRoot].getJSScope()
                });
            } catch (e) {
                /* The rest of the application is still created */
                console.error("Invalid style=\"" + nss + "\" on <" + this.nodeName + "> : " + e.message);
                return;
            }

            Object.assign(this.style, style);
        }

        setDefaultStyle(style) {
            for (var i in style){
                !this.style[i] && (
                    this.style[i] = style[i]
                );
            }
        }

        enableActiveElement() {
            this.__activeenabled__ = true;
            this.__activetime__ = 0;

            /* Enabled again after disableActiveElement() : it still listens */
            if (this.__activelistens__) return;
            this.__activelistens__ = true;

            this.on("mousedown", () => {
                if (!this.__activeenabled__) return;
                this.activeElement();
            });
        }

        disableActiveElement() {
            this.__activeenabled__ = false;
        }

        getActiveElement() {
            var dim = this.getDimensions();

            if (!this.__activelayer__) {
                this.__activelayer__ = new Elements.element();
                this.__activelayer__.style.position = "relative";
                this.add(this.__activelayer__);
            }

            this.__activelayer__.style.width = dim.width;
            this.__activelayer__.style.height = dim.height;

            return this.__activelayer__;
        }

        activeElement() {
            this.__activated__ = true;

            pressed.add(this);
            listenForRelease();

            var node = this.getActiveElement();

            if (this.activeAnimation) {
                this.activeAnimation.cancel();
            }

            node.show();
            node.style.opacity = 0.15;
            this.activeAnimation = setAnimation(
                (node) => {
                    node.opacity = 0.25;
                },
                500,
                Easing.Exponential.In,
                node
            );

            this.__activelayer__ = node;
            this.setActiveElementShader();

            /*
                A press lasts from here : what the first one costs (the
                layer, its shader to compile) isn't time the button was
                held, and a click that took 60 ms to get here faded as a
                long press does, 800 ms of frames.
            */
            this.__activedate__ = +new Date();
        }

        /*
            The layer of the press isn't shown anymore : the timer of its
            shader stops. A press shorter than 50 ms fades nothing, and
            nothing stopped the timer then : 60 times a second it ran a
            frame that drew nothing, for as long as the application ran.
        */
        stopActiveElement() {
            clearInterval(this.activeTimer);
            this.activeTimer = null;

            if (this.__activelayer__) {
                this.__activelayer__.style.opacity = 0.0;
                this.__activelayer__.hide();
            }
        }

        releaseElement() {
            pressed.delete(this);

            if (!this.__activated__ || !this.__activelayer__) return false;
            this.__activated__ = false;

            var node = this.__activelayer__;
            var time = (+new Date()) - this.__activedate__;

            this.activeAnimation.cancel();

            if (time<50) {
                this.stopActiveElement();
            } else {
                node.style.opacity = 0.75;
                this.activeAnimation = setAnimation(
                    (node) => {
                        node.opacity = 0.0;
                    },
                    800,
                    Easing.Sinusoidal.Out,
                    node
                );

                this.activeAnimation.onFinish = () => {
                    this.stopActiveElement();
                };
            }
        }

        setActiveElementShader(shader) {
            if (!this.__activelayer__) return false;

            var ctx = this.__activelayer__.getContext("2d");

            var uniforms = ctx.setShader(`
                #ifdef GL_ES
                precision highp float;
                #endif

                #define TAU 6.28318530718
                #define MAX_ITER 3

                uniform int itime;

                void main() {
                    // Not a global: its initializer isn't a constant expression
                    float iGlobalTime = float(itime)/80.;
                    float c = 0.9;
                    float inten = .040;

                    float time = iGlobalTime * 1.5+23.0;
                    // uv should be the 0-1 uv of texture...
                    vec2 uv = gl_FragCoord.xy / (1.5 * n_Resolution.xy);
                    vec2 p = mod(uv*TAU, TAU)-60.0;
                    vec2 i = vec2(p);

                    for (int n = 0; n < MAX_ITER; n++) {
                        float t = time * (1.0 - (3.5 / float(n+1)));
                        i = p + vec2(cos(t - i.x) + cos(t + i.y), sin(t - i.y) + cos(t + i.x));
                        c += 1.0/length(vec2(p.x / (cos(i.x+t)/inten),p.y / (cos(i.y+t)/inten)));
                    }

                    c /= float(MAX_ITER);
                    c = 1.07-pow(c, 1.4);
                    vec3 colour = vec3(pow(abs(c), 8.0));
                    colour = clamp(colour + vec3(0.0, 0.0, 0.0), 0.0, 1.0)*0.85;

                    gl_FragColor = vec4(colour, 0.1);
                }
            `);

            this.__activetime__ = 0;
            clearInterval(this.activeTimer);
            this.activeTimer = setInterval(() => {
                uniforms.itime = this.__activetime__++;
            }, 16);
        }

        oncontextlost() {
            this.__ctx    = undefined;
            this.__loaded = false;
        }

        onload() {
            /* The context is created when it's needed, see |_ctx| */
            this.__loaded = true;
        }

        /*
            The 2D context of the element. It's created the first time it's
            used, once the element is displayed (after onload()), so the
            elements that only lay out their children never have one.
        */
        get _ctx() {
            if (!this.__ctx && this.__loaded) {
                this.__ctx = this.getContext("2d");
            }

            return this.__ctx;
        }

        set _ctx(ctx) {
            this.__ctx = ctx;
        }

        hasSomethingToPaint() {
            let s = this.style;

            /* Elements with their own paint(), or that add to it */
            if (this.paint !== s_BoxPaint || this.paintBefore || this.paintAfter) {
                return true;
            }

            return !!(s.backgroundColor || (s.borderColor && s.borderWidth));
        }

        onpaint() {
            if (!this.__ctx && !this.hasSomethingToPaint()) {
                return;
            }

            if (!this._ctx) {
                return;
            }

            let dimensions = this.getDimensions();

            this._ctx.save();
            this.clear();
            /* Nothing to paint in an element without size (display: none...) */
            if (dimensions.width >= 1 && dimensions.height >= 1) {
                this.paint(this._ctx, dimensions.width, dimensions.height);
            }
            this._ctx.restore();
        }

        paint(ctx, w, h) {
            let s = this.style;

            this.paintBefore && this.paintBefore(ctx, w, h);

            if (s.fontSize) {
                ctx.fontSize = s.fontSize;
            }

            if (s.fontFamily) {
                ctx.fontFamily = s.fontFamily;
            }

            /* The face of the family : 100 to 900 or "bold", "italic" */
            if (s.fontWeight) {
                ctx.fontWeight = s.fontWeight;
            }

            if (s.fontStyle) {
                ctx.fontStyle = s.fontStyle;
            }

            const listed = ListOf(s.boxShadow);
            /* The first one is above the others */
            const drawShadows = (inset) => {
                for (let i = listed.length - 1; i >= 0; i--) {
                    const { x, y, blur = 0, spread = 0, color = "black" } = listed[i];
                    if (!!listed[i].inset === inset) {
                        ctx.boxShadow(0, 0, w, h, s.radius || 0, x, y, blur, spread, color, inset);
                    }
                }
            };

            drawShadows(false);

            if (s.backgroundColor) {
                const shadow = s.shadowBlur && !listed.length;
                shadow && drawer.setShadow(ctx, s);
                ctx.fillStyle = s.backgroundColor;
                ctx.fillRect(0, 0, w, h, s.radius);
                shadow && drawer.disableShadow(ctx);
            }

            drawShadows(true);

            if (s.borderColor && s.borderWidth) {
                let x = 0;
                let y = 0;

                ctx.lineWidth = s.borderWidth;
                ctx.strokeStyle = s.borderColor;

                ctx.strokeRect(
                    x - s.borderWidth*0.5,
                    y - s.borderWidth*0.5,
                    w + s.borderWidth,
                    h + s.borderWidth,
                    s.radius + s.borderWidth*0.5
                );
            }

            this.paintAfter && this.paintAfter(ctx, w, h);
        }

        shader(file) {
            var ctx = this.ctx2d();
            return ctx.setShaderFile(file);
        }

        fadein(duration, callback) {
            var callback = callback || function(){};

            setAnimation((style) => {
                style.opacity = 1;
            }, duration, Easing.Sinusoidal.Out, this.style)(callback);

            return this;
        }

        fadeout(duration, callback) {
            var callback = callback || function(){};

            setAnimation((style) => {
                style.opacity = 0;
            }, duration, Easing.Sinusoidal.In, this.style)(callback);

            return this;
        }

        isVisible() {
            return this.__visible && !this.__outofbound;
        }

        getDrawingBounds() {
            var {width, height} = this.getDimensions();

            return {
                x : 0,
                y : 0,
                w : width,
                h : height
            };
        }

        ctx2d() {
            return this.getContext("2d");
        }

        /* This is needed because Elements.Node forbids getContext() */
        getContext(type="2d", attributes) {
            /* What is drawn on the context is the element */
            this._leaveNativeBox();

            return Canvas.prototype.getContext.call(this, type, attributes);
        }
    }

    const s_BoxPaint   = Elements.Element.prototype.paint;
    const s_BoxOnPaint = Elements.Element.prototype.onpaint;

    /*
        paint() assigned to an element (el.paint = function...) : it's
        painted by JS from then on. A class keeps its own paint() method, and
        super.paint() is still the painting of the box.
    */
    Object.defineProperty(Elements.Element.prototype, "paint", {
        configurable: true,
        get() {
            return s_BoxPaint;
        },
        set(fn) {
            if (this === Elements.Element.prototype) {
                /* For every element created from now on */
                Object.defineProperty(this, "paint", {
                    value: fn, writable: true, configurable: true
                });
                return;
            }

            Object.defineProperty(this, "paint", {
                value: fn, writable: true, configurable: true, enumerable: true
            });

            this._leaveNativeBox && this._leaveNativeBox();
        }
    });

    /*
        style[name] = value, by a function compiled for the name. The merge
        below sets the styles of a class one after the other : written as
        style[prop] = value, with a name that changes at each turn, each one
        took 0.18 us (the engine goes the long way to find the setter), four
        times what it takes by its name. See demos/perf.
    */
    const s_Stores = new Map();

    function StoreOf(prop) {
        const store = new Function("style", "value", "style[" + JSON.stringify(prop) + "] = value;");
        s_Stores.set(prop, store);

        return store;
    }

    Object.defineProperty(Elements.Element.prototype, "_mergeStyle", {
        value: function(stylesArray) {
            const style = this.style;

            for (let styles of stylesArray) {
                for (let prop in styles) {
                    const value = styles[prop];

                    if (value != undefined) {
                        (s_Stores.get(prop) || StoreOf(prop))(style, value);
                    }
                }
            }
        }
    });

    Elements.element = class extends Elements.Element { }
    Elements.none = Elements.Element;

    [
        "opacity",
        "overflow",
        "scrollable",
        "scrollableX",
        "scrollableY",
        "scrollLeft",
        "scrollTop",
        "allowNegativeScroll",
        "width",
        "coating",
        "height",
        "maxWidth",
        "maxHeight",
        "minWidth",
        "minHeight",
        "position",
        "display",
        "top",
        "left",
        "right",
        "bottom",
        "visible",
        "marginLeft",
        "marginRight",
        "marginTop",
        "marginBottom",
        "paddingLeft",
        "paddingRight",
        "paddingTop",
        "paddingBottom",
        "cursor",
        "pointerEvents",
        "flexDirection",
        "flexWrap",
        "justifyContent",
        "alignItems",
        "alignContent",
        "gap",
        "rowGap",
        "columnGap",
        "flexGrow",
        "flexShrink",
        "flexBasis",
        "alignSelf",
        "aspectRatio",
        /* Transformation when composed (no layout) : scale, degrees, pixels, fraction of the size */
        "scale",
        "scaleX",
        "scaleY",
        "rotate",
        "translateX",
        "translateY",
        "originX",
        "originY"
    ].forEach(native => {
        defineStyleProperty(Elements.Element, native, { isNative: true });
    });

    const properties = {
        backgroundColor :   { inherit:false,    repaint:true},
        color :             { inherit:true,     repaint:true},
        lineHeight :        { inherit:true,     repaint:true},
        fontFamily :        { inherit:true,     repaint:true},
        fontSize :          { inherit:true,     repaint:true},
        fontWeight :        { inherit:true,     repaint:true},
        fontStyle :         { inherit:true,     repaint:true},
        textAlign :         { inherit:true,     repaint:true},
        /* Painted by paint() : a change paints the element again */
        borderColor :       { inherit:false,    repaint:true},
        borderWidth :       { inherit:false,    repaint:true},
        radius :            { inherit:false,    repaint:true},
        shadowBlur :        { inherit:false,    repaint:true},
        shadowColor :       { inherit:false,    repaint:true},
        shadowOffsetX :     { inherit:false,    repaint:true},
        shadowOffsetY :     { inherit:false,    repaint:true},
        /* false : painted by JS (see Elements.nativePaint) */
        nativePaint :       { inherit:false,    repaint:true},
        /* What a finger may scroll from here : "auto", "none", "pan-x", "pan-y" (core/touch.js) */
        touchAction :       { inherit:false,    repaint:false},
    };

    for (var k in properties) {
        defineStyleProperty(Elements.Element, k, properties[k]);
    }

    /*
        Shorthands, as in CSS : padding: 8, padding: "8 16", "8 16 4",
        "8 16 4 2" (top, right, bottom, left), or an array. Read back as
        [top, right, bottom, left].
    */
    for (const shorthand of ["padding", "margin"]) {
        const sides = ["Top", "Right", "Bottom", "Left"].map(side => shorthand + side);
        const container = StyleContainer.Create(Elements.Element.prototype);
        Object.defineProperty(container.prototype, shorthand, {
            enumerable: true,
            get: function() {
                return sides.map(side => this[side]);
            },
            set: function(value) {
                let v = Array.isArray(value) ? value
                      : typeof value == "number" ? [value]
                      : String(value).trim().split(/[\s,]+/).map(x => parseFloat(x));
                v = v.filter(x => typeof x == "number" && !isNaN(x));
                if (!v.length) {
                    return;
                }
                const [t, r = t, b = t, l = r] = v;
                [t, r, b, l].forEach((x, i) => { this[sides[i]] = x; });
            }
        });
    }

    /*
        flex, as in CSS : 1 (grows from nothing : flexGrow 1, flexShrink 1, flexBasis 0), "2 0 100"
        (grow, shrink, basis), "auto" (1 1 auto) or "none" (0 0 auto). Read back as flexGrow.
    */
    Object.defineProperty(StyleContainer.Create(Elements.Element.prototype).prototype, "flex", {
        enumerable: true,
        get: function() {
            return this.flexGrow;
        },
        set: function(value) {
            const words = value == "none" ? [0, 0, "auto"]
                        : value == "auto" ? [1, 1, "auto"]
                        : String(value).trim().split(/\s+/);
            const [grow, shrink = 1, basis = 0] = words;

            if (isNaN(parseFloat(grow))) {
                return;
            }
            this.flexGrow = parseFloat(grow);
            this.flexShrink = parseFloat(shrink);
            this.flexBasis = basis == "auto" ? "auto" : parseFloat(basis);
        }
    });

    /* The shadows of the box, see BoxStyleOf() */
    Object.defineProperty(StyleContainer.Create(Elements.Element.prototype).prototype, "boxShadow", {
        enumerable: true,
        get: function() {
            const element = this.elem;

            return element._styleDefault ? element._styleDefault.boxShadow : undefined;
        },
        set: function(value) {
            const element = this.elem;

            if (value !== null && value !== undefined && typeof value != "string" && !Array.isArray(value)) {
                throw new TypeError("boxShadow is shadows (\"0 2px 4px black\"), \"none\" or a list of them");
            }

            if (!element._styleDefault) {
                element._styleDefault = {};
            }
            element._styleDefault.boxShadow = value;
            element.requestPaint();
            /* Painted by JS or not : see _syncReach() */
            ScheduleBox(element);
        }
    });

    /* What is behind the element, see BackdropOf() */
    Object.defineProperty(StyleContainer.Create(Elements.Element.prototype).prototype, "backdropFilter", {
        enumerable: true,
        get: function() {
            const element = this.elem;

            return element._styleDefault ? element._styleDefault.backdropFilter : undefined;
        },
        set: function(value) {
            const element = this.elem;

            if (value !== null && value !== undefined && typeof value != "string"
                    && !(value instanceof BackgroundEffect)) {
                throw new TypeError("backdropFilter is filter functions (\"blur(20px)\"), \"none\" or a BackgroundEffect");
            }

            if (!element._styleDefault) {
                element._styleDefault = {};
            }
            element._styleDefault.backdropFilter = value;
            element._syncBackdrop();
        }
    });

    ElementStyle.Inherit(Elements.element);
})();
