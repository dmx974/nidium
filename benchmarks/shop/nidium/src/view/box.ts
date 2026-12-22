/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The pieces of a row: native canvases, laid out by Yoga and painted by nidium. No JS runs when one is
    painted, and what they look like (BoxStyle, TextStyle) is shared by every row.
*/

import { ICONS } from "../../../shared/icons.js";

export interface Look {
    readonly layout?: NidiumBoxLayout;
    readonly box?: BoxStyle;
    readonly cursor?: NidiumCursor;
}

export function box({ layout = {}, box: style, cursor }: Look, ...children: (Canvas | Label)[]): Canvas {
    const canvas = new Canvas();

    canvas.setLayout(layout);
    if (style) canvas.setBox(style);
    if (cursor) canvas.cursor = cursor;
    for (const child of children) canvas.add(child instanceof Label ? child.canvas : child);
    return canvas;
}

const FAMILY = "Segoe UI";

export interface Font {
    readonly size: number;
    readonly line: number;
    readonly color: string;
    readonly weight?: number;
    readonly struck?: boolean;
}

/* A text, on |lines| lines at most */
export class Label {
    readonly canvas = new Canvas();
    private readonly paragraph = new Paragraph();
    private readonly styles: TextStyle[];
    private readonly options: NidiumParagraphOptions;
    private shown = "";
    private look = 0;

    constructor(fonts: Font | Font[], { layout = {}, lines = 1 }: { layout?: NidiumBoxLayout; lines?: number } = {}) {
        this.styles = ([] as Font[]).concat(fonts).map(textStyle);
        this.options = { maxLines: lines, ellipsis: "…" };
        this.canvas.setLayout(layout);
        this.canvas.pointerEvents = false;
    }

    /* |look|: which one of its fonts */
    set(text: string, look = 0): void {
        if (text === this.shown && look === this.look) return;
        this.shown = text;
        this.look = look;
        this.paragraph.begin(this.styles[look]!, this.options);
        this.paragraph.text(text);
        this.canvas.setMeasure(this.paragraph);
        this.canvas.setBox(null, this.paragraph);
    }
}

const textStyles = new Map<Font, TextStyle>();

function textStyle(font: Font): TextStyle {
    let style = textStyles.get(font);
    if (!style) {
        style = new TextStyle({
            family: FAMILY, size: font.size, lineHeight: font.line, color: font.color,
            weight: font.weight ?? 400, decoration: font.struck ? 4 : 0
        });
        textStyles.set(font, style);
    }
    return style;
}

/* An icon: its shape is painted again when its colors change, and only then */
export class Icon {
    readonly canvas = new Canvas();
    private stroke: string;
    private fill = "";

    constructor(name: keyof typeof ICONS, size: number, color: string, layout: NidiumBoxLayout = {}) {
        const shape = shapeOf(name);

        this.stroke = color;
        this.canvas.setLayout({ width: size, height: size, ...layout });
        this.canvas.pointerEvents = false;
        this.canvas.ownSurface = false;
        const ctx = this.canvas.getContext("2d")!;
        this.canvas.on("paint", () => {
            this.canvas.clear();
            ctx.save();
            ctx.scale(size / 24, size / 24);
            ctx.lineWidth = 2;
            ctx.lineCap = ctx.lineJoin = "round";
            if (this.fill) {
                ctx.fillStyle = this.fill;
                ctx.fill(shape);
            }
            ctx.strokeStyle = this.stroke;
            ctx.stroke(shape);
            ctx.restore();
        });
    }

    set(stroke: string, fill = ""): void {
        if (stroke === this.stroke && fill === this.fill) return;
        this.stroke = stroke;
        this.fill = fill;
        this.canvas.requestPaint();
    }
}

const shapes = new Map<string, Path2D>();

function shapeOf(name: keyof typeof ICONS): Path2D {
    let shape = shapes.get(name);
    if (!shape) shapes.set(name, shape = new Path2D(ICONS[name]));
    return shape;
}
