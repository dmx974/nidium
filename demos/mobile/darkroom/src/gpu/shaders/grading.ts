/* Color grading: three wheels by tone, then split toning. */
export const GRADING = `fn gradeColor(color: vec3f) -> vec3f {
    var e = color;
    /* Grading wheels and split toning */
    let yg = clamp(dot(e, LUMA), 0.0, 1.0);
    let wShadow = (1.0 - smoothstep(0.0, 0.55, yg));
    let wHigh = smoothstep(0.45, 1.0, yg);
    let wMid = clamp(1.0 - wShadow - wHigh, 0.0, 1.0);
    e += (u.grade[0].rgb + u.grade[0].w) * wShadow * (0.25 + 0.75 * smoothstep(0.0, 0.2, yg))
       + (u.grade[1].rgb + u.grade[1].w) * wMid + (u.grade[2].rgb + u.grade[2].w) * wHigh;
    let balance = u.split[0].w;
    let pivot = smoothstep(0.1, 0.9, yg + balance * 0.35);
    e += u.split[0].rgb * (1.0 - pivot) * smoothstep(0.0, 0.25, yg) + u.split[1].rgb * pivot * (1.0 - smoothstep(0.75, 1.0, yg));

    return e;
}
`;
