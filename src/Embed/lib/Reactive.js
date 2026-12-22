/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Reactivity : the API of Vue 3 (ref, computed, watch, watchEffect,
    reactive), push-pull and glitch free. See
    obsidian/Nidium/Design/Reactive-Platform.md : this is the JS version of
    the graph, the native one will keep the same API.

    - A write marks what depends on it. Computeds are lazy : they are
      evaluated again when read, only if one of their sources changed.
    - Effects (watchEffect, watch, the bindings of the elements) run in a
      microtask after the script that changed their sources, once per change
      batch, and only if a source really changed (versions).

        const count  = ref(0);
        const double = computed(() => count.value * 2);
        watch(double, (value, old) => console.log(value, old));
        count.value++;
*/

let s_Active      = null;   /* The computed or effect being evaluated */
let s_BatchDepth  = 0;
let s_Scheduled   = false;
const s_Queue     = new Set();

const IS_SIGNAL = Symbol("signal");

function track(source) {
    if (s_Active) {
        source._subs.add(s_Active);
        s_Active._deps.set(source, source._version);
    }
}

function notify(source) {
    for (const sub of Array.from(source._subs)) {
        sub._stale();
    }
    schedule();
}

function schedule() {
    if (s_Scheduled || s_BatchDepth > 0 || s_Queue.size == 0) {
        return;
    }

    s_Scheduled = true;
    Promise.resolve().then(flush);
}

/* Runs the effects whose sources changed, until nothing changes anymore */
function flush() {
    s_Scheduled = false;

    let rounds = 0;
    let error  = null;

    while (s_Queue.size > 0) {
        if (++rounds > 100) {
            s_Queue.clear();
            console.error("Reactive : effects keep changing their own sources, stopped after 100 rounds");
            break;
        }

        const effects = Array.from(s_Queue);
        s_Queue.clear();

        for (const effect of effects) {
            effect._queued = false;
            try {
                effect._runIfChanged();
            } catch (e) {
                error = error || e;
            }
        }
    }

    if (error) {
        throw error;
    }
}

function unsubscribe(sub) {
    for (const source of sub._deps.keys()) {
        source._subs.delete(sub);
    }
    sub._deps.clear();
}

/* True when one of the sources of |sub| has another value than when it ran */
function sourcesChanged(sub) {
    for (const [source, version] of sub._deps) {
        if (source._refresh) {
            source._refresh();
        }
        if (source._version !== version) {
            return true;
        }
    }

    return false;
}

class Ref {
    constructor(value) {
        this._value   = value;
        this._version = 0;
        this._subs    = new Set();
    }

    get value() {
        track(this);
        return this._value;
    }

    set value(value) {
        if (Object.is(value, this._value)) {
            return;
        }

        this._value = value;
        this._version++;
        notify(this);
    }

    /* The value, without depending on it */
    peek() {
        return this._value;
    }

    /* After a change inside the value (an object, an array) */
    trigger() {
        this._version++;
        notify(this);
    }
}
Ref.prototype[IS_SIGNAL] = true;

class Computed {
    constructor(getter, setter) {
        this._getter  = getter;
        this._setter  = setter;
        this._value   = undefined;
        this._version = 0;
        this._dirty   = true;
        this._deps    = new Map();
        this._subs    = new Set();
    }

    _stale() {
        if (this._dirty) {
            return;
        }

        this._dirty = true;
        for (const sub of Array.from(this._subs)) {
            sub._stale();
        }
    }

    _refresh() {
        if (!this._dirty) {
            return;
        }

        /* Its sources didn't change : the value stays (a computed read before) */
        if (this._deps.size > 0 && !sourcesChanged(this)) {
            this._dirty = false;
            return;
        }

        unsubscribe(this);

        const previous = s_Active;
        s_Active = this;
        let value;
        try {
            value = this._getter(this._value);
        } finally {
            s_Active = previous;
        }

        this._dirty = false;

        if (!Object.is(value, this._value) || this._version == 0) {
            this._value = value;
            this._version++;
        }
    }

    get value() {
        this._refresh();
        track(this);
        return this._value;
    }

    set value(value) {
        if (!this._setter) {
            throw new Error("This computed is read-only");
        }
        this._setter(value);
    }

    peek() {
        this._refresh();
        return this._value;
    }
}
Computed.prototype[IS_SIGNAL] = true;

class Effect {
    constructor(fn) {
        this._fn      = fn;
        this._deps    = new Map();
        this._queued  = false;
        this._stopped = false;
        this._cleanup = null;
    }

    _stale() {
        if (this._queued || this._stopped) {
            return;
        }

        this._queued = true;
        s_Queue.add(this);
    }

    _runIfChanged() {
        if (!this._stopped && sourcesChanged(this)) {
            this.run();
        }
    }

