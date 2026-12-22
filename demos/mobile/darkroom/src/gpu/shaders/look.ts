/* The sixteen looks share one recipe: lift, gamma, gain, mono, saturation, contrast, split tint, fade. */
export const LOOK = `fn filmLook(v: vec3f) -> vec3f {
    let lift = u.look[0]; let gamma = u.look[1]; let gain = u.look[2];
    let shadow = u.look[3]; let high = u.look[4]; let weights = u.look[5].xyz;
    var c = v * gain.rgb + lift.rgb * (1.0 - v);
    c = pow(max(c, vec3f(0.0)), 1.0 / gamma.rgb);
    let grey = dot(c, weights);
    c = mix(c, vec3f(grey), shadow.w);
    let y = dot(c, LUMA);
    c = mix(vec3f(y), c, lift.w);
    let k = gamma.w;
    let curve = clamp(c, vec3f(0.0), vec3f(1.0));
    c = mix(c, curve * curve * (3.0 - 2.0 * curve), k);
    let y2 = clamp(dot(c, LUMA), 0.0, 1.0);
    c += shadow.rgb * (1.0 - smoothstep(0.0, 0.7, y2)) + high.rgb * smoothstep(0.3, 1.0, y2);
    c = c * (1.0 - gain.w) + gain.w;
    return c;
}`;

