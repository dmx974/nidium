/*
 * Kits: the pieces of a modular glTF (a facade kit, props) placed many times, each piece drawn once with all its
 * instances.
 *
 *   const k = new Kit(ctx, gltf);
 *   k.place("wall_standard_standard_01", matrix);         // any number of times, matrices in world space
 *   k.place("room", matrix, [r, g, b, 1]);                 // with a tint of the emission (instance data)
 *   renderer.add(k.build());                               // one model, one draw per piece and primitive
 *
 * A piece is a node of the file, known by its name, without the translation it has in the file (the catalog).
 * Other pieces can be added with k.define(name, geometry primitive, material).
 */

import { Model, Geometry } from "./renderer.js";
import { m4, box } from "./math.js";

export class Kit {
    constructor(ctx, gltf, options = {}) {
        this.ctx = ctx;
        this.pieces = new Map();
        this.placed = new Map();
        if (gltf) {
            const src = Model.fromGLTF(ctx, gltf, options);
            this.materials = src.materials;
            for (const it of src.items) {
                const local = Float32Array.from(it.local);
                local[12] = local[13] = local[14] = 0;
                this._piece(it.nodeName).push({ geometry: it.geometry, material: it.material, local });
            }
        }
    }

    _piece(name) {
        if (!this.pieces.has(name)) this.pieces.set(name, []);
        return this.pieces.get(name);
    }

    define(name, prim, material, local = m4.identity()) {
        this._piece(name).push({ geometry: new Geometry(this.ctx, prim), material, local });
        return this;
    }

    has(name) { return this.pieces.has(name); }

    // The box of a piece (in its own space)
    box(name) {
        let b = null;
        for (const p of this.pieces.get(name) || []) {
            const pb = box.transform(p.geometry.box, p.local);
            b = b ? box.union(b, pb) : pb;
        }
        return b;
    }

    place(name, matrix, data) {
        if (!this.pieces.has(name)) throw new Error(`Kit: no piece named ${name}`);
        let p = this.placed.get(name);
        if (!p) this.placed.set(name, (p = { matrices: [], data: [], tinted: false }));
        p.matrices.push(matrix);
        p.data.push(data || [1, 1, 1, 1]);
        if (data) p.tinted = true;
    }

    count() {
        let n = 0;
        for (const p of this.placed.values()) n += p.matrices.length;
        return n;
    }

    build(name = "kit") {
        const model = new Model(name);
        let all = null;
        for (const [pname, p] of this.placed) {
            for (const piece of this.pieces.get(pname)) {
                const n = p.matrices.length;
                const mats = new Float32Array(n * 16);
                let b = null;
                p.matrices.forEach((m, i) => {
                    const w = m4.multiply(m, piece.local);
                    mats.set(w, i * 16);
                    const wb = box.transform(piece.geometry.box, w);
                    b = b ? box.union(b, wb) : wb;
                });
                piece.geometry.setInstances(mats, p.tinted ? Float32Array.from(p.data.flat()) : undefined);
                const it = model.add(piece.geometry, piece.material);
                it.instanceBox = b;
                it.nodeName = pname;
                all = all ? box.union(all, b) : b;
            }
        }
        model.instanceBox = all;
        return model;
    }
}
