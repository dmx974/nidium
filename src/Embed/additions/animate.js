/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    Animate() : what a function sets is animated, instead of set at once.

        Animate(300, Animate.ease.outCubic, () => { canvas.left += 200; });

    The function runs once, now. The setters of the canvases know that it runs (Graphics::AnimatedSetter) : the time,
    the easings and the canvases are native, and no JS runs at each frame for them. The objects of the application
    have no setters of ours : they are given after the function, which gets proxies of them, and are changed here.
    The styles of the elements of the framework know that it runs too : the ones a canvas has are native, the others
    (a color, a radius) are changed here (|styles|, that lib/ElementsStyles.js calls).
*/

const Native = globalThis.__Animation;

delete globalThis.__Animation;

/* {{{ Easings */
/* The order of Graphics::Easing */
const curves = ["Quad", "Cubic", "Quart", "Quint", "Sine", "Expo", "Circ", "Elastic", "Back", "Bounce"];
const BEZIER = curves.length + 1, STEPS = BEZIER + 1, SPRING = STEPS + 1;
/* The values a function of the application is read at */
const SAMPLES = 256;

/* Of each easing made here (a function, from 0 to 1), what the native side takes */
const natives = new WeakMap();

function easing(kind, mode = 0, a = 0, b = 0, c = 0, d = 0) {
    const values = new Float64Array([kind, mode, a, b, c, d]);
    const ease = (time) => Native.ease(values, time);

    natives.set(ease, values);

    return Object.freeze(ease);
}

function number(value, name, least = -Infinity) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < least) {
        throw new TypeError(`Animate: ${name} is ${String(value)}, a number${least > -Infinity ? ` of ${least} or more` : ""} is expected`);
    }

    return value;
}

function bezier(x1, y1, x2, y2) {
    for (const x of [x1, x2]) {
        if (number(x, "the x of a point", 0) > 1) {
            throw new TypeError("Animate.bezier(): the x of a point is from 0 to 1");
        }
    }

    return easing(BEZIER, 0, x1, number(y1, "the y of a point"), x2, number(y2, "the y of a point"));
}

function steps(count, atStart = false) {
    return easing(STEPS, 0, Math.floor(number(count, "the number of steps", 1)), atStart ? 1 : 0);
}

function spring({ stiffness = 170, damping = 26 } = {}) {
    if (number(stiffness, "stiffness", 0) === 0) {
        throw new TypeError("Animate.spring(): stiffness is more than 0");
    }

    return easing(SPRING, 0, stiffness, number(damping, "damping", 0));
}

/* What the native side takes for |ease|. A function of the application is read once, not at each frame */
function native(ease) {
    let values = natives.get(ease);

    if (values === undefined) {
        values = new Float32Array(SAMPLES + 1);

        for (let i = 0; i <= SAMPLES; i++) {
            values[i] = number(ease(i / SAMPLES), "what an easing returns");
        }

        natives.set(ease, values);
    }

    return values;
}

function isSpring(values) {
    return values.length === 6 && values[0] === SPRING;
}

const ease = { linear: easing(0), in: bezier(0.42, 0, 1, 1), out: bezier(0, 0, 0.58, 1), inOut: bezier(0.42, 0, 0.58, 1) };

curves.forEach((name, index) => {
    ["in", "out", "inOut"].forEach((mode, value) => {
        ease[mode + name] = easing(index + 1, value);
    });
});

Object.freeze(ease);
/* }}} */

/* {{{ The objects of the application */
/* The tracks of each object, by property : the last animation of a property is the one that has it */
const tracksOf = new WeakMap();

/* The number of a value, and what is written after it ("px", "%") : null for what has nothing in between */
function measure(value) {
    if (typeof value === "number") {
        return Number.isFinite(value) ? { number: value, unit: "" } : null;
    }

    const parts = typeof value === "string" ? /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]*)\s*$/i.exec(value) : null;

    return parts === null ? null : { number: parseFloat(parts[1]), unit: parts[2] };
}

