/*
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

const s_ShadowRoot  = require("./Symbols.js").ElementShadowRoot;
const s_ShadowHost  = require("./Symbols.js").ElementShadowHost;
const Elements      = require("Elements");

/*
    The registries of a shadow root hold their elements weakly: an element that
    nothing else refers to (never added, or removed by something that doesn't
    tell the shadow root) is collected. What they keep of an element is its
    number (canvas.idx, which nidium never gives twice), and
    document.getCanvasByIdx() tells which canvas has a number: none once the
    collector found it dead.

    They first kept a WeakRef of each element, found again through a WeakMap
    (2026-12-18): making them was a third of the time an element without a
    class takes to create (1 us of 3.5, see demos/perf).
*/
const byIdx = document.getCanvasByIdx.bind(document);

class ShadowRoot {
    constructor(host, options={}) {
        /* id -> key of the element (see key()) */
        this.idAssociation = {};
        /* Tag name -> Set of the keys of the elements */
        this.tagAssociation = {};
        /* What isn't a canvas has no number: object -> its WeakRef */
        this.refs = null;
        this.unique = {};
        this.name = options.name || undefined;

        this.jsScope = options.scope || null;
        this.nssList = [];
        this.nss = null;

        this._setHost(host);

        if (this.jsScope) {
            // TODO : Override document with a proxy ?
        }
    }

    _setHost(host) {
        if (!host) {
            // Special case for document.canvas ShadowRoot thats needs to be
            // created before any elements. The host of the ShadowRoot is then
            // attached right after element creation
            return;
        }

        this.host = host;
        this.host[s_ShadowHost] = this;
    }

    addTag(name, instance) {
        if (!this.tagAssociation[name]) {
            this.tagAssociation[name] = new Set();
        }

        this.tagAssociation[name].add(this.key(instance));
    }

    /* What a registry keeps of an element, the same each time it's asked */
    key(instance) {
        const idx = instance.idx;
        if (typeof idx == "number") {
            return idx;
        }

        if (!this.refs) {
            this.refs = new WeakMap();
        }

        let r = this.refs.get(instance);
        if (!r) {
            r = new WeakRef(instance);
            this.refs.set(instance, r);
        }
        return r;
    }

    /* The element of a key, undefined once it was collected */
    static Of(key) {
        if (typeof key == "number") {
            return byIdx(key) || undefined;
        }

        return key ? key.deref() : undefined;
    }

    addNSS(nss) {
        this.nssList.push(nss);
        if (this.nss) {
            /*
                The NSS was already computed : the new block is merged over it,
                as computeNSS() would do, without evaluating the others again
            */
            this.nss = Object.freeze(Object.assign({}, this.nss, nss.eval()));
        }
    }

    addID(id, instance) {
        const previous = ShadowRoot.Of(this.idAssociation[id]);
        if (previous && previous != instance) {
            console.warn(`[WARNING] shadowRoot already have an element with id "${id}". Reference to previous element will be lost.`);
        }
        this.idAssociation[id] = this.key(instance);
    }

    rmTag(name, instance) {
        if (this.tagAssociation[name]) {
            this.tagAssociation[name].delete(this.key(instance));
        }
    }

    rmID(id) {
        delete this.idAssociation[id];
    }

    rmNSS(nssInstance) {
        this.nssList.splice(this.nssList.indexOf(nssInstance), 1);

        // Compute NSS again with the removed NSS
        this.computeNSS();
    }

    rm(el) {
        for (let child of el.getChildren()) {
            this.rm(child);
        }

        if (el.id) {
            this.rmID(el.id);
        }

        this.rmTag(ShadowRoot.TagOf(el), el);

        if (el instanceof Elements.nss) {
            this.rmNSS(el.nss);
        }

        // XXX : Is this really what we want ?
        el[s_ShadowRoot] = null;
    }

    add(el) {
        if (el[s_ShadowRoot] == this) {
            // Same ShadowRoot, nothing to do
            return;
        }

        if (!el.shadowRoot) {
            // Element is a child of another ShadowRoot (or of none : it was
            // removed, rm() forgot its subtree), move the element and its
            // children to this ShadowRoot.
            if (el[s_ShadowRoot]) {
                el[s_ShadowRoot].rm(el);
            }

            for (let child of el.getChildren()) {
                this.add(child);
            }

            el[s_ShadowRoot] = this;
        }

        if (el.id) {
            this.addID(el.id, el);
        }

        this.addTag(ShadowRoot.TagOf(el), el);

        if (el instanceof Elements.nss) {
            this.addNSS(el.nss);
        }
    }

    findNodeById(id) {
        return ShadowRoot.Of(this.idAssociation[id]);
    }

    findNodesByTag(name) {
        let ret = this.tagAssociation[name];
        if (!ret) return [];

        const found = [];
        for (const key of ret) {
            const el = ShadowRoot.Of(key);
            if (el) {
                found.push(el);
            } else {
                ret.delete(key);
            }
        }

        return found;
    }

    /* The name an element is registered with */
    static TagOf(el) {
        return el instanceof Elements.Node ? el.tagName : "canvas";
    }

    getElementById(id) {
        return this.findNodeById(id);
    }

    getElementsByTagName(id) {
        return this.findNodesByTag(id);
    }

    computeNSS() {
        this.nss = {};
        for (let nss of this.nssList) {
            Object.assign(this.nss, nss.eval());
        }
        Object.freeze(this.nss);
    }

    getNSS() {
        if (!this.nss) {
            this.computeNSS();
        }

        return this.nss;
    }

    getJSScope() {
        return this.jsScope;
    }

    nodeExists(name) {
        return this.findNodesByTag(name).length > 0;
    }
}

module.exports = ShadowRoot;
