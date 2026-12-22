/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The benchmarks: where each one is, what its applications are given, and its versions */

/* The same application written five times, then the same code on the other engine: what is the framework, what is the engine */
const STACKS = [
    { id: "nml", name: "NML + NSS", engine: "nidium", page: "nml/index.nml" },
    { id: "reactive", name: "Reactive nidium (.nts, store)", engine: "nidium", page: "reactive/index.nml" },
    { id: "react", name: "React, DOM + CSS of nidium", engine: "nidium", page: "react/dist/index.nml" },
    { id: "vue", name: "Vue, DOM + CSS of nidium", engine: "nidium", page: "vue/dist/index.nml" },
    { id: "html-chrome", name: "HTML + CSS, Chrome", engine: "chrome", page: "html/index.html" },
    { id: "html", name: "HTML + CSS, DOM of nidium", engine: "nidium", page: "html/index.nml", control: true },
    { id: "react-chrome", name: "React, Chrome", engine: "chrome", page: "react/dist/index.html", control: true },
    { id: "vue-chrome", name: "Vue, Chrome", engine: "chrome", page: "vue/dist/index.html", control: true }
];

const SHOP = [
    { id: "nidium", name: "nidium", engine: "nidium", page: "nidium/index.nml" },
    { id: "html-chrome", name: "HTML + CSS, Chrome", engine: "chrome", page: "html/index.html" }
];

const AUDIO = [
    { id: "nidium", name: "nidium", engine: "nidium", page: "nidium/index.nml" },
    { id: "html-chrome", name: "Web Audio, Chrome", engine: "chrome", page: "html/index.html" }
];

const VIDEO_WALL = [
    { id: "nidium", name: "nidium", engine: "nidium", page: "nidium/index.nml" },
    { id: "html-chrome", name: "HTML, Chrome", engine: "chrome", page: "html/index.html" }
];

const STUDIO = [
    { id: "nidium", name: "nidium", engine: "nidium", page: "nidium/index.nml" },
    { id: "html-chrome", name: "HTML + CSS, Web Audio, WebGPU, Chrome", engine: "chrome", page: "html/index.html" }
];

/* What a table has more: [title, what it shows of a run (a number), how it's written] */
const SOUND = [
    ["Sound, part of the time it lasts", (run) => run.audio.load * 100, (value) => `${value.toFixed(0)} %`],
    ["Sound made in time", (run) => run.audio.kept * 100, (value) => `${Math.min(value, 100).toFixed(0)} %`],
    ["Gaps", (run) => run.audio.gaps, (value) => value.toFixed(0)]
];

const PICTURES = [
    ["Pictures shown", (run) => run.video.kept * 100, (value) => `${Math.min(value, 100).toFixed(0)} %`],
    ["Between the first video and the last", (run) => run.video.spread, (value) => `${value.toFixed(1)} ms`],
    ["Until all of them play again", (run) => run.video.start, (value) => `${value.toFixed(0)} ms`],
    ["Seeks per second, each video", (run) => run.video.seeks, (value) => value.toFixed(1)],
    ["Time of a seek", (run) => run.video.wait, (value) => `${value.toFixed(0)} ms`]
];

export const BENCHES = [
    { id: "moving-elements", title: "10 000 moving elements", directory: "moving-elements", width: 1280, height: 836, given: {}, versions: STACKS },
    { id: "control-wall", title: "A wall of controls under a moving lamp", directory: "console", width: 1920, height: 1080, given: {}, versions: STACKS },
    { id: "sliding-panels", title: "Glass panels sliding over the wall", directory: "console", width: 1920, height: 1080, given: { panels: 10 }, versions: STACKS },
    { id: "audio", title: "256 tracks of sound, with their effects and their spectra", directory: "audio", width: 1920, height: 1080, given: {}, columns: SOUND, versions: AUDIO },
    { id: "studio", title: "The studio: all of it at once", directory: "studio", width: 1920, height: 1080, given: {}, columns: SOUND, versions: STUDIO },
    { id: "video-wall", title: "30 videos that play, move and seek together", directory: "video-wall", width: 1920, height: 1080, given: { measure: 9000, warmup: 0 }, columns: PICTURES, versions: VIDEO_WALL },
    /* The journey lasts 5.5 seconds: a whole one is measured */
    { id: "shop", title: "A shop of two million products", directory: "shop", width: 1920, height: 1080, given: { measure: 5500, warmup: 500 }, pictures: true, versions: SHOP }
];
