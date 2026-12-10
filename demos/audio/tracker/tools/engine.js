/* The replayer of the tracker in node: the same files the audio thread runs. */
"use strict";
const TrackerCore = require("../engine/core.js");
const parts = ["mod", "xm", "s3m"].map((n) => { try { return require("../engine/" + n + ".js"); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; return null; } });
exports.create = function(sampleRate) {
    const core = TrackerCore(sampleRate || 44100);
    for (const p of parts) if (p) p(core);
    return core;
};
