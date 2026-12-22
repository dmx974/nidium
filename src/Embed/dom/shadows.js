/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    box-shadow : the shadows of a box, as the numbers a BoxStyle takes.

    A light that moves gives custom properties to a part of a document, and thousands of boxes have shadows
    that follow them (calc(var(--x) * 2px)). Such a value is parsed once, into a Template : what it gives for
    other values of the properties is then a few multiplications, and no text is made.
*/

import * as values from "./cssvalues.js";

/*
    What a shadow is in the list : x, y, blur, spread, its color (0xAARRGGBB), 1 when it's inside the box. A blur
    under 0, which only a calc() gives, is none for what draws it
*/
const X = 0, Y = 1, BLUR = 2, SPREAD = 3, COLOR = 4, INSET = 5, SIZE = 6;

class Shadows {
    /* |numbers| : SIZE of them for each shadow, the first one above. |template| made them, null for a text */
    constructor(numbers, template) {
        this.numbers = numbers;
        this.template = template;
    }

    /* The computed value of box-shadow : only a template keeps its shadows this way in a style */
    toString() {
        const { pieces, moves } = this.template;
        let text = pieces[0];

        for (let i = 0; i < moves.length; i++) {
            text += this.numbers[moves[i].at] + "px" + pieces[i + 1];
        }

        return text;
    }
}

/* A color as 0xAARRGGBB, null when it isn't one. |current| is the color of the box */
function colorOf(text, current) {
    let parsed = values.parseColor(text);

    if (parsed === values.CURRENT) {
        parsed = values.parseColor(current);
    }

    if (parsed === null || parsed === values.CURRENT) {
        return null;
    }

    return ((Math.round(parsed.a * 255) << 24) | (Math.round(parsed.r) << 16) | (Math.round(parsed.g) << 8)
            | Math.round(parsed.b)) >>> 0;
}

/* A length that is a custom property without unit, times a length : calc(var(--x) * 2px) */
const reMoving = /calc\(\s*var\(\s*(--[\w-]+)\s*\)\s*\*\s*([-+]?(?:\d+\.?\d*|\.\d+))px\s*\)/gi;
/* What takes its place while a text is parsed */
const MARK = "0.0009765625px";
const rePixels = /^[-+]?(?:0|(?:\d+\.?\d*|\.\d+)px)$/i;

/*
    Reads a computed box-shadow : null when it has no shadow. |marks|, when it's given, gets the place of each
    MARK in the list ; what can't be read as it is (a color, a length that isn't in pixels) then gives null
*/
function parse(text, current, marks) {
    const numbers = [];

    for (const item of values.split(text, ",")) {
        const start = numbers.length;
        const found = [];
        let count = 0, color = null, inset = false;

        numbers.push(0, 0, 0, 0, 0, 0);

        for (const token of values.tokens(item)) {
            if (token.toLowerCase() === "inset") {
                inset = true;
            } else if (/^[-+.\d]/.test(token)) {
                if (marks !== null && !rePixels.test(token)) {
                    return null;
                }

                if (count < 4) {
                    if (marks !== null && token === MARK) {
                        found.push(start + count);
                    }

                    numbers[start + count] = parseFloat(token) || 0;
                }

                count++;
            } else {
                color = colorOf(token, current);

                if (color === null && marks !== null) {
                    return null;
                }
            }
        }

        if (color === null && marks === null) {
            color = colorOf(current, current);
        }

        if (count < 2 || color === null) {
            if (marks !== null) {
                return null;
            }

            numbers.length = start;
            continue;
        }

        numbers[start + COLOR] = color;
        numbers[start + INSET] = inset ? 1 : 0;

        if (marks !== null) {
            marks.push(...found);
        }
    }

    return numbers.length === 0 ? null : numbers;
}

