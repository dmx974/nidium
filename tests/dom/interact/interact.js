/*
    What a display of the document has to do for somebody who uses it : the mouse becomes the events
    of the DOM, with :hover and :active, a click, the cursor ; a box scrolls ; a field is typed in ; an
    image and a <canvas> show. Only through what an application can ask : pixels of the window, events,
    the geometry elements tell. Prints "INTERACT <passed>/<checks>" : every display has to pass them all.
*/
let screen = null;
let passed = 0, checks = 0;
/* A phone shows the application on its whole screen, whatever size it asks for, and is used with fingers */
const phone = require("OS").platform == "ios";

function frames(count) {
    return new Promise((done) => {
        const step = () => (--count <= 0 ? done() : requestAnimationFrame(step));

        requestAnimationFrame(step);
    });
}

async function draw() {
    await frames(5);
    screen = document.getScreenData();
}

function color(x, y) {
    const ratio = screen.width / innerWidth;
    const i = (Math.round(y * ratio) * screen.width + Math.round(x * ratio)) * 4;

    return [screen.data[i], screen.data[i + 1], screen.data[i + 2]];
}

function pixel(x, y) {
    return color(x, y).join(",");
}

/* The first x of a row, from |from| to |to|, where the pixel is this color : -1 for none */
function find(y, from, to, expected) {
    for (let x = from; x < to; x++) {
        if (pixel(x, y) === expected) {
            return x;
        }
    }

    return -1;
}

function check(what, value, expected) {
    checks++;

    if (value === expected) {
        passed++;
    } else {
        console.log(`  FAIL ${what}: ${value}, expected ${expected}`);
    }
}

