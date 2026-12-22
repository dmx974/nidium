/*
    The pictures of the items as textures, each with a small blurred one. A picture is loaded and
    decoded out of this thread, then given to the GPU when nothing moves. Five are kept.
*/

import type { FeedItem } from "../sources/types.ts";
import { later } from "../util/idle.ts";
import { dropTarget, makeTarget, Program, quad } from "./program.ts";
import type { Gl, Target } from "./program.ts";
import { BLUR_FRAGMENT, FULL_VERTEX } from "./shaders.ts";

const KEPT = 5, BLUR_SIZE = 64;
/* No screen shows more of a picture, and some feeds give the original of a camera */
const LARGEST_SIDE = 2048;
/* What a server gives for a picture it doesn't have */
const PLACEHOLDER = 121;

export interface Picture {
    texture: WebGLTexture;
    blur: Target;
    ratio: number;
    /* The part of the texture that has the picture: x, y, width, height from 0 to 1 */
    part: readonly [number, number, number, number];
}

/* "hqdefault" has the picture of a wide video between two black bars */
const WHOLE = [0, 0, 1, 1] as const, WITHOUT_BARS = [0, 0.128, 1, 0.744] as const;

/* A picture that is too large, made smaller */
function fitted(image: Image): Image | Canvas {
    const scale = LARGEST_SIDE / Math.max(image.width, image.height);
    if (scale >= 1) return image;

    const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
    const canvas = new Canvas(width, height);
    canvas.setSurfaceSize(width, height);
    canvas.getContext("2d").drawImage(image, 0, 0, width, height);
    return canvas;
}

export class Pictures {
    /* The oldest first. null: there is none, or not yet */
    private readonly entries = new Map<string, Picture | null>();
    private readonly blur: Program<"u_picture" | "u_part">;
    private readonly corners: WebGLVertexArrayObject;
    /* A picture is there, or won't come */
    onChange: () => void = () => {};

    constructor(private readonly gl: Gl) {
        this.blur = new Program(gl, FULL_VERTEX, BLUR_FRAGMENT, ["u_picture", "u_part"]);
        this.corners = quad(gl);
    }

    /* The picture of an item when it's there; otherwise it's asked */
    of(item: FeedItem): Picture | null {
        if (!item.image) return null;

        const known = this.entries.get(item.id);
        if (known === undefined) {
            this.load(item, item.image, item.imageAlt);
            return null;
        }
        /* Used last */
        this.entries.delete(item.id);
        this.entries.set(item.id, known);
        return known;
    }

    private load(item: FeedItem, url: string, instead?: string): void {
        const image = new Image();

        this.entries.set(item.id, null);
        this.trim();
        image.onload = () => {
            if (image.width < PLACEHOLDER && instead) return this.load(item, instead);
            later(() => {
                if (!this.entries.has(item.id)) return;
                this.entries.set(item.id, this.upload(image, url == item.imageAlt));
                this.onChange();
            });
        };
        image.onerror = () => {
            if (instead) this.load(item, instead);
        };
        image.src = url;
    }

    private upload(image: Image, bars: boolean): Picture {
        const { gl } = this, texture = gl.createTexture()!, part = bars ? WITHOUT_BARS : WHOLE;

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitted(image) as any);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        const blur = makeTarget(gl, BLUR_SIZE, BLUR_SIZE);
        gl.viewport(0, 0, BLUR_SIZE, BLUR_SIZE);
        gl.disable(gl.SCISSOR_TEST);
        this.blur.use();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(this.blur.uniforms.u_picture, 0);
        gl.uniform4fv(this.blur.uniforms.u_part, [...part]);
        gl.bindVertexArray(this.corners);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        return { texture, blur, part, ratio: (image.width * part[2]) / (image.height * part[3]) };
    }

    private trim(): void {
        for (const [id, picture] of this.entries) {
            if (this.entries.size <= KEPT) return;
            this.entries.delete(id);
            if (picture) {
                this.gl.deleteTexture(picture.texture);
                dropTarget(this.gl, picture.blur);
            }
        }
    }
}
