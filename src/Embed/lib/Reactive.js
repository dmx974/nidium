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
/* The effects to run, each once (effect._queued). The two lists take turns : flush() runs one, the other fills */
let s_Queue       = [];
let s_Spare       = [];
/* Those of the n-if and the n-for, which run before the others: these can be about what isn't to be there anymore */
let s_First       = [];
let s_Effects     = 0;

const IS_SIGNAL = Symbol("signal");

/*
    What a computed or an effect (a "sub") read, and at which version. A link is in two lists: the reads
    of its sub, in their order, and the subs of its source.

    A sub mostly reads the same sources in the same order each time it runs: the links of the run before are
    then taken again one after the other (the cursor), and nothing is made nor moved. Where it reads something
    else a link is inserted, and what is left after the last read is dropped when the run ends.

    The link a source was last read by (source._link) tells a sub that it read it already. A sub that runs
    inside of another one (a computed an effect reads) takes this place for the time it runs, and gives it back.
*/
class Link {
    constructor(source, sub) {
        this.source      = source;
        this.sub         = sub;
        this.version     = 0;
        this.run         = 0;
        this.outer       = null;    /* What source._link was, for a sub inside of another one */
        this.nextRead    = null;
        this.previousSub = source._lastSub;
        this.nextSub     = null;

        if (source._lastSub) {
            source._lastSub.nextSub = this;
        } else {
            source._firstSub = this;
        }
        source._lastSub = this;
    }

    drop() {
        const { source, previousSub, nextSub } = this;

        if (previousSub) previousSub.nextSub = nextSub; else source._firstSub = nextSub;
        if (nextSub) nextSub.previousSub = previousSub; else source._lastSub = previousSub;
        if (source._link === this) source._link = this.outer;
        this.outer = this.sub = null;
    }
}

let s_Runs    = 0;
let s_Links   = 0;      /* How many links were ever made */
let s_Running = 0;      /* How many subs run now, one inside of the other */

function beginReads(sub) {
    sub._cursor = null;
    sub._run    = ++s_Runs;
    sub._inner  = s_Running++ > 0;
}

function endReads(sub) {
    s_Running--;

    if (sub._inner) {
        for (let link = sub._cursor && sub._reads; link; link = link === sub._cursor ? null : link.nextRead) {
            if (link.outer) {
                if (link.source._link === link) link.source._link = link.outer;
                link.outer = null;
            }
        }
    }

    dropAfter(sub, sub._cursor);
}

/* The links after the last one that was read (all of them without any) are the ones of the run before */
function dropAfter(sub, cursor) {
    let link = cursor ? cursor.nextRead : sub._reads;

    if (cursor) cursor.nextRead = null; else sub._reads = null;
    while (link) {
        const next = link.nextRead;

        link.nextRead = null;
        link.drop();
        link = next;
    }
}

function track(source) {
    const sub = s_Active;

    if (!sub) {
        return;
    }

    let link = source._link;

    /* Read already by this run */
    if (link && link.sub === sub && link.run === sub._run) {
        link.version = source._version;
        return;
    }

    const cursor = sub._cursor, next = cursor ? cursor.nextRead : sub._reads;

    if (next && next.source === source) {
        link = next;
    } else if (sub._adding && sub.reads(source)) {
        return;
    } else {
        link = new Link(source, sub);
        s_Links++;
        link.nextRead = next;
        if (cursor) cursor.nextRead = link; else sub._reads = link;
    }

    link.version = source._version;
    link.run     = sub._run;
    sub._cursor  = link;

    if (source._link !== link) {
        if (sub._inner) link.outer = source._link;
        source._link = link;
    }
}

/* A sub that is told only notes it. A computed nobody reads drops its links, its own one here too (nextSub stays) */
function tellSubs(source) {
    for (let link = source._firstSub; link; link = link.nextSub) {
        link.sub._stale();
    }
}

function notify(source) {
    tellSubs(source);
    schedule();
}