    run() {
        if (this._stopped) {
            return;
        }

        if (this._cleanup) {
            const cleanup = this._cleanup;
            this._cleanup = null;
            cleanup();
        }

        unsubscribe(this);

        const previous = s_Active;
        s_Active = this;
        try {
            const ret = this._fn((cleanup) => { this._cleanup = cleanup; });
            if (typeof ret == "function") {
                this._cleanup = ret;
            }
        } finally {
            s_Active = previous;
        }
    }

    stop() {
        if (this._stopped) {
            return;
        }

        this._stopped = true;
        s_Queue.delete(this);
        unsubscribe(this);

        if (this._cleanup) {
            const cleanup = this._cleanup;
            this._cleanup = null;
            cleanup();
        }
    }
}

function ref(value) {
    return isRef(value) ? value : new Ref(value);
}

/* A ref whose value isn't made reactive (same as ref() : values are never deep) */
const shallowRef = ref;

function computed(getterOrOptions) {
    if (typeof getterOrOptions == "function") {
        return new Computed(getterOrOptions);
    }

    return new Computed(getterOrOptions.get, getterOrOptions.set);
}

function isRef(value) {
    return !!(value && value[IS_SIGNAL]);
}

function unref(value) {
    return isRef(value) ? value.value : value;
}

/* A ref, a getter or a plain value */
function toValue(source) {
    if (typeof source == "function") {
        return source();
    }

    return unref(source);
}

/* Runs |fn| now, then each time what it read changes. Returns the function that stops it. */
function watchEffect(fn) {
    const effect = new Effect(fn);
    effect.run();

    return () => effect.stop();
}

const effect = watchEffect;

/*
    Calls |callback(value, oldValue, onCleanup)| when |source| changes : a
    ref, a computed, a getter, a reactive object (deep) or an array of them.
    Options : immediate (call it at once), deep, once.
*/
function watch(source, callback, options = {}) {
    let getter;
    const multiple = Array.isArray(source);

    if (multiple) {
        getter = () => source.map(s => isReactive(s) ? traverse(s) : toValue(s));
    } else if (isReactive(source)) {
        getter = () => traverse(source);
    } else {
        getter = () => toValue(source);
    }

    if (options.deep && !multiple) {
        const base = getter;
        getter = () => traverse(base());
    }

    let first = true;
    let old;
    let stop;

    const effect = new Effect((onCleanup) => {
        const value = getter();
        const changed = multiple
            ? !old || value.some((v, i) => !Object.is(v, old[i]))
            : !Object.is(value, old) || isReactive(source) || options.deep;

        if (first) {
            first = false;
            old = value;
            if (!options.immediate) {
                return;
            }
            untrack(() => callback(value, undefined, onCleanup));
        } else if (changed) {
            const previous = old;
            old = value;
            untrack(() => callback(value, previous, onCleanup));
        } else {
            return;
        }

        if (options.once) {
            Promise.resolve().then(() => stop());
        }
    });

    effect.run();
    stop = () => effect.stop();

    return stop;
}

/* Reads everything in |value|, so that an effect depends on all of it */
function traverse(value, seen = new Set()) {
    if (!value || typeof value != "object" || seen.has(value)) {
        return value;
    }

    seen.add(value);

    if (isRef(value)) {
        traverse(value.value, seen);
    } else if (Array.isArray(value)) {
        for (const item of value) {
            traverse(item, seen);
        }
    } else if (value instanceof Map || value instanceof Set) {
        for (const item of value) {
            traverse(item, seen);
        }
    } else {
        for (const key in value) {
            traverse(value[key], seen);
        }
    }

    return value;
}

/* Runs |fn| without making the current effect depend on what it reads */
function untrack(fn) {
    const previous = s_Active;
    s_Active = null;
    try {
        return fn();
    } finally {
        s_Active = previous;
    }
}

/* The effects run once, after |fn|, even if it changes many sources */
function batch(fn) {
    s_BatchDepth++;
    try {
        return fn();
    } finally {
        s_BatchDepth--;
        schedule();
    }
}

/* Resolves once the effects of the changes made until now ran */
function nextTick(fn) {
    const p = new Promise(resolve => Promise.resolve().then(() => Promise.resolve().then(resolve)));
    return fn ? p.then(fn) : p;
}

/*
    reactive(object) : a deep reactive proxy of |object|. Each key is a
    source, arrays and nested objects are reactive when they are read.
*/
const s_Proxies  = new WeakMap();
const IS_REACTIVE = Symbol("reactive");
const RAW         = Symbol("raw");

function keySource(target, key) {
    let sources = s_KeySources.get(target);
    if (!sources) {
        sources = new Map();
        s_KeySources.set(target, sources);
    }

    let source = sources.get(key);
    if (!source) {
        source = new Ref(undefined);
        sources.set(key, source);
    }

    return source;
}
const s_KeySources = new WeakMap();
const ITERATE = Symbol("iterate");

