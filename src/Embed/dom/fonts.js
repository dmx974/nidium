/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The fonts the generic families of CSS are, as each system names them :
    "monospace" is a font of no system, macOS has to be asked for Menlo and
    Windows for Consolas. A name the system doesn't know gives its default
    font, so a table of another system makes "monospace" a proportional font.

    On Linux fontconfig knows the generic families of CSS itself : only the
    ones it doesn't know (the "ui-" ones, the names of the system font) are
    named there.
*/

import OS from "OS";

const platform = `${OS.platform}`.toLowerCase();
const mac = ["mac", "osx", "darwin", "ios"].includes(platform);
const windows = platform.startsWith("win");

/* The names of the font of the system, in the stylesheets of the web */
const system = ["system-ui", "ui-sans-serif", "-apple-system", "blinkmacsystemfont"];

function named(table, names, font) {
    for (const name of names) {
        table[name] = font;
    }

    return table;
}

/* For the text of a document */
let text;
/* For the 2D context of a <canvas> */
let context;
/* The font of a text that names none */
let fallback;

if (mac) {
    /* The font of the system (San Francisco) has no family that is listed : CoreText knows it by these names */
    text = named({
        "serif": "Times New Roman", "monospace": "Menlo", "ui-monospace": ".AppleSystemUIFontMonospaced",
        "cursive": "Apple Chancery", "sans-serif": "Helvetica Neue"
    }, system, ".AppleSystemUIFont");
    context = named({
        "serif": "Times New Roman", "monospace": "Menlo", "ui-monospace": "Menlo", "cursive": "Apple Chancery",
        "fantasy": "Papyrus", "sans-serif": "Helvetica Neue", "ui-serif": "Times New Roman",
        "ui-rounded": "Helvetica Neue"
    }, system, "Helvetica Neue");
    fallback = "Helvetica Neue";
} else if (windows) {
    /* What the browsers have there */
    text = context = named({
        "serif": "Times New Roman", "sans-serif": "Arial", "monospace": "Consolas", "ui-monospace": "Consolas",
        "cursive": "Comic Sans MS", "fantasy": "Impact", "ui-serif": "Times New Roman", "ui-rounded": "Segoe UI"
    }, system, "Segoe UI");
    fallback = "Arial";
} else {
    text = context = named({ "ui-monospace": "monospace", "ui-serif": "serif", "ui-rounded": "sans-serif" },
                           system, "sans-serif");
    fallback = "sans-serif";
}

export { text, context, fallback };
