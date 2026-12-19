/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// What is drawn behind a canvas : canvas.backgroundEffect and the "effect" of a BoxStyle. Pixels are read on the window.

(function() {

const WHITE = [255, 255, 255, 255], BLACK = [0, 0, 0, 255], GRAY = [128, 128, 128, 255];
const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], CYAN = [0, 255, 255, 255];

function assertColor(actual, expected, msg, near = 3) {
    for (let i = 0; i < 4; i++) {
        Assert(Math.abs(actual[i] - expected[i]) <= near, `${msg} : expected ${expected} but got ${actual}`);
    }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/* A function that gives the color of a pixel of the window (in points) */
async function readScreen() {
    /* The first call only enables the readback */
    document.getScreenData();
    await wait(150);

    const screen = document.getScreenData();
    const ratio = window.devicePixelRatio;

    return (x, y) => {
        const i = (Math.floor(y * ratio) * screen.width + Math.floor(x * ratio)) * 4;

        return Array.from(screen.data.slice(i, i + 4));
    };
}

function place(parent, x, y, width, height, style) {
    const canvas = new Canvas();

    canvas.setLayout({ position: "absolute", left: x, top: y, width, height });
    parent.add(canvas);

    if (style !== undefined) {
        canvas.setBox(new BoxStyle(style));
    }

    return canvas;
}

/* A test on a window that is white at the left of 200, black at its right */
function test(name, fn) {
    Tests.registerAsync(name, (next) => {
        const current = Tests.currentTest;
        const root = new Canvas();

        root.setLayout({ position: "absolute", left: 0, top: 0, width: 400, height: 300 });
        root.setBox(new BoxStyle({ background: "#ffffff" }));
        document.canvas.add(root);
        root.dark = place(root, 200, 0, 200, 300, { background: "#000000" });

        fn(root).then(() => {
            root.removeFromParent();

            if (Tests.currentTest === current && !current.finished) {
                next();
            }
        }, (error) => {
            root.removeFromParent();
            setTimeout(() => { throw error; }, 0);
        });
    }, 5000);
}

function throws(options, message) {
    let error = null;

    try {
        new BackgroundEffect(options);
    } catch (e) {
        error = e;
    }

    Assert(error !== null && error.message.includes(message), `${JSON.stringify(options)} : ${error && error.message}`);
}

Tests.register("BackgroundEffect options", () => {
    throws(undefined, "an object is expected");
    throws({ filter: "blur(2em)" }, "not a filter");
    throws({ filter: "drop-shadow(1px 1px red)" }, "not a filter");
    throws({ filter: "" }, "not a filter");
    throws({ shader: "half4 main(float2 at) {\n  return nope;\n}" }, "error: 2:");
    throws({ shader: "half4 main(float2 at) { return half4(0); }", uniforms: { a: 1 } }, "no uniform a");
    throws({ shader: "uniform float2 a; half4 main(float2 at) { return half4(a.x); }", uniforms: { a: [1, 2, 3] } }, "2 number");
    throws({ shader: "uniform shader other; half4 main(float2 at) { return other.eval(at); }" }, "backdrop");

    for (const filter of ["none", "blur(0)", "blur()", "BLUR(4px)  contrast(50%)", "hue-rotate(0.5turn) sepia(1) opacity(.5)"]) {
        new BackgroundEffect({ filter });
    }

    const canvas = new Canvas(), effect = new BackgroundEffect({ blur: 2 });

    Assert.equal(canvas.backgroundEffect, null);
    canvas.backgroundEffect = effect;
    Assert.equal(canvas.backgroundEffect, effect);
    canvas.backgroundEffect = null;
    Assert.equal(canvas.backgroundEffect, null);

    let refused = false;

    try { canvas.backgroundEffect = { blur: 2 }; } catch { refused = true; }

    Assert(refused, "something else isn't one");

    refused = false;

    try { effect.setUniform("nope", 1); } catch { refused = true; }

    Assert(refused, "a uniform it doesn't have");
});

test("BackgroundEffect filters", async (root) => {
    /* Canvases without context */
    place(root, 150, 10, 100, 60).backgroundEffect = new BackgroundEffect({ blur: 20 });
    place(root, 150, 80, 100, 60).backgroundEffect = new BackgroundEffect({ filter: "invert(100%)", radius: 20 });
    place(root, 150, 150, 100, 60, { radius: "50%", effect: new BackgroundEffect({ filter: "invert(1)" }) });
    place(root, 10, 220, 60, 60, { background: "#ff0000" });
    place(root, 10, 220, 60, 60).backgroundEffect = new BackgroundEffect({ filter: "hue-rotate(180deg) brightness(0)" });

    /* Around it */
    const around = place(root, 100, 235, 20, 10);

    around.backgroundEffect = new BackgroundEffect({
        spread: 15, shader: "half4 main(float2 at) { return at.x < 0 ? half4(1, 0, 0, 1) : at.x < resolution.x ? half4(0, 1, 0, 1) : half4(0, 0, 0, 1); }"
    });

    const at = await readScreen();

    assertColor(at(90, 240), RED, "before the canvas, around it");
    assertColor(at(110, 225), GREEN, "over it");
    assertColor(at(130, 255), BLACK, "after it");
    assertColor(at(83, 240), WHITE, "farther");

    const left = at(152, 40)[0], middle = at(200, 40)[0], right = at(248, 40)[0];

    Assert(left > middle + 60 && middle > right + 60, `a blur : ${left}, ${middle}, ${right}`);
    assertColor(at(200, 40), GRAY, "the middle of a blur", 8);
    assertColor(at(149, 40), WHITE, "before it");
    assertColor(at(251, 40), BLACK, "after it");
    assertColor(at(180, 110), BLACK, "inverted white");
    assertColor(at(220, 110), WHITE, "inverted black");
    assertColor(at(152, 82), WHITE, "its round corner");
    assertColor(at(180, 180), BLACK, "behind a box");
    assertColor(at(153, 153), WHITE, "in the corners of the box");
    assertColor(at(40, 250), BLACK, "two functions");
});

test("BackgroundEffect shaders", async (root) => {
    const flat = new BackgroundEffect({
        shader: "uniform half4 color; uniform int2 on; half4 main(float2 at) { return on.y == 1 && at.x < resolution.x / 2 ? color : half4(0, 0, 0, 0); }",
        uniforms: { color: "#00ff00", on: [0, 1] }
    });
    const moved = new BackgroundEffect({ shader: "half4 main(float2 at) { return backdrop.eval(at + float2(50, 0)); }" });

    place(root, 10, 10, 100, 60).backgroundEffect = flat;
    place(root, 120, 80, 60, 60).backgroundEffect = moved;
    /* Over what is blurred, for a shader that doesn't read it */
    place(root, 10, 150, 100, 60).backgroundEffect = new BackgroundEffect({
        filter: "invert(1)", shader: "half4 main(float2 at) { return at.y < 30 ? half4(1, 0, 0, 1) : half4(0); }"
    });

    let at = await readScreen();

    assertColor(at(30, 40), GREEN, "a shader");
    assertColor(at(90, 40), WHITE, "where it's transparent");
    assertColor(at(125, 110), WHITE, "read elsewhere");
    assertColor(at(60, 160), RED, "over the filter");
    assertColor(at(60, 200), BLACK, "the filter");

    flat.setUniform("color", [1, 0, 0, 1]);
    at = await readScreen();
    assertColor(at(30, 40), RED, "another uniform");
});

test("BackgroundEffect follows what is under, and only that", async (root) => {
    const glass = place(root, 150, 50, 100, 100), over = place(root, 160, 60, 20, 20, { background: "#ff0000" });
    const count = () => document.getFrameStats().backdrops;

    glass.backgroundEffect = new BackgroundEffect({ filter: "blur(6px) invert(1)" });

    let at = await readScreen();

    assertColor(at(160, 120), BLACK, "white inverted");

    /* Drawn over it, then next to it : what it kept is used */
    let before = count();

    for (let i = 0; i < 10; i++) {
        over.setLayoutLength(3, 160 + i);
        await frame();
    }

    over.setLayoutLength(3, 20);
    await readScreen();
    Assert.equal(count() - before, 0, "nothing changed under it");

    /* Under it, through a part of it only */
    const under = new Canvas();

    under.setLayout({ position: "absolute", left: 140, top: 110, width: 30, height: 30 });
    under.setBox(new BoxStyle({ background: "#ff0000" }));
    root.insertBefore(under, glass);
    before = count();
    at = await readScreen();
    Assert(count() > before, "made again");
    assertColor(at(152, 125), CYAN, "what came under it", 40);
    assertColor(at(145, 125), RED, "out of it");

    under.removeFromParent();
    at = await readScreen();
    assertColor(at(152, 125), BLACK, "and went");
});

test("BackgroundEffect over another one, clipped, translucent", async (root) => {
    const clip = place(root, 150, 10, 60, 60);
    const invert = { filter: "invert(1)" };

    clip.overflow = false;
    place(clip, 0, 0, 100, 60).backgroundEffect = new BackgroundEffect(invert);
    place(root, 10, 100, 100, 60).backgroundEffect = new BackgroundEffect(invert);
    place(root, 60, 100, 100, 60).backgroundEffect = new BackgroundEffect(invert);

    const half = place(root, 10, 200, 100, 60);

    half.backgroundEffect = new BackgroundEffect(invert);
    half.opacity = 0.5;

    let at = await readScreen();

    assertColor(at(205, 40), WHITE, "in the clip");
    assertColor(at(220, 40), BLACK, "out of it");
    assertColor(at(30, 130), BLACK, "once");
    assertColor(at(80, 130), WHITE, "twice");
    assertColor(at(140, 130), BLACK, "the second one");
    assertColor(at(60, 230), GRAY, "half of it", 4);

    half.backgroundEffect = null;
    at = await readScreen();
    assertColor(at(60, 230), WHITE, "removed");
});

/*
    A canvas that is transformed when the window is composed (scale, rotate, translateX...) : its effect has the
    shape the canvas has in the window, and what it reads stays where it is.
*/
test("BackgroundEffect of a transformed canvas", async (root) => {
    const invert = { filter: "invert(1)" };
    const moved = place(root, 150, 10, 100, 60), small = place(root, 150, 90, 100, 60);
    const turned = place(root, 150, 180, 100, 100);

    moved.backgroundEffect  = new BackgroundEffect(invert);
    small.backgroundEffect  = new BackgroundEffect(invert);
    turned.backgroundEffect = new BackgroundEffect(invert);

    moved.translateX = 40;
    small.scale      = 0.5;
    turned.rotate    = 45;

    let at = await readScreen();

    /* 190 to 290 */
    assertColor(at(160, 40), WHITE, "moved : where it was");
    assertColor(at(195, 40), BLACK, "moved : white inverted, where it shows");
    assertColor(at(210, 40), WHITE, "moved : black inverted, at the same place of the window");
    assertColor(at(280, 40), WHITE, "moved : its other end");
    assertColor(at(295, 40), BLACK, "moved : after it");

    /* 175 to 225, 105 to 135 */
    assertColor(at(160, 120), WHITE, "scaled : in its box, out of its shape");
    assertColor(at(180, 120), BLACK, "scaled : white inverted");
    assertColor(at(220, 120), WHITE, "scaled : black inverted");
    assertColor(at(240, 120), BLACK, "scaled : in its box, out of its shape, on the other side");
    assertColor(at(200, 98), BLACK, "scaled : over it");

    /* A diamond around 200, 230 that goes 70 pixels each way */
    assertColor(at(140, 230), BLACK, "turned : white inverted, out of its box");
    assertColor(at(260, 230), WHITE, "turned : black inverted, out of its box");
    assertColor(at(156, 186), WHITE, "turned : a corner of its box");
    assertColor(at(244, 274), BLACK, "turned : another corner of its box");
    assertColor(at(190, 230), BLACK, "turned : its middle, on the white side");
    assertColor(at(210, 230), WHITE, "turned : its middle, on the black side");

    /* It follows its canvas */
    moved.translateX = -40;
    small.scale      = 1;
    turned.rotate    = 0;
    at = await readScreen();

    assertColor(at(115, 40), BLACK, "moved the other way");
    assertColor(at(240, 40), BLACK, "moved : where it was isn't inverted anymore");
    assertColor(at(160, 120), BLACK, "not scaled anymore");
    assertColor(at(240, 120), WHITE, "not scaled anymore, on the other side");
    assertColor(at(156, 186), BLACK, "not turned anymore : a corner of its box");
    assertColor(at(140, 230), WHITE, "not turned anymore : out of its box");

    /* Clipped by a parent, in the transformation of the parent */
    const clip = place(root, 20, 20, 60, 60);

    clip.overflow   = false;
    clip.translateY = 200;
    place(clip, 0, 0, 100, 30).backgroundEffect = new BackgroundEffect(invert);
    at = await readScreen();

    assertColor(at(50, 235), BLACK, "in a parent that is moved");
    assertColor(at(50, 35), WHITE, "not where the parent was");
    assertColor(at(90, 235), WHITE, "out of the clip of the parent");
    assertColor(at(50, 260), WHITE, "under it");
});

/* The elements of the framework : style.backdropFilter, and the corners of the box nidium paints */
test("BackgroundEffect : the backdropFilter of an element", async (root) => {
    const Elements = require("Elements");
    const make = (left, top, style) => {
        const element = Elements.Create("section", {});

        Object.assign(element.style, { position: "absolute", left, top, width: 100, height: 60 }, style);
        root.add(element);

        return element;
    };

    const round = make(150, 10, { radius: 30, backdropFilter: "invert(1)" });
    const same  = make(150, 80, { radius: 30, backdropFilter: "invert(1)" });
    const boxed = make(150, 150, { radius: 30, backgroundColor: "rgba(255, 0, 0, 0)" });
    const painted = make(150, 220, { radius: 30, backdropFilter: "invert(1)" });

    /* An effect that has no corners of its own takes the ones of the box nidium paints */
    boxed.backgroundEffect = new BackgroundEffect({ filter: "invert(1)" });
    /* Painted by JS : the same corners */
    painted.paint = function(ctx) { };

    Assert.equal(round.style.backdropFilter, "invert(1)");
    Assert(round.backgroundEffect instanceof BackgroundEffect, "an effect of nidium");
    Assert.strictEqual(round.backgroundEffect, same.backgroundEffect, "one effect for the same text and the same corners");

    let at = await readScreen();

    for (const [element, top, what] of [[round, 10, "a text"], [boxed, 150, "the corners of the box"], [painted, 220, "painted by JS"]]) {
        assertColor(at(180, top + 30), BLACK, what + " : white inverted");
        assertColor(at(220, top + 30), WHITE, what + " : black inverted");
        assertColor(at(153, top + 3), WHITE, what + " : its round corner");
        assertColor(at(247, top + 57), BLACK, what + " : its other round corner");
    }

    /* Its corners follow its radius */
    round.style.radius   = 0;
    painted.style.radius = 0;
    at = await readScreen();

    assertColor(at(153, 13), BLACK, "no corner anymore");
    assertColor(at(153, 223), BLACK, "no corner anymore, painted by JS");
    assertColor(at(153, 83), WHITE, "the other one keeps its own");
    Assert(round.backgroundEffect !== same.backgroundEffect, "another effect");

    round.style.backdropFilter = "none";
    same.style.backdropFilter  = null;
    at = await readScreen();

    Assert.equal(round.backgroundEffect, null);
    Assert.equal(same.backgroundEffect, null);
    assertColor(at(180, 40), WHITE, "none");
    assertColor(at(180, 110), WHITE, "null");

    /* A BackgroundEffect, as it is */
    const own = new BackgroundEffect({ filter: "invert(1)", radius: 0 });

    same.style.backdropFilter = own;
    Assert.strictEqual(same.backgroundEffect, own);
    Assert.strictEqual(same.style.backdropFilter, own);
    at = await readScreen();
    assertColor(at(153, 83), BLACK, "the corners of the effect, not the ones of the element");

    /* What isn't one is refused, a text that isn't filters is reported and draws nothing */
    let refused = false;

    try { round.style.backdropFilter = 12; } catch { refused = true; }

    Assert(refused, "a number isn't a filter");

    /* The classes of Tailwind */
    const glass = Elements.Create("section", { class: "backdrop-blur-md rounded-lg" });
    const none  = Elements.Create("section", { class: "backdrop-blur-md backdrop-blur-none" });
    const exact = Elements.Create("section", { class: "backdrop-blur-[10px]" });

    Assert.equal(glass.style.backdropFilter, "blur(12px)");
    Assert(glass.backgroundEffect instanceof BackgroundEffect, "backdrop-blur-md");
    Assert.equal(none.style.backdropFilter, "none");
    Assert.equal(none.backgroundEffect, null);
    Assert.equal(exact.style.backdropFilter, "blur(10px)");
});

})();