window.addEventListener("load", async () => {
    try {
        /* The canvas of the window gets the events of the mouse : what nidium does with a real one */
        const boxOf = (node) => node[Object.getOwnPropertySymbols(node).find((symbol) => symbol.description == "box")];
        const viewport = boxOf(document).canvas;
        /*
            |over| : the element that is there, and where its box is. Nidium says which canvas an event of
            the mouse is on : a display whose boxes are canvases of JS reads it, the others find the element
            from the place.
        */
        const mouse = (type, x, y, over = null, left = 0, top = 0) => {
            const box = over === null ? undefined : boxOf(over);

            viewport.fireEvent(type, { x, y, which: 1, target: box === undefined ? viewport : box.canvas,
                                       layerX: x - left, layerY: y - top });
        };
        const $ = (id) => document.getElementById(id);
        const button = $("btn"), field = $("field"), scroller = $("scroller"), link = $("link");
        const seen = [];

        for (const type of ["mouseenter", "mouseleave", "mousedown", "mouseup", "click", "pointerdown", "mousemove"]) {
            button.addEventListener(type, (e) => seen.push(`${type}@${e.offsetX},${e.offsetY}`));
        }

        document.getScreenData();
        await draw();

        /* {{{ Boxes */
        check("a button", pixel(50, 25), "0,0,200");
        check("a gradient, from red", color(12, 65)[0] > 200 && color(12, 65)[2] < 60, true);
        check("to blue", color(108, 65)[2] > 200 && color(108, 65)[0] < 60, true);
        check("a background placed at the center of its box", color(250, 30)[0] > 200 && color(250, 30)[2] < 60, true);
        check("and away from it", color(232, 12)[2] > 200 && color(232, 12)[0] < 60, true);
        /* The window has the size the document asks for, but on a phone, where it has the one of the screen */
        const wide = phone ? window.innerWidth : 400;

        check("the size of a box", `${$("sized").clientWidth}x${$("sized").clientHeight}`, `${Math.round(wide / 2 - 6)}x14`);
        check("a text clamped to two lines", $("clamp").clientHeight, 40);
        check("the size of the document", document.documentElement.clientWidth, wide);
        /* }}} */

        /* {{{ The mouse */
        mouse("mousemove", 50, 25, button, 10, 10);
        await draw();
        check("hover", pixel(50, 25), "0,200,0");
        check("enter", seen.join(" "), "mouseenter@40,15 mousemove@40,15");
        /* On the canvas that is under the mouse : the one of the box, or of the window when nidium has the boxes */
        check("the cursor of what is hovered", (boxOf(button) || boxOf(document)).canvas.cursor, "pointer");

        mouse("mousedown", 50, 25, button, 10, 10);
        await draw();
        check("active", pixel(50, 25), "200,0,0");
        mouse("mouseup", 50, 25, button, 10, 10);
        await draw();
        check("released", pixel(50, 25), "0,200,0");
        check("a click", seen.slice(2).join(" "), "pointerdown@40,15 mousedown@40,15 mouseup@40,15 click@40,15");

        mouse("mousemove", 300, 25);
        await draw();
        check("not hovered anymore", pixel(50, 25), "0,0,200");
        check("leave", seen[seen.length - 1].startsWith("mouseleave"), true);
        check("the cursor of nothing", viewport.cursor, "default");

        /* A link in a text : where it is, its gray background tells */
        const texts = [];
        const at = find(350, 10, 300, "200,200,200");

        link.addEventListener("click", (e) => {
            texts.push("link");
            e.preventDefault();
        });
        $("text").addEventListener("click", () => texts.push("text"));

        check("a link in a text is drawn", at > 60, true);
        mouse("mousemove", at + 3, 350, $("text"), 10, 340);
        await draw();
        check("and hovered", `${document.querySelector("#link:hover") === link} ${pixel(at + 1, 342)}`, "true 255,255,0");
        mouse("mousedown", at + 3, 350, $("text"), 10, 340);
        mouse("mouseup", at + 3, 350, $("text"), 10, 340);
        check("and clicked, then what has it", texts.join(" "), "link text");
        mouse("mousemove", 300, 25);
        /* }}} */

        /* {{{ A class that takes the gradient away, and gives it back */
        $("grad").className = "at plain";
        await draw();
        check("no gradient anymore", pixel(60, 65), "9,8,7");
        $("grad").className = "at";
        await draw();
        check("the gradient again", color(12, 65)[0] > 200 && color(108, 65)[2] > 200, true);
        /* }}} */

        /* {{{ A field */
        const dark = (left, right, top, bottom) => {
            for (let y = top; y < bottom; y++) {
                for (let x = left; x < right; x++) {
                    const [r, g, b] = color(x, y);

                    if (r < 100 && g < 100 && b < 100) {
                        return true;
                    }
                }
            }

            return false;
        };

        check("the value of a field is drawn", dark(13, 50, 93, 112), true);
        check("on its background", pixel(150, 102), "255,255,255");
        mouse("mousedown", 100, 102, field, 10, 90);
        mouse("mouseup", 100, 102, field, 10, 90);
        await draw();
        check("a field that is clicked has the focus", document.activeElement === field, true);
        check("and its outline", pixel(8, 102), "255,0,255");

        const inputs = [];

        field.addEventListener("input", (e) => inputs.push(e.inputType));
        field.setSelectionRange(3, 3);
        window.fireEvent("keypress", { char: "d" });
        window.fireEvent("keypress", { char: "e" });
        check("typing", `${field.value} ${inputs.join(" ")}`, "abcde insertText insertText");
        window.fireEvent("keydown", { keyCode: 8 });
        check("deleting", field.value, "abcd");
        /* What the keyboard of a screen does when its caret is moved, or a word corrected */
        window._systemEvent("textselect", 1, 3);
        check("the system selects in the field", `${field.selectionStart} ${field.selectionEnd}`, "1 3");
        mouse("mousedown", 300, 500);
        mouse("mouseup", 300, 500);
        await draw();
        check("a press elsewhere takes the focus", document.activeElement === field, false);
        check("and the outline", pixel(8, 102), "240,240,240");
        /* }}} */

        /* {{{ Scrolling */
        let scrolls = 0;

        scroller.addEventListener("scroll", () => scrolls++);
        check("what a box scrolls", `${scroller.clientHeight} ${scroller.scrollHeight} ${scroller.scrollTop}`, "100 240 0");
        check("its first row", pixel(100, 150), "255,255,255");
        /* A notch of a wheel, towards the user */
        window.scrollWheel(100, 170, 0, 40, 1, 0);
        await draw();
        check("the wheel scrolls it", `${scroller.scrollTop} ${scrolls > 0}`, "40 true");
        check("the second row is at its top", pixel(100, 150), "200,220,255");
        scroller.scrollTop = 1000;
        await draw();
        check("kept in its limits", scroller.scrollTop, 140);
        scroller.scrollTop = 0;
        await draw();
        check("and back", `${scroller.scrollTop} ${pixel(100, 150)}`, "0 255,255,255");

        /* Its bar : shown while it scrolls, then under the mouse, where a press beside its thumb is a page */
        window.scrollWheel(100, 170, 0, 40, 1, 0);
        await draw();
        check("a bar shows while it scrolls", pixel(205, 150) !== pixel(100, 150), true);
        await new Promise((done) => setTimeout(done, 1500));
        await draw();
        check("and goes", pixel(205, 150), pixel(100, 150));
        mouse("mousemove", 205, 180, scroller, 10, 130);
        await draw();
        check("it comes back under the mouse, on a track", pixel(197, 225) !== pixel(100, 225), true);
        mouse("mousedown", 205, 225, scroller, 10, 130);
        mouse("mouseup", 205, 225, scroller, 10, 130);
        await draw();
        check("a press under its thumb is a page", scroller.scrollTop, 130);
        check("which nothing else gets", document.activeElement === document.body || document.activeElement === null, true);

        /* scrollIntoView() : rows of 40, a box of 100 that scrolls up to 140 */
        const rows = scroller.children;

        rows[5].scrollIntoView();
        await draw();
        check("scrollIntoView(), in its limits", scroller.scrollTop, 140);
        rows[0].scrollIntoView({ block: "nearest" });
        await draw();
        check("nearest, above", scroller.scrollTop, 0);
        rows[2].scrollIntoView({ block: "center" });
        await draw();
        check("center", scroller.scrollTop, 50);
        rows[3].scrollIntoView({ block: "nearest" });
        await draw();
        check("nearest, below", scroller.scrollTop, 60);
        rows[3].scrollIntoView({ block: "nearest" });
        await draw();
        check("nearest, already seen", scroller.scrollTop, 60);
        rows[2].scrollIntoView(false);
        await draw();
        check("false is the end", scroller.scrollTop, 20);

        /* A span has no box of its own : it's where its text is */
        const far = document.createElement("div");

        far.innerHTML = "a line <span>and a span</span>";
        scroller.appendChild(far);
        far.firstElementChild.scrollIntoView();
        await draw();
        check("a span that was just added", scroller.scrollTop, 180);
        far.remove();
        scroller.scrollTop = 0;
        await draw();

        /* {{{ What the system says of where the application is shown */
        const safe = $("safe"), was = window.colorScheme;
        const told = [];

        check("prefers-color-scheme is window.colorScheme",
              `${matchMedia("(prefers-color-scheme: dark)").matches} ${matchMedia("(prefers-color-scheme: light)").matches}`,
              `${was === "dark"} ${was === "light"}`);
        const covered = window.safeAreaInsets;

        if (phone) {
            check("a phone has a coarse pointer that doesn't hover", matchMedia("(pointer: coarse) and (hover: none)").matches, true);
            check("and says what of its screen is covered",
                  ["top", "right", "bottom", "left"].every((side) => typeof covered[side] == "number" && covered[side] >= 0), true);
        } else {
            check("a desktop has a fine pointer that hovers", matchMedia("(pointer: fine) and (hover: hover)").matches, true);
            check("and nothing of its window is covered", JSON.stringify(covered), `{"top":0,"right":0,"bottom":0,"left":0}`);
        }

        check("env() with what the system covers",
              ["padding-top", "padding-left", "margin-bottom", "border-left-width"].map((name) => getComputedStyle(safe)[name]).join(" "),
              `${covered.top}px 7px ${covered.bottom + 1}px 0px`);

        /* A list that is only listened to : nothing else refers to it */
        matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => told.push(`list ${event.matches}`));
        window.addEventListener("colorschemechange", () => told.push(`window ${window.colorScheme}`));

        if (typeof gc == "function") {
            await new Promise((done) => setTimeout(done, 0));
            gc();
        }

        window._systemEvent("colorscheme", was === "dark" ? 0 : 1);
        await draw();
        check("the system changes its appearance", told.join(", "),
              was === "dark" ? "list false, window light" : "list true, window dark");
        check("the rules of the other one apply", getComputedStyle(safe).backgroundColor,
              was === "dark" ? "rgb(1, 1, 1)" : "rgb(2, 2, 2)");
        check("and are drawn", pixel(15, 480), was === "dark" ? "1,1,1" : "2,2,2");
        window._systemEvent("colorscheme", was === "dark" ? 1 : 0);
        await draw();
        check("and back", `${told.length} ${window.colorScheme} ${getComputedStyle(safe).backgroundColor}`,
              `4 ${was} ${was === "dark" ? "rgb(2, 2, 2)" : "rgb(1, 1, 1)"}`);

        let areas = 0;

        window.addEventListener("safeareachange", () => areas++);
        safe.style.paddingRight = "env(safe-area-inset-right, 3px)";
        window._systemEvent("safearea", 47, 5, 34, 0);
        await draw();
        check("the system covers the edges of the window",
              `${areas} ${window.safeAreaInsets.top} ${window.safeAreaInsets.bottom}`, "1 47 34");
        check("env() follows, in a rule and in a style attribute",
              ["padding-top", "padding-left", "margin-bottom", "padding-right"].map((name) => getComputedStyle(safe)[name]).join(" "),
              "47px 7px 35px 5px");
        check("and the box is laid out again", safe.clientHeight, 67);
        window._systemEvent("safearea", 0, 0, 0, 0);
        await draw();
        check("nothing is covered anymore", `${areas} ${getComputedStyle(safe).paddingTop} ${getComputedStyle(safe).paddingRight} ${safe.clientHeight}`,
              "2 0px 0px 20");
        safe.style.paddingRight = "";

        const keyboards = [];

        window.addEventListener("keyboardchange", (event) => keyboards.push(`${event.duration} ${JSON.stringify(window.keyboardRect)}`));
        window._systemEvent("keyboard", 0, 400, 400, 200);
        window._systemEvent("keyboard", 0, 0, 0, 0);
        check("the keyboard of a screen comes and goes", keyboards.join(" "),
              `0.25 {"x":0,"y":400,"width":400,"height":200} 0.25 {"x":0,"y":0,"width":0,"height":0}`);

        window.keyboardResize = "none";
        check("what the window does meanwhile is chosen", window.keyboardResize, "none");
        window.keyboardResize = "animated";

        /* No haptics behind a desktop : a pattern of the web is asked as on a phone, and answered false */
        const buzzes = [];
        const haptic = Object.getOwnPropertyDescriptor(globalThis, "haptic");

        globalThis.haptic = (events) => {
            buzzes.push(...events.map((event) => `${event.time}+${event.duration}`));
            return true;
        };
        const vibrated = [navigator.vibrate([100, 50, 200]), navigator.vibrate(0), navigator.vibrate([])];

        if (haptic) {
            Object.defineProperty(globalThis, "haptic", haptic);
        } else {
            delete globalThis.haptic;
        }
        check("navigator.vibrate() is a pattern of the haptics of the window", `${vibrated} ${buzzes} ${navigator.vibrate(100)}`,
              "true,false,false 0+0.1,0.15+0.2 false");

        /* A desktop has a keyboard : nothing to show, and the fields draw their caret */
        window.startTextInput({ type: "email", enterKey: "go", autocapitalize: "none", autocorrect: false, multiline: false });
        window.setTextInputState("abc", 1, 2);
        check("the field draws its caret itself", window.setTextInputLayout(null, null, 0, 0), false);
        window.stopTextInput();
        /* }}} */

        /* {{{ Fingers (window.touch() : as a touch screen gives them) */
        const seen2 = [];
        const record = (event) => seen2.push(event.pointerType ? `${event.type}:${event.pointerType}${event.isPrimary ? "" : "2"}` : event.type);
        const kinds = ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchend", "touchmove", "touchcancel",
                       "mousedown", "mouseup", "click"];

        for (const kind of kinds) {
            button.addEventListener(kind, record);
        }

        await draw();
        window.touch("start", 1, 50, 25);
        window.touch("end", 1, 50, 25);
        await draw();
        /* As a browser does for a quick tap : the pointer and the touches, then the mouse (at the frame) */
        check("a tap", seen2.join(" "), "pointerdown:touch touchstart pointerup:touch touchend mousedown mouseup click");

        /* Kept by the document : no mouse */
        seen2.length = 0;
        const keep = (event) => event.preventDefault();

        button.addEventListener("touchstart", keep);
        window.touch("start", 1, 50, 25);
        window.touch("end", 1, 50, 25);
        await draw();
        check("a touchstart prevented makes no mouse", seen2.join(" "), "pointerdown:touch touchstart pointerup:touch touchend");
        button.removeEventListener("touchstart", keep);

        seen2.length = 0;
        button.style.touchAction = "none";
        await draw();
        window.touch("start", 1, 50, 25);
        window.touch("end", 1, 50, 25);
        await draw();
        check("touch-action: none makes no mouse", seen2.join(" "), "pointerdown:touch touchstart pointerup:touch touchend");
        button.style.touchAction = "";

        /* A second finger : another pointer, not the primary one */
        seen2.length = 0;
        const touched = [];

        button.addEventListener("touchstart", (event) => touched.push(`${event.touches.length}/${event.changedTouches[0].identifier}`));
        window.touch("start", 1, 50, 25);
        window.touch("start", 2, 60, 25);
        window.touch("end", 2, 60, 25);
        window.touch("end", 1, 50, 25);
        await draw();
        check("two fingers", seen2.filter((one) => one.startsWith("pointerdown")).join(" "), "pointerdown:touch pointerdown:touch2");
        check("their touches", touched.join(" "), "1/1 2/2");

        /* A long press : the menu, and no click */
        seen2.length = 0;
        button.addEventListener("contextmenu", record);
        window.touch("start", 1, 50, 25);
        await new Promise((done) => setTimeout(done, 650));
        window.touch("end", 1, 50, 25);
        await draw();
        check("a long press", seen2.filter((one) => one.startsWith("contextmenu") || one === "click").join(" "), "contextmenu:touch");

        /* A finger that drags the box that scrolls : it scrolls, its pointer is cancelled, its touches go on */
        const moved = [];

        scroller.scrollTop = 0;
        await draw();
        scroller.addEventListener("pointercancel", (event) => moved.push(event.type));
        scroller.addEventListener("touchmove", () => moved.length < 3 && moved.push("touchmove"));
        window.touch("start", 1, 100, 200);

        for (let y = 190; y >= 140; y -= 10) {
            window.touch("move", 1, 100, y);
            await draw();
        }

        window.touch("end", 1, 100, 140);
        await draw();
        check("a finger scrolls", scroller.scrollTop > 20, true);
        check("its pointer is cancelled, its touches go on", moved.includes("pointercancel") && moved.includes("touchmove"), true);

        /* touch-action along one axis : a finger that goes along the other one drags, its pointer goes on */
        const upwards = async () => {
            window.touch("start", 1, 100, 200);

            for (let y = 190; y >= 140; y -= 10) {
                window.touch("move", 1, 100, y);
                await draw();
            }

            window.touch("end", 1, 100, 140);
            await draw();
        };
        const panMoves = [];
        const countMove = (event) => panMoves.push(event.type);

        /* (A finger that comes down stops what the one before threw) */
        window.touch("start", 1, 100, 200);
        window.touch("end", 1, 100, 200);
        await draw();
        scroller.addEventListener("pointermove", countMove);
        scroller.scrollTop = 0;
        scroller.style.touchAction = "pan-x";
        moved.length = 0;
        await draw();
        await upwards();
        check("touch-action: pan-x, a finger that goes up scrolls nothing", scroller.scrollTop, 0);
        check("its pointer goes on", !moved.includes("pointercancel") && panMoves.length > 3, true);
        scroller.style.touchAction = "pan-y";
        await draw();
        await upwards();
        check("touch-action: pan-y, it scrolls", scroller.scrollTop > 20, true);
        scroller.style.touchAction = "";
        scroller.removeEventListener("pointermove", countMove);

        /* A finger gives the focus when it lifts from a tap : one that scrolls from a field doesn't focus it */
        const inner = document.createElement("input");

        inner.style.cssText = "display: block; width: 150px; height: 40px; border: 0; padding: 0; margin: 0;";
        scroller.insertBefore(inner, scroller.children[1]);

        /*
            What stops the scroll the finger before threw, next to the field (which is 150 wide) : on a
            machine slow enough for that scroll to have ended, it's a tap, which focuses what it's on
            (a macOS runner of the CI, where these two checks failed while the tap was on the field)
        */
        const stop = () => {
            window.touch("start", 1, 180, 200);
            window.touch("end", 1, 180, 200);
        };

        stop();
        scroller.scrollTop = 0;
        await draw();
        await upwards();
        check("a finger that scrolls from a field doesn't focus it", `${scroller.scrollTop > 20} ${document.activeElement === inner}`, "true false");
        stop();
        scroller.scrollTop = 0;
        await draw();
        window.touch("start", 1, 100, 200);
        await draw();
        check("nor does one that comes down on it", document.activeElement === inner, false);
        window.touch("end", 1, 100, 200);
        await draw();
        check("a tap does", document.activeElement === inner, true);
        scroller.scrollTop = 0;
        await draw();
        window.touch("start", 1, 100, 225);

        for (let y = 215; y >= 165; y -= 10) {
            window.touch("move", 1, 100, y);
            await draw();
        }

        window.touch("end", 1, 100, 165);
        await draw();
        check("a finger that scrolls elsewhere leaves the focus where it is", `${scroller.scrollTop > 20} ${document.activeElement === inner}`, "true true");
        inner.remove();
        window.touch("start", 1, 100, 200);
        window.touch("end", 1, 100, 200);
        scroller.scrollTop = 0;
        await draw();
        /* }}} */

        /* {{{ setPointerCapture() : the pointer events go to what captured it, until it's let go */
        const captured = [];
        const capture = (event) => button.setPointerCapture(event.pointerId);
        const note = (event) => captured.push(`${event.type}:${event.target === button ? "btn" : "other"}`);
        const noted = ["gotpointercapture", "lostpointercapture", "pointermove", "pointerup"];

        mouse("mousemove", 50, 25, button, 10, 10);
        await draw();
        button.addEventListener("pointerdown", capture);

        for (const kind of noted) {
            document.addEventListener(kind, note);
        }

        mouse("mousedown", 50, 25, button, 10, 10);
        mouse("mousemove", 300, 300);
        const held = button.hasPointerCapture(1);

        mouse("mouseup", 300, 300);
        await draw();
        check("a captured pointer", `${held} ${captured.join(" ")}`,
              "true gotpointercapture:btn pointermove:btn pointerup:btn lostpointercapture:btn");
        check("let go once the button is up", button.hasPointerCapture(1), false);

        let refused = "";

        try {
            button.setPointerCapture(42);
        } catch (error) {
            refused = error.name;
        }

        check("a pointer that isn't there", refused, "NotFoundError");
        button.removeEventListener("pointerdown", capture);

        for (const kind of noted) {
            document.removeEventListener(kind, note);
        }
        /* }}} */
        mouse("mousemove", 300, 25);
        scroller.scrollTop = 0;
        await draw();
        /* }}} */

        /* {{{ What scripts ask of a style */
        const asked = getComputedStyle($("sized"));

        /* A percentage stays one : the computed value, not what the layout made of it */
        check("a computed value", `${asked.width} ${asked.height} ${asked.borderTopWidth} ${asked.boxSizing} ${asked.display}`, "50% 20px 3px border-box block");
        check("a shorthand", asked.padding, "5px");
        $("sized").style.setProperty("--tone", "rgb(1, 2, 3)");
        $("sized").style.width = "120px";
        check("known at once, without a frame", `${asked.width} ${asked.getPropertyValue("--tone")}`, "120px rgb(1, 2, 3)");
        $("sized").style.width = "";
        check("the one of the cursor", getComputedStyle(button).cursor, "pointer");

        /* Pseudo-elements : what the rules about one give, on what it inherits from its element */
        const before = getComputedStyle($("sized"), "::before"), after = getComputedStyle($("sized"), "::after");

        check("a pseudo-element", `${before.color} ${before.content} ${before.fontSize}`, 'rgb(1, 2, 3) "x" 14px');
        check("one no rule is about", `${after.color} ${after.fontSize} ${after.width}`, "rgb(0, 0, 0) 14px auto");
        check("the placeholder of a field", getComputedStyle(field, "::placeholder").color, "rgb(9, 9, 9)");
        check("with one colon, the ones that had one", getComputedStyle($("sized"), ":before").color, "rgb(1, 2, 3)");
        check("what isn't a pseudo-element has no style", `[${getComputedStyle($("sized"), "::nothing").color}]`, "[]");
        /* }}} */

        /* {{{ The name the web clamps a text with */
        $("clamp").style.cssText = "-webkit-line-clamp: 1";
        await draw();
        check("-webkit-line-clamp, in the style of an element", $("clamp").clientHeight, 20);
        /* }}} */

        /* {{{ What a window without title bar is dragged from */
        check("app-region: drag moves the window", `${window.dragsWindowAt(290, 395)} ${window.dragsWindowAt(20, 400)}`, "true true");
        check("but not a button in it", window.dragsWindowAt(130, 395), false);
        check("nor what is beside", window.dragsWindowAt(350, 395), false);
        $("bar").style.appRegion = "no-drag";
        await draw();
        check("a region that isn't one anymore", window.dragsWindowAt(290, 395), false);
        /* }}} */

        /* {{{ An image, a <canvas> */
        const picture = $("pic"), bitmap = $("draw");

        if (!picture.complete) {
            await new Promise((done) => picture.addEventListener("load", done));
        }

        const ctx = bitmap.getContext("2d");

        ctx.fillStyle = "rgb(0, 128, 0)";
        ctx.fillRect(0, 0, 30, 30);
        await draw();

        check("an image has its size", `${picture.clientWidth}x${picture.clientHeight}`, "40x20");
        check("and is drawn", pixel(20, 250) !== "240,240,240", true);
        check("not beside", pixel(60, 250), "240,240,240");
        check("a <canvas> has its size", `${bitmap.clientWidth}x${bitmap.clientHeight}`, "60x30");
        check("what is drawn on it", pixel(20, 285), "0,128,0");
        check("its background beside", pixel(60, 285), "255,255,0");
        /* }}} */
    } catch (e) {
        console.log("  FAIL exception: " + e + "\n" + e.stack);
    }

    console.log(`INTERACT ${passed}/${checks}`);
    process.exit(0);
});
