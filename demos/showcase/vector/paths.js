/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The geometry of Bezier, on Path2D : the contours of a shape (its nodes and
    their handles) to a path and back, the shapes of the tools, the morphing
    of two paths, and SVG (import of a document, export of the drawing).

    A contour : { nodes: [{x, y, ix, iy, ox, oy}], closed }. (ix, iy) and
    (ox, oy) are the handles going in and out of the node, absolute ; equal to
    (x, y), the segment on that side is straight.
*/
{
    const KAPPA = 0.5522847498;

    const node = (x, y, ix = x, iy = y, ox = x, oy = y) => ({ x, y, ix, iy, ox, oy });
    const straight = (n) => n.ix == n.x && n.iy == n.y && n.ox == n.x && n.oy == n.y;

    /* {{{ Contours <-> Path2D */

    function addContour(path, contour) {
        const nodes = contour.nodes;
        if (!nodes.length) return;
        const seg = (a, b) => {
            if (a.ox == a.x && a.oy == a.y && b.ix == b.x && b.iy == b.y) {
                path.lineTo(b.x, b.y);
            } else {
                path.bezierCurveTo(a.ox, a.oy, b.ix, b.iy, b.x, b.y);
            }
        };
        path.moveTo(nodes[0].x, nodes[0].y);
        for (let i = 1; i < nodes.length; i++) seg(nodes[i - 1], nodes[i]);
        if (contour.closed && nodes.length > 1) {
            seg(nodes[nodes.length - 1], nodes[0]);
            path.closePath();
        }
    }

    function toPath(contours) {
        const path = new Path2D();
        for (const c of contours) addContour(path, c);
        return path;
    }

    /*
        The contours of any path, from its SVG data : Skia writes absolute M, L,
        Q, C and Z (arcs and conics become quadratic curves).
    */
    function fromPath(path) {
        const tokens = path.toSVGString().match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
        const contours = [];
        let cur = null, i = 0;
        const num = () => parseFloat(tokens[i++]);
        const last = () => cur.nodes[cur.nodes.length - 1];

        while (i < tokens.length) {
            const cmd = tokens[i++];
            if (cmd == "M") {
                cur = { nodes: [node(num(), num())], closed: false };
                contours.push(cur);
            } else if (cmd == "L") {
                cur.nodes.push(node(num(), num()));
            } else if (cmd == "Q") {
                const p = last(), qx = num(), qy = num(), x = num(), y = num();
                p.ox = p.x + (qx - p.x) * 2 / 3;
                p.oy = p.y + (qy - p.y) * 2 / 3;
                cur.nodes.push(node(x, y, x + (qx - x) * 2 / 3, y + (qy - y) * 2 / 3));
            } else if (cmd == "C") {
                const p = last(), c1x = num(), c1y = num(), c2x = num(), c2y = num(), x = num(), y = num();
                p.ox = c1x;
                p.oy = c1y;
                cur.nodes.push(node(x, y, c2x, c2y));
            } else if (cmd == "Z" || cmd == "z") {
                if (!cur) continue;
                cur.closed = true;
                /* Skia writes the closing segment : its end is the first node */
                const n = cur.nodes, a = n[0], b = n[n.length - 1];
                if (n.length > 1 && Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3) {
                    a.ix = b.ix;
                    a.iy = b.iy;
                    n.pop();
                }
            } else {
                /* A number after a command : the same command again (not written by Skia) */
                i++;
            }
        }

        return contours.filter((c) => c.nodes.length > 1 || c.closed);
    }

    function cloneContours(contours) {
        return contours.map((c) => ({ closed: c.closed, nodes: c.nodes.map((n) => Object.assign({}, n)) }));
    }

    function translateContours(contours, dx, dy) {
        for (const c of contours) {
            for (const n of c.nodes) {
                n.x += dx; n.y += dy; n.ix += dx; n.iy += dy; n.ox += dx; n.oy += dy;
            }
        }
    }

    /* }}} */
    /* {{{ Shapes of the tools */

    function rect(x, y, w, h) {
        return [{ closed: true, nodes: [node(x, y), node(x + w, y), node(x + w, y + h), node(x, y + h)] }];
    }

    function ellipse(cx, cy, rx, ry) {
        const kx = rx * KAPPA, ky = ry * KAPPA;
        return [{ closed: true, nodes: [
            node(cx + rx, cy, cx + rx, cy - ky, cx + rx, cy + ky),
            node(cx, cy + ry, cx + kx, cy + ry, cx - kx, cy + ry),
            node(cx - rx, cy, cx - rx, cy + ky, cx - rx, cy - ky),
            node(cx, cy - ry, cx - kx, cy - ry, cx + kx, cy - ry)
        ] }];
    }

    function star(cx, cy, r, points = 5, inner = 0.45) {
        const nodes = [];
        for (let i = 0; i < points * 2; i++) {
            const a = -Math.PI / 2 + i * Math.PI / points, rr = i % 2 ? r * inner : r;
            nodes.push(node(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
        }
        return [{ closed: true, nodes }];
    }

    /* A smooth closed blob through |count| points around (cx, cy) */
    function blob(cx, cy, r, count, random) {
        const pts = [];
        for (let i = 0; i < count; i++) {
            const a = i * Math.PI * 2 / count, rr = r * (0.65 + random() * 0.5);
            pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
        }
        return [{ closed: true, nodes: smoothNodes(pts, true) }];
    }

    /* Nodes through |pts| with the handles of a Catmull-Rom spline */
    function smoothNodes(pts, closed, tension = 1 / 6) {
        const n = pts.length, out = [];
        for (let i = 0; i < n; i++) {
            const p = pts[i];
            const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
            const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
            const dx = (next[0] - prev[0]) * tension, dy = (next[1] - prev[1]) * tension;
            out.push(node(p[0], p[1], p[0] - dx, p[1] - dy, p[0] + dx, p[1] + dy));
        }
        return out;
    }

    /* }}} */
    /* {{{ Morphing */

    const MORPH_POINTS = 180;

    /* |count| points spread along the whole path */
    function samplePath(path, count) {
        const len = path.getLength(), pts = [];
        for (let i = 0; i < count; i++) {
            const p = path.getPointAtLength(len * i / count);
            pts.push([p.x, p.y]);
        }
        return pts;
    }

    function signedArea(pts) {
        let a = 0;
        for (let i = 0, n = pts.length; i < n; i++) {
            const p = pts[i], q = pts[(i + 1) % n];
            a += p[0] * q[1] - q[0] * p[1];
        }
        return a / 2;
    }

    /*
        Two paths made of the same commands, so that Path2D.interpolate() can
        go from one to the other : both sampled, turning the same way, the
        second one starting at the point closest to the start of the first.
    */
    function morphPair(a, b) {
        const pa = samplePath(a, MORPH_POINTS);
        let pb = samplePath(b, MORPH_POINTS);

        if ((signedArea(pa) > 0) != (signedArea(pb) > 0)) pb.reverse();

        let best = 0, bestCost = Infinity;
        for (let k = 0; k < MORPH_POINTS; k++) {
            let cost = 0;
            for (let i = 0; i < MORPH_POINTS; i += 4) {
                const p = pa[i], q = pb[(i + k) % MORPH_POINTS];
                cost += (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
            }
            if (cost < bestCost) { bestCost = cost; best = k; }
        }
        pb = pb.slice(best).concat(pb.slice(0, best));

        /* Polygons : the corners stay sharp, 180 points are smooth enough for the curves */
        const build = (pts) => toPath([{ closed: true, nodes: pts.map((p) => node(p[0], p[1])) }]);
        return [build(pa), build(pb)];
    }

    /* }}} */
    /* {{{ SVG */

    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const fmt = (v) => +(+v).toFixed(2);

    /*
        The drawing as an SVG document. |shapes| : { contours, x, y, rot,
        fill: { kind, a, b }, stroke, lineWidth, alpha, bounds() }.
    */
    function toSVG(shapes, width, height) {
        const defs = [], body = [];
        shapes.forEach((s, i) => {
            const b = s.localBounds();
            let fill = s.fill.a;
            if (s.fill.kind != "solid") {
                const id = "g" + i;
                const stops = '<stop offset="0" stop-color="' + s.fill.a + '"/><stop offset="1" stop-color="' + s.fill.b + '"/>';
                if (s.fill.kind == "linear") {
                    defs.push('<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + fmt(b.left) + '" y1="' + fmt(b.top) +
                              '" x2="' + fmt(b.right) + '" y2="' + fmt(b.bottom) + '">' + stops + "</linearGradient>");
                } else {
                    defs.push('<radialGradient id="' + id + '" gradientUnits="userSpaceOnUse" cx="' + fmt(b.x + b.width / 2) + '" cy="' +
                              fmt(b.y + b.height / 2) + '" r="' + fmt(Math.max(b.width, b.height) * 0.6) + '">' + stops + "</radialGradient>");
                }
                fill = "url(#" + id + ")";
            }
            let attrs = 'd="' + s.path.toSVGString() + '" fill="' + esc(s.fill.none ? "none" : fill) + '"';
            if (s.stroke) attrs += ' stroke="' + esc(s.stroke) + '" stroke-width="' + fmt(s.lineWidth) + '" stroke-linejoin="round"';
            if (s.alpha < 1) attrs += ' opacity="' + fmt(s.alpha) + '"';
            let transform = "";
            if (s.x || s.y) transform += "translate(" + fmt(s.x) + " " + fmt(s.y) + ")";
            if (s.rot) {
                transform += " rotate(" + fmt(s.rot * 180 / Math.PI) + " " + fmt(b.x + b.width / 2) + " " + fmt(b.y + b.height / 2) + ")";
            }
            if (transform) attrs += ' transform="' + transform.trim() + '"';
            body.push("  <path " + attrs + "/>");
        });

        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
               '" viewBox="0 0 ' + width + " " + height + '">\n' +
               (defs.length ? "  <defs>" + defs.join("") + "</defs>\n" : "") +
               body.join("\n") + "\n</svg>\n";
    }

    /* The attributes of a tag : name -> value */
    function attributes(str) {
        const out = {}, re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let m;
        while ((m = re.exec(str))) {
            out[m[1]] = (m[3] !== undefined ? m[3] : m[4])
                .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
        }
        /* style="fill: red; stroke: ..." */
        if (out.style) {
            for (const decl of out.style.split(";")) {
                const kv = decl.split(":");
                if (kv.length == 2) out[kv[0].trim()] = kv[1].trim();
            }
        }
        return out;
    }

    /* An SVG transform as a matrix [a, b, c, d, e, f] */
    function parseTransform(str) {
        let m = [1, 0, 0, 1, 0, 0];
        const mul = (n) => {
            m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
                 m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                 m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
        };
        const re = /(\w+)\s*\(([^)]*)\)/g;
        let t;
        while ((t = re.exec(str || ""))) {
            const v = (t[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(parseFloat);
            switch (t[1]) {
                case "matrix": if (v.length == 6) mul(v); break;
                case "translate": mul([1, 0, 0, 1, v[0] || 0, v[1] || 0]); break;
                case "scale": mul([v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0]); break;
                case "rotate": {
                    const a = (v[0] || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
                    if (v.length == 3) mul([1, 0, 0, 1, v[1], v[2]]);
                    mul([c, s, -s, c, 0, 0]);
                    if (v.length == 3) mul([1, 0, 0, 1, -v[1], -v[2]]);
                    break;
                }
                case "skewX": mul([1, 0, Math.tan(v[0] * Math.PI / 180), 1, 0, 0]); break;
                case "skewY": mul([1, Math.tan(v[0] * Math.PI / 180), 0, 1, 0, 0]); break;
            }
        }
        return m;
    }

    /* The path of a shape element of SVG, or null */
    function elementPath(tag, a) {
        const n = (k, d = 0) => (a[k] !== undefined ? parseFloat(a[k]) : d);
        const p = new Path2D();
        switch (tag) {
            case "path": return a.d ? new Path2D(a.d) : null;
            case "rect": {
                const rx = n("rx", n("ry")), ry = n("ry", rx);
                if (rx || ry) p.roundRect(n("x"), n("y"), n("width"), n("height"), [{ x: rx, y: ry }]);
                else p.rect(n("x"), n("y"), n("width"), n("height"));
                return p;
            }
            case "circle": p.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2); p.closePath(); return p;
            case "ellipse": p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2); p.closePath(); return p;
            case "line": p.moveTo(n("x1"), n("y1")); p.lineTo(n("x2"), n("y2")); return p;
            case "polygon":
            case "polyline": {
                const v = (a.points || "").match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
                for (let i = 0; i + 1 < v.length; i += 2) p.lineTo(parseFloat(v[i]), parseFloat(v[i + 1]));
                if (tag == "polygon") p.closePath();
                return p;
            }
        }
        return null;
    }

    /*
        The shapes of an SVG document, in the coordinates of its viewBox :
        [{ path, fill: {kind, a, b, none}, stroke, lineWidth, alpha }]. Groups and
        their transforms, inherited fill and stroke, gradients (their first and
        last stops). Enough for icons and illustrations, not a full renderer : an
        SVG drawn as it is goes through Image (see the guide).
    */
    function fromSVG(text) {
        const gradients = {};
        const gre = /<(linearGradient|radialGradient)\b([^>]*)>([\s\S]*?)<\/\1>/g;
        let g;
        while ((g = gre.exec(text))) {
            const a = attributes(g[2]);
            const stops = [];
            g[3].replace(/<stop\b([^>]*)>/g, (_, s) => { const sa = attributes(s); stops.push(sa["stop-color"] || "#000"); });
            if (a.id && stops.length) gradients[a.id] = { kind: g[1] == "linearGradient" ? "linear" : "radial", a: stops[0], b: stops[stops.length - 1] };
        }

        const shapes = [];
        const stack = [{ m: [1, 0, 0, 1, 0, 0], fill: "#000", stroke: null, lineWidth: 1, alpha: 1 }];
        const tre = /<(\/?)([\w:-]+)\b([^>]*?)(\/?)>/g;
        let t, defs = 0;
        const body = text.replace(/<!--[\s\S]*?-->/g, "");

        while ((t = tre.exec(body))) {
            const closing = t[1] == "/", tag = t[2], selfClosing = t[4] == "/";
            if (tag == "defs" || tag == "clipPath" || tag == "mask" || tag == "symbol" || tag == "linearGradient" || tag == "radialGradient" || tag == "pattern") {
                if (closing) defs--;
                else if (!selfClosing) defs++;
                continue;
            }
            if (closing) {
                if ((tag == "g" || tag == "svg" || tag == "a") && stack.length > 1) stack.pop();
                continue;
            }
            if (defs > 0) continue;

            const a = attributes(t[3]), top = stack[stack.length - 1];
            const st = {
                m: top.m, fill: a.fill !== undefined ? a.fill : top.fill,
                stroke: a.stroke !== undefined ? a.stroke : top.stroke,
                lineWidth: a["stroke-width"] !== undefined ? parseFloat(a["stroke-width"]) : top.lineWidth,
                alpha: top.alpha * (a.opacity !== undefined ? parseFloat(a.opacity) : 1) *
                       (a["fill-opacity"] !== undefined ? parseFloat(a["fill-opacity"]) : 1)
            };
            if (a.transform) {
                const n = parseTransform(a.transform), m = top.m;
                st.m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
                        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
            }
            if (tag == "g" || tag == "a" || (tag == "svg" && stack.length > 1)) {
                if (!selfClosing) stack.push(st);
                continue;
            }

            const path = elementPath(tag, a);
            if (!path || path.isEmpty()) continue;

            const m = st.m;
            const transformed = path.transformed(m[0], m[1], m[2], m[3], m[4], m[5]);
            const fillValue = (st.fill || "").trim();
            const ref = /^url\(#([^)]+)\)/.exec(fillValue);
            let fill;
            if (ref && gradients[ref[1]]) fill = Object.assign({}, gradients[ref[1]]);
            else if (fillValue == "none") fill = { kind: "solid", a: "#000", b: "#000", none: true };
            else fill = { kind: "solid", a: fillValue || "#000", b: fillValue || "#000" };
            const stroke = st.stroke && st.stroke != "none" && !/^url/.test(st.stroke) ? st.stroke : null;
            const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

            shapes.push({ path: transformed, fill, stroke, lineWidth: st.lineWidth * scale, alpha: st.alpha });
        }

        const svg = /<svg\b([^>]*)>/.exec(text);
        const sa = svg ? attributes(svg[1]) : {};
        const vb = (sa.viewBox || "").split(/[\s,]+/).map(parseFloat);
        return {
            shapes,
            width: vb.length == 4 ? vb[2] : parseFloat(sa.width) || 0,
            height: vb.length == 4 ? vb[3] : parseFloat(sa.height) || 0
        };
    }

    /* }}} */

    window.BezierPaths = {
        node, straight, toPath, fromPath, cloneContours, translateContours,
        rect, ellipse, star, blob, smoothNodes, morphPair, toSVG, fromSVG
    };
}
