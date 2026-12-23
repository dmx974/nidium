/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Stores : state shared by the components and the scripts of an application, as Pinia does.

        const { defineStore } = require("Store");

        const useCart = defineStore("cart", {
            state: () => ({ items: [], coupon: "" }),
            getters: {
                count: (state) => state.items.length,
                total() { return this.items.reduce((t, i) => t + i.price, 0); }
            },
            actions: {
                add(item) { this.items.push(item); }
            },
            persist: "cart"              // saved in a DB, read back at the next start
        });

        const cart = useCart();          // the same store everywhere (one per id)
        cart.add({ name: "Tea", price: 3 });
        cart.count;                      // reactive : {{ cart.count }} in a template follows it

    Or a setup function (its refs are the state, its computed the getters, its functions the actions) :
        const useCounter = defineStore("counter", () => {
            const n = ref(0);
            const double = computed(() => n.value * 2);
            function inc() { n.value++; }
            return { n, double, inc };
        });

    A store :
        store.x, store.x = v             the state (declare every key in state()), the getters, the actions
        store.$id, store.$state          the reactive state (setting it patches it)
        store.$patch({ ... }) / $patch((state) => { ... })   several changes, one mutation
        store.$reset()                   the initial state again (options stores)
        store.$subscribe((mutation, state) => {}, { detached, immediate })   after the changes
            mutation : { storeId, type : "direct" | "patch object" | "patch function" | "reset",
                         payload (of $patch), action (when an action made it), changes : [{ key, old, value }] }
            Called once for the changes made in the same tick. In the setup of a component it stops with
            the component, unless |detached|. Returns the function that stops it.
        store.$onAction(({ name, store, args, after, onError }) => {})   around each action
        store.$dispose()                 stops it (the next useStore() creates it again)

    persist : "key" (true : the id), or { key, paths : ["items"] } to save only some keys. The state is
    saved in Store.db (by default new DB("private://stores")) when it changes, and read back when the
    store is created. Store.useDB(db) gives another one.

    Store.get(id) (also the global $store(id)) : the store of that id, from a script that doesn't import its file
    (a plain <script>, the console, a test). Undefined while no defineStore() ran for it.

    Devtools : Store.all() (a Map, id -> store), Store.snapshot() (id -> a copy of the state), and
    Store.onEvent((event) => {}) : every mutation and action of every store, as
    { kind : "mutation" | "action", storeId, time, ... }. Returns the function that stops it.

    storeToRefs(store) : refs of the state and of the getters (destructuring keeps them reactive).
*/

const R = require("Reactive");
const { table, Table } = require("Table");

const Store = module.exports = {};

/* Rows by the thousand, in native memory : see Table.js */
Store.table = table;

const s_Stores = new Map();         /* id -> store */
const s_Defined = new Map();        /* id -> useStore */
const s_Listeners = new Set();      /* Store.onEvent() */
const s_Watches = new Set();        /* Of each store : starts what tells its mutations, or stops it (updateWatch()) */
let s_DB = null;

/* {{{ Helpers */

function isPlainObject(v) {
    return v !== null && typeof v == "object" && !Array.isArray(v) && Object.getPrototypeOf(R.toRaw(v)) === Object.prototype;
}

/* A plain copy (JSON) of a value of the state */
function copy(v) {
    if (v === undefined) {
        return undefined;
    }
    try {
        return JSON.parse(JSON.stringify(R.toRaw(v)));
    } catch (e) {
        return v;
    }
}

/* |patch| merged into the reactive |target| : objects key by key, the rest replaced */
function merge(target, patch) {
    for (const key of Object.keys(patch)) {
        const v = patch[key];
        if (isPlainObject(v) && isPlainObject(target[key])) {
            merge(target[key], v);
        } else {
            target[key] = v;
        }
    }
}

function emitEvent(event) {
    event.time = Date.now();
    for (const fn of Array.from(s_Listeners)) {
        try {
            fn(event);
        } catch (e) {
            console.error(`Store : a listener of Store.onEvent() : ${e}`);
        }
    }
}

