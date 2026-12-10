/*
    Loop : the feed. One WebGL canvas draws the visible clips, the overlay
    (author, caption, music, rail) moves with the current clip.

    Feed : drag up/down (inertia, then a spring to the nearest clip, one clip
    at most per throw), the wheel and the Up/Down keys go one clip. A click
    pauses / plays, a double click likes (a heart bursts where it was).
*/

window.addEventListener("ready", () => {
    const Elements = require("Elements");
    const root = document.canvas;
    let W = window.innerWidth, H = window.innerHeight;

    const scene = new LoopScene(root, W, H);
    const glc = scene.canvas;

    const box = (style, parent) => {
        const e = new Elements.element({});
        Object.assign(e.style, style);
        parent && parent.add(e);
        return e;
    };

    /* {{{ The overlay of the current clip */

    const ov = box({ position: "relative", left: 0, top: 0, width: W, height: H, flexDirection: "column",
                     justifyContent: "flex-end", paddingLeft: 14, paddingRight: 4, paddingBottom: 26 }, root);
    ov.pointerEvents = false;

    /* A dark gradient at the bottom, for the text */
    const scrim = box({ position: "relative", left: 0, top: 0, width: W, height: H }, ov);
    scrim.pointerEvents = false;
    scrim.paint = function(ctx, w, h) {
        const g = ctx.createLinearGradient(0, h * 0.55, 0, h);
        g.addColorStop(0, "rgba(0, 0, 0, 0)");
        g.addColorStop(1, "rgba(0, 0, 0, 0.55)");
        ctx.fillStyle = g;
        ctx.fillRect(0, h * 0.55, w, h * 0.45);
    };

    const row = box({ flexDirection: "row", alignItems: "flex-end" }, ov);
    row.pointerEvents = false;
    const info = box({ flexDirection: "column", flexGrow: 1, flexShrink: 1, gap: 8, paddingBottom: 6, paddingRight: 8 }, row);
    info.pointerEvents = false;
    const rail = box({ width: 64, flexDirection: "column", alignItems: "center", gap: 6 }, row);
    rail.pointerEvents = false;

    const author = UI.create("loop-author");
    const caption = UI.create("loop-caption");
    const ticker = UI.create("loop-ticker");
    info.add(author);
    info.add(caption);
    info.add(ticker);

    const like = UI.create("loop-rail", { icon: "heart", color: "#fe2c55" });
    const comment = UI.create("loop-rail", { icon: "ion-chatbubble" });
    const share = UI.create("loop-rail", { icon: "ion-forward" });
    const disc = UI.create("loop-disc");
    for (const el of [like, comment, share, disc]) rail.add(el);

    /* }}} */
    /* {{{ Tabs, progress, effects */

    const fx = UI.create("loop-fx");
    Object.assign(fx.style, { position: "relative", left: 0, top: 0, width: W, height: H });
    root.add(fx);
    fx.pointerEvents = false;

    const tabs = UI.create("loop-tabs");
    Object.assign(tabs.style, { position: "relative", left: 0, top: 6, width: W });
    root.add(tabs);

    const progress = UI.create("loop-progress");
    Object.assign(progress.style, { position: "relative", left: 0, top: H - 16, width: W });
    root.add(progress);

    /* }}} */
    /* {{{ The store -> the overlay */

    const current = () => loopFeed()[store.index];

    watchEffect(() => {
        const clip = current();
        if (!clip) return;
        author.name = clip.name;
        author.handle = clip.handle;
        author.following = !!store.following[clip.handle];
        caption.caption = clip.caption;
        ticker.music = clip.music;
        disc.name = clip.name;
        like.active = clip.liked;
        like.count = loopCount(clip.likes);
        comment.count = loopCount(clip.comments.length);
        share.count = loopCount(clip.shares);
        tabs.tab = store.tab;
        const playing = !store.paused;
        ticker.playing = playing;
        disc.playing = playing;
        fx.paused = store.paused;
    });

    watch(() => store.index, () => { caption.expanded = false; });

    /* }}} */
    /* {{{ Feed : position, spring, time of the clips */

    let scroll = 0;          // px from the top of the first clip
    let velocity = 0;        // px / s
    let target = null;       // the index the spring goes to
    let dragging = false;
    const times = new Map(); // id -> seconds played

    const clampIndex = (i) => Math.max(0, Math.min(loopFeed().length - 1, i));

    function go(i, v = 0) {
        i = clampIndex(i);
        if (i != store.index) {
            store.index = i;
            store.paused = false;
            times.set(current().id, 0);
        }
        target = i;
        velocity = v;
    }
    globalThis.loopGo = go;

    function toggleLike(burstAt) {
        const clip = current();
        if (burstAt) {
            fx.burst(burstAt.x, burstAt.y);
            if (clip.liked) return;
        }
        clip.liked = !clip.liked;
        clip.likes += clip.liked ? 1 : -1;
    }

    let last = Date.now();
    function frame() {
        const now = Date.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;

        /* The window was resized */
        if (window.innerWidth != W || window.innerHeight != H) {
            W = window.innerWidth;
            H = window.innerHeight;
            scene.resize(W, H);
            for (const el of [ov, scrim, fx]) { el.style.width = W; el.style.height = H; }
            tabs.style.width = W;
            progress.style.width = W;
            progress.style.top = H - 16;
            scroll = store.index * H;
        }

        /* The spring to the target clip (a little under critical damping : it settles with no bounce you'd notice) */
        if (target !== null && !dragging) {
            const k = 260, c = 2 * Math.sqrt(k) * 0.92;
            const steps = 4;
            for (let i = 0; i < steps; i++) {
                const h = dt / steps;
                const a = -k * (scroll - target * H) - c * velocity;
                velocity += a * h;
                scroll += velocity * h;
            }
            if (Math.abs(scroll - target * H) < 0.5 && Math.abs(velocity) < 8) {
                scroll = target * H;
                velocity = 0;
                target = null;
            }
        }

        /* The visible clips */
        const feed = loopFeed();
        const first = Math.max(0, Math.floor(scroll / H));
        const visible = [];
        for (let i = first; i <= Math.min(feed.length - 1, Math.ceil(scroll / H)); i++) {
            const clip = feed[i];
            let t = times.get(clip.id) || 0;
            const playing = i == store.index ? !store.paused : true;
            if (playing) {
                t += dt;
                times.set(clip.id, t);
            }
            visible.push({ top: i * H - scroll, scene: clip.scene, hue: clip.hue, time: t + clip.id * 7.3 });
        }
        scene.draw(visible);

        const clip = current();
        if (clip) {
            ov.style.top = Math.round(store.index * H - scroll);
            const t = times.get(clip.id) || 0;
            if (!progress.pressed) {
                progress.value = (t % clip.duration) / clip.duration;
            }
        }
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    /* }}} */
    /* {{{ Input : drag, taps, wheel, keys */

    let lastTap = 0, tapTimer = null;

    glc.on("mousedown", (e) => {
        const start = scroll, startIndex = store.index;
        const samples = [{ t: Date.now(), y: e.y }];
        let moved = false;
        dragging = true;
        target = null;

        UI.drag(e, (dx, dy, ev) => {
            if (Math.abs(dy) > 6) moved = true;
            let s = start - dy;
            /* Rubber band past the first and the last clip */
            const max = (loopFeed().length - 1) * H;
            if (s < 0) s = s * 0.35;
            if (s > max) s = max + (s - max) * 0.35;
            scroll = s;
            samples.push({ t: Date.now(), y: ev.y });
            if (samples.length > 6) samples.shift();
        }, (dx, dy, ev) => {
            dragging = false;
            if (!moved) {
                return tap(ev);
            }
            /* The speed of the last 100 ms, then where it would go, one clip at most */
            const now = Date.now();
            const recent = samples.filter(s => now - s.t < 100);
            const a = recent[0] || samples[0], b = samples[samples.length - 1];
            const v = b.t > a.t ? (b.y - a.y) / (b.t - a.t) * 1000 : 0;   // px / s, down is positive
            const projected = scroll - v * 0.22;
            let i = Math.round(projected / H);
            i = Math.max(startIndex - 1, Math.min(startIndex + 1, i));
            go(i, -v);
        });
    });

    function tap(e) {
        const now = Date.now();
        if (now - lastTap < 300) {
            /* Double click : like, with a heart where it was */
            clearTimeout(tapTimer);
            lastTap = 0;
            toggleLike({ x: e.x, y: e.y });
            return;
        }
        lastTap = now;
        tapTimer = setTimeout(() => { store.paused = !store.paused; }, 300);
    }

    /* The wheel : one clip per gesture */
    let lastWheel = 0;
    const onWheel = (e) => {
        const now = Date.now();
        const dy = e.relY || 0;
        if (Math.abs(dy) < 1 || now - lastWheel < 450) {
            lastWheel = dy ? now : lastWheel;
            return;
        }
        lastWheel = now;
        go(store.index + Math.sign(dy));
    };
    for (const el of [glc, ov]) {
        el.scrollableY = true;
        el.on("scroll", (e) => { el.scrollTop = 0; onWheel(e); });
    }

    window.on("keydown", (e) => {
        const f = UI.focused && UI.focused();
        if (f && f.acceptsText) return;
        switch (e.keyCode) {
            case 38: return go(store.index - 1);
            case 40: return go(store.index + 1);
            case 32: store.paused = !store.paused; return;
            case 76: return toggleLike();   /* L */
            case 67: return openComments();   /* C */
        }
    });

    /* }}} */
    /* {{{ Overlay actions */

    like.on("press", () => toggleLike());
    author.on("follow", () => {
        const h = current().handle;
        store.following[h] = !store.following[h];
    });
    share.on("press", () => {
        current().shares++;
        UI.toast ? UI.toast("Link copied", { description: "Share it anywhere", duration: 2000 }) : null;
    });
    comment.on("press", () => openComments());
    tabs.on("tab", (e) => {
        store.tab = e.value;
        store.index = 0;
        store.paused = false;
        scroll = 0;
        target = null;
        velocity = 0;
    });
    progress.on("seek", (e) => {
        const clip = current();
        times.set(clip.id, e.value * clip.duration);
    });

    function openComments() {
        const clip = current();
        const body = box({ flexDirection: "column", gap: 10 });
        const list = UI.create("loop-comments");
        list.clip = clip;
        list.style.flexGrow = 1;
        list.style.height = 100;
        body.add(list);
        const input = UI.create("input", { placeholder: "Add a comment..." });
        input.style.width = W - 48;
        body.add(input);
        const sheet = UI.sheet({ side: "bottom", title: `${clip.comments.length} comments`, body, size: Math.round(H * 0.62) });
        globalThis.loopSheet = { sheet, list, input };
        input.on("submit", (e) => {
            const text = e.value.trim();
            if (!text) return;
            clip.comments.unshift({ name: "you", text, likes: 0, ago: "now", liked: false });
            input.value = "";
            list._scroll = 0;
            list.requestPaint();
            sheet.panel.title = `${clip.comments.length} comments`;
        });
        setTimeout(() => UI.focus(input), 50);
    }
    globalThis.loopOpenComments = openComments;
    globalThis.loopUI = { ov, author, caption, ticker, like, comment, share, tabs, progress, fx, glc };

    /* }}} */
});
