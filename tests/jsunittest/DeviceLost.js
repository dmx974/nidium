/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// The device of the GPU is lost (its driver is updated, or crashes) while the application runs : it's made again and
// the window shows what it did. window._systemEvent("devicelost") loses the one of this process only, and answers
// false where that isn't done (OpenGL, Metal, Vulkan) : the tests then check nothing.

(function() {

const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], BLUE = [0, 0, 255, 255], WHITE = [255, 255, 255, 255];

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function assertColor(actual, expected, msg) {
    for (let i = 0; i < 4; i++) {
        Assert(Math.abs(actual[i] - expected[i]) <= 3, `${msg} : expected ${expected} but got ${actual}`);
    }
}

/* The window once it's drawn. The frames only run with a device : after a loss, the first one is drawn by the new one */
async function readScreen() {
    /* The first call only enables the readback */
    document.getScreenData();

    for (let i = 0; i < 4; i++) {
        await frame();
    }

    const screen = document.getScreenData();
    const ratio = window.devicePixelRatio;

    Assert(screen, "the window is read");

    return {
        data: screen.data,
        width: screen.width,
        at(x, y) {
            const i = (Math.floor(y * ratio) * screen.width + Math.floor(x * ratio)) * 4;

            return Array.from(screen.data.slice(i, i + 4));
        }
    };
}

/* How many pixels differ, by more than what a shader rounds */
function difference(a, b) {
    let count = 0;

    Assert.strictEqual(a.data.length, b.data.length, "the size of the window");

    for (let i = 0; i < a.data.length; i += 4) {
        for (let c = 0; c < 4; c++) {
            if (Math.abs(a.data[i + c] - b.data[i + c]) > 1) {
                count++;
                break;
            }
        }
    }

    return count;
}

const lose = () => window._systemEvent("devicelost", 0);

function place(parent, x, y, width, height, style, text) {
    const canvas = new Canvas();

    canvas.setLayout({ position: "absolute", left: x, top: y, width, height });
    parent.add(canvas);

    if (style) {
        canvas.setBox(new BoxStyle(style), text);
    }

    return canvas;
}

function test(name, fn) {
    Tests.registerAsync("Device lost, " + name, (next) => {
        const current = Tests.currentTest;
        const root = place(document.canvas, 0, 0, 400, 300, { background: "#ffffff" });

        fn(root).then(() => {
            root.removeFromParent();

            if (Tests.currentTest === current && !current.finished) {
                next();
            }
        }, (error) => {
            root.removeFromParent();
            setTimeout(() => { throw error; }, 0);
        });
    }, 10000);
}

test("the window shows the same boxes and texts", async (root) => {
    const text = new Paragraph();

    text.begin(new TextStyle({ size: 24, color: "#000000" }), {});
    text.text("What the window shows");
    place(root, 20, 20, 100, 60, { background: "#ff0000", radius: 12 });
    place(root, 140, 20, 100, 60, { background: "#00ff00", shadows: [{ x: 0, y: 6, blur: 12, color: "#00000080" }] });
    place(root, 20, 120, 300, 40, { background: "#eeeeee" }, text);

    const before = await readScreen();

    assertColor(before.at(70, 50), RED, "before");

    if (!lose()) {
        return;
    }

    const after = await readScreen();

    assertColor(after.at(70, 50), RED, "a box");
    assertColor(after.at(190, 50), GREEN, "another one");
    Assert.strictEqual(difference(before, after), 0, "pixels that aren't what they were");
});

test("several times in a row", async (root) => {
    const box = place(root, 20, 20, 100, 60, { background: "#ff0000", radius: 12 });
    const before = await readScreen();

    for (let i = 0; i < 4; i++) {
        if (!lose()) {
            return;
        }

        if (i == 1) {
            /* Lost again before another one was made */
            lose();
        }

        Assert.strictEqual(difference(before, await readScreen()), 0, `the loss number ${i + 1}`);
    }

    box.setBox(new BoxStyle({ background: "#0000ff" }));
    assertColor((await readScreen()).at(70, 50), BLUE, "what changes after it is drawn");
});

test("what is changed and made before there is another one", async (root) => {
    const box = place(root, 20, 20, 100, 60, { background: "#ff0000" });
    const recorded = place(root, 140, 20, 100, 60);
    const surface = place(root, 260, 20, 100, 60);

    recorded.ownSurface = false;
    await readScreen();

    if (!lose()) {
        return;
    }

    /* Nothing of it can be read, and nothing waits for it */
    document.getScreenData();
    box.setBox(new BoxStyle({ background: "#0000ff" }));

    const one = recorded.getContext("2d"), two = surface.getContext("2d");

    one.fillStyle = "#00ff00";
    one.fillRect(0, 0, 100, 60);
    two.fillRect(0, 0, 100, 60);
    two.getImageData(0, 0, 1, 1);

    const after = await readScreen();

    assertColor(after.at(70, 50), BLUE, "a box that changed");
    assertColor(after.at(190, 50), GREEN, "what a context records");

    two.fillStyle = "#ff0000";
    two.fillRect(0, 0, 100, 60);
    assertColor((await readScreen()).at(310, 50), RED, "a surface that was made is one to draw on");
});

test("a canvas keeps its state, and draws again", async (root) => {
    const canvas = place(root, 20, 20, 200, 100);
    const ctx = canvas.getContext("2d");

    /* Its layout, which gives another size, and another state, to its surface */
    await readScreen();

    /* Reading its pixels gives it a surface */
    ctx.getImageData(0, 0, 1, 1);
    ctx.beginPath();
    ctx.rect(0, 0, 100, 100);
    ctx.clip();
    ctx.save();
    ctx.translate(50, 0);
    ctx.fillStyle = "#ff0000";

    if (!lose()) {
        return;
    }

    await readScreen();
    ctx.fillRect(0, 0, 200, 50);
    ctx.restore();
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 50, 200, 50);

    const screen = await readScreen();

    assertColor(screen.at(20 + 25, 20 + 25), WHITE, "before what is translated");
    assertColor(screen.at(20 + 75, 20 + 25), RED, "translated");
    assertColor(screen.at(20 + 125, 20 + 25), WHITE, "out of the clip");
    assertColor(screen.at(20 + 25, 20 + 75), BLUE, "the matrix that was saved");
    assertColor(screen.at(20 + 125, 20 + 75), WHITE, "out of the clip that was saved");
    Assert.strictEqual(Array.from(ctx.getImageData(75, 25, 1, 1).data).join(), RED.join(), "its pixels are read");
});

if (__nidium__.gpu) {
    test("a device of WebGPU says so, and another one can be asked", async () => {
        const adapter = await __nidium__.gpu.requestAdapter();
        const device = await adapter.requestDevice();

        if (!lose()) {
            device.destroy();
            return;
        }

        Assert.strictEqual((await device.lost).reason, "unknown");

        const other = await (await __nidium__.gpu.requestAdapter()).requestDevice();
        const buffer = other.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

        other.queue.writeBuffer(buffer, 0, new Uint32Array([42]));
        await buffer.mapAsync(GPUMapMode.READ);
        Assert.strictEqual(new Uint32Array(buffer.getMappedRange())[0], 42);
        other.destroy();
    });
}

})();
