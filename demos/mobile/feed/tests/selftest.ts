/*
    index.nml --selftest: drives the application as a finger does, with a server of its own in the place
    of the real ones, prints what it finds and quits. Its likes and its cache are in another database.
*/

import { TABS } from "../src/feed/feed.ts";
import { useNewsroom } from "../src/feed/newsroom.ts";
import { useScreen } from "../src/feed/screen.ts";
import { recordInstead } from "../src/net/browser.ts";
import { setOffline } from "../src/net/http.ts";
import type { FeedItem, Source } from "../src/sources/types.ts";
import { useTestApi } from "../src/sources/x.ts";
import { useFeedStore } from "../src/store.ts";
import { flag } from "../src/util/options.ts";
import { FakeServer, TOKEN } from "./fixtures.ts";
import { testReaders } from "./readers.ts";

let failures = 0;

function check(what: string, passed: boolean, seen?: unknown): void {
    if (!passed) failures++;
    console.log(`${passed ? "ok  " : "FAIL"} ${what}${passed || seen === undefined ? "" : ": " + JSON.stringify(seen)}`);
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function until(test: () => boolean, most: number = 6000): Promise<boolean> {
    const end = performance.now() + most;
    while (!test() && performance.now() < end) await wait(30);
    return test();
}

/* {{{ Fingers */
async function drag(x0: number, y0: number, x1: number, y1: number, ms: number = 130): Promise<void> {
    const start = performance.now();
    window.touch("start", 1, x0, y0);
    for (let t = 0; t < 1;) {
        await wait(8);
        t = Math.min(1, (performance.now() - start) / ms);
        window.touch("move", 1, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
    window.touch("end", 1, x1, y1);
}

async function tap(x: number, y: number, times: number = 1): Promise<void> {
    for (let i = 0; i < times; i++) {
        window.touch("start", 1, x, y);
        await wait(40);
        window.touch("end", 1, x, y);
        await wait(60);
    }
}
/* }}} */

/* The parts of a component, in their order */
function partsOf(element: NidiumElement, tag: string): NidiumElement[] {
    return (element.getChildren() as NidiumElement[]).flatMap((child) => (child.tagName == tag ? [child] : partsOf(child, tag)));
}

async function run(): Promise<void> {
    const server = new FakeServer(File.readSync("tests/files/clip.mp4") as unknown as ArrayBuffer);
    const store = useFeedStore(), screen = useScreen(), newsroom = useNewsroom();
    const opened: string[] = [];
    const sources: Source[] = [
        ...["one", "two", "three"].map((name): Source => ({ id: name, name, kind: "articles", target: server.urlOf("feed-" + name) })),
        { id: "x", name: "X", kind: "x", target: "news" }
    ];
    const settled = (): Promise<boolean> => until(() => screen.pager.resting);
    const title = (): string => store.item?.title || "";
    const stateOf = (id: string): string => store.sources.find((source) => source.id == id)?.status || "";

    recordInstead(opened);
    useTestApi(server.port);
    window.setSize(402, 874);
    window._systemEvent("safearea", 62, 0, 34, 0);
    testReaders(check);

    /* {{{ The feed */
    newsroom.start(sources);
    check("the first items come", await until(() => !!store.item), store.sources);
    check("the picture of the pages is drawn by the GPU", !screen.failure, screen.failure);
    check("without a token X says so, and nothing is asked", await until(() => stateOf("x") == "token") && server.count("2/") == 0);
    await wait(400);

    const first = title();
    await drag(200, 640, 200, 380);
    await settled();
    const second = title();
    check("a swipe goes to the next item", second != first && second != "");
    await drag(200, 640, 200, 600, 300);
    await settled();
    check("a short slow one comes back", title() == second);
    window.touch("start", 1, 200, 400);
    await wait(900);
    await drag(200, 400, 200, 440, 200);
    await settled();
    await drag(200, 300, 200, 560);
    await settled();
    check("a swipe down goes back", title() == first);

    let distinct = new Set<string>();
    for (let i = 0; i < 8; i++) {
        await drag(200, 640, 200, 420, 60);
        await wait(90);
        distinct.add(title());
    }
    await settled();
    await wait(100);
    check("eight swipes in a row turn eight pages", newsroom.feed.lists.you.index == 8, newsroom.feed.lists.you.index);
    check("three pages at most", store.pages.length == 3 && new Set(store.pages.map((page) => page?.id)).size == 3);

    await drag(320, 500, 90, 500);
    await settled();
    check("a swipe to the side changes the tab", store.tab == TABS[1].id, store.tab);
    screen.goToTab(2);
    await settled();
    check("a tab that has news shows one", store.tab == "news" && !!store.item);
    screen.goToTab(0);
    await settled();
    await tap(200, store.insets.top + 59);
    check("a tap on the ticker opens its headline", await until(() => store.headlines.some((headline) => headline.id == store.item?.id), 800), title());
    await settled();
    /* }}} */

    screen.toTop();
    await drag(200, 300, 200, 620, 250);
    check("a pull asks the sources again, then lets the page go", await until(() => screen.pager.resting && screen.pager.y.value == 0 && !store.refreshing, 4000),
        screen.pager.y.value);

    /* {{{ What is done with an item */
    const item = store.item as FeedItem;
    await tap(200, 330, 2);
    check("a double tap likes", await until(() => !!store.likes[item.id], 1000));
    check("a like teaches the order", (newsroom.library.preferences.sourceWeights[item.source] || 0) > 0);
    await wait(500);
    const card = document.getElementsByTagName("feed-card")[store.current];
    /* Its place in the window, from what is displayed */
    const middleOf = (tag: string, n: number): [number, number] => {
        const { aleft: left, atop: top, width, height } = partsOf(card, tag)[n].getDimensions();
        return [left + width / 2, top + height / 2];
    };
    await tap(...middleOf("icon-button", 0));
    check("a tap on Like takes it back", await until(() => !store.likes[item.id], 800));
    await tap(...middleOf("icon-button", 1));
    check("a tap on Save", await until(() => store.saved.length == 1, 800));
    await tap(...middleOf("story-text", 2));
    check("a tap on the text expands it", await until(() => store.expanded, 800));
    await tap(...middleOf("icon-button", 3));
    check("Open gives the browser its address, after a tap", await until(() => opened[0] == item.url, 800), opened);
    await tap(...middleOf("icon-button", 2));
    check("Why tells about it", await until(() => store.sheet == "details", 800), store.sheet);
    store.open("");
    await wait(300);
    check("a saved item is kept", store.saved.length == 1 && newsroom.library.preferences.saved[0].id == item.id);
    for (const sheet of ["search", "saved", "sources", "details"] as const) {
        store.open(sheet);
        await wait(350);
    }
    store.open("");
    check("a search finds on the device", newsroom.feed.search("two story 3", 5).length == 1);
    screen.dismiss(item);
    check("less like this: it leaves", store.item?.id != item.id && item.id in newsroom.library.preferences.hidden);
    await wait(500);
    /* }}} */

    /* {{{ X */
    newsroom.setToken("wrong");
    check("X, a token that is refused (401)", await until(() => stateOf("x") == "error"), stateOf("x"));
    server.x = 429;
    newsroom.setToken(TOKEN);
    check("X, asked too often (429)", await until(() => store.sources.some((s) => s.id == "x" && /often/.test(s.error))));
    const before = server.count("2/");
    await newsroom.refresh();
    check("X isn't asked again before it allows it", server.count("2/") == before);
    server.x = 200;
    newsroom.setToken(TOKEN);
    check("X, an answer: its posts are items", await until(() => newsroom.feed.search("test account", 9).length == 2));
    const posts = newsroom.feed.search("post with a picture", 1);
    check("X, a post: its author, its likes and its address", posts[0]?.author == "A test account" && posts[0].likes == 42
        && posts[0].url == "https://x.com/test_account/status/1001", posts[0]);
    check("the token is in a header, never in an address, and only for X",
        server.asked.every(({ url, headers }) => !url.includes(TOKEN) && (url.startsWith("/2/") || !headers.authorization)));
    newsroom.setToken("");
    check("a token that is forgotten is gone", newsroom.library.token == "" && !store.hasToken);
    /* }}} */

    /* {{{ A video */
    const clip = (name: string): FeedItem => ({
        id: name, source: "one", origin: "commons", title: "A clip made for this test", author: "Self test", time: Date.now(),
        url: "https://example.com/clip", ratio: 270 / 480, topics: [], license: "Public domain",
        video: { type: "file", url: server.urlOf(name), duration: 6 }
    });
    screen.show(clip("stuck.mp4"));
    await until(() => server.count("stuck.mp4") > 0);
    await wait(1500);
    /* The player waits for bytes that won't come: leaving it must not wait for it */
    screen.show(clip("clip.mp4"));
    check("a video plays through the relay", await until(() => store.playback == "playing" && store.position > 0.4, 9000), store.playback);
    await tap(200, 330);
    check("a tap stops it", await until(() => store.playback == "paused", 1500), store.playback);
    await tap(200, 330);
    check("another one goes on", await until(() => store.playback == "playing", 1500), store.playback);
    await drag(60, 772, 300, 772, 200);
    check("its bar goes to another time", await until(() => store.position > 3, 3000), store.position);
    await until(() => store.position > 4.5, 4000);
    screen.seek(0);
    /* The player asks for the beginning again while this thread is late, then it's left: it froze the app */
    for (const end = performance.now() + 250; performance.now() < end;);
    screen.show(clip("again.mp4"));
    await wait(300);
    check("a video that is left while it asks for more freezes nothing", true);
    await drag(200, 640, 200, 380);
    await settled();
    check("the video is closed with its page", store.playback == "none", store.playback);
    /* }}} */

    /* {{{ Sizes, the network that goes */
    for (const [width, height] of [[874, 402], [375, 667], [1280, 820], [402, 874]]) {
        window.setSize(width, height);
        await wait(250);
        /* The window of a phone is its screen: it has one size */
        if (window.innerWidth != width || window.innerHeight != height) {
            console.log(`skip ${width}x${height}: the window keeps its size here`);
            continue;
        }
        const { wide, textLeft, textWidth } = store.layout;
        check(`${width}x${height}: the text is in the window`, wide == width > height && textLeft + textWidth < width, store.layout);
    }
    server.stop();
    setOffline(true);
    newsroom.feed.arrange(true);
    for (const source of sources) newsroom.turn(source.id, source.kind != "x");
    check("without network what was kept is still there, and it's said", await until(() => store.offline) && !!store.item && store.updated > 0,
        store.sources.map((source) => source.status));
    /* }}} */
}

if (flag("selftest")) {
    window.addEventListener("ready", () => {
        run().catch((error) => check("no exception", false, String(error.stack || error))).finally(() => {
            console.log(failures ? "SELFTEST FAIL" : "SELFTEST PASS");
            window.quit();
        });
    });
}