function schedule() {
    if (s_Scheduled || s_BatchDepth > 0 || (s_Queue.length == 0 && s_First.length == 0)) {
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

    while (s_Queue.length > 0 || s_First.length > 0) {
        /* The parents before what they have */
        const first   = s_First.length > 1 ? s_First.sort((a, b) => a._first - b._first) : s_First;
        const effects = first.length ? first : s_Queue;

        if (++rounds > 100) {
            for (const effect of s_First.concat(s_Queue)) {
                effect._queued = false;
            }
            s_First.length = s_Queue.length = 0;
            console.error("Reactive : effects keep changing their own sources, stopped after 100 rounds");
            break;
        }

        if (effects === s_First) {
            s_First = [];
        } else {
            s_Queue = s_Spare;
            s_Spare = null;
        }

        for (let i = 0; i < effects.length; i++) {
            const effect = effects[i];

            effect._queued = false;
            if (effect._stopped) {
                continue;
            }
            try {
                if (effect._behind || sourcesChanged(effect)) {
                    effect.run();
                }
            } catch (e) {
                error = error || e;
            }
        }

        if (effects !== first) {
            effects.length = 0;
            s_Spare        = effects;
        }
    }

    if (error) {
        throw error;
    }
}

function unsubscribe(sub) {
    sub._cursor = null;
    dropAfter(sub, null);
}

/* True when one of the sources of |sub| has another value than when it ran */
function sourcesChanged(sub) {
    for (let link = sub._reads; link; link = link.nextRead) {
        const source = link.source;

        if (source._refresh) {
            source._refresh();
        }
        if (source._version !== link.version) {
            return true;
        }
    }

    return false;
}

class Ref {
    constructor(value) {
        this._value    = value;
        this._version  = 0;
        this._firstSub = null;
        this._lastSub  = null;
        this._link     = null;      /* The one that was read last */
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

const keep = (value) => value;

class Computed {
    constructor(getter, setter) {
        this._getter   = getter;
        this._setter   = setter;
        this._value    = undefined;
        this._version  = 0;
        this._dirty    = true;
        this._firstSub = null;
        this._lastSub  = null;
        this._link     = null;
        this._reads    = null;
        this._cursor   = null;
        this._run      = 0;
        this._inner    = false;
        this._adding   = false;
        this._isProp   = false;     /* See prop() */
    }

    /* Without anybody to tell it lets its sources go: it's worked out again if it's read again, else forgotten */
    _stale() {
        if (this._dirty) {
            return;
        }

        this._dirty = true;
        if (this._firstSub) {
            tellSubs(this);
        } else {
            unsubscribe(this);
        }
    }

    _refresh() {
        if (!this._dirty) {
            return;
        }

        /* Its sources didn't change : the value stays (a computed read before) */
        if (this._reads && !sourcesChanged(this)) {
            this._dirty = false;
            return;
        }

        const previous = s_Active;
        s_Active = this;
        beginReads(this);
        let value;
        try {
            value = this._getter(this._value);
        } finally {
            s_Active = previous;
            endReads(this);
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
        if (this._isProp) {
            this._refresh();
            if (!Object.is(value, this._value)) {
                this._value = value;
                this._version++;
                notify(this);
            }
            return;
        }
        if (!this._setter) {
            throw new Error("This computed is read-only");
        }
        this._setter(value);
    }

    peek() {
        this._refresh();
        return this._value;
    }

    /* Who reads it reads it again */
    trigger() {
        this._refresh();
        this._version++;
        notify(this);
    }

    /* A prop whose element is removed keeps its value, and follows nothing */
    stop() {
        unsubscribe(this);
        this._getter = keep;
    }
}
Computed.prototype[IS_SIGNAL] = true;

class Effect {
    /* |plain| : |fn| cleans nothing up, it's called without onCleanup and what it returns is nothing (a binding) */
    constructor(fn, plain) {
        this._fn      = fn;
        this._plain   = plain;
        this._reads   = null;
        this._cursor  = null;
        this._run     = 0;
        this._inner   = false;
        this._adding  = false;
        this._behind  = false;
        this._first   = 0;          /* Its rank, for the ones of s_First */
        this._queued  = false;
        this._stopped = false;
        this._cleanup = null;
        this._onCleanup = null;
    }

    _stale() {
        if (this._queued || this._stopped) {
            return;
        }

        this._queued = true;
        (this._first ? s_First : s_Queue).push(this);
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

        const previous = s_Active;
        s_Active = this;
        beginReads(this);
        try {
            if (this._plain) {
                this._fn();
            } else {
                const ret = this._fn(this._onCleanup || (this._onCleanup = (cleanup) => { this._cleanup = cleanup; }));
                if (typeof ret == "function") {
                    this._cleanup = ret;
                }
            }
        } finally {
            s_Active = previous;
            endReads(this);
            if (this._stopped) {
                /* By itself: nothing it read calls it anymore */
                unsubscribe(this);
            }
        }
    }

    stop() {
        if (this._stopped) {
            return;
        }

        /* Still in the queue when it waited there : flush() leaves it out */
        this._stopped = true;
        unsubscribe(this);

        if (this._cleanup) {
            const cleanup = this._cleanup;
            this._cleanup = null;
            cleanup();
        }
    }
}

/*
    What gives values to many places and is worked out as a whole when something it reads changes: the bindings of
    the template of a component, one property of all the rows of a n-for (lib/Blocks.js makes these functions). An
    effect for each binding costs more than what a binding works out: it's told, queued, asked whether its sources
    changed, run, and follows what it read.

    Nothing stops it but stop(). |fn(some)| gives everything its value, or only what is in the list |some|. It's only good while it reads a few
    sources, and doesn't throw: |giveUp()| is called otherwise, once, for each binding to have its effect.
*/
class Block {
    constructor(fn, most, giveUp) {
        this._fn      = fn;
        this._most    = most;
        this._giveUp  = giveUp;
        this._reads   = null;
        this._cursor  = null;
        this._run     = 0;
        this._inner   = false;
        this._adding  = false;
        this._behind  = false;      /* some() read newer values than the rest was worked out with */
        this._first   = 0;
        this._queued  = false;
        this._stopped = false;
    }

    /* Whether |source| was read already, by the ones that aren't worked out now (track()) */
    reads(source) {
        for (let link = this._reads; link; link = link.nextRead) {
            if (link.source === source) {
                return true;
            }
        }
        return false;
    }

    run() {
        if (this._stopped) {
            return;
        }

        const previous = s_Active, links = s_Links;
        let failed = true;

        s_Active     = this;
        this._behind = false;
        beginReads(this);
        try {
            this._fn(null);
            failed = false;
        } catch (e) {
            /* The effects of giveUp() say what is wrong */
        }
        s_Active = previous;
        endReads(this);
        if (failed || s_Links != links) {
            this.check(failed);
        }
    }

    /* What they read is added to what the others read */
    some(list) {
        if (this._stopped) {
            return;
        }

        const previous = s_Active, links = s_Links;
        let failed = true;

        s_Active     = this;
        this._adding = true;
        this._inner  = s_Running++ > 0;
        if (!this._run) {
            this._run = ++s_Runs;
        }
        try {
            this._fn(list);
            failed = false;
        } catch (e) {
            /* As above */
        }
        s_Active     = previous;
        this._adding = false;
        endReads(this);
        this._behind = this._queued;
        if (failed || s_Links != links) {
            this.check(failed);
        }
    }

    /* It follows something new */
    check(failed) {
        let count = 0;

        for (let link = this._reads; link; link = link.nextRead) {
            count++;
        }
        if (failed || count > this._most) {
            this.stop();
            this._giveUp();
        }
    }

    _stale() {
        if (!this._queued && !this._stopped) {
            this._queued = true;
            s_Queue.push(this);
        }
    }

    stop() {
        this._stopped = true;
        unsubscribe(this);
    }
}

/*
    The prop of a component that its parent binds: a computed (the binding is only worked out when the component
    reads it, and what reads it follows it), which a script can also set. It then has this value until what the
    binding reads changes. The scope that runs now stops it.
*/
function prop(getter) {
    const computed = new Computed(getter, null);

    computed._isProp = true;
    if (s_Scope) {
        s_Scope.push(computed);
    }

    return computed;
}

/*
    The same when the binding is the name of a ref (:value="value"): who reads the prop follows that ref, there is
    nothing in between. |give(value)| is what the prop is for a value of the ref.
*/
class Alias {
    constructor(source, give) {
        this._source = source;
        this._give   = give;
        this._own    = null;        /* Once a script set it: a prop() */
        this._from   = undefined;   /* What was read last, and what it gave */
        this._gave   = undefined;
        this._read   = false;
        if (s_Scope) {
            s_Scope.push(this);
        }
    }

    get value() {
        if (this._own) {
            return this._own.value;
        }

        const value = this._source.value;

        if (value !== this._from || !this._read) {
            this._gave = this._give(value);
            this._from = value;
            this._read = true;
        }

        return this._gave;
    }

    set value(value) {
        if (!this._own) {
            const source = this._source, give = this._give;

            /* Who read it follows the ref: it's to read this one now. Before it follows the ref too */
            source.trigger();
            this._own = new Computed(() => give(source.value), null);
            this._own._isProp = true;
            this._own.value   = value;
        } else {
            this._own.value = value;
        }
    }

    peek() {
        return untrack(() => this.value);
    }

    trigger() {
        (this._own || this._source).trigger();
    }

    /* The element is removed: the prop keeps the value it was read with */
    stop() {
        if (!this._own) {
            this._own = new Ref(this._read ? this._gave : this._give(this._source.peek()));
        } else if (this._own.stop) {
            this._own.stop();
        }
    }
}
Alias.prototype[IS_SIGNAL] = true;

function ref(value) {
    return isRef(value) ? value : new Ref(value);
}

/* follow(), which nothing stops but its stop() */
function followAlone(fn) {
    const effect = new Effect(fn, true);
    effect.run();

    return effect;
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
    const effect = new Effect(fn, false);
    effect.run();

    return () => effect.stop();
}

const effect = watchEffect;

/*
    watchEffect() for the bindings of the templates : |fn| cleans nothing up, the scope that runs now stops it.
    |first| : it makes and removes elements, see s_First
*/
function follow(fn, first) {
    const effect = new Effect(fn, true);

    if (first) {
        effect._first = ++s_Effects;
    }
    if (s_Scope) {
        s_Scope.push(effect);
    }
    effect.run();
}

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
    }, false);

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

    if (value[FOLLOW]) {
        value[FOLLOW]();
    } else if (isRef(value)) {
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
    A frozen object can't change : it's given as it is, with what it has, and reading it costs nothing. It's
    what to do with the data made at each frame (Object.freeze(state)).
*/
const s_Proxies  = new WeakMap();
const IS_REACTIVE = Symbol("reactive");
const RAW         = Symbol("raw");
const HANDLER     = Symbol("handler");
/* The method of an object that knows what follows all of it (a table) : not gone through key by key */
const FOLLOW      = Symbol("follow");

const s_Has = Object.prototype.hasOwnProperty;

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

/* An array index as the key of a trap : "12" */
const INDEX = /^(?:0|[1-9]\d*)$/;

/* The traps of a reactive object, with the source of each key that was read */
class Reactive {
    constructor(target) {
        this.isArray = Array.isArray(target);
        this.sources = null;            /* key -> its source */
        this.all     = null;            /* The source of who reads the keys, or the whole list */
        this.plain   = this.isArray ? true : undefined;    /* It has no accessor : see isPlain() */
    }

    source(key) {
        const sources = this.sources || (this.sources = new Map());
        let source = sources.get(key);

        if (!source) {
            sources.set(key, source = new Ref(undefined));
        }

        return source;
    }

    trackAll() {
        track(this.all || (this.all = new Ref(undefined)));
    }

    /* A key that nothing read has no source: nobody is to tell */
    changed(key) {
        const source = this.sources && this.sources.get(key);

        if (source) {
            source._version++;
            notify(source);
        }
    }

    allChanged() {
        if (this.all) {
            this.all._version++;
            notify(this.all);
        }
    }

    /* The indexes from |from| have other values, and the list another length (|length| was the one before) */
    moved(target, from, length) {
        if (this.sources) {
            for (const [key, source] of this.sources) {
                if (INDEX.test(key) ? +key >= from : key === "length" && target.length !== length) {
                    source._version++;
                    notify(source);
                }
            }
        }
        this.allChanged();
    }

    /*
        True when nothing of |t| is an accessor : its properties are then read and written at once, where one with
        a getter or a setter needs Reflect to run it with the proxy (what it reads is followed)
    */
    isPlain(t) {
        if (this.plain === undefined) {
            this.plain = Object.getPrototypeOf(t) === Object.prototype || Object.getPrototypeOf(t) === null;
            for (const key of this.plain ? Object.getOwnPropertyNames(t) : []) {
                const d = Object.getOwnPropertyDescriptor(t, key);
                if (d.get || d.set) this.plain = false;
            }
        }
        return this.plain;
    }

    get(t, key, receiver) {
        if (typeof key == "symbol") {
            if (key === IS_REACTIVE) return true;
            if (key === RAW) return t;
            if (key === HANDLER) return this;
            if (key === Symbol.iterator && this.isArray && t[key] === Array.prototype.values) {
                return LIST_METHODS.values;
            }
            return Reflect.get(t, key, receiver);
        }

        const value = this.isPlain(t) ? t[key] : Reflect.get(t, key, receiver);

        if (this.isArray && typeof value == "function") {
            /* map, filter, push... are the ones of the list itself */
            if (s_Has.call(LIST_METHODS, key) && value === Array.prototype[key]) {
                return LIST_METHODS[key];
            }
            if (s_Active) this.trackAll();
        }
        if (s_Active) {
            track(this.source(key));
        }

        return value && typeof value == "object" && !isRef(value) ? reactive(value) : value;
    }

    set(t, key, value, receiver) {
        const had    = s_Has.call(t, key);
        const old    = t[key];
        const raw    = value && typeof value == "object" && value[RAW] || value;
        const length = this.isArray ? t.length : 0;
        const ret    = this.isPlain(t) ? Reflect.set(t, key, raw) : Reflect.set(t, key, raw, receiver);

        if (!had || !Object.is(old, raw)) {
            this.changed(key);

            /* An index past the end grows the array, a smaller length drops its last indexes */
            if (this.isArray && t.length !== length) {
                if (key !== "length") this.changed("length");
                else this.moved(t, t.length, t.length);
            }

            this.allChanged();
        }

        return ret;
    }

    defineProperty(t, key, descriptor) {
        if (descriptor.get || descriptor.set) this.plain = false;
        return Reflect.defineProperty(t, key, descriptor);
    }

    deleteProperty(t, key) {
        const had = s_Has.call(t, key);
        const ret = Reflect.deleteProperty(t, key);

        if (had) {
            this.changed(key);
            this.allChanged();
        }

        return ret;
    }

    ownKeys(t) {
        if (s_Active) this.trackAll();
        return Reflect.ownKeys(t);
    }

    has(t, key) {
        if (s_Active) track(this.source(key));
        return Reflect.has(t, key);
    }
}

/*
    The methods of a reactive list. Through the traps each item of a list is a call and a source : a list of ten
    thousand rows had ten thousand sources to read it once, and shift() wrote every item again. Here they work on
    the list itself : who reads it follows it as a whole, and what changes it says so once.
*/
const LIST_METHODS = Object.create(null);

{
    const reads = (list) => {
        if (s_Active) list[HANDLER].trackAll();
        return list[RAW];
    };

    /* What takes a function : it's given the items as they are read from the list */
    for (const name of ["forEach", "map", "some", "every", "findIndex", "findLastIndex", "flatMap"]) {
        LIST_METHODS[name] = function(fn, self) {
            return reads(this)[name]((item, i) => fn.call(self, reactive(item), i, this));
        };
    }
    for (const name of ["find", "findLast"]) {
        LIST_METHODS[name] = function(fn, self) {
            return reactive(reads(this)[name]((item, i) => fn.call(self, reactive(item), i, this)));
        };
    }
    LIST_METHODS.filter = function(fn, self) {
        return reads(this).filter((item, i) => fn.call(self, reactive(item), i, this)).map(reactive);
    };
    for (const name of ["reduce", "reduceRight"]) {
        LIST_METHODS[name] = function(fn, ...initial) {
            let first = !initial.length;
            return reads(this)[name]((all, item, i) => {
                if (first) {
                    first = false;
                    all   = reactive(all);
                }
                return fn(all, reactive(item), i, this);
            }, ...initial);
        };
    }

    /* An item can be asked by what it is, or by what the list gives for it */
    for (const name of ["includes", "indexOf", "lastIndexOf"]) {
        LIST_METHODS[name] = function(item, ...from) {
            return reads(this)[name](toRaw(item), ...from);
        };
    }
    LIST_METHODS.slice = function(...range) {
        return reads(this).slice(...range).map(reactive);
    };
    class ListIterator extends Iterator {
        constructor(list) {
            super();
            this._list = list;
            this._at   = 0;
        }

        next() {
            return this._at < this._list.length ? { value: reactive(this._list[this._at++]), done: false }
                                                : { value: undefined, done: true };
        }
    }
    LIST_METHODS.values = function() {
        return new ListIterator(reads(this));
    };

    /* What changes the list, from an index on */
    const changes = (name, from, result) => {
        LIST_METHODS[name] = function(...args) {
            const list = this[RAW], length = list.length, start = from(list, args);
            const ret  = list[name](...args);

            if (start < length || list.length !== length) {
                this[HANDLER].moved(list, start, length);
            }

            return result(ret, this);
        };
    };
    const asIs = (value) => value, item = (value) => reactive(value), list = (value, self) => self;

    changes("push", (l, args) => { args.forEach((v, i) => { args[i] = toRaw(v); }); return l.length; }, asIs);
    changes("unshift", (l, args) => { args.forEach((v, i) => { args[i] = toRaw(v); }); return args.length ? 0 : l.length; }, asIs);
    changes("pop", (l) => Math.max(l.length - 1, 0), item);
    changes("shift", () => 0, item);
    changes("reverse", () => 0, list);
    changes("splice", (l, args) => {
        for (let i = 2; i < args.length; i++) args[i] = toRaw(args[i]);
        const at = Math.trunc(+args[0]) || 0;
        const start = at < 0 ? Math.max(l.length + at, 0) : Math.min(at, l.length);
        /* Nothing goes nor comes : nothing changed */
        return args.length == 0 || (args.length == 2 && !(args[1] > 0)) ? l.length : start;
    }, (removed) => removed.map(reactive));
    changes("sort", (l, args) => {
        const by = args[0];
        if (by) args[0] = (a, b) => by(reactive(a), reactive(b));
        return 0;
    }, list);
}

/* What reading |value| from a reactive object gives */
const wrap = (value) => value && typeof value == "object" && !isRef(value) ? reactive(value) : value;

const REFS = Symbol("refs");

/*
    The class of the reactive objects that have |keys|, and no other : accessors over a ref for each key, which the
    engine compiles as it does the ones of any class, where reactive() calls a trap for each key it reads. It's what
    the props of a component are. new Record(refs) takes the refs, by their keys (wrap() gives what they hold).
*/
function recordClass(keys) {
    const descriptors = {};

    for (const key of keys) {
        const name = JSON.stringify(key);

        descriptors[key] = Object.assign({ enumerable: true, configurable: true }, new Function("REFS", "wrap", `return {
            get: function() { return this[REFS][${name}].value; },
            set: function(value) { this[REFS][${name}].value = wrap(value); }
        };`)(REFS, wrap));
    }

    return class Record {
        constructor(refs) {
            Object.defineProperty(this, REFS, { value: refs });
            Object.defineProperties(this, descriptors);
        }

        get [IS_REACTIVE]() { return true; }

        get [RAW]() {
            const raw = {};
            for (const key of Object.keys(this)) raw[key] = toRaw(this[REFS][key].peek());
            return raw;
        }
    };
}

/* An effect that reads a whole list, or all of an object, follows it with one source */
function trackAll(object) {
    if (s_Active && object && object[HANDLER]) {
        object[HANDLER].trackAll();
    }
}

function reactive(target) {
    if (!target || typeof target != "object") {
        return target;
    }

    let proxy = s_Proxies.get(target);
    if (proxy) {
        return proxy;
    }

    if (target[IS_REACTIVE] || Object.isFrozen(target) || isNative(target)) {
        return target;
    }

    proxy = new Proxy(target, new Reactive(target));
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
                /* An effect, a block, a prop, or a function */
                if (typeof stop == "function") stop(); else stop.stop();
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
    _follow: follow, _followAlone: followAlone, _Block: Block, _Alias: Alias, _prop: prop, _trackAll: trackAll, _wrap: wrap, _recordClass: recordClass, _Ref: Ref,
    _IS_REACTIVE: IS_REACTIVE, _FOLLOW: FOLLOW, _isFollowing: () => s_Active !== null,
    /* fn is called when the scope that runs now is stopped (nothing without one) */
    onScopeDispose: scoped,
    signal:      ref,
    IS_SIGNAL,
    /* How many computeds and effects read this ref, for the tools */
    _subscribers(source) {
        const subs = new Set();
        for (let link = source._firstSub; link; link = link.nextSub) subs.add(link.sub);
        return subs.size;
    }
};
