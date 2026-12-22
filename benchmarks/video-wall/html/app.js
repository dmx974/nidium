/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The wall in a browser: video elements, moved by the compositor alone (a transform) */

import { CLIPS, fileOf } from "../shared/clip.js";
import { TITLE, show } from "../shared/show.js";

const stage = document.querySelector("main");
const stats = document.querySelector(".stats");

class Player {
    onSeek = () => {};
    time = 0;
    shown = 0;

    constructor(clip) {
        this.tile = document.createElement("div");
        this.tile.className = "tile";
        this.video = document.createElement("video");
        Object.assign(this.video, { muted: true, playsInline: true, preload: "auto", src: `../${fileOf(clip)}` });
        this.tile.append(this.video);
        stage.append(this.tile);

        const follow = () => this.video.requestVideoFrameCallback((_, { mediaTime, presentedFrames }) => {
            this.time = mediaTime;
            this.shown = presentedFrames;
            follow();
        });
        follow();
        this.video.addEventListener("seeked", () => this.onSeek());
        this.ready = new Promise((ready, failed) => {
            this.video.addEventListener("canplaythrough", ready, { once: true });
            this.video.addEventListener("error", () => failed(this.video.error), { once: true });
        });
    }

    play() { this.video.play(); }
    pause() { this.video.pause(); }
    seek(seconds) { this.video.currentTime = seconds; }

    place({ x, y, scale }) {
        this.tile.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    }
}

document.querySelector(".title").textContent = TITLE;

const players = Array.from({ length: CLIPS }, (_, clip) => new Player(clip));
await Promise.all(players.map(({ ready }) => ready));
show(players, { say(text) { stats.textContent = text; } });
