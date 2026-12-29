/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const { StyleContainer, ElementStyle, OwnStyles } = require("ElementsStyles");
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

    const s_PendingBoxes = [];
    let s_BoxesScheduled = false;

    /*
        What the boxes that changed look like, as the numbers Canvas.applyBoxes() reads : they are all given by
        one call. For each one : its canvas (idx), what it is (BOX_...), its background, its radius, the width and
        the color of its border, then for a box with a shadow of its own its color, its blur and its offset, and
        for a list of shadows how many they are and SHADOW_NUMBERS numbers for each.
    */
    const BOX_PLAIN = 0, BOX_LISTED = 1, BOX_PLAIN_AGAIN = 2;
    const BOX_NUMBERS = 10, SHADOW_NUMBERS = 6;
    let s_Boxes = new Float64Array(8192);
    let s_BoxesEnd = 0;

    function FlushBoxes() {
        let error = null;

        s_BoxesEnd = 0;
        /* The ones it queues are done too */
        for (let i = 0; i < s_PendingBoxes.length; i++) {
            const el = s_PendingBoxes[i];

            el.__boxQueued = false;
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
        s_PendingBoxes.length = 0;
        s_BoxesScheduled = false;

        if (s_BoxesEnd) {
            Canvas.applyBoxes(s_Boxes, s_BoxesEnd);
        }

        if (error) {
            throw error;
        }
    }

    function ScheduleBox(el) {
        if (el.__boxQueued) {
            return;
        }
        el.__boxQueued = true;
        s_PendingBoxes.push(el);

        if (!s_BoxesScheduled) {
            s_BoxesScheduled = true;
            queueMicrotask(FlushBoxes);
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
        The elements that look the same have one BoxStyle (Canvas.applyBoxes()).
    */
    /* The shadows of the texts */
    const s_ShadowTexts = new Map();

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

    /* The number of a color (0xAARRGGBB) : what BoxStyle.color() gave for each text */
    const s_Colors = new Map();

    function ColorOf(color) {
        if (typeof color == "number") {
            return color;
        }

        let number = s_Colors.get(color);

        if (number === undefined) {
            if (s_Colors.size >= 4096) {
                s_Colors.clear();
            }
            s_Colors.set(color, number = color ? BoxStyle.color(color) : 0);
        }

        return number;
    }

    /* The list of a boxShadow that shows some */
    function ShadowsIn(shadows) {
        if (typeof shadows != "string") {
            return shadows;
        }

        let listed = s_ShadowTexts.get(shadows);

        if (!listed) {
            if (s_ShadowTexts.size >= 1024) {
                s_ShadowTexts.clear();
            }
            s_ShadowTexts.set(shadows, listed = ShadowsOf(shadows));
        }

        return listed;
    }

    /* A box with a list of shadows : they are made at each frame when a light moves */
    function WriteListedBox(idx, background, radius, borderWidth, borderColor, shadows) {
        const count = shadows.length, end = s_BoxesEnd + BOX_NUMBERS + count * SHADOW_NUMBERS;
        const numbers = end > s_Boxes.length ? MoreBoxes(end) : s_Boxes;
        let at = s_BoxesEnd;

        numbers[at] = idx;
        numbers[at + 1] = BOX_LISTED;
        numbers[at + 2] = background;
        numbers[at + 3] = radius;
        numbers[at + 4] = borderWidth;
        numbers[at + 5] = borderColor;
        numbers[at + 6] = count;
        at += BOX_NUMBERS;

        for (let i = 0; i < count; i++, at += SHADOW_NUMBERS) {
            const { x = 0, y = 0, blur = 0, spread = 0, color = "black", inset } = shadows[i];

            numbers[at] = x;
            numbers[at + 1] = y;
            numbers[at + 2] = blur;
            numbers[at + 3] = spread;
            numbers[at + 4] = ColorOf(color);
            numbers[at + 5] = inset ? 1 : 0;
        }
        s_BoxesEnd = end;
    }

    function WriteBox(idx, kind, background, radius, borderWidth, borderColor, shadowColor, shadowBlur, shadowX, shadowY) {
        const at = s_BoxesEnd, end = at + BOX_NUMBERS;
        const numbers = end > s_Boxes.length ? MoreBoxes(end) : s_Boxes;

        numbers[at] = idx;
        numbers[at + 1] = kind;
        numbers[at + 2] = background;
        numbers[at + 3] = radius;
        numbers[at + 4] = borderWidth;
        numbers[at + 5] = borderColor;
        numbers[at + 6] = shadowColor;
        numbers[at + 7] = shadowBlur;
        numbers[at + 8] = shadowX;
        numbers[at + 9] = shadowY;
        s_BoxesEnd = end;
    }

    function MoreBoxes(needed) {
        const more = new Float64Array(Math.max(s_Boxes.length * 2, needed));

        more.set(s_Boxes.subarray(0, s_BoxesEnd));

        return s_Boxes = more;
    }

    /* A color nidium can parse : the other values (a gradient...) are painted by JS */
    function IsColor(value) {
        return value === undefined || value === null || value === "" || typeof value == "string";
    }

    function ToNumber(value, none) {
        if (typeof value == "number") {
            return value === value ? value : none;
        }

        if (value === undefined || value === null || value === "") {
            return none;
        }

        value = +value;

        return isNaN(value) ? none : value;
    }

    /* Of an element that sets none */
    const s_NoStyles = new OwnStyles();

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
            /* Waits in s_PendingBoxes, its number for Canvas.applyBoxes() */
            this.__boxQueued = false;
            this.__idx = 0;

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

            const own = this._styleDefault || s_NoStyles;
            const { backgroundColor, borderColor, shadowColor, boxShadow } = own;

            if (own.nativePaint === false || !IsColor(backgroundColor) || !IsColor(borderColor) || !IsColor(shadowColor)) {
                this._leaveNativeBox();
                return;
            }

            const idx         = this.__idx || (this.__idx = this.idx);
            const background  = backgroundColor ? ColorOf(backgroundColor) : 0;
            const borderWidth = borderColor ? ToNumber(own.borderWidth, 0) : 0;
            const border      = borderWidth ? ColorOf(borderColor) : 0;

            if (boxShadow && boxShadow !== "none") {
                WriteListedBox(idx, background, Math.max(ToNumber(own.radius, 0), 0), borderWidth, border, ShadowsIn(boxShadow));
                this.__listedBox = true;
                return;
            }

            const shadowBlur = backgroundColor && shadowColor ? ToNumber(own.shadowBlur, 0) : 0;

            WriteBox(idx, this.__listedBox ? BOX_PLAIN_AGAIN : BOX_PLAIN, background, ToNumber(own.radius, -1), borderWidth, border,
                     shadowBlur ? ColorOf(shadowColor) : 0, shadowBlur, ToNumber(own.shadowOffsetX, 0), ToNumber(own.shadowOffsetY, 0));
            this.__listedBox = false;
        }

        /* Painted by JS from now on */
        _leaveNativeBox() {
            if (!this.__nativeBox) {
                return;
            }

            this.__nativeBox = false;
            if (this.__backdrop) {
                ScheduleBox(this);
            }
            if (this.__listedBox) {
                this.__listedBox = false;
                this.setBox(null);
            }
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
        flex, as in CSS : 1 (grows from nothing : flexGrow 1, flexShrink 1, flexBasis "0%"), "2 0 100"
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
            const [grow, shrink = 1, basis = "0%"] = words;

            if (isNaN(parseFloat(grow))) {
                return;
            }
            this.flexGrow = parseFloat(grow);
            this.flexShrink = parseFloat(shrink);
            this.flexBasis = basis == "auto" || /%$/.test(basis) ? basis : parseFloat(basis);
        }
    });

    /* The shadows of the box, see ShadowsIn() */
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
                element._styleDefault = new OwnStyles();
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
                element._styleDefault = new OwnStyles();
            }
            element._styleDefault.backdropFilter = value;
            element._syncBackdrop();
        }
    });

    ElementStyle.Inherit(Elements.element);
})();