/*
    A native object (a canvas, an element, an Image, a Date, a Map, a typed array) works on itself only : its
    methods refuse a proxy ("Illegal invocation"). It's kept as it is, and what it has isn't followed.
*/
const s_Natives = new WeakMap();

function isNative(target) {
    const prototype = Object.getPrototypeOf(target);

    if (prototype === Object.prototype || prototype === null || Array.isArray(target)) {
        return false;
    }

    let native = s_Natives.get(prototype);

    if (native === undefined) {
        let base = prototype;

        for (let next; (next = Object.getPrototypeOf(base)) && next !== Object.prototype;) {
            base = next;
        }

        const maker = Object.prototype.hasOwnProperty.call(base, "constructor") && base.constructor;

        native = typeof maker == "function" && maker !== Object
              && /\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(maker));
        s_Natives.set(prototype, native);
    }

    return native;
}

function reactive(target) {
    if (!target || typeof target != "object") {
        return target;
    }

    let proxy = s_Proxies.get(target);
    if (proxy) {
        return proxy;
    }

    if (target[IS_REACTIVE] || isNative(target)) {
        return target;
    }

    proxy = new Proxy(target, {
        get(t, key, receiver) {
            if (key === IS_REACTIVE) return true;
            if (key === RAW) return t;

            const value = Reflect.get(t, key, receiver);

            if (typeof key == "symbol") {
                return value;
            }

            track(keySource(t, key));

            if (Array.isArray(t) && typeof value == "function") {
                /* map, filter, length... depend on the whole array */
                track(keySource(t, ITERATE));
            }

            return value && typeof value == "object" && !isRef(value) ? reactive(value) : value;
        },
        set(t, key, value, receiver) {
            const had = Object.prototype.hasOwnProperty.call(t, key);
            const old = t[key];
            const raw = value && value[RAW] ? value[RAW] : value;
            const length = Array.isArray(t) ? t.length : 0;
            const ret = Reflect.set(t, key, raw, receiver);

            if (!had || !Object.is(old, raw)) {
                const source = keySource(t, key);
                source._version++;
                notify(source);

                /* An index past the end grows the array : push() then sets the
                   length to the value it already has */
                if (key !== "length" && Array.isArray(t) && t.length !== length) {
                    const len = keySource(t, "length");
                    len._version++;
                    notify(len);
                }

                const all = keySource(t, ITERATE);
                all._version++;
                notify(all);
            }

            return ret;
        },
        deleteProperty(t, key) {
            const had = Object.prototype.hasOwnProperty.call(t, key);
            const ret = Reflect.deleteProperty(t, key);

            if (had) {
                const source = keySource(t, key);
                source._version++;
                notify(source);

                const all = keySource(t, ITERATE);
                all._version++;
                notify(all);
            }

            return ret;
        },
        ownKeys(t) {
            track(keySource(t, ITERATE));
            return Reflect.ownKeys(t);
        },
        has(t, key) {
            track(keySource(t, key));
            return Reflect.has(t, key);
        }
    });

    s_Proxies.set(target, proxy);

    return proxy;
}

function isReactive(value) {
    return !!(value && value[IS_REACTIVE]);
}

function toRaw(value) {
    return value && value[RAW] ? value[RAW] : value;
}

/* The refs of the keys of a reactive object (destructuring keeps them reactive) */
function toRefs(object) {
    const ret = {};
    for (const key of Object.keys(object)) {
        ret[key] = computed({
            get: () => object[key],
            set: (v) => { object[key] = v; }
        });
    }
    return ret;
}

/*
    A group of effects stopped together : the ones created while |fn| runs.
        const scope = effectScope();
        scope.run(() => { watchEffect(...); watch(...); });
        scope.stop();
*/
function effectScope() {
    const stops = [];

    return {
        run(fn) {
            const previous = s_Scope;
            s_Scope = stops;
            try {
                return fn();
            } finally {
                s_Scope = previous;
            }
        },
        stop() {
            for (const stop of stops.splice(0)) {
                stop();
            }
        }
    };
}
let s_Scope = null;

/* The effects created in a scope are stopped with it */
function scoped(stop) {
    if (s_Scope) {
        s_Scope.push(stop);
    }
    return stop;
}

module.exports = {
    ref, shallowRef, computed, isRef, unref, toValue,
    reactive, isReactive, toRaw, toRefs,
    watch:       (s, cb, o) => scoped(watch(s, cb, o)),
    watchEffect: (fn) => scoped(watchEffect(fn)),
    effect:      (fn) => scoped(effect(fn)),
    untrack, batch, nextTick, effectScope,
    /* fn is called when the scope that runs now is stopped (nothing without one) */
    onScopeDispose: scoped,
    signal:      ref,
    IS_SIGNAL
};
