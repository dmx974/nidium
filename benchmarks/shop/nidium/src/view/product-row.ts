/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* A row: made once, then given another product each time it comes back. Only what differs is given */

import { shadowList, type Direction } from "../../../../shared/relief.js";
import { COLORS, type Product } from "../../../shared/catalog.js";
import { CARD_COLORS, MATERIALS, cardStep } from "../../../shared/materials.js";
import { GOLD, GREEN, INK, MUTED, OFF, PICTURE, RED, ROW, rgb, wall } from "../../../shared/theme.js";
import { Icon, Label, box, type Font } from "./box.ts";

export type Action = "like" | "share" | "add";

/* {{{ What every row shares */
const FONTS = {
    maker: { size: 11, line: 14, weight: 600, color: GREEN },
    small: { size: 11, line: 14, color: MUTED },
    title: { size: 16, line: 22, weight: 700, color: INK },
    description: { size: 12, line: 16, color: MUTED },
    delivery: { size: 11, line: 14, color: GREEN },
    low: { size: 11, line: 14, color: RED },
    price: { size: 19, line: 24, weight: 700, color: INK },
    before: { size: 12, line: 16, color: MUTED, struck: true },
    off: { size: 12, line: 16, weight: 700, color: RED },
    likes: { size: 12, line: 16, weight: 600, color: INK }
} satisfies Record<string, Font>;

const CHIP = "#edf3ef", CHIP_LOW = "#fbeae6", KEY = "#eef0ed";
const PAINTS = COLORS.map(({ rgb: color }) => rgb(color));
const WALLS = COLORS.map(({ rgb: color }) => wall(color));

const FILL = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 } as const;
const LINE = { flexDirection: "row", alignItems: "center", flexShrink: 0 } as const;
const ACTION_LAYOUT = { ...LINE, columnGap: 5, height: 28, paddingLeft: 8, paddingRight: 8 } as const;
const CHIP_LAYOUT = { ...LINE, columnGap: 4, height: 18, marginLeft: 6, paddingLeft: 7, paddingRight: 7 } as const;
/* }}} */

export class ProductRow {
    index = -1;
    readonly canvas: Canvas;

    product: Product | null = null;
    private direction: Direction = { sx: 0, sy: 0 };
    private readonly card: Canvas;
    private readonly chip = box({ layout: CHIP_LAYOUT });
    private readonly keys: Canvas[];
    private picture: Image | null = null;
    private readonly frame = new Canvas();
    /* What is around the picture: a canvas that draws something itself isn't a box */
    private readonly hollow = box({ layout: { position: "absolute", left: 0, top: 0, width: PICTURE, height: PICTURE } });
    private readonly maker = new Label(FONTS.maker, { layout: FILL });
    private readonly reference = new Label(FONTS.small);
    private readonly title = new Label(FONTS.title, { layout: { height: 22 } });
    private readonly description = new Label(FONTS.description, { layout: { height: 32 }, lines: 2 });
    private readonly stars = [0, 1, 2, 3, 4].map(() => new Icon("star", 13, OFF));
    private readonly reviews = new Label(FONTS.small, { layout: { ...FILL, marginLeft: 6 } });
    private readonly delivery = new Label(FONTS.delivery);
    private readonly stockText = new Label([FONTS.delivery, FONTS.low]);
    private readonly stock = box({ layout: CHIP_LAYOUT }, this.stockText);
    private readonly price = new Label(FONTS.price, { layout: { height: 24 } });
    private readonly before = new Label(FONTS.before);
    private readonly off = new Label(FONTS.off);
    private readonly swatches = [0, 1, 2].map(() => box({ layout: { width: 12, height: 12 } }));
    private readonly heart = new Icon("heart", 15, INK);
    private readonly likes = new Label(FONTS.likes);