/* The red, green, blue (0 to 255) and alpha of "#rgb", "#rrggbb" (with an alpha or not), "rgb()" and "rgba()", null for the rest */
function colorOf(value) {
    if (typeof value !== "string") {
        return null;
    }

    const hex = /^\s*#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\s*$/i.exec(value)?.[1];

    if (hex !== undefined) {
        const digits = hex.length < 6 ? [...hex].map((digit) => digit + digit) : hex.match(/../g);
        const [red, green, blue, alpha = 255] = digits.map((pair) => parseInt(pair, 16));

        return [red, green, blue, alpha / 255];
    }

    const parts = /^\s*rgba?\(([^()]*)\)\s*$/i.exec(value)?.[1].trim().split(/\s*[,/]\s*|\s+/);

    if (parts === undefined || parts.length < 3 || parts.length > 4
        || !parts.every((part, i) => /^[-+]?(\d+\.?\d*|\.\d+)$/.test(part) || (i === 3 && /^(\d+\.?\d*|\.\d+)%$/.test(part)))) {
        return null;
    }

    const [red, green, blue] = parts.map((part) => Math.min(Math.max(parseFloat(part), 0), 255));
    const alpha = parts.length < 4 ? 1 : parseFloat(parts[3]) / (parts[3].endsWith("%") ? 100 : 1);

    return [red, green, blue, Math.min(Math.max(alpha, 0), 1)];
}

/* Between two colors, as CSS does : what is transparent has no color of its own */
function between(from, to, at) {
    const mix = (a, b) => a + (b - a) * at;
    const alpha = Math.min(Math.max(mix(from[3], to[3]), 0), 1);
    const [red, green, blue] = [0, 1, 2].map((i) => alpha === 0 ? 0
        : Math.round(Math.min(Math.max(mix(from[i] * from[3], to[i] * to[3]) / alpha, 0), 255)));

    return `rgba(${red}, ${green}, ${blue}, ${+alpha.toFixed(3)})`;
}

class Track {
    constructor(target, key, from, to, unit) {
        this.target = target;
        this.key = key;
        this.from = from;
        this.to = to;
        this.unit = unit;
        /* Per second : when it started, and now */
        this.velocity = this.speed = 0;
        this.last = from;
    }

    write(value) {
        this.target[this.key] = this.unit === "" ? value : value + this.unit;
    }
}

function proxy(target, tracks) {
    if (target === null || (typeof target !== "object" && typeof target !== "function")) {
        throw new TypeError("Animate: only objects can be given after the function");
    }

    /* Its setters know what to do, and want the canvas itself */
    if (target instanceof Canvas || (styles.Style !== undefined && target instanceof styles.Style)) {
        return target;
    }

    /* What the block wrote in it, by property */
    const written = new Map();

    return new Proxy(target, {
        get(target, key) {
            const track = written.get(key);

            if (track instanceof ColorTrack) {
                return track.value;
            }

            /* A length is read as a number : "10px" += 5 */
            if (track !== undefined) {
                return track.to;
            }

            const value = Reflect.get(target, key);

            return typeof value === "string" ? measure(value)?.number ?? value : value;
        },

        set(target, key, value) {
            let track = written.get(key);
            if (colorOf(target[key]) !== null && colorOf(value) !== null) {
                if (track instanceof ColorTrack) {
                    track.aim(value);
                } else {
                    release(target, key);
                    track = new ColorTrack(target, key, target[key], value);
                    tracks.push(track);
                    written.set(key, track);
                }

                return true;
            }

            const from = measure(target[key]), to = measure(value);

            /* "10px" to 20 : the unit it has */
            if (from === null || to === null || (typeof value === "string" && to.unit !== from.unit)) {
                if (track !== undefined) {
                    tracks.splice(tracks.indexOf(track), 1);
                    written.delete(key);
                }

                release(target, key);

                return Reflect.set(target, key, value);
            }

            if (track !== undefined) {
                track.to = to.number;
                return true;
            }

            track = new Track(target, key, from.number, to.number, from.unit);
            track.velocity = release(target, key);
            tracks.push(track);
            written.set(key, track);

            return true;
        }
    });
}

/* Nothing animates this property any more. Returns the speed it had */
function release(target, key) {
    const tracks = tracksOf.get(target), track = tracks?.get(key);

    if (track === undefined) {
        return 0;
    }

    tracks.delete(key);
    track.target = null;

    if (isStyleTrack(track)) {
        styles.count--;
        styles.update();
    }

    return track.speed;
}

function own(track) {
    let tracks = tracksOf.get(track.target);

    if (tracks === undefined) {
        tracksOf.set(track.target, tracks = new Map());
    }

    tracks.set(track.key, track);

    if (isStyleTrack(track)) {
        styles.count++;
        styles.update();
    }
}
/* }}} */

/* From a color to another : its number goes from 0 to 1 */
class ColorTrack extends Track {
    constructor(target, key, from, value, start = colorOf(from)) {
        super(target, key, 0, 1, "");
        this.first = from;
        this.start = start;
        this.aim(value);
    }

