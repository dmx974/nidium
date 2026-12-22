/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    BackButton : the way back to the application that ran this one with
    document.run() (a home screen, a launcher), on a phone that has no other.

        const BackButton = require("BackButton");

        BackButton.show();

    A round button of 44 points at the top left of the window, out of what the
    system covers (window.safeAreaInsets), over the application. Nothing is
    shown, and show() returns null, when no application ran this one
    (document.canGoBack()) : an application can always ask for it.

    Options : left, top (from the safe area : 8, 4), color (the arrow),
    background (the disk), onBack (called first, false keeps the application).

    What it returns has the canvas, remove(), and visible : false on the screens
    that have their own way back at the same place. In a standard application
    (dom="standard") it's a <button> of the page.
*/

const SIZE = 44, DISK = 36;

function leave(options) {
    if (options.onBack && options.onBack() === false) {
        return;
    }
    document.back();
}

function place(options) {
    const covered = window.safeAreaInsets || {};

    return {
        left: (covered.left || 0) + (options.left === undefined ? 8 : options.left),
        top: (covered.top || 0) + (options.top === undefined ? 4 : options.top)
    };
}

function follow(move) {
    window.addEventListener("resize", move);
    window.addEventListener("safeareachange", move);
    move();
}

function draw(ctx, options, pressed) {
    const middle = SIZE / 2;

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.beginPath();
    ctx.arc(middle, middle, DISK / 2, 0, Math.PI * 2, false);
    ctx.fillStyle = options.background || "rgba(20, 20, 24, 0.55)";
    ctx.globalAlpha = pressed ? 0.7 : 1;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(middle + 3, middle - 7);
    ctx.lineTo(middle - 4, middle);
    ctx.lineTo(middle + 3, middle + 7);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.strokeStyle = options.color || "#ffffff";
    ctx.stroke();
}

function inPage(options) {
    const button = document.createElement("button");

    button.textContent = "\u2039";
    button.setAttribute("aria-label", "Back");
    button.setAttribute("style", `position: fixed; width: ${DISK}px; height: ${DISK}px; padding: 0 2px 3px 0; border: 1px solid `
        + `rgba(255, 255, 255, 0.18); border-radius: ${DISK / 2}px; font-size: 28px; line-height: 28px; text-align: center; `
        + `color: ${options.color || "#ffffff"}; background-color: ${options.background || "rgba(20, 20, 24, 0.55)"}`);
    button.addEventListener("click", () => leave(options));
    document.body.appendChild(button);
    follow(() => {
        const at = place(options), inside = (SIZE - DISK) / 2;

        button.style.left = `${at.left + inside}px`;
        button.style.top = `${at.top + inside}px`;
    });

    return {
        canvas: null,
        element: button,
        get visible() { return button.style.display != "none"; },
        set visible(visible) { button.style.display = visible ? "" : "none"; },
        remove() { button.remove(); }
    };
}

function overCanvases(options) {
    const canvas = new Canvas(SIZE, SIZE);
    const ctx = canvas.getContext("2d");
    let pressed = false, rounds = 0, removed = false, shown = true;

    canvas.position = "absolute";
    canvas.cursor = "pointer";
    document.canvas.add(canvas);
    draw(ctx, options, false);
    follow(() => {
        const at = place(options);

        canvas.left = at.left;
        canvas.top = at.top;
    });

    const press = (state) => {
        if (pressed != state) {
            pressed = state;
            draw(ctx, options, pressed);
        }
    };

    canvas.addEventListener("mousedown", (e) => {
        e.stopPropagation && e.stopPropagation();
        press(true);
    });
    canvas.addEventListener("mouseup", (e) => {
        const inside = e.layerX >= 0 && e.layerY >= 0 && e.layerX < SIZE && e.layerY < SIZE;

        if (pressed && inside && !e.cancelled) {
            press(false);
            leave(options);
        }
        press(false);
    });
    canvas.addEventListener("mouseout", () => press(false));

    /* An application adds its canvases as its files come : it stays over them */
    const front = setInterval(() => {
        if (removed || ++rounds > 12) {
            clearInterval(front);
        } else {
            canvas.bringToFront();
        }
    }, 400);

    return {
        canvas,
        get visible() { return shown; },
        set visible(visible) {
            shown = !!visible;
            shown ? canvas.show() : canvas.hide();
        },
        remove() {
            removed = true;
            canvas.getParent() && canvas.removeFromParent();
        }
    };
}

function show(options = {}) {
    if (!document.canGoBack || !document.canGoBack()) {
        return null;
    }

    return document.canvas ? overCanvases(options) : inPage(options);
}

module.exports = { show };
