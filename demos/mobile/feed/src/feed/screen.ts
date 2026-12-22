/*
    What moves on the screen: the pages under the finger, the pictures behind them, the video, the
    hearts. One loop, which runs while one of them moves and stops with them. What the interface shows
    goes to the store when it changes, never at each frame.
*/

import { Hearts } from "../gpu/hearts.ts";
import { framingOf } from "../gpu/framing.ts";
import type { PageShape } from "../gpu/framing.ts";
import { Stage } from "../gpu/stage.ts";
import { LAST_WORDS, Playback } from "../media/playback.ts";
import { prepare } from "../net/pieces.ts";
import type { FeedItem } from "../sources/types.ts";
import { useFeedStore } from "../store.ts";
import { later, setBusy } from "../util/idle.ts";
import { onLeave } from "../util/leaving.ts";
import { TABS } from "./feed.ts";
import { Gestures } from "./gestures.ts";
import type { Axis } from "./gestures.ts";
import { useNewsroom } from "./newsroom.ts";
import { Pager } from "./pager.ts";
import { QualityMeter } from "./quality.ts";

const TICK = 250;

/* components/feed-card.nts: its lines follow the page, |away| from -1 to 1 */
export interface CardElement extends NidiumElement {
    follow(away: number): void;
}

/* The elements the screen moves, given by components/feed-view.nts */
export interface ScreenHost {
    pictures: NidiumElement;
    video: NidiumElement;
    hearts: NidiumElement;
    cards: CardElement[];
    pull: NidiumElement;
}

export class Screen {
    readonly gestures = new Gestures({
        onPress: () => this.pager.grab(),
        onDrag: (axis, distance) => this.drag(axis, distance),
        onRelease: (axis, _distance, velocity) => {
            this.pager.release(axis, velocity);
            this.wake();
        },
        onTap: () => this.togglePause(),
        onDoubleTap: (x, y) => this.love(x, y)
    });
    readonly pager = new Pager({
        itemAt: (rows, columns) => this.itemAt(rows, columns),
        hasColumn: (columns) => !!TABS[this.store.tabIndex + columns],
        onTurn: (rows, columns) => this.turned(rows, columns),
        onPull: () => void this.refresh()
    });
    /* Why there is no picture behind the text, on a machine without WebGL 2 */
    failure = "";

    private readonly store = useFeedStore();
    private readonly newsroom = useNewsroom();
    private readonly meter = new QualityMeter(() => this.store.quality);
    private host: ScreenHost | null = null;
    private stage: Stage | null = null;
    private hearts: Hearts | null = null;
    private playback: Playback | null = null;
    /* The item that was read last */
    private shown: string | undefined;
    /* The item the video is for */
    private playing: FeedItem | null = null;
    private shape: PageShape = { width: 1, height: 1, top: 0, bottom: 0 };
    private looping = false;
    private last = 0;
    private covered = false;
    /* Paused by a tap: only another one, or another item, ends it */
    private stopped = false;

    attach(host: ScreenHost): void {
        this.host = host;
        try {
            this.stage = new Stage();
            this.hearts = new Hearts();
            host.pictures.add(this.stage.canvas);
            host.hearts.add(this.hearts.canvas);
            this.stage.pictures.onChange = () => this.wake();
        } catch (error) {
            this.failure = String(error);
        }
        this.pager.pages.forEach((page, i) => {
            page.onItem = (item) => {
                this.store.pages[i] = item;
                this.stage?.pages[i].show(item);
            };
        });
        setBusy(() => this.gestures.down || !this.pager.resting);
        this.newsroom.onChange = () => this.listsChanged();
        setInterval(() => this.tick(), TICK);
        onLeave(() => this.playback?.close(), LAST_WORDS);
    }

    resize(shape: PageShape): void {
        this.shape = shape;
        this.stage?.resize(shape);
        this.hearts?.resize(shape.width, shape.height);
        this.pager.resize(shape.width, shape.height);
        this.placeVideo();
        this.wake();
    }

    /* Something is over the feed: its video waits */
    cover(on: boolean): void {
        this.covered = on;
        this.playOrWait();
    }

    /* {{{ What someone does */
    goToTab(index: number): void {
        const columns = index - this.store.tabIndex;
        if (columns) this.pager.go(0, columns);
        else if (this.newsroom.feed.lists[this.store.tab].index) this.toTop();
        this.wake();
    }

    turn(rows: number): void {
        this.pager.go(rows);
        this.wake();
    }

    toTop(): void {
        this.newsroom.fromTop();
        this.wake();
    }

    /* An item of a search, of the ticker or of what was saved */
    show(item: FeedItem): void {
        this.newsroom.feed.insert(this.store.tab, item);
        this.pager.reload();
        this.settled();
        this.wake();
    }

    /* "Less like this": the page leaves, and the next one comes */
    dismiss(item: FeedItem): void {
        this.newsroom.library.less(item);
        this.newsroom.feed.drop(this.store.tab, item);
        this.pager.reload();
        this.settled();
        this.wake();
    }

    async refresh(): Promise<void> {
        this.pager.hold(true);
        window.haptic?.("light");
        await this.newsroom.refresh();
        this.pager.hold(false);
        this.wake();
    }

    togglePause(): void {
        this.stopped = !this.stopped;
        this.playOrWait();
    }

    seek(seconds: number): void {
        this.playback?.seek(seconds);
        this.store.position = seconds;
    }