    aim(value, end = colorOf(value)) {
        this.value = value;
        this.end = end;
    }

    at(at) {
        /* At its ends it's what the application wrote */
        return at === 1 ? this.value : at === 0 ? this.first : between(this.start, this.end, at);
    }

    write(at) {
        this.target[this.key] = this.at(at);
    }
}

/* {{{ The styles of the elements of the framework */
/* The styles that have something in between, and what an element that doesn't say has (undefined : nothing to start from) */
const COLORS = { backgroundColor: "transparent", borderColor: "transparent", shadowColor: "transparent", color: undefined };
const NUMBERS = {
    radius: 0, borderWidth: 0, shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, fontSize: undefined, lineHeight: undefined
};

/* Of a style, whose setter has to store what is written here as it is */
let writing = false;

function store(track, value) {
    const before = writing;

    writing = true;

    try {
        track.target[track.key] = value;
    } finally {
        writing = before;
    }
}

class ColorStyleTrack extends ColorTrack {
    write(at) {
        store(this, this.at(at));
    }
}

class NumberStyleTrack extends Track {
    constructor(target, key, first, from) {
        super(target, key, from, from, "");
        this.first = first;
    }

    aim(value, to) {
        this.value = value;
        this.to = to;
    }

    write(number) {
        /* An easing can go past its end : a radius under 0 is none */
        const least = this.key === "shadowOffsetX" || this.key === "shadowOffsetY" ? -Infinity : 0;

        store(this, number === this.to ? this.value : number === this.from ? this.first : Math.max(least, number));
    }
}

function lengthOf(value) {
    const length = measure(value);

    return length !== null && (length.unit === "" || length.unit === "px") ? length.number : null;
}

/*
    What the setters of the styles that aren't native tell (|active| : a block runs, or one of them is animated). Nothing
    but a test otherwise. The value is stored by the setter whatever happens here : it's what the block reads. What it
    was is put back once the block ran.
*/
export const styles = {
    active: false,
    /* The class of the style of an element (lib/ElementsStyles.js) */
    Style: undefined,
    /* The block that runs : its tracks, and the ones of the styles by element and by name */
    block: null,
    /* How many are animated */
    count: 0,

    update() {
        this.active = this.block !== null || this.count > 0;
    },

    changed(element, key, value) {
        if (writing) {
            return;
        }

        const style = element.style, block = this.block;
        const written = block === null ? undefined : block.written.get(element);
        const track = written === undefined ? undefined : written.get(key);
        /* One that isn't in the window yet has nothing to come from */
        const color = key in COLORS;
        const animated = block !== null && (color || key in NUMBERS) && element.getParent() !== null;
        const to = !animated || value === undefined || value === null ? null
            : color ? Native.color(String(value)) : lengthOf(value);

        if (track !== undefined) {
            if (to === null) {
                block.tracks.splice(block.tracks.indexOf(track), 1);
                written.delete(key);
            } else {
                track.aim(value, to);
            }

            return;
        }

        const first = style[key], velocity = release(style, key);

        if (to === null) {
            return;
        }

        const known = first === undefined || first === null ? (color ? COLORS : NUMBERS)[key] : first;
        const from = known === undefined ? null : color ? Native.color(String(known)) : lengthOf(known);

        if (from === null) {
            return;
        }

        const made = color ? new ColorStyleTrack(style, key, first, value, from) : new NumberStyleTrack(style, key, first, from);

        made.aim(value, to);
        made.velocity = color ? 0 : velocity;
        block.tracks.push(made);

        if (written === undefined) {
            block.written.set(element, new Map([[key, made]]));
        } else {
            written.set(key, made);
        }
    }
};

function isStyleTrack(track) {
    return track instanceof ColorStyleTrack || track instanceof NumberStyleTrack;
}
/* }}} */

/* {{{ Animation */
class Animation {
    #native;
    #tracks;
    #elapsed = 0;
    #finished = Promise.withResolvers();

