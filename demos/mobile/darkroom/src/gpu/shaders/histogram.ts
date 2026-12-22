/* The histogram of the picture on screen, counted on the GPU: 256 bins of red, green, blue and luminance. */
export const HISTOGRAM = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> bins: array<atomic<u32>, 1024>;
@compute @workgroup_size(8, 8) fn count(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(src);
    let step = max(1u, max(size.x, size.y) / 512u);
    let p = id.xy * step;
    if (p.x >= size.x || p.y >= size.y) { return; }
    let c = clamp(textureLoad(src, p, 0).rgb, vec3f(0.0), vec3f(1.0));
    atomicAdd(&bins[u32(c.r * 255.0 + 0.5)], 1u);
    atomicAdd(&bins[256u + u32(c.g * 255.0 + 0.5)], 1u);
    atomicAdd(&bins[512u + u32(c.b * 255.0 + 0.5)], 1u);
    atomicAdd(&bins[768u + u32(dot(c, vec3f(0.2126, 0.7152, 0.0722)) * 255.0 + 0.5)], 1u);
}
`;
