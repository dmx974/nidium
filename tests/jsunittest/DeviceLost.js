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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assertColor(actual, expected, msg) {
    for (let i = 0; i < expected.length; i++) {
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

/* The same, once what is given back by messages and by a seek is there too. False where nothing is lost */
async function loseAndWait() {
    if (!lose()) {
        return false;
    }

    await wait(400);

    return true;
}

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
    }, 15000);
}

/* A canvas whose context records what is drawn : it's all there with another device */
async function record(canvas) {
    canvas.ownSurface = false;
    /* Its layout gives it a size, and an empty record */
    await wait(50);

    return canvas.getContext("2d");
}

/* What |fill| shows is the same picture once the device was lost, twice : what was made again can be lost too */
function testSame(name, fill) {
    test(name, async (root) => {
        await fill(root);
        await wait(100);

        const before = await readScreen();

        for (let i = 1; i <= 2 && await loseAndWait(); i++) {
            Assert.strictEqual(difference(before, await readScreen()), 0, `pixels that differ once it was lost ${i} time(s)`);
        }
    });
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

test("a canvas that shows another one is painted again", async (root) => {
    const source = place(root, 0, 0, 50, 50), shown = place(root, 100, 0, 50, 50);
    const from = source.getContext("2d"), ctx = shown.getContext("2d");

    shown.ownSurface = false;
    from.getImageData(0, 0, 1, 1);
    source.addEventListener("paint", () => {
        from.fillStyle = "#0000ff";
        from.fillRect(0, 0, 50, 50);
    });
    shown.addEventListener("paint", () => {
        ctx.drawImage(source, 0, 0);
    });
    source.requestPaint();
    await wait(50);
    shown.requestPaint();
    await wait(50);
    assertColor((await readScreen()).at(125, 25), BLUE, "before");
    await loseAndWait();
    shown.requestPaint();
    assertColor((await readScreen()).at(125, 25), BLUE, "after");
});

test("it's lost in a frame", async (root) => {
    const box = place(root, 20, 20, 100, 60, { background: "#ff0000" });

    for (let i = 0; i < 3; i++) {
        await frame();
        lose();
        box.left = 40 + i * 10;
        assertColor((await readScreen()).at(110 + i * 10, 50), RED, `the loss number ${i + 1}`);
    }
});

testSame("boxes, borders and shadows", async (root) => {
    place(root, 20, 20, 100, 60, { background: "#2060c0", radius: 12, shadow: "0 6px 20px rgba(0, 0, 0, 0.5)" });
    place(root, 150, 20, 100, 60, { background: "rgba(255, 0, 0, 0.5)", borderWidth: 3, borderColor: "#008000", radius: 30 });
});

testSame("text", async (root) => {
    const paragraph = new Paragraph();

    paragraph.begin(new TextStyle({ size: 22, color: "#102030" }));
    paragraph.text("The same picture, 0123456789");
    place(root, 10, 10, 200, 100, { background: "#e0e8f0" }, paragraph);

    const ctx = await record(place(root, 10, 120, 200, 40));

    ctx.fontSize = 24;
    ctx.fillStyle = "#c03020";
    ctx.fillText("fillText()", 5, 28);
});

testSame("a gradient, a path and a picture", async (root) => {
    const ctx = await record(place(root, 0, 0, 300, 200));
    const gradient = ctx.createLinearGradient(0, 0, 200, 0);

    const image = await new Promise((resolve, reject) => {
        const result = new Image();
        result.onload = () => resolve(result);
        result.onerror = reject;
        result.src = "gr/base/Canvas_fillRect.png";
    });

    gradient.addColorStop(0, "#ff8000");
    gradient.addColorStop(1, "#0080ff");
    ctx.fillStyle = gradient;
    ctx.fillRect(10, 10, 200, 40);
    ctx.fillStyle = "#408040";
    ctx.beginPath();
    ctx.arc(80, 120, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(image, 150, 70, 120, 90);
    /* A record that isn't drawn again is kept as an image after 3 frames */
    await wait(100);
});

test("a canvas is painted again when its pixels are gone", async (root) => {
    const canvas = new Canvas(100, 100);
    let paints = 0;

    canvas.position = "absolute";
    root.add(canvas);

    const ctx = canvas.getContext("2d");
    canvas.addEventListener("paint", () => {
        paints++;
        ctx.fillStyle = "#ff00ff";
        ctx.fillRect(0, 0, 100, 100);
    });
    /* Pixels that are read : a surface for good */
    ctx.getImageData(0, 0, 1, 1);
    canvas.requestPaint();
    await wait(100);
    assertColor((await readScreen()).at(50, 50), [255, 0, 255], "before");

    const painted = paints;

    if (!await loseAndWait()) {
        return;
    }

    Assert(paints > painted, "It was asked to paint");
    assertColor((await readScreen()).at(50, 50), [255, 0, 255], "after");
    assertColor(ctx.getImageData(50, 50, 1, 1).data, [255, 0, 255, 255], "read back");
});

testSame("what is behind a canvas, blurred", async (root) => {
    place(root, 0, 0, 100, 200, { background: "#000000" });
    place(root, 40, 40, 160, 100, { effect: new BackgroundEffect({ filter: "blur(12px)", radius: 16 }) });
});

test("canvases that turn", async (root) => {
    const panel = place(root, 60, 20, 160, 160, { background: "#c0d0ff" });

    for (let i = 0; i < 36; i++) {
        place(panel, (i % 6) * 26 + 4, Math.floor(i / 6) * 26 + 4, 20, 20, { background: "#803020", radius: 4 });
    }

    let turning = true;
    const turn = () => {
        if (turning) {
            panel.rotate = (panel.rotate || 0) + 2;
            requestAnimationFrame(turn);
        }
    };

    turn();
    await wait(200);
    await loseAndWait();
    turning = false;
    panel.rotate = 0;
    await wait(150);

    const pixels = await readScreen();
    assertColor(pixels.at(74, 34), [128, 48, 32], "a canvas of the panel");
    assertColor(pixels.at(62, 22), [192, 208, 255], "the panel");
});

const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = "precision mediump float; uniform vec4 c; void main() { gl_FragColor = c; }";

function fillWithProgram(gl, color) {
    const program = gl.createProgram();

    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    }

    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(gl.getAttribLocation(program, "p"));
    gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
    gl.uniform4f(gl.getUniformLocation(program, "c"), ...color);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
}

for (const type of ["webgl", "webgl2"]) {
    test(type + " is lost, and restored to who prevented it", async (root) => {
        const canvas = new Canvas(100, 100), other = new Canvas(100, 100);
        const events = [];

        canvas.position = other.position = "absolute";
        other.left = 100;
        root.add(canvas);
        root.add(other);

        const gl = canvas.getContext(type), left = other.getContext(type);

        fillWithProgram(gl, [1, 0, 0, 1]);
        fillWithProgram(left, [0, 0, 1, 1]);
        canvas.addEventListener("webglcontextlost", (event) => {
            event.preventDefault();
            events.push("lost " + gl.isContextLost());
        });
        canvas.addEventListener("webglcontextrestored", () => {
            events.push("restored " + gl.isContextLost());
            fillWithProgram(gl, [0, 1, 0, 1]);
        });
        await wait(100);
        assertColor((await readScreen()).at(50, 50), [255, 0, 0], "before");

        if (!await loseAndWait()) {
            return;
        }

        Assert.equal(events.join(), "lost true,restored false");

        const pixels = await readScreen();
        assertColor(pixels.at(50, 50), [0, 255, 0], "what the application drew again");
        Assert(left.isContextLost(), "A context nobody asked to restore stays lost");
        assertColor(pixels.at(150, 50), [255, 255, 255], "It shows nothing");
        Assert.equal(gl.getError(), gl.NO_ERROR);
    });
}

testSame("the shader of a canvas, with its uniforms", async (root) => {
    const canvas = new Canvas(200, 100);

    canvas.position = "absolute";
    root.add(canvas);

    const ctx = canvas.getContext("2d");

    /* A program needs a surface, whose pixels are asked again */
    canvas.addEventListener("paint", () => {
        ctx.fillStyle = "#808080";
        ctx.fillRect(0, 0, 200, 100);
    });
    canvas.requestPaint();

    const program = ctx.attachFragmentShader(`uniform vec3 tint; uniform float scale[2];
        void main() { gl_FragColor = vec4(texture2D(n_texture, n_TexCoord).rgb * tint * scale[1], 1.); }`);

    program.uniform3f(program.getUniformLocation("tint"), 2, 1, 0);
    program.uniform1fv(program.getUniformLocation("scale"), new Float32Array([0, 1]));
    await wait(100);
    assertColor((await readScreen()).at(100, 50), [255, 128, 0], "the shader");
});

if (__nidium__.gpu) {
    test("WebGPU tells device.lost, and gives another device", async (root) => {
        const gpu = __nidium__.gpu, canvas = new Canvas(100, 100);

        canvas.position = "absolute";
        root.add(canvas);

        const context = canvas.getContext("webgpu");
        const fill = async (clearValue) => {
            const device = await (await gpu.requestAdapter()).requestDevice();
            const encoder = (context.configure({ device, format: "bgra8unorm" }), device.createCommandEncoder());

            encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue,
                loadOp: "clear", storeOp: "store" }] }).end();
            device.queue.submit([encoder.finish()]);

            return device;
        };

        const device = await fill([1, 0, 0, 1]);
        await wait(100);
        assertColor((await readScreen()).at(50, 50), [255, 0, 0], "before");

        let reason = null;
        device.lost.then((info) => { reason = info.reason; });

        if (!await loseAndWait()) {
            return;
        }

        Assert.equal(reason, "unknown");

        await fill([0, 1, 0, 1]);
        await wait(100);
        assertColor((await readScreen()).at(50, 50), [0, 255, 0], "with another device");
    });
}

test("a video that is paused, and one that plays", async (root) => {
    const events = [];
    const open = (left) => new Promise((resolve, reject) => {
        const canvas = new Canvas(100, 100);

        canvas.position = "absolute";
        canvas.left = left;
        root.add(canvas);
        canvas.getContext("2d");

        const video = new Video(canvas);
        video.addEventListener("ready", () => resolve(video));
        video.addEventListener("error", reject);
        video.addEventListener("seek", () => events.push("seek"));
        video.open("AV/short-sound.mp4");
    });
    const paused = await open(0), playing = await open(100);

    paused.position = 0.5;
    playing.play();
    await wait(400);

    const before = await readScreen(), position = playing.position, shown = playing.shownFrames;

    if (await loseAndWait()) {
        assertColor((await readScreen()).at(50, 50), before.at(50, 50).slice(0, 3), "the picture of the one that is paused");
    } else {
        await wait(400);
    }

    Assert(playing.position > position && playing.shownFrames > shown, "The other goes on");
    Assert.equal(events.join(), "seek", "Only the seek that was asked has an event");
    paused.close();
    playing.close();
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
