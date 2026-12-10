/*
    The Shape of Text : a magazine page set by the native text engine
    (TextLayout, through <ui-rich-text>). The artwork is painted here; the
    text flows around its shapes and is laid out again at every move.
*/
{
    const PAPER = "#f3ede2", INK = "#1b1a17", RED = "#d5432a", GREEN = "#1f4d4a", SOFT = "#7a7264";

    UI.setTheme(Object.assign({}, UI.themes.light, {
        background: PAPER, foreground: INK, primary: RED, ring: RED,
        mutedForeground: SOFT, muted: "#e7dfd0", accent: "#e7dfd0", accentForeground: INK,
        fontFamily: "Georgia", fontSize: 14
    }));

    /* {{{ Shapes */

    /* A leaf pointing up and to the right : its outline as [x0, y0, x1, y1...] and its size */
    function leafOutline(length, width, angle) {
        const side = [], n = 40;
        for (let i = 0; i <= n; i++) {
            const u = i / n;
            /* Wide near the stem, sharp at the tip */
            side.push([Math.pow(Math.sin(Math.PI * Math.pow(u, 0.78)), 0.9) * width / 2, u * length]);
        }

        const raw = [];
        for (let i = 0; i <= n; i++) raw.push([-side[i][0], -side[i][1]]);
        for (let i = n - 1; i > 0; i--) raw.push([side[i][0], -side[i][1]]);

        const cos = Math.cos(angle), sin = Math.sin(angle);
        const turned = raw.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
        const minX = Math.min(...turned.map(p => p[0])), minY = Math.min(...turned.map(p => p[1]));
        const maxX = Math.max(...turned.map(p => p[0])), maxY = Math.max(...turned.map(p => p[1]));

        const points = [];
        for (const [x, y] of turned) {
            points.push(x - minX, y - minY);
        }

        return {
            points, width: Math.ceil(maxX - minX), height: Math.ceil(maxY - minY),
            /* The vein : from the stem to the tip */
            stem: [-minX, -minY], tip: [-length * -sin - minX, -length * cos - minY]
        };
    }

    /* A drop of ink at |time| : a circle of |radius| whose edge breathes */
    function inkOutline(cx, cy, radius, time) {
        const points = [], n = 72;
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2;
            const r = radius * (1 + 0.14 * Math.sin(3 * a + time * 0.9)
                                  + 0.07 * Math.sin(5 * a - time * 1.4)
                                  + 0.025 * Math.sin(7 * a + time * 2.1));
            points.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        }
        return points;
    }

    /* A smooth closed curve through the middles of the sides of |points| */
    function smooth(ctx, points) {
        const n = points.length / 2;
        const mid = (i) => {
            const a = (i % n) * 2, b = ((i + 1) % n) * 2;
            return [(points[a] + points[b]) / 2, (points[a + 1] + points[b + 1]) / 2];
        };
        const start = mid(0);

        ctx.beginPath();
        ctx.moveTo(start[0], start[1]);
        for (let i = 1; i <= n; i++) {
            const p = (i % n) * 2, m = mid(i);
            ctx.quadraticCurveTo(points[p], points[p + 1], m[0], m[1]);
        }
        ctx.closePath();
    }

    /* }}} */
    /* {{{ Artwork : elements that paint themselves, and let the page take the mouse */

    /* A sun over the sea, as on a woodblock print */
    class Sun extends UI.Component {
        get interactive() { return false; }

        paint(ctx, w, h) {
            const r = Math.min(w, h) / 2;
            const light = ctx.createRadialGradient(r * 0.7, r * 0.55, r * 0.05, r, r, r);

            light.addColorStop(0, "#ec6648");
            light.addColorStop(0.6, RED);
            light.addColorStop(1, "#bb3521");

            ctx.save();
            ctx.beginPath();
            ctx.arc(r, r, r - 0.5, 0, Math.PI * 2);
            ctx.clip();

            ctx.fillStyle = light;
            ctx.fillRect(0, 0, w, h);

            /* The waves : bands of paper, wider towards the bottom */
            ctx.fillStyle = PAPER;
            let y = r * 1.16;
            for (let i = 0; i < 6; i++) {
                const band = 2.5 + i * 2.2;
                ctx.fillRect(0, y, w, band);
                y += band + Math.max(5, 15 - i * 1.8);
            }
            ctx.restore();
        }
    }

    class Leaf extends UI.Component {
        static get props() {
            return { outline: { type: Object } };
        }

        get interactive() { return false; }

        paint(ctx, w, h) {
            const o = this.outline;
            if (!o) {
                return;
            }

            const shade = ctx.createLinearGradient(0, h, w, 0);
            shade.addColorStop(0, "#16403d");
            shade.addColorStop(1, "#2c6a5f");

            ctx.beginPath();
            ctx.moveTo(o.points[0], o.points[1]);
            for (let i = 2; i < o.points.length; i += 2) {
                ctx.lineTo(o.points[i], o.points[i + 1]);
            }
            ctx.closePath();
            ctx.fillStyle = shade;
            ctx.fill();

            /* The veins */
            const [sx, sy] = o.stem, [tx, ty] = o.tip;
            const dx = tx - sx, dy = ty - sy;

            ctx.strokeStyle = "rgba(243, 237, 226, 0.75)";
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx + dx * 0.04, sy + dy * 0.04);
            ctx.lineTo(sx + dx * 0.93, sy + dy * 0.93);
            ctx.stroke();

            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(243, 237, 226, 0.45)";
            for (let i = 1; i <= 5; i++) {
                const u = 0.14 + i * 0.13;
                const px = sx + dx * u, py = sy + dy * u;
                const reach = Math.sin(Math.PI * Math.pow(u + 0.12, 0.78)) * 0.2;
                for (const turn of [-1, 1]) {
                    /* Towards the tip, and to a side */
                    const ex = px + dx * 0.11 + turn * -dy * reach;
                    const ey = py + dy * 0.11 + turn * dx * reach;
                    ctx.beginPath();
                    ctx.moveTo(px, py);
                    ctx.lineTo(ex, ey);
                    ctx.stroke();
                }
            }
        }
    }

    UI.define("ts-sun", Sun);
    UI.define("ts-leaf", Leaf);

    /* }}} */
    /* {{{ The page */

    function setup() {
        const $ = (id) => document.getElementById(id);
        const story = $("story"), quote = $("quote"), stats = $("stats");
        const L = story.layout;
        const selftest = process.argv.indexOf("--selftest") != -1;

        /* The quote, between two rules */
        quote.underlay = (ctx, x, y, w, h) => {
            ctx.fillStyle = RED;
            ctx.fillRect(0, 0, w, 2);
            ctx.fillRect(0, h - 2, w, 2);
        };

        /* The leaf : its outline is its shape, the text follows it */
        const outline = leafOutline(228, 108, 0.62);
        const leaf = UI.create("ts-leaf", { outline });

        leaf.style.width = outline.width;
        leaf.style.height = outline.height;
        story.addFloat(leaf, { shape: outline.points, margin: 9, draggable: true, x: 912, y: 296 });

        /* The drop of ink : an exclusion without element, painted under the text */
        const ink = { on: true, time: 0, points: [], handle: null, last: 0 };

        const inkAt = (time) => {
            const d = story.getDimensions();
            const w = d.width || 1180, h = d.height || 600;
            /* A slow walk over the lower half of the two columns */
            const cx = w * (0.44 + 0.3 * Math.sin(time * 0.23));
            const cy = h * (0.72 + 0.17 * Math.sin(time * 0.31 + 1.3));
            return inkOutline(cx, cy, 62 + 9 * Math.sin(time * 0.5), time);
        };

        ink.points = inkAt(0);
        ink.handle = story.exclude({ type: "path", x: 0, y: 0, path: ink.points, margin: 11 });

        story.underlay = (ctx) => {
            if (ink.handle) {
                smooth(ctx, ink.points);
                ctx.fillStyle = INK;
                ctx.fill();
            }
        };

        /* What the engine did, a few times per second */
        const meter = { frames: 0, layouts: 0, ms: 0, lines: 0, worst: 0, count: L.layoutCount, since: Date.now() };

        story.overlay = (ctx, x, y, w, h) => {
            meter.frames++;
            if (L.layoutCount != meter.count) {
                meter.count = L.layoutCount;
                meter.layouts++;
                meter.ms += L.layoutTime;
                meter.lines += L.layoutLines;
                meter.worst = Math.max(meter.worst, L.layoutTime);
            }

            /* More text than the columns hold : a mark in the corner, as at the foot of a magazine page */
            if (L.overflow >= 0 && L.overflow < L.length) {
                ctx.fillStyle = RED;
                ctx.beginPath();
                ctx.moveTo(w - 9, h - 10);
                ctx.lineTo(w, h - 5);
                ctx.lineTo(w - 9, h);
                ctx.closePath();
                ctx.fill();
            }
        };

        const report = () => {
            const now = Date.now(), dt = (now - meter.since) / 1000;
            let text = L.lineCount + " lines, " + L.length + " characters";

            if (meter.layouts) {
                text += "  \u00b7  reflow " + (meter.ms / meter.layouts).toFixed(3) + " ms (" +
                    Math.round(meter.lines / meter.layouts) + " lines laid out, worst " + meter.worst.toFixed(3) + " ms)" +
                    "  \u00b7  " + Math.round(meter.frames / dt) + " frames per second";
            } else {
                text += "  \u00b7  at rest : nothing is laid out, nothing is drawn";
            }

            stats.value = text;
            if (selftest && meter.layouts) {
                console.log("[typeset] " + text + (L.overflow >= 0 ? "  (" + (L.length - L.overflow) + " characters don't fit)" : ""));
            }
            meter.frames = meter.layouts = meter.ms = meter.lines = meter.worst = 0;
            meter.since = now;
        };

        setInterval(report, 500);

        /* The ink moves : its shape changes at every frame, and the lines around it with it */
        const step = () => {
            ink.raf = null;
            if (!ink.on) {
                return;
            }
            const now = Date.now();
            ink.time += Math.min(0.05, (now - (ink.last || now)) / 1000);
            ink.last = now;
            ink.points = inkAt(ink.time);
            ink.handle.update({ x: 0, y: 0, path: ink.points });
            ink.raf = requestAnimationFrame(step);
        };

        ink.raf = requestAnimationFrame(step);

        /* The buttons of the masthead */
        $("columns").on("press", function() {
            story.columns = story.columns == 2 ? 3 : 2;
            this.label = story.columns == 2 ? "Three columns" : "Two columns";
        });

        let justified = true;
        $("justify").on("press", function() {
            justified = !justified;
            L.format(0, L.length, { align: justified ? "justify" : "left" });
            story.requestPaint();
            this.label = justified ? "Ragged" : "Justified";
        });

        $("ink").on("press", function() {
            ink.on = !ink.on;
            ink.last = 0;
            this.label = ink.on ? "Stop the ink" : "Move the ink";
            if (ink.on && !ink.raf) {
                ink.raf = requestAnimationFrame(step);
            }
        });

        if (selftest) {
            setTimeout(() => selfTest(story, leaf), 800);
        }
    }

    /* Drives the page as a reader would : logs [typeset] lines */
    function selfTest(story, leaf) {
        const log = (...args) => console.log("[typeset]", ...args);
        const r = UI.windowRect(story);
        const L = story.layout;
        const sun = document.getElementById("sun");
        const center = (el) => {
            const b = UI.windowRect(el);
            return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)];
        };
        const steps = [];
        const step = (fn, wait = 60) => steps.push([fn, wait]);

        /* The sun, across the page and back */
        const [sx, sy] = center(sun);
        step(() => window.simulateMouse("down", sx, sy));
        for (let i = 1; i <= 40; i++) {
            step(() => window.simulateMouse("move", sx + i * 14, sy + Math.round(Math.sin(i / 6) * 90)), 16);
        }
        step(() => window.simulateMouse("up", sx + 560, sy));
        step(() => log("sun moved to", JSON.stringify(story._floats.map(f => [Math.round(f.x), Math.round(f.y)]))));

        /* A selection over two columns, then typing */
        step(() => {
            const a = L.caretRect(40), b = L.caretRect(Math.min(L.length, 900));
            window.simulateMouse("down", r.left + a.x + 2, r.top + a.y + 8);
            setTimeout(() => window.simulateMouse("move", r.left + b.x + 2, r.top + b.y + 8), 30);
        }, 120);
        step(() => {
            const b = L.caretRect(Math.min(L.length, 900));
            window.simulateMouse("up", r.left + b.x + 2, r.top + b.y + 8);
        });
        step(() => {}, 700);
        step(() => log("selected", story.selectedText.length, "characters in", L.selectionRects(story.selection.start, story.selection.end).length, "rectangles"));
        step(() => {
            window.simulateKey("press", 39);
            window.simulateText(" Typed by the self test.");
        });
        step(() => log("typed, undo available :", L.canUndo));

        /* Three columns, and back */
        const columns = () => {
            const [x, y] = center(document.getElementById("columns"));
            window.simulateMouse("click", x, y);
        };
        step(columns, 700);
        step(() => log(story.columns, "columns :", L.lineCount, "lines,", L.overflow < 0 ? "everything fits" : (L.length - L.overflow) + " characters don't fit"));
        step(columns, 300);
        step(() => log(story.columns, "columns :", L.lineCount, "lines"));
        step(() => log("done"), 600);

        let i = 0;
        (function next() {
            if (i == steps.length) {
                return;
            }
            const [fn, wait] = steps[i++];
            fn();
            setTimeout(next, wait);
        })();
    }

    window.on("ready", setup);

    /* }}} */
}