    constructor(act: (action: Action, row: ProductRow) => void) {
        const action = (name: Action, ...children: (Canvas | Label)[]): Canvas => {
            const button = box({ layout: ACTION_LAYOUT, cursor: "pointer" }, ...children);
            button.on("mouseup", () => act(name, this));
            return button;
        };

        this.paintPicture();
        this.chip.add(new Icon("truck", 12, GREEN).canvas);
        this.chip.add(this.delivery.canvas);
        this.keys = [
            action("like", this.heart.canvas, this.likes),
            action("share", new Icon("share-2", 15, INK).canvas),
            action("add", new Icon("shopping-cart", 15, "#ffffff").canvas)
        ];
        this.card = box({ layout: { flexDirection: "row", columnGap: 14, height: 108, paddingTop: 10, paddingRight: 14, paddingBottom: 10, paddingLeft: 10 } },
            box({ layout: { position: "relative", flexShrink: 0 } }, this.hollow, this.frame),
            box({ layout: { flexDirection: "column", ...FILL } },
                box({ layout: { ...LINE, height: 14 } }, this.maker, this.reference),
                this.title,
                this.description,
                box({ layout: { ...LINE, height: 20 } }, ...this.stars.map((star) => star.canvas), this.reviews, this.chip, this.stock)),
            box({ layout: { flexDirection: "column", alignItems: "flex-end", width: 124, flexShrink: 0 } },
                this.price,
                box({ layout: { ...LINE, columnGap: 6, height: 16 } }, this.before, this.off),
                box({ layout: { ...LINE, columnGap: 5, height: 12, marginTop: 2 } }, ...this.swatches),
                box({ layout: { ...LINE, columnGap: 6, height: 28, marginTop: 6 } }, ...this.keys)));
        this.canvas = box({ layout: { height: ROW, width: "100%", paddingTop: 4, paddingRight: 14, paddingBottom: 8, paddingLeft: 4 } }, this.card);
    }

    get pictured(): boolean {
        return this.picture !== null;
    }

    show(index: number, product: Product, liked: boolean, picture: Image | null): void {
        this.index = index;
        this.product = product;
        this.maker.set(product.maker);
        this.reference.set(product.reference);
        this.title.set(product.title);
        this.description.set(product.description);
        this.stars.forEach((star, i) => {
            const color = i * 2 < product.stars - 1 ? GOLD : OFF;
            star.set(color, color);
        });
        this.reviews.set(product.reviews);
        this.delivery.set(product.delivery);
        this.stockText.set(product.stock, product.low ? 1 : 0);
        this.price.set(product.price);
        this.before.set(product.before);
        this.off.set(product.off);
        this.like(liked);
        this.setPicture(picture);
        this.relief();
    }

    /* Which way its shadows go */
    light(direction: Direction): void {
        if (direction.sx === this.direction.sx && direction.sy === this.direction.sy) return;
        this.direction = direction;
        this.relief();
    }

    private relief(): void {
        const { direction, product } = this;
        const style = (material: keyof typeof MATERIALS, background: string, radius: number): BoxStyle =>
            new BoxStyle({ background, radius, shadows: shadowList(MATERIALS[material], direction) });
        const chip = style("chip", CHIP, 9), key = style("key", KEY, 14);

        this.card.setBox(style("card", CARD_COLORS[cardStep(direction)]!, 16));
        this.hollow.setBox(style("frame", WALLS[product!.color]!, 10));
        this.chip.setBox(chip);
        this.stock.setBox(product!.low ? style("chip", CHIP_LOW, 9) : chip);
        this.swatches.forEach((swatch, i) => swatch.setBox(style("bead", PAINTS[product!.swatches[i]!]!, 6)));
        this.keys[0]!.setBox(key);
        this.keys[1]!.setBox(key);
        this.keys[2]!.setBox(style("key", GREEN, 14));
    }

    like(liked: boolean): void {
        this.likes.set(String(this.product!.likes + (liked ? 1 : 0)));
        this.heart.set(liked ? RED : INK, liked ? RED : "");
    }

    setPicture(picture: Image | null): void {
        this.picture = picture;
        this.frame.requestPaint();
    }

    private paintPicture(): void {
        this.frame.setLayout({ width: PICTURE, height: PICTURE, flexShrink: 0 });
        this.frame.ownSurface = false;
        const ctx = this.frame.getContext("2d")!;
        this.frame.on("paint", () => {
            this.frame.clear();
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(0, 0, PICTURE, PICTURE, 10);
            ctx.clip();
            if (this.picture) ctx.drawImage(this.picture, 0, 0, PICTURE, PICTURE);
            ctx.restore();
        });
    }
}
