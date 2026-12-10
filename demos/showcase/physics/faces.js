/*
 * Gravity UI 3D: the faces of the bodies. Each one is a component of the UI kit, painted by the kit itself:
 * a component has a paint(ctx, w, h) that draws on any 2D context, so the real buttons, switches, checkboxes,
 * sliders, badges and cards are painted, 3 times their size, in one canvas, which becomes a texture
 * (texImage2D of the canvas: copied on the GPU), with its mipmaps.
 *
 * A body has its face on both sides (a pile of plates face down would be a pile of backs).
 *
 * 15 000 bodies share 79 faces: one per kind, label, variant and state (a switch on, the same switch off).
 * A body that is touched gets a component of its own and a place in a second, small texture, painted again at
 * each frame while the component animates (the knob of a switch sliding, a slider following the mouse). When
 * the animation is over, a body whose state has a face in the big texture goes back to it.
 */
"use strict";

const FACE = {
    SCALE: 3,           // pixels of the texture per pixel of a component
    PAD: 9,             // the plate around a component
    GUTTER: 12,         // between two faces, in pixels of the texture
    W: 4096, H: 2048,
    LIVE_W: 2048, LIVE_H: 1024, SLOT_W: 512, SLOT_H: 256
};

class GravityFaces {
    constructor(gl) {
        this.gl = gl;
        this.canvas = new Canvas(FACE.W, FACE.H);
        this.ctx = this.canvas.getContext("2d");
        this.liveCanvas = new Canvas(FACE.LIVE_W, FACE.LIVE_H);
        this.liveCtx = this.liveCanvas.getContext("2d");
        const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
        const make = () => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            // Read at an angle, a face keeps its text: up to 16 samples along the slope
            if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
            return t;
        };
        this.texture = make();
        this.liveTexture = make();
        this.variants = [];
        this.byKind = {};
        this.live = [];         // { body, comp, variant, slot, used, moving }
        this.slots = FACE.LIVE_W / FACE.SLOT_W * (FACE.LIVE_H / FACE.SLOT_H);
        this.clock = 0;
        this.define();
        this.build();
    }

    // Every face there is: what the component is made with, and what it says about a body (its state)
    define() {
        const add = (kind, make, state) => {
            const v = { kind, make, state: state || {}, index: this.variants.length };
            this.variants.push(v);
            (this.byKind[kind] = this.byKind[kind] || []).push(v);
        };
        for (const size of ["md", "lg"]) {
            for (const [label, variant] of [["Launch", "default"], ["Jump", "secondary"], ["Spin", "outline"], ["Delete", "destructive"], ["Save", "default"], ["Boop", "secondary"]]) {
                add("button", () => UI.create("button", { variant, size }, label), { label, size });
            }
        }
        for (const label of ["Wi-Fi", "Gravity", "Sound", "Dark"]) {
            for (const checked of [false, true]) add("switch", () => UI.create("switch", { checked }, label), { label, checked });
        }
        for (const label of ["Done", "Remember me", "Agree"]) {
            for (const checked of [false, true]) add("checkbox", () => UI.create("checkbox", { checked }, label), { label, checked });
        }
        for (let value = 0; value <= 100; value += 5) add("slider", () => UI.create("slider", { value, step: 5, trackWidth: 150 }), { value });
        for (const variant of ["default", "secondary", "outline", "destructive"]) {
            for (const label of ["New", "Beta", "v2.0", "Hot", "-40%"]) add("badge", () => UI.create("badge", { variant }, label), { label });
        }
        for (const [title, description] of [["Revenue", "+12% this week"], ["Uptime", "99.98% for 90 days"], ["Storage", "412 GB of 1 TB"], ["Builds", "38 green, 2 red"]]) {
            for (const value of [28, 55, 82]) {
                add("card", () => [UI.create("card-header", { title, description }), UI.create("progress", { value, trackWidth: 200 })], { title });
            }
        }
        // Their sizes, in pixels of the components, and their places in the texture: shelves, the tallest first
        const S = FACE.SCALE, G = FACE.GUTTER;
        for (const v of this.variants) {
            v.comp = v.make();
            if (v.kind == "card") {
                for (const c of v.comp) c.measure();
                v.w = 240; v.h = 112;
            } else {
                v.comp.measure();
                v.cw = v.comp.style.width; v.ch = v.comp.style.height;
                v.w = v.cw + FACE.PAD * 2; v.h = v.ch + FACE.PAD * 2;
            }
        }
        let x = G, y = G, shelf = 0;
        for (const v of this.variants.slice().sort((a, b) => b.h - a.h || b.w - a.w)) {
            const w = v.w * S, h = v.h * S;
            if (x + w + G > FACE.W) { x = G; y += shelf + G; shelf = 0; }
            v.x = x; v.y = y;
            v.tile = [x / FACE.W, y / FACE.H, w / FACE.W, h / FACE.H];
            x += w + G;
            shelf = Math.max(shelf, h);
        }
        this.fits = y + shelf + G <= FACE.H;
        if (!this.fits) console.log("[gravity] the faces don't fit in the texture: " + (y + shelf + G) + " rows of " + FACE.H);
    }

    // The color of the plates: the card of the theme, lifted in the dark one (a pile of them is mostly shadow)
    plate() {
        const G = UI.GL3D, t = UI.theme, c = G.mixRgb(G.rgb(t.card), G.rgb(t.foreground), t.name == "light" ? 0 : 0.11);
        return "rgb(" + c.slice(0, 3).map((v) => Math.round(v * 255)).join(",") + ")";
    }
    // A face at a place of a context: its plate, then the component as the kit paints it
    paint(ctx, v, comp, x, y) {
        const t = UI.theme, S = FACE.SCALE;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(S, S);
        ctx.fillStyle = this.plate();
        ctx.fillRect(-2, -2, v.w + 4, v.h + 4);
        ctx.lineWidth = 1;
        ctx.strokeStyle = t.border;
        ctx.strokeRect(0.5, 0.5, v.w - 1, v.h - 1, 12);
        if (v.kind == "card") {
            const [header, progress] = comp;
            header.paint(ctx, v.w, header.style.height);
            ctx.translate(20, 88);
            progress.paint(ctx, 200, 8);
        } else {
            ctx.translate(FACE.PAD, FACE.PAD);
            comp.paint(ctx, v.cw, v.ch);
        }
        ctx.restore();
    }
    // Paints every face with the theme as it is, and sends the canvas to the GPU
    build() {
        const ctx = this.ctx, gl = this.gl, t0 = Date.now();
        ctx.fillStyle = this.plate();
        ctx.fillRect(0, 0, FACE.W, FACE.H);
        for (const v of this.variants) this.paint(ctx, v, v.comp, v.x, v.y);
        this.upload(this.texture, this.canvas);
        for (const l of this.live) l.moving = true;
        this.buildMs = Date.now() - t0;
    }
    upload(texture, canvas) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
    }

    // The face of a kind with a state (a switch with the same label, checked or not): its index, -1 if there is none
    find(kind, state) {
        for (const v of this.byKind[kind]) {
            let same = true;
            for (const k in state) if (v.state[k] !== state[k]) same = false;
            if (same) return v.index;
        }
        return -1;
    }

    /*
     * The component of a body that is touched: made from its face, with a place of its own in the live texture
     * (the one that was used the longest ago gives its place). Returns { comp, variant, slot, tile }.
     */
    touch(body, variantIndex, value) {
        let l = this.live.find((e) => e.body == body);
        this.clock++;
        if (l) { l.used = this.clock; return l; }
        const v = this.variants[variantIndex];
        let slot = 0, gone = null;
        if (this.live.length < this.slots) {
            const taken = new Set(this.live.map((e) => e.slot));
            while (taken.has(slot)) slot++;
        } else {
            gone = this.live.reduce((a, b) => (a.used < b.used ? a : b));
            slot = gone.slot;
            this.live.splice(this.live.indexOf(gone), 1);
        }
        const comp = v.make();
        if (value !== undefined) comp.value = value;
        comp.measure();
        const per = FACE.LIVE_W / FACE.SLOT_W, x = (slot % per) * FACE.SLOT_W, y = Math.floor(slot / per) * FACE.SLOT_H, S = FACE.SCALE;
        l = { body, comp, variant: v, slot, used: this.clock, moving: true, x: x + 4, y: y + 4,
            tile: [(x + 4) / FACE.LIVE_W, (y + 4) / FACE.LIVE_H, v.w * S / FACE.LIVE_W, v.h * S / FACE.LIVE_H] };
        this.live.push(l);
        l.gone = gone;
        return l;
    }
    release(l) {
        const i = this.live.indexOf(l);
        if (i >= 0) this.live.splice(i, 1);
    }
    // Paints the components that animate. Returns the ones that just stopped
    update() {
        const done = [];
        let dirty = false;
        for (const l of this.live) {
            if (!l.moving) continue;
            const per = FACE.LIVE_W / FACE.SLOT_W, sx = (l.slot % per) * FACE.SLOT_W, sy = Math.floor(l.slot / per) * FACE.SLOT_H;
            this.liveCtx.fillStyle = this.plate();
            this.liveCtx.fillRect(sx, sy, FACE.SLOT_W, FACE.SLOT_H);
            this.paint(this.liveCtx, l.variant, l.comp, l.x, l.y);
            dirty = true;
            // The tweens of the kit: a value that has not reached its target is still animating
            let moving = l.comp.pressed;
            const tw = l.comp._uiTweens || {};
            for (const k in tw) if (Math.abs(tw[k].value - tw[k].target) > 1e-4) moving = true;
            if (!moving) { l.moving = false; done.push(l); }
        }
        if (dirty) this.upload(this.liveTexture, this.liveCanvas);
        return done;
    }
}
