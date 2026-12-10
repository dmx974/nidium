/*
    Colors, fonts and sizes of the DAW, in one place. Everything is drawn (2D context and WebGL):
    there is no image.
*/
(function() {

const DAW = window.DAW = window.DAW || {};

// "#rrggbb" -> [r, g, b] in 0..1
function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function css(c, a) {
    const v = (x) => Math.round(Math.max(0, Math.min(1, x)) * 255);
    return a === undefined || a >= 1
        ? "rgb(" + v(c[0]) + "," + v(c[1]) + "," + v(c[2]) + ")"
        : "rgba(" + v(c[0]) + "," + v(c[1]) + "," + v(c[2]) + "," + a.toFixed(3) + ")";
}

function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// The palette of the tracks: one hue per family, the tracks of a folder are shades of it
const TRACK_COLORS = [
    "#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#00a2c7", "#3e63dd", "#8e4ec6", "#d6409f", "#978365",
].map(rgb);

DAW.theme = {
    rgb, css, mix,
    trackColors: TRACK_COLORS,

    // Surfaces, from the deepest to the highest
    bg: rgb("#0e1014"),
    lane: rgb("#15181e"),
    laneAlt: rgb("#181c23"),
    laneFolder: rgb("#1d222b"),
    panel: rgb("#1a1e26"),
    panelHi: rgb("#232934"),
    edge: rgb("#0a0b0e"),
    line: rgb("#2a303b"),

    // Grid of the arrange: bars, beats, subdivisions
    gridBar: rgb("#3a4150"),
    gridBeat: rgb("#272c37"),
    gridSub: rgb("#1e222b"),

    text: rgb("#dfe3ea"),
    textDim: rgb("#8a93a3"),
    textFaint: rgb("#566070"),
    accent: rgb("#4cc2ff"),
    playhead: rgb("#ffffff"),
    loop: rgb("#4cc2ff"),
    record: rgb("#ff4d4f"),
    solo: rgb("#ffc53d"),
    mute: rgb("#f76b15"),
    ok: rgb("#3dd68c"),

    font: "sans-serif",
    fontMono: "monospace",

    // Sizes, in logical pixels
    transportH: 46,
    rulerH: 58,
    headerW: 232,
    trackH: 46,
    folderH: 24,
    // An automation lane, under its track
    laneH: 40,
    clipHead: 13,
    scrollbar: 10,
};

})();
