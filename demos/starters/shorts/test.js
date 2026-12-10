/*
    Loop : the interactions, with real mouse events (window.simulateMouse) :
    test.nml loads the app and this file. Prints "[loop] PASS/FAIL ..." lines.
    LOOP_TEST_STOP : the step after which it stops (to take a screenshot there).
*/
const LOOP_TEST_STOP = globalThis.LOOP_TEST_STOP || "end";

window.addEventListener("ready", () => {
    const M = (...a) => window.simulateMouse(...a);
    const ui = () => globalThis.loopUI;
    const center = (el) => { const b = UI.bounds(el); return [b.left + b.width / 2, b.top + b.height / 2]; };
    const check = (name, ok, got) => console.log(`[loop] ${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " (got " + got + ")"}`);
    const clip = () => loopFeed()[store.index];
    const memo = {};

    /* [delay before, action] */
    const steps = [
        [1200, () => check("starts on the first clip", store.index == 0 && ui().author.handle == store.clips[0].handle, store.index)],
        /* A quick throw up : the next clip */
        [0,   () => M("down", 210, 600)],
        [20,  () => M("move", 210, 560)],
        [20,  () => M("move", 210, 480)],
        [20,  () => M("move", 210, 400)],
        [20,  () => M("up", 210, 400)],
        [900, () => check("a throw up goes to the next clip", store.index == 1, store.index)],
        /* A slow short drag down : back to the same clip */
        [0,   () => M("down", 210, 400)],
        [60,  () => M("move", 210, 440)],
        [60,  () => M("move", 210, 480)],
        [300, () => M("up", 210, 480)],
        [900, () => check("a slow short drag springs back", store.index == 1, store.index)],
        /* The wheel : one clip */
        [0,   () => M("wheel", 210, 400, 0, 120)],
        [900, () => check("the wheel goes one clip down", store.index == 2, store.index)],
        [0,   () => M("wheel", 380, 640, 0, -120)],
        [900, () => check("the wheel over the rail goes one clip up", store.index == 1, store.index)],
        /* A click pauses, another plays */
        [0,   () => M("click", 200, 300)],
        [500, () => check("a click pauses", store.paused === true, store.paused)],
        [0,   () => M("click", 200, 300)],
        [500, () => check("a click plays again", store.paused === false, store.paused)],
        /* Double click : like and a heart */
        [0,   () => { memo.likesBefore = clip().likes; M("dblclick", 180, 380); }],
        [60, () => check("double click likes with a heart burst", clip().liked && ui().fx.hearts.length > 0, clip().liked)],
        ["heart"],
        [600, () => M("click", ...center(ui().like))],
        [300, () => check("the heart of the rail unlikes", !clip().liked, clip().liked)],
        /* Follow */
        [0,   () => { const b = UI.bounds(ui().author); M("click", b.left + 54 + UI.measureText("@" + clip().handle, { fontSize: 15, fontFamily: "Segoe UI Semibold" }) + 30, b.top + 22); }],
        [300, () => check("the Follow pill follows", store.following[clip().handle] === true, store.following[clip().handle])],
        /* Caption : more */
        [0,   () => { loopGo(3); }   /* a caption of more than two lines */],
        [900, () => M("click", ...center(ui().caption))],
        [300, () => check("a click on the caption expands it", ui().caption.expanded, ui().caption.expanded)],
        ["caption"],
        /* Progress : seek */
        [400, () => { const b = UI.bounds(ui().progress); M("click", b.left + b.width * 0.75, b.top + 10); }],
        [200, () => check("a click on the progress bar seeks", Math.abs(ui().progress.value - 0.75) < 0.05, ui().progress.value)],
        /* Tabs */
        [0,   () => { const b = UI.bounds(ui().tabs); M("click", b.left + b.width / 2 - 50, b.top + 24); }],
        [400, () => check("the Following tab shows the clips followed", store.tab == "following" && loopFeed().every(c => store.following[c.handle]), store.tab)],
        [0,   () => { const b = UI.bounds(ui().tabs); M("click", b.left + b.width / 2 + 45, b.top + 24); }],
        [400, () => check("back to For you", store.tab == "foryou", store.tab)],
        /* Comments */
        [0,   () => M("click", ...center(ui().comment))],
        [800, () => check("the comments sheet opens", !!globalThis.loopSheet && UI.focused() === loopSheet.input, !!globalThis.loopSheet)],
        [0,   () => { memo.count = clip().comments.length; loopSheet.input.onText("Pure magic, how long did it take?"); loopSheet.input.onKeyDown({ keyCode: 13 }); }],
        [300, () => check("a comment is added", clip().comments.length == memo.count + 1 && clip().comments[0].name == "you", clip().comments.length)],
        [0,   () => { const b = UI.bounds(loopSheet.list); M("click", b.left + b.width - 24, b.top + 22); }],
        [300, () => check("a click on the heart of a comment likes it", clip().comments[0].liked, clip().comments[0].liked)],
        ["end"]
    ];

    /* "drag" : stops in the middle of a drag, two clips on screen */
    if (LOOP_TEST_STOP == "drag") {
        steps.splice(1, steps.length, [0, () => M("down", 210, 700)], [30, () => M("move", 210, 600)],
                     [30, () => M("move", 210, 380)], ["drag"]);
    }

    let i = 0;
    const next = () => {
        if (i >= steps.length) return console.log("[loop] done");
        const [delay, fn] = steps[i++];
        if (typeof delay == "string") {
            if (delay == LOOP_TEST_STOP) return console.log("[loop] stopped at " + delay);
            return next();
        }
        setTimeout(() => {
            try { fn(); } catch (e) { console.log("[loop] ERROR step " + (i - 1) + " " + e + "\n" + e.stack); }
            next();
        }, delay);
    };
    next();
});
