/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The wall on nidium: each tile is a canvas the player of nidium draws in */

import { CLIP, CLIPS, fileOf } from "../shared/clip.js";
import { TITLE, show } from "../shared/show.js";
import { TILE } from "../shared/wall.js";

const Elements = require("Elements");
const stage = document.getElementById("stage");
const stats = document.getElementById("stats");

class Player {
    onSeek = () => {};
    time = 0;

    constructor(clip) {
        this.tile = Elements.Create("span", { class: "tile" });
        const picture = Elements.Create("canvas", { class: "picture" });
        picture.setSurfaceSize(CLIP.width, CLIP.height);
        /* What the player draws in */
        picture.getContext("2d");
        this.tile.add(picture);
        stage.add(this.tile);

        this.video = new Video(picture);
        this.video.on("frame", ({ time }) => { this.time = time; });
        this.video.on("seek", () => this.onSeek());
        this.ready = new Promise((ready, failed) => {
            this.video.on("ready", ready);
            this.video.on("error", () => failed(new Error(`clip ${clip} can't be played`)));
        });
        this.video.open(`../${fileOf(clip)}`);
    }

    get shown() { return this.video.shownFrames; }

    play() { this.video.play(); }
    pause() { this.video.pause(); }
    seek(seconds) { this.video.position = seconds; }

    place({ x, y, scale }) {
        this.tile.translateX = x;
        this.tile.translateY = y;
        this.tile.scale = scale;
    }
}

document.getElementById("title").textContent = TITLE;

const missing = !require("AssetNotice").check({
    name: "the wall", files: [`../${fileOf(0)}`, `../${fileOf(CLIPS - 1)}`], required: true, detail: "The clips are made by the installer of the benchmarks."
});

if (!missing) {
    const players = Array.from({ length: CLIPS }, (_, clip) => new Player(clip));
    await Promise.all(players.map(({ ready }) => ready));
    show(players, { say(text) { stats.textContent = text; } });
}