    constructor(options, tracks, block) {
        const { duration, delay, loops, reverse, speed } = options;

        this.#tracks = tracks;
        this.#native = new Native(native(options.ease), () => this.#frame(), (finished) => this.#over(finished));

        if (block !== null) {
            const outer = styles.block;

            this.#native.beginBlock();
            styles.block = { tracks, written: new Map() };
            styles.update();

            try {
                block();
            } catch (e) {
                /* What it set before is set */
                tracks.forEach((track) => track.write(track.to));
                this.#tracks = [];
                this.#native.endBlock();
                this.#native.start(0, 0, 1, false, 1, false);
                this.#native.finish();
                throw e;
            } finally {
                styles.block = outer;
                styles.update();
            }

            this.#native.endBlock();
        }

        for (const track of tracks) {
            if (track.key !== null) {
                if (isStyleTrack(track)) {
                    track.write(track.from);
                }

                own(track);
            }
        }

        this.#native.start(duration, delay, loops, reverse, speed, tracks.length > 0);
    }

    /* False when others took all it had */
    #frame() {
        const elapsed = this.#native.elapsed, since = elapsed - this.#elapsed;
        const progress = this.#native.progress();
        let alive = false;

        for (const track of this.#tracks) {
            if (track.target === null) {
                continue;
            }

            const distance = track.to - track.from;
            const at = track.velocity === 0 || distance === 0 ? progress : this.#native.progress(track.velocity / distance);
            const value = at === 1 ? track.to : track.from + distance * at;

            if (since > 0) {
                track.speed = (value - track.last) / since * 1000;
            }

            track.last = value;
            track.write(value);
            alive = true;
        }

        this.#elapsed = elapsed;

        return alive;
    }

    #over(finished) {
        for (const track of this.#tracks) {
            if (track.target !== null && track.key !== null) {
                release(track.target, track.key);
            }
        }

        this.#tracks = [];
        this.#finished.resolve(finished);
    }

    /** A promise : true once it's at its end, false when it was stopped, or when others took all it had */
    get finished() {
        return this.#finished.promise;
    }

    get playing() {
        return this.#native.playing;
    }

    /** Milliseconds, of one way */
    get duration() {
        return this.#native.duration;
    }

    pause() {
        this.#native.pause();
    }

    resume() {
        this.#native.resume();
    }

    /** What it animates stays where it is */
    stop() {
        this.#native.stop();
    }

    /** What it animates goes to its end */
    finish() {
        this.#native.finish();
    }
}

function read(options) {
    const { ease: curve = ease.inOut, delay = 0, loop = 1, reverse = false, speed = 1 } = options;
    let { duration } = options;

    if (typeof curve !== "function") {
        throw new TypeError("Animate: ease is a function, one of Animate.ease or your own");
    }

    if (duration === undefined) {
        /* The one of a spring is its own */
        duration = isSpring(natives.get(curve) ?? []) ? -1 : 250;
    } else {
        number(duration, "duration", 0);
    }

    if (loop !== true && loop !== false && loop !== Infinity && !(Number.isInteger(loop) && loop > 0)) {
        throw new TypeError("Animate: loop is true, or how many times it's played");
    }

    if (number(speed, "speed", 0) === 0) {
        throw new TypeError("Animate: speed is more than 0");
    }

    return {
        duration, ease: curve, delay: number(delay, "delay", 0), reverse: Boolean(reverse), speed,
        loops: loop === true || loop === Infinity ? -1 : Number(loop) || 1
    };
}

/* Animate([duration or options], [ease], block, ...objects) */
function Animate(...args) {
    let options = {};

    if (typeof args[0] === "number") {
        options = { duration: args.shift() };
    } else if (typeof args[0] === "object" && args[0] !== null) {
        options = { ...args.shift() };
    }

    if (typeof args[0] === "function" && typeof args[1] === "function") {
        options.ease = args.shift();
    }

    const block = args.shift();

    if (typeof block !== "function") {
        throw new TypeError("Animate: a function that sets the values to go to is expected");
    }

    /* The same object given twice has one proxy */
    const tracks = [], made = new Map();
    const proxies = args.map((target) => made.get(target) ?? made.set(target, proxy(target, tracks)).get(target));

    return new Animation(read(options), tracks, () => {
        const result = block(...proxies);

        if (typeof result?.then === "function") {
            console.warn("Animate: what an async function sets after its first await isn't animated");
        }
    });
}

/* A value, given to a function at each frame */
function value(from, to, options, change) {
    if (typeof change !== "function") {
        throw new TypeError("Animate.value(): a function that takes the value is expected");
    }

    const track = new Track({}, null, number(from, "from"), number(to, "to"), "");

    track.write = change;

    return new Animation(read(typeof options === "number" ? { duration: options } : options ?? {}), [track], null);
}

Object.assign(Animate, { ease, bezier, steps, spring, value });

Object.defineProperty(globalThis, "Animate", { configurable: true, writable: true, enumerable: false, value: Animate });
/* }}} */
