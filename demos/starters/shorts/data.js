/*
    Loop : the data of the feed, in one reactive store.

    store.clips      : the clips (generative scenes, see scene.js)
    store.following  : { handle: true } the creators followed
    store.tab        : "following" or "foryou"
    store.index      : the clip shown, in the list of the tab (feed())
    store.paused     : the clip is paused (a click on it)
*/

/* A seeded generator : the feed is the same at each start */
function loopRandom(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const LOOP_SCENES = ["plasma", "tunnel", "metaballs", "aurora", "cells", "kaleidoscope"];

const store = reactive((() => {
    const rnd = loopRandom(7);
    const pick = (list) => list[Math.floor(rnd() * list.length)];

    const authors = [
        ["Mira Okafor", "mira.makes"], ["Teo Lindqvist", "teolines"], ["Ada Ferreira", "ada.shader"],
        ["Kenji Watanabe", "kenji_loops"], ["Lou Bernard", "loubernard"], ["Sam Rivers", "samrivers"],
        ["Noor Haddad", "noor.glow"], ["Ivo Petrov", "ivo.dots"]
    ];
    /* Two captions per scene */
    const captions = {
        plasma: ["Rainy day plasma. Turn the sound up and watch it breathe #shader #generative",
                 "Four sines added together and a cosine palette. That's the whole trick, I promise. Every frame is computed live on the GPU, nothing here is a video file. #plasma #glsl"],
        tunnel: ["I asked for one more ring and the tunnel never ended",
                 "One over the distance, plus time. Infinite tunnel in three lines #shader"],
        metaballs: ["Metaballs are just distances being friendly to each other",
                    "Seven blobs, one threshold, zero physics. They still look alive #generative"],
        aurora: ["Northern lights from my desk. Made with five sines, one cosine palette and the wrong amount of coffee. The stars are a hash of the pixel grid, nothing more. #aurora #shader #loop",
                 "Aurora study number two, slower and greener"],
        cells: ["Cells dividing at the speed of a loop. Day 31 of making one loop a day",
                "Voronoi, but make it stained glass #cells"],
        kaleidoscope: ["Kaleidoscope study, six folds. Which color should I try next?",
                       "This one took four hours and I still don't know why it works"]
    };
    const music = [
        "Midnight Static - Neon Harbor", "original sound - {handle}", "Slow Orbit - The Quiet Satellites",
        "Glass Garden - Ivy & Wire", "Paper Moons - Lo Tide", "Hyperloop Lullaby - Kite Theory"
    ];
    const lines = [
        "how is this real time??", "the colors at 0:04", "tutorial please!", "this is so calming",
        "I could watch this for hours", "what palette is that?", "my GPU says hi", "obsessed with this one",
        "teach me your ways", "looping this forever", "the transition is perfect", "saved"
    ];
    const names = ["juno", "pixelpete", "marta.k", "deepblue", "olive_tree", "zed", "night.owl", "framebuffer"];

    const clips = [];
    for (let i = 0; i < 12; i++) {
        const [name, handle] = authors[i % authors.length];
        const comments = [];
        const nc = 4 + Math.floor(rnd() * 10);
        for (let c = 0; c < nc; c++) {
            comments.push({ name: pick(names), text: pick(lines), likes: Math.floor(rnd() * 300),
                            ago: `${1 + Math.floor(rnd() * 23)}h`, liked: false });
        }
        clips.push({
            id: i,
            name, handle,
            caption: captions[LOOP_SCENES[i % LOOP_SCENES.length]][Math.floor(i / LOOP_SCENES.length) % 2],
            music: pick(music).replace("{handle}", handle),
            scene: LOOP_SCENES[i % LOOP_SCENES.length],
            hue: rnd(),
            duration: 8 + Math.floor(rnd() * 8),
            likes: Math.floor(rnd() * 90000) + 1200,
            liked: false,
            shares: Math.floor(rnd() * 4000),
            comments
        });
    }

    return { clips, following: { "ada.shader": true, "noor.glow": true }, tab: "foryou", index: 0, paused: false };
})());

/* The clips of the current tab */
function loopFeed() {
    return store.tab == "following" ? store.clips.filter(c => store.following[c.handle]) : store.clips;
}

/* 1234 -> "1.2K" */
function loopCount(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
}