/* Calls |stop| when the effect scope that is running (the setup of a component) stops */
function onScopeStop(stop) {
    R.watchEffect((onCleanup) => onCleanup(stop));
}

function isComputed(v) {
    return R.isRef(v) && v.constructor && v.constructor.name == "Computed";
}

/* }}} */
/* {{{ Persistence */

Store.useDB = function(db) {
    s_DB = db;
};

function db() {
    if (!s_DB) {
        try {
            const DB = require("DB");
            s_DB = new DB("private://stores");
        } catch (e) {
            console.error(`Store : no database for the persisted stores (${e})`);
            s_DB = null;
        }
    }
    return s_DB;
}

function persistOptions(id, persist) {
    if (!persist) {
        return null;
    }
    if (persist === true) {
        return { key: id, paths: null };
    }
    if (typeof persist == "string") {
        return { key: persist, paths: null };
    }
    return { key: persist.key || id, paths: persist.paths || null };
}

/* }}} */
/* {{{ defineStore */

/*
    defineStore(id, options) or defineStore(id, setup) or defineStore({ id, ... }) : the function
    that gives the store (created the first time it's called).
*/
function defineStore(id, options) {
    if (id && typeof id == "object") {
        options = id;
        id = options.id;
    }
    if (!id || typeof id != "string") {
        throw new Error("defineStore(id, options) : the id is a string");
    }
    const useStore = function() {
        let store = s_Stores.get(id);
        if (!store) {
            store = createStore(id, options);
        }
        return store;
    };
    useStore.$id = id;
    s_Defined.set(id, useStore);
    return useStore;
}
Store.defineStore = defineStore;

