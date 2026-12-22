/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

// Native C++ Tailwind v4 Engine (Graphics/TailwindEngine.cpp)

Tests.register("TailwindEngine C++ applyTailwind applies Yoga layout, box, opacity & transforms", function() {
    const c = new Canvas(0, 0);
    Assert.equal(typeof c.applyTailwind, "function");
    Assert.equal(typeof c.setTransformFast, "function");
    Assert.equal(typeof c.tailwindStats, "function");

    c.tailwindClearCache();
    const flags = c.applyTailwind("absolute w-10 h-6 bg-emerald-500/80 border-2 border-zinc-700 rounded-md opacity-80 translate-x-4 -translate-y-2 scale-150 rotate-45");
    Assert.equal(flags, 0, "Pure layout+box+transform classes need no JS fallback");

    Assert.equal(c.width, 40, "w-10 = 40px");
    Assert.equal(c.height, 24, "h-6 = 24px");
    Assert(Math.abs(c.opacity - 0.8) < 0.01, "opacity-80 = 0.8");
    Assert.equal(c.translateX, 16, "translate-x-4 = 16px");
    Assert.equal(c.translateY, -8, "-translate-y-2 = -8px");
    Assert(Math.abs(c.scaleX - 1.5) < 0.01, "scale-150 = 1.5");
    Assert.equal(c.rotate, 45, "rotate-45 = 45deg");

    const stats1 = c.tailwindStats();
    Assert.equal(stats1.l1Misses, 1);
    Assert.equal(stats1.l1Hits, 0);

    // Second apply hits L1 FNV-1a cache
    const c2 = new Canvas(0, 0);
    c2.applyTailwind("absolute w-10 h-6 bg-emerald-500/80 border-2 border-zinc-700 rounded-md opacity-80 translate-x-4 -translate-y-2 scale-150 rotate-45");
    const stats2 = c2.tailwindStats();
    Assert.equal(stats2.l1Hits, 1, "L1 cache hit on repeated class string");
});

Tests.register("TailwindEngine C++ flags variants, typography & arbitrary values", function() {
    const c = new Canvas(0, 0);

    const fVariant = c.applyTailwind("w-4 h-4 bg-zinc-900 hover:bg-zinc-800");
    Assert.equal(fVariant & 1, 1, "hover: sets variant bit");

    const fText = c.applyTailwind("w-4 h-4 text-sm font-semibold");
    Assert.equal(fText & 2, 2, "text-*/font-* sets typography bit");

    const fUnknown = c.applyTailwind("w-4 custom-nss-class");
    Assert.equal(fUnknown & 4, 4, "Unknown token sets unknown bit");

    const fArb = c.applyTailwind("w-[123px] h-[45px] bg-[#1a2b3c]");
    Assert.equal(fArb, 0, "Arbitrary px & hex color resolved natively in C++");
    Assert.equal(c.width, 123);
    Assert.equal(c.height, 45);
});

Tests.register("Canvas.setTransformFast updates all transform fields & opacity in one C++ call", function() {
    const c = new Canvas(10, 10);
    c.setTransformFast(120.5, 84.25, 1.25, 0.75, 30, 0.6);
    Assert(Math.abs(c.translateX - 120.5) < 0.01);
    Assert(Math.abs(c.translateY - 84.25) < 0.01);
    Assert(Math.abs(c.scaleX - 1.25) < 0.01);
    Assert(Math.abs(c.scaleY - 0.75) < 0.01);
    Assert(Math.abs(c.rotate - 30) < 0.01);
    Assert(Math.abs(c.opacity - 0.6) < 0.01);

    // Negative opacity preserves existing opacity
    c.setTransformFast(10, 20, 1, 1, 0, -1);
    Assert.equal(c.translateX, 10);
    Assert.equal(c.translateY, 20);
    Assert(Math.abs(c.opacity - 0.6) < 0.01, "opacity < 0 leaves opacity unchanged");
});

Tests.register("new Canvas(tailwindClasses) & parent.setTransformsBatch(Float32Array)", function() {
    const parent = new Canvas(200, 200);
    const a = new Canvas("absolute w-4 h-4 bg-emerald-500 rounded-sm");
    const b = new Canvas("absolute w-5 h-5 bg-cyan-500 rounded-md");
    Assert.equal(a.width, 16);
    Assert.equal(b.width, 20);
    parent.add(a);
    parent.add(b);

    const buf2 = new Float32Array([12, 34, 56, 78]);
    Assert.equal(parent.setTransformsBatch(buf2, 2), 2);
    Assert.equal(a.translateX, 12);
    Assert.equal(a.translateY, 34);
    Assert.equal(b.translateX, 56);
    Assert.equal(b.translateY, 78);

    const buf6 = new Float32Array([1, 2, 1.5, 2.0, 90, 0.5, 3, 4, 0.5, 0.5, 180, 0.25]);
    Assert.equal(parent.setTransformsBatch(buf6, 6), 2);
    Assert.equal(a.rotate, 90);
    Assert(Math.abs(a.opacity - 0.5) < 0.01);
    Assert.equal(b.rotate, 180);
    Assert(Math.abs(b.opacity - 0.25) < 0.01);
});

Tests.register("leading-* is at least the size of the text, wherever its class is", function() {
    const heightOf = (classes) => {
        const el = require("Elements").Create("section", { class: classes });
        return el.style.lineHeight;
    };

    Assert.equal(heightOf("text-xs leading-none"), 16, "the lines of a small text don't change");
    Assert.equal(heightOf("text-[40px] leading-none"), 48);
    Assert.equal(heightOf("leading-tight text-4xl"), 45);
    Assert.equal(heightOf("leading-loose"), 30);
});
