/*
 * The pictures of the people (assets/people): what each part of a body wears. The ones of the player are read first, the
 * others come one after the other while the game runs: a part is gray until then.
 */
import type { Gpu } from "./gpu.ts";
import { Material } from "./meshes/people/body-file.ts";
import { mipLevels } from "./mipmaps.ts";
import type { Mipmaps } from "./mipmaps.ts";

export class PeoplePictures {
    readonly layout: GPUBindGroupLayout;
    /* By the name of a picture */
    private readonly groups = new Map<string, GPUBindGroup>();
    private readonly none: GPUBindGroup;
    private readonly plain: GPUTexture;
    private readonly flat: GPUTexture;

    /* smaller: half of their size is enough (a phone) */
    constructor(private readonly gpu: Gpu, private readonly mipmaps: Mipmaps, private readonly smaller: boolean) {
        this.layout = gpu.layout("pictures of the people", GPUShaderStage.FRAGMENT, ["texture", "texture"]);
        this.plain = this.pixel([96, 84, 76, 255]);
        this.flat = this.pixel([128, 128, 40, 255]);
        this.none = this.group(this.plain, this.flat);
    }

    /* Resolved once the first ones are there */
    async prepare(names: readonly string[], first: number): Promise<void> {
        await Promise.all(names.slice(0, first).map((name) => this.load(name)));
        void (async () => { for (const name of names.slice(first)) await this.load(name); })();
    }

    groupOf(name: string): GPUBindGroup { return this.groups.get(name) || this.none; }

    private async load(name: string): Promise<void> {
        /* For the strands of a head of hair the second one says where they are */
        const [color, bumps] = await Promise.all([this.read(`assets/people/${name}.jpg`, "rgba8unorm-srgb"), this.read(`assets/people/${name}-n.jpg`, "rgba8unorm")]);
        this.groups.set(name, this.group(color || this.plain, bumps || this.flat));
    }

    private group(color: GPUTexture, bumps: GPUTexture): GPUBindGroup { return this.gpu.group("pictures of a part", this.layout, [color.createView(), bumps.createView()]); }

    private async read(path: string, format: GPUTextureFormat): Promise<GPUTexture | null> {
        try {
            const image = await decode(path), texture = this.upload(path, image, format);
            /* Its pixels are the texture's now: kept, they would take the place of the next ones, decoded by the frame then */
            image.src = null;
            return texture;
        } catch {
            console.warn(`[people] ${path} can't be read`);
            return null;
        }
    }

    private upload(label: string, image: Image, format: GPUTextureFormat): GPUTexture {
        const { gpu } = this, { width, height } = image, { device } = gpu, usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT;
        const mips = mipLevels(Math.max(width, height)), whole = gpu.texture(label, width, height, format, { usage, mips });
        device.queue.copyExternalImageToTexture({ source: image }, { texture: whole }, [width, height]);
        const encoder = device.createCommandEncoder({ label });
        this.mipmaps.prepare(whole)(encoder);
        if (!this.smaller) { device.queue.submit([encoder.finish()]); return whole; }
        const half = gpu.texture(label, width >> 1, height >> 1, format, { usage: GPUTextureUsage.COPY_DST, mips: mips - 1 });
        for (let level = 1; level < mips; level++) {
            encoder.copyTextureToTexture({ texture: whole, mipLevel: level }, { texture: half, mipLevel: level - 1 }, [Math.max(1, width >> level), Math.max(1, height >> level)]);
        }
        device.queue.submit([encoder.finish()]);
        whole.destroy();
        return half;
    }

    private pixel(rgba: readonly number[]): GPUTexture {
        const texture = this.gpu.texture("a color", 1, 1, "rgba8unorm", { usage: GPUTextureUsage.COPY_DST });
        this.gpu.device.queue.writeTexture({ texture }, new Uint8Array(rgba), { bytesPerRow: 4 }, [1, 1]);
        return texture;
    }
}

/* The strands are the only part whose shadow isn't drawn: it would be the one of their whole rectangles */
export const castsShadow = (material: Material): boolean => material != Material.Hair && material != Material.Eye && material != Material.Glasses;

function decode(path: string): Promise<Image> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(path));
        image.src = path;
    });
}