function createStore(id, options) {
    const setupStore = typeof options == "function";
    if (setupStore) {
        options = { setup: options };
    }
    const persist = persistOptions(id, options.persist);
    let unsaved = false;

    /* The store lives outside the scope of the component that created it first */
    const scope = R.effectScope();

    const store = {};
    const stateRefs = {};           /* key -> ref (setup stores) */
    let state = null;               /* the reactive state (options stores) */
    const keys = [];
    const subscribers = new Set();
    const actionListeners = new Set();
    let pending = null;             /* What the next mutation is : { type, payload, action } */
    let currentAction = null;
    let last = null;                /* The last snapshot, for the changes of a mutation */
    let unwatch = null;             /* Stops the watch of the state, null while nobody is told of the mutations */
    let disposed = false;

    const read = (key) => setupStore ? stateRefs[key].value : state[key];
    const write = (key, v) => {
        if (setupStore) stateRefs[key].value = v;
        else state[key] = v;
    };
    const snapshot = () => {
        const o = {};
        for (const k of keys) o[k] = copy(read(k));
        return o;
    };

    function defineStateKey(key) {
        keys.push(key);
        /* A change from outside an action is a "direct" mutation (of the action that runs, if any) */
        Object.defineProperty(store, key, {
            enumerable: true,
            get: () => read(key),
            set: (v) => { markDirect(); write(key, v); }
        });
    }

    function wrapAction(name, fn) {
        return function(...args) {
            const afters = [], errors = [];
            const context = {
                name, store, args,
                after: (cb) => afters.push(cb),
                onError: (cb) => errors.push(cb)
            };
            for (const listener of Array.from(actionListeners)) {
                try {
                    listener(context);
                } catch (e) {
                    console.error(`Store "${id}" : $onAction() : ${e}`);
                }
            }
            if (s_Listeners.size) {
                emitEvent({ kind: "action", storeId: id, name, args: copy(args) });
            }
            const done = (value) => { for (const cb of afters) cb(value); return value; };
            const failed = (e) => { for (const cb of errors) cb(e); throw e; };
            /* What the action changes is a mutation of the action (its refs, in a setup store, don't
               go through the store); forgotten once the effects ran, if it changed nothing */
            if (unwatch && !pending) {
                const mine = pending = { type: "direct", action: name };
                setTimeout(() => { if (pending === mine) pending = null; }, 0);
            }
            const previous = currentAction;
            currentAction = name;
            let ret;
            try {
                ret = fn.apply(store, args);
            } catch (e) {
                failed(e);
            } finally {
                currentAction = previous;
            }
            if (ret && typeof ret.then == "function") {
                return ret.then(done, (e) => {
                    for (const cb of errors) cb(e);
                    return Promise.reject(e);
                });
            }
            return done(ret);
        };
    }

    scope.run(() => {
        if (setupStore) {
            const ret = options.setup() || {};
            for (const key of Object.keys(ret)) {
                const v = ret[key];
                if (isComputed(v)) {
                    Object.defineProperty(store, key, {
                        enumerable: true,
                        get: () => v.value,
                        set: (x) => { v.value = x; }
                    });
                } else if (R.isRef(v)) {
                    stateRefs[key] = v;
                    defineStateKey(key);
                } else if (typeof v == "function") {
                    store[key] = wrapAction(key, v);
                } else if (R.isReactive(v)) {
                    stateRefs[key] = R.ref(v);
                    defineStateKey(key);
                } else {
                    store[key] = v;
                }
            }
        } else {
            state = R.reactive(options.state ? options.state() : {});
            for (const key of Object.keys(R.toRaw(state))) {
                defineStateKey(key);
            }
            const getters = options.getters || {};
            for (const key of Object.keys(getters)) {
                const c = R.computed(() => getters[key].call(store, state, store));
                Object.defineProperty(store, key, { enumerable: true, get: () => c.value });
            }
            const actions = options.actions || {};
            for (const key of Object.keys(actions)) {
                store[key] = wrapAction(key, actions[key]);
            }
        }

        /* Read back what was saved */
        if (persist && db()) {
            let saved = null;
            try {
                saved = db().get(persist.key);
            } catch (e) {
                saved = null;
            }
            if (saved && typeof saved == "object") {
                for (const k of keys) {
                    if (k in saved && (!persist.paths || persist.paths.indexOf(k) >= 0)) {
                        const now = R.untrack(() => read(k));
                        if (now instanceof Table) now.load(saved[k]); else write(k, saved[k]);
                    }
                }
            }
        }
    });

    /*
        One watch of the whole state : the subscribers, the devtools, the persistence. It reads and copies all of the
        state at each change, so it only runs while one of them is there.
    */
    function updateWatch() {
        const wanted = !disposed && (subscribers.size > 0 || s_Listeners.size > 0 || !!(persist && db()));

        if (wanted == !!unwatch) {
            return;
        }
        pending = null;
        if (!wanted) {
            unwatch();
            unwatch = last = null;
            return;
        }
        last = R.untrack(snapshot);
        R.effectScope().run(() => { unwatch = R.watch(() => keys.map(k => read(k)), told, { deep: true }); });
    }

    /* The state changed */
    function told() {
        const now = snapshot();
        const changes = [];
        for (const k of keys) {
            const a = JSON.stringify(last[k]), b = JSON.stringify(now[k]);
            if (a !== b) changes.push({ key: k, old: last[k], value: now[k] });
        }
        last = now;
        const p = pending || {};
        pending = null;
        if (!changes.length) {
            return;
        }
        const mutation = { storeId: id, type: p.type || "direct", changes };
        if (p.payload !== undefined) mutation.payload = p.payload;
        if (p.action) mutation.action = p.action;

        if (persist && db()) {
            const saved = {};
            for (const k of keys) {
                if (!persist.paths || persist.paths.indexOf(k) >= 0) saved[k] = now[k];
            }
            try {
                db().set(persist.key, saved);
            } catch (e) {
                /* Once : another process of the application can have the database for as long as it runs */
                if (!unsaved) {
                    console.error(`Store "${id}" : can't save it : ${e}`);
                }
                unsaved = true;
            }
        }
        for (const fn of Array.from(subscribers)) {
            try {
                fn(mutation, store.$state);
            } catch (e) {
                console.error(`Store "${id}" : $subscribe() : ${e}`);
            }
        }
        if (s_Listeners.size) {
            emitEvent(Object.assign({ kind: "mutation" }, mutation));
        }
    }

    /* A change made by an action is a mutation of that action */
    const mark = (type, patch) => {
        if (unwatch && !pending) {
            pending = { type, payload: patch && copy(patch), action: currentAction || undefined };
        }
    };
    const markDirect = () => {
        if (unwatch && !pending && currentAction) pending = { type: "direct", action: currentAction };
    };

    Object.defineProperties(store, {
        $id: { value: id },
        $state: {
            get: () => {
                if (!setupStore) return state;
                const o = {};
                for (const k of keys) Object.defineProperty(o, k, { enumerable: true, get: () => read(k), set: (v) => write(k, v) });
                return o;
            },
            set: (v) => store.$patch(v)
        },
        $patch: {
            value: (patch) => {
                if (typeof patch == "function") {
                    mark("patch function");
                    R.batch(() => patch(store.$state));
                } else if (patch && typeof patch == "object") {
                    mark("patch object", patch);
                    R.batch(() => {
                        for (const k of Object.keys(patch)) {
                            if (keys.indexOf(k) < 0) continue;
                            const cur = read(k);
                            if (isPlainObject(patch[k]) && isPlainObject(cur)) merge(cur, patch[k]);
                            else write(k, patch[k]);
                        }
                    });
                }
            }
        },
        $reset: {
            value: () => {
                if (setupStore) {
                    throw new Error(`Store "${id}" : $reset() needs a store with state() (or write your own reset action)`);
                }
                const initial = options.state ? options.state() : {};
                mark("reset");
                R.batch(() => {
                    for (const k of keys) write(k, initial[k]);
                });
            }
        },
        $subscribe: {
            value: (fn, opts = {}) => {
                subscribers.add(fn);
                updateWatch();
                const stop = () => {
                    subscribers.delete(fn);
                    updateWatch();
                };
                if (!opts.detached) {
                    onScopeStop(stop);
                }
                if (opts.immediate) {
                    fn({ storeId: id, type: "direct", changes: [] }, store.$state);
                }
                return stop;
            }
        },
        $onAction: {
            value: (fn, detached = false) => {
                actionListeners.add(fn);
                const stop = () => actionListeners.delete(fn);
                if (!detached) {
                    onScopeStop(stop);
                }
                return stop;
            }
        },
        $dispose: {
            value: () => {
                if (disposed) return;
                disposed = true;
                updateWatch();
                s_Watches.delete(updateWatch);
                scope.stop();
                subscribers.clear();
                actionListeners.clear();
                if (s_Stores.get(id) === store) s_Stores.delete(id);
            }
        }
    });

    s_Watches.add(updateWatch);
    updateWatch();
    s_Stores.set(id, store);
    return store;
}