/* The shadows of a computed value of box-shadow, null without any. |current| is the color of the box */
function shadowsOf(value, current) {
    if (typeof value == "object") {
        return value;
    }

    if (value === "none" || value === "") {
        return null;
    }

    const numbers = parse(value, current, null);

    return numbers === null ? null : new Shadows(numbers, null);
}

/* {{{ Templates */
const templates = new Map();

/* What a declaration of box-shadow that has var() gives : null when it has to be read as any other one */
function templateOf(text) {
    let template = templates.get(text);

    if (template !== undefined) {
        return template;
    }

    template = null;

    const pieces = [], names = [], moves = [], marks = [];
    let from = 0;

    for (const match of text.matchAll(reMoving)) {
        if (!names.includes(match[1])) {
            names.push(match[1]);
        }

        pieces.push(text.substring(from, match.index));
        moves.push({ at: 0, name: names.indexOf(match[1]), factor: Number(match[2]) });
        from = match.index + match[0].length;
    }

    pieces.push(text.substring(from));

    /* What is left has only lengths in pixels (parse() tells), and no color that depends on the box */
    const rest = pieces.join(MARK);

    if (moves.length > 0 && !/var\(|env\(|calc\(|min\(|max\(|clamp\(|currentcolor/i.test(rest)) {
        const numbers = parse(rest, "", marks);

        if (numbers !== null && marks.length === moves.length) {
            marks.forEach((at, i) => { moves[i].at = at; });
            template = { pieces, names, moves, numbers, factors: new Array(names.length).fill(0) };
        }
    }

    if (templates.size >= 1024) {
        templates.clear();
    }

    templates.set(text, template);

    return template;
}

/* The shadows of |template| for what |lookup| says of its custom properties : null when one isn't a number */
function shadowsFrom(template, lookup) {
    const { names, moves, factors } = template;

    for (let i = 0; i < names.length; i++) {
        const text = lookup(names[i]);
        const number = text === undefined || text === null || text === "" ? NaN : Number(text);

        if (!(Math.abs(number) < Infinity)) {
            return null;
        }

        factors[i] = number;
    }

    const numbers = template.numbers.slice();

    for (let i = 0; i < moves.length; i++) {
        const { at, name, factor } = moves[i];

        /* As every computed length is */
        numbers[at] = Math.round(factors[name] * factor * 10000) / 10000;
    }

    return new Shadows(numbers, template);
}
/* }}} */

/* {{{ Drawing */
/* One array per number of shadows, filled again each time : a BoxStyle reads it at once */
const packs = [];

function pack({ numbers }) {
    const length = numbers.length;
    const packed = packs[length] || (packs[length] = new Float64Array(length));

    for (let i = 0; i < length; i++) {
        packed[i] = numbers[i];
    }

    return packed;
}

/* How far around a box its shadows go */
function reachOf({ numbers }) {
    let reach = 0;

    for (let i = 0; i < numbers.length; i += SIZE) {
        if (numbers[i + INSET] === 0) {
            reach = Math.max(reach, Math.max(numbers[i + BLUR], 0) + numbers[i + SPREAD]
                                    + Math.max(Math.abs(numbers[i + X]), Math.abs(numbers[i + Y])));
        }
    }

    return Math.max(Math.ceil(reach), 0);
}

/* Draws the shadows that are around a box (the ones that are inside it with |inset|) : the last one first */
function draw(ctx, { numbers }, inset, x, y, width, height, radius) {
    for (let i = numbers.length - SIZE; i >= 0; i -= SIZE) {
        if ((numbers[i + INSET] === 1) === inset) {
            const color = numbers[i + COLOR];
            const hex = (((color << 8) | (color >>> 24)) >>> 0).toString(16).padStart(8, "0");

            ctx.boxShadow(x, y, width, height, radius, numbers[i + X], numbers[i + Y], Math.max(numbers[i + BLUR], 0),
                          numbers[i + SPREAD], "#" + hex, inset);
        }
    }
}
/* }}} */

export { shadowsOf, templateOf, shadowsFrom, pack, reachOf, draw };