    love(x: number, y: number): void {
        const { item } = this.store;
        if (!item) return;
        this.store.like(item, true);
        this.hearts?.burst(x, y);
        window.haptic?.("medium");
        this.wake();
    }
    /* }}} */

    /* {{{ The pages */
    private itemAt(rows: number, columns: number): FeedItem | undefined {
        const tab = TABS[this.store.tabIndex + columns];
        const { feed } = this.newsroom;
        return tab && feed.at(tab.id, feed.lists[tab.id].index + rows);
    }

    private drag(axis: Axis, distance: number): void {
        this.pager.drag(axis, distance);
        this.wake();
    }

    private turned(rows: number, columns: number): void {
        const { feed } = this.newsroom;
        if (columns) this.store.tab = TABS[this.store.tabIndex + columns].id;
        feed.lists[this.store.tab].index += rows;
        this.store.expanded = false;
        this.playback?.pause(true);
        window.haptic?.("selection");
    }

    private listsChanged(): void {
        if (!this.pager.resting || this.gestures.down) return later(() => this.listsChanged(), "lists");
        this.pager.refill();
        this.settled();
        this.wake();
    }

    /* The pages stopped: the one that is read starts */
    private settled(): void {
        const { pager, store } = this, { item } = pager.current;

        store.current = pager.pages.indexOf(pager.current);
        if (item) this.newsroom.library.see(item);
        if (item?.id != this.shown) store.expanded = false;
        this.shown = item?.id;
        if (this.playing !== (item?.video ? item : null)) this.play(item);
        else this.playOrWait();

        const next = this.itemAt(1, 0)?.video;
        if (next) later(() => void prepare(next), "prepare");
    }
    /* }}} */

    /* {{{ The video */
    private playOrWait(): void {
        this.playback?.pause(this.stopped || this.covered);
    }

    private play(item: FeedItem | null): void {
        this.playback?.close();
        this.playback = this.playing = null;
        this.stopped = false;
        this.store.$patch({ playback: "none", position: 0, duration: 0 });
        if (!item?.video || !this.host) return;

        const playback = this.playback = new Playback(item.video);
        this.playing = item;
        this.store.$patch({ playback: "opening", duration: item.video.duration || 0 });
        playback.onState = (state) => { this.store.playback = state; };
        playback.onPicture = () => this.wake();
        this.playOrWait();
        this.host.video.add(playback.canvas);
        this.placeVideo();
    }

    private placeVideo(): void {
        const { playback, playing, shape } = this;
        if (!playback || !playing) return;
        const { box } = framingOf(shape, playing.ratio || 16 / 9, true);
        const ratio = playing.ratio || 16 / 9, cover = box.width / box.height;
        /* A tall video fills the page: what is too much is out of the window */
        const width = cover > ratio ? box.width : box.height * ratio, height = width / ratio;
        Object.assign(playback.canvas, {
            left: box.x + (box.width - width) / 2, top: box.y + (box.height - height) / 2, width, height
        });
    }

    /* Four times a second: where the video is */
    private tick(): void {
        const { playback, store } = this;
        if (!playback || store.playback != "playing") return;
        store.$patch({ position: playback.position, duration: playback.duration || store.duration });
    }
    /* }}} */

    /* {{{ The loop */
    wake(): void {
        if (this.looping) return;
        this.looping = true;
        this.last = 0;
        requestAnimationFrame((time) => this.frame(time));
    }

    private frame(time: number): void {
        const seconds = this.last ? Math.min(0.1, (time - this.last) / 1000) : 1 / 60;
        const { pager, stage, hearts, host } = this;
        this.last = time;

        const paged = pager.step(seconds);
        if (paged && pager.resting) this.settled();
        this.place();

        const index = pager.pages.indexOf(pager.current);
        const drifts = !!stage?.step(this.covered ? 0 : seconds, stage.pages[index]) && !this.covered;
        const bursting = !!hearts?.step(seconds);
        if (bursting) hearts!.draw();
        if (stage) {
            if (paged && this.meter.frame(seconds)) stage.setScale(this.meter.scale);
            stage.draw();
        }
        if (host && (paged || drifts || bursting || this.gestures.down)) {
            requestAnimationFrame((next) => this.frame(next));
        } else {
            this.looping = false;
        }
    }

    /* The cards, the pictures and the video, where the pager says */
    private place(): void {
        const { host, pager, stage, playing, playback } = this;
        if (!host) return;

        pager.pages.forEach((page, i) => {
            const x = pager.left(page), y = pager.top(page), card = host.cards[i];
            const seen = !!page.item && Math.abs(x) < this.shape.width && Math.abs(y) < this.shape.height;
            card.translateX = x;
            card.translateY = y;
            if (seen) card.follow(y / this.shape.height);
            if (card.visible != seen) card.visible = seen;
            if (stage) {
                stage.pages[i].x = x;
                stage.pages[i].y = y;
            }
            if (playback && page.item === playing) {
                host.video.translateX = x;
                host.video.translateY = y;
                if (host.video.visible != seen) host.video.visible = seen;
            }
        });
        host.pull.opacity = pager.pulled;
        host.pull.translateY = Math.max(0, pager.y.value) * 0.5;
    }
    /* }}} */

    /* The quality was changed by hand */
    applyQuality(): void {
        this.stage?.setScale(this.meter.scale);
        this.wake();
    }
}

let screen: Screen | undefined;

export function useScreen(): Screen {
    screen ||= new Screen();
    return screen;
}
