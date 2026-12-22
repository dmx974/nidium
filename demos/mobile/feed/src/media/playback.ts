/*
    A video that plays: its canvas, its relay, its sound. One lives at a time; it's made for an item and
    closed when another takes its place.
*/

import { pause } from "../net/pieces.ts";
import { Relay } from "../net/relay.ts";
import type { VideoFile } from "../sources/types.ts";
import { listenTo } from "./sound.ts";

export type PlaybackState = "opening" | "playing" | "paused" | "failed";

const OPENING_TIME = 15000;
/* Milliseconds the sockets of a relay take to be closed: a few turns of the loop, and more on a slow machine */
const LETTING_GO = 100;
/* What leaves the application waits this long for the last player */
export const LAST_WORDS = 250;

/*
    One player after the other. Closing one waits for its thread, and for the one of any player that is
    being opened, while these threads wait for their relays, which answer from here: they would all wait
    for good. So a player is closed once its relay is gone, and the next one is opened after that.
*/
let turn: Promise<void> = Promise.resolve();

export class Playback {
    readonly canvas = new Canvas(10, 10);
    onState: (state: PlaybackState) => void = () => {};
    /* The first picture is there: the canvas can be shown */
    onPicture: () => void = () => {};

    private readonly player: Video;
    private readonly relay: Relay;
    private readonly timeout: number;
    private state: PlaybackState = "opening";
    private wantsPause = false;
    private shown = false;
    private closed = false;
    /* The player was given its address */
    private asked = false;

    constructor(video: VideoFile) {
        this.canvas.position = "relative";
        this.canvas.pointerEvents = false;
        this.canvas.visible = false;
        this.canvas.setSurfaceSize(2, 2);
        /* The player draws in the 2D context the canvas has already */
        this.canvas.getContext("2d");
        this.player = new Video(this.canvas);
        this.relay = new Relay(video, () => this.position, () => this.fail());

        this.player.on("ready", () => this.ready());
        this.player.on("frame", () => this.frame());
        this.player.on("error", () => this.fail());
        this.player.on("end", () => this.again());
        this.timeout = setTimeout(() => this.fail(), OPENING_TIME);
        void turn.then(() => {
            if (this.closed) return;
            this.asked = true;
            this.player.open(this.relay.address);
        });
    }

    get duration(): number {
        return this.shown || this.state != "opening" ? this.player.duration || 0 : 0;
    }

    get position(): number {
        return this.state == "opening" ? 0 : this.player.position || 0;
    }

    /* Pictures shown and dropped, for the self test */
    get pictures(): { shown: number; dropped: number } {
        return { shown: this.player.shownFrames, dropped: this.player.droppedFrames };
    }

    pause(on: boolean): void {
        this.wantsPause = on;
        if (this.state == "opening" || this.state == "failed") return;
        if (on) this.player.pause();
        else this.player.play();
        this.set(on ? "paused" : "playing");
    }

    seek(seconds: number): void {
        if (this.state != "opening" && this.state != "failed") this.player.position = seconds;
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.timeout);
        this.canvas.removeFromParent();
        if (this.state == "playing") this.player.pause();
        this.relay.close();
        turn = turn.then(() => this.asked ? pause(LETTING_GO) : undefined).then(() => this.player.close());
    }

    private set(state: PlaybackState): void {
        this.state = state;
        this.onState(state);
    }

    private ready(): void {
        if (this.closed) return;
        const { width, height } = this.player;
        this.canvas.setSurfaceSize(width, height);
        this.player.setSize(width, height);
        listenTo(this.player);
        this.set("playing");
        this.player.play();
        if (this.wantsPause) this.pause(true);
    }

    private frame(): void {
        if (this.shown || this.closed) return;
        this.shown = true;
        clearTimeout(this.timeout);
        this.canvas.visible = true;
        this.onPicture();
    }

    /* A short video goes on until something else is looked at */
    private again(): void {
        if (this.closed) return;
        this.player.position = 0;
        this.player.play();
    }

    private fail(): void {
        if (this.closed || this.state == "failed") return;
        clearTimeout(this.timeout);
        this.set("failed");
    }
}