/* }}} */
/* {{{ The rest */

/* Refs of the state and of the getters of |store| : const { count, total } = storeToRefs(cart) */
function storeToRefs(store) {
    const refs = {};
    for (const key of Object.keys(store)) {
        const d = Object.getOwnPropertyDescriptor(store, key);
        if (d && d.get) {
            refs[key] = R.computed({ get: () => store[key], set: (v) => { store[key] = v; } });
        }
    }
    return refs;
}
Store.storeToRefs = storeToRefs;

Store.all = () => new Map(s_Stores);

/* The store |id| (created if it is defined and wasn't used yet), for the scripts that don't import its file */
Store.get = function(id) {
    const useStore = s_Defined.get(id);
    return useStore ? useStore() : undefined;
};
globalThis.$store = Store.get;

Store.snapshot = function() {
    const out = {};
    for (const [id, store] of s_Stores) {
        out[id] = copy(store.$state);
    }
    return out;
};

Store.onEvent = function(fn) {
    s_Listeners.add(fn);
    s_Watches.forEach((update) => update());
    return () => {
        s_Listeners.delete(fn);
        s_Watches.forEach((update) => update());
    };
};

/* Disposes every store (the tests) */
Store.reset = function() {
    for (const store of Array.from(s_Stores.values())) {
        store.$dispose();
    }
};

/* }}} */
