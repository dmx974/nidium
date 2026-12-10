/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-markdown source="# Title&#10;Some **bold** text">  or the text of the element :

    <ui-markdown>
        # Title
        A paragraph with **bold**, *italic*, `code` and a [link](https://example.org).
        - a list
          - nested
        > a quote
        ```js
        const x = 1;
        ```
    </ui-markdown>

    Supported : headings (#...######), paragraphs (wrapped), **bold**, *italic*, `code`,
    links, lists (- * + and 1.), nested by two spaces, blockquotes, fenced code blocks
    (<ui-code-block>), horizontal rules, tables (| a | b | with a |---| line).
    The common indentation of the lines is removed, so the text can be indented in NML.
    Events : press { href } when a link is pressed.
    UI.markdown.parse(source) gives the blocks (for tests and other renderers).
*/
(function() {
    const Elements = require("Elements");

    /* {{{ Inline : "a **b** `c`" -> [{ text, bold, italic, code, href }] */

    const INLINE = /(`+)([\s\S]+?)\1|(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\3|(\*|_)(?=\S)([\s\S]+?)(?<=\S)\5|\[([^\]]+)\]\(([^)\s]+)\)|~~([\s\S]+?)~~/y;

    function inline(text, style = {}, out = []) {
        let i = 0, plain = "";
        const flush = () => { plain && out.push(Object.assign({ text: plain }, style)); plain = ""; };
        while (i < text.length) {
            if (text[i] == "\\" && i + 1 < text.length) {
                plain += text[i + 1];
                i += 2;
                continue;
            }
            INLINE.lastIndex = i;
            const m = "`*_[~".includes(text[i]) ? INLINE.exec(text) : null;
            if (!m) {
                plain += text[i++];
                continue;
            }
            flush();
            if (m[1]) out.push(Object.assign({}, style, { text: m[2].trim(), code: true }));
            else if (m[3]) inline(m[4], Object.assign({}, style, { bold: true }), out);
            else if (m[5]) inline(m[6], Object.assign({}, style, { italic: true }), out);
            else if (m[7] !== undefined) inline(m[7], Object.assign({}, style, { href: m[8] }), out);
            else inline(m[9], Object.assign({}, style, { strike: true }), out);
            i += m[0].length;
        }
        flush();
        return out;
    }

    /* }}} */
    /* {{{ Blocks */

    function dedent(src) {
        const lines = String(src).replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
        let min = Infinity;
        for (const l of lines) {
            l.trim() && (min = Math.min(min, l.match(/^ */)[0].length));
        }
        return lines.map((l) => l.slice(min == Infinity ? 0 : min));
    }

    /*
        [{ type: "heading", level, spans } | { type: "paragraph", spans } |
          { type: "list", items: [{ indent, marker, spans }] } | { type: "quote", items: [{ spans }] } |
          { type: "code", language, code } | { type: "hr" } | { type: "table", header, rows, align }]
    */
    function parse(source) {
        const lines = dedent(source);
        const blocks = [];
        let i = 0;
        const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        while (i < lines.length) {
            const line = lines[i];
            let m;
            if (!line.trim()) { i++; continue; }
            if ((m = line.match(/^\s*(`{3,}|~{3,})\s*([\w+#-]*)/))) {
                const fence = m[1][0], code = [];
                i++;
                while (i < lines.length && !new RegExp("^\\s*" + fence + "{3,}\\s*$").test(lines[i])) code.push(lines[i++]);
                i++;
                blocks.push({ type: "code", language: m[2], code: code.join("\n") });
            } else if ((m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) {
                blocks.push({ type: "heading", level: m[1].length, spans: inline(m[2]) });
                i++;
            } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
                blocks.push({ type: "hr" });
                i++;
            } else if (/^\s*>/.test(line)) {
                const items = [];
                let para = "";
                while (i < lines.length && /^\s*>/.test(lines[i])) {
                    const t = lines[i].replace(/^\s*>\s?/, "");
                    if (!t.trim()) { para && items.push({ spans: inline(para) }); para = ""; }
                    else para += (para ? " " : "") + t;
                    i++;
                }
                para && items.push({ spans: inline(para) });
                blocks.push({ type: "quote", items });
            } else if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("-")) {
                const header = cells(line), align = cells(lines[i + 1]).map((c) => c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : "left");
                const rows = [];
                i += 2;
                while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
                blocks.push({ type: "table", header, rows, align });
            } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
                const items = [];
                while (i < lines.length && lines[i].trim()) {
                    const lm = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
                    if (lm) {
                        items.push({ indent: Math.floor(lm[1].length / 2), marker: /\d/.test(lm[2]) ? lm[2] : "•", text: lm[3] });
                    } else if (items.length && /^\s+\S/.test(lines[i])) {
                        items[items.length - 1].text += " " + lines[i].trim();
                    } else {
                        break;
                    }
                    i++;
                }
                items.forEach((it) => { it.spans = inline(it.text); delete it.text; });
                blocks.push({ type: "list", items });
            } else {
                let para = "";
                while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|>|`{3}|~{3}|([-*_])(\s*\2){2,}\s*$)/.test(lines[i])
                       && !(para && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]))) {
                    para += (para ? " " : "") + lines[i].trim();
                    i++;
                }
                if (!para) { para = lines[i++]; }
                blocks.push({ type: "paragraph", spans: inline(para) });
            }
        }
        return blocks;
    }

    /* }}} */
    /* {{{ MdBlock : one block of rich text, wrapped */

    const HEADINGS = { 1: [30, 38], 2: [24, 32], 3: [19, 28], 4: [16, 24], 5: [14, 22], 6: [13, 20] };

    /* "Segoe UI Semibold" falls back to the regular face, so bold is the synthetic one of the engine */
    function styleOf(bold, italic) {
        return bold ? (italic ? "bold italic" : "bold") : (italic ? "italic" : "normal");
    }

    function fontOf(run, base) {
        const t = UI.theme;
        return {
            fontSize: run.code ? Math.round(base.fontSize * 0.92) : base.fontSize,
            fontFamily: run.code ? t.fontFamilyMono : t.fontFamily,
            fontStyle: styleOf(run.bold || base.strong, run.italic)
        };
    }

    class MdBlock extends UI.Component {
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 24;
            this.owner = null;
            this.block = null;
            this._layout = null;
            this._lw = -1;
            this.on("mouseup", (e) => {
                const run = this.runAt(e.layerX, e.layerY);
                run && this.owner && this.owner.emit("press", { href: run.href });
            });
            this.on("mousemove", (e) => {
                const link = !!this.runAt(e.layerX, e.layerY);
                if (link !== this._link) {
                    this._link = link;
                    this.style.cursor = link ? "pointer" : "default";
                }
            });
        }

        setBlock(block) {
            this.block = block;
            this._layout = null;
            this.requestPaint();
        }

        /* Positions every word : { runs, height } for a width */
        layout(w) {
            const b = this.block, t = UI.theme;
            const runs = [], deco = [];
            let y = 0;
            const items = b.type == "heading" || b.type == "paragraph" ? [{ spans: b.spans, indent: 0 }] : b.items;
            const base = b.type == "heading"
                ? { fontSize: HEADINGS[b.level][0], lh: HEADINGS[b.level][1], strong: true }
                : { fontSize: 14, lh: b.type == "list" ? 22 : 24 };
            const gap = b.type == "list" ? 4 : 10;
            items.forEach((item, n) => {
                const x0 = b.type == "list" ? item.indent * 22 + 24 : b.type == "quote" ? 18 : 0;
                const maxW = Math.max(40, w - x0);
                let x = 0, line = 0, itemTop = y;
                for (const span of item.spans) {
                    const font = fontOf(span, base);
                    const pieces = span.code ? [span.text] : span.text.split(/(\s+)/);
                    for (const piece of pieces) {
                        if (!piece) continue;
                        const space = /^\s+$/.test(piece);
                        const pw = UI.measureText(piece, font) + (span.code ? 8 : 0);
                        if (!space && x > 0 && x + pw > maxW) {
                            line++;
                            x = 0;
                        }
                        if (space && x === 0) continue;
                        if (!space || x > 0) {
                            runs.push({ x: x0 + x, y: itemTop + line * base.lh, w: pw, text: piece, font, code: span.code,
                                        href: span.href, strike: span.strike, space, lh: base.lh });
                        }
                        x += pw;
                    }
                }
                if (b.type == "list") {
                    runs.push({ x: x0 - (item.marker.length > 1 ? 22 : 14), y: itemTop, w: 20, text: item.marker, font: { fontSize: 14, fontFamily: t.fontFamily }, marker: true, lh: base.lh });
                }
                y = itemTop + (line + 1) * base.lh + (n < items.length - 1 ? gap : 0);
            });
            return { runs, height: y };
        }

        tableLayout(w) {
            const b = this.block;
            const f = { fontSize: 14, fontFamily: UI.theme.fontFamily };
            const fb = { fontSize: 14, fontFamily: UI.theme.fontFamily, fontStyle: "bold" };
            const plain = (c) => inline(c).map((s) => s.text).join("");
            const widths = b.header.map((h, c) => Math.max(UI.measureText(plain(h), fb),
                ...b.rows.map((r) => UI.measureText(plain(r[c] || ""), f))) + 28);
            const total = widths.reduce((a, b2) => a + b2, 0);
            const scale = total < w ? 1 : w / total;
            return { widths: widths.map((x) => x * scale), height: (b.rows.length + 1) * 36 + 1 };
        }

        runAt(x, y) {
            if (!this._layout || !this._layout.runs) return null;
            return this._layout.runs.find((r) => r.href && x >= r.x && x <= r.x + r.w && y >= r.y && y < r.y + r.lh) || null;
        }

        paint(ctx, w, h) {
            const b = this.block, t = UI.theme;
            if (!b) return;
            if (this._lw !== w || !this._layout) {
                this._layout = b.type == "table" ? this.tableLayout(w) : this.layout(w);
                this._lw = w;
            }
            const L = this._layout;
            if (Math.abs(L.height - h) > 0.5 && this._need !== L.height) {
                this._need = L.height;
                setTimeout(() => { this.style.height = L.height; }, 0);
            }
            ctx.textBaseline = "middle";

            if (b.type == "table") {
                const rowH = 36;
                ctx.lineWidth = 1;
                ctx.strokeStyle = t.border;
                ctx.fillStyle = t.muted;
                ctx.fillRect(0, 0, w, rowH, 0);
                [b.header, ...b.rows].forEach((row, r) => {
                    let x = 0;
                    row.forEach((cell, c) => {
                        const text = inline(cell).map((s) => s.text).join("");
                        UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily, fontStyle: r ? "normal" : "bold" });
                        ctx.fillStyle = t.foreground;
                        const cw = L.widths[c], tw = ctx.measureText(text).width;
                        const al = b.align[c];
                        ctx.fillText(text, al == "right" ? x + cw - 14 - tw : al == "center" ? x + (cw - tw) / 2 : x + 14, r * rowH + rowH / 2 + 0.5);
                        x += cw;
                    });
                    ctx.fillStyle = t.border;
                    ctx.fillRect(0, (r + 1) * rowH, w, 1);
                });
                ctx.fillStyle = t.border;
                ctx.fillRect(0, 0, w, 1);
                return;
            }

            if (b.type == "quote") {
                ctx.fillStyle = t.primary;
                ctx.globalAlpha = 0.7;
                ctx.fillRect(0, 2, 3, Math.max(0, L.height - 4), 1.5);
                ctx.globalAlpha = 1;
            }
            for (const r of L.runs) {
                const cy = r.y + r.lh / 2 + 0.5;
                if (r.code) {
                    ctx.fillStyle = t.muted;
                    ctx.fillRect(r.x, r.y + 2, r.w, r.lh - 4, 4);
                }
                UI.setFont(ctx, r.font);
                ctx.fillStyle = r.href ? t.primary : r.marker ? t.mutedForeground : b.type == "quote" ? t.mutedForeground : t.foreground;
                ctx.fillText(r.text, r.x + (r.code ? 4 : 0), cy);
                if (r.href || r.strike) {
                    ctx.fillRect(r.x, r.strike ? r.y + r.lh / 2 : r.y + r.lh / 2 + 9, r.w, 1);
                }
            }
        }
    }

    /* }}} */

    class Markdown extends UI.Component {
        static get props() {
            return { source: { type: String } };
        }
        static get textProp() { return "source"; }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.gap = 14;
            this._built = false;
            this._kids = [];
        }

        onload() {
            super.onload();
            this.build();
        }

        propChanged(name) {
            this.build();
        }

        build() {
            this._built = true;
            for (const kid of this._kids) {
                kid.removeFromParent();
            }
            this._kids = [];
            for (const block of parse(this.source || "")) {
                let el;
                if (block.type == "code") {
                    el = new UI.CodeBlock({});
                    el.language = block.language || "";
                    el.code = block.code;
                } else if (block.type == "hr") {
                    el = new UI.Separator({});
                } else {
                    el = new MdBlock({});
                    el.owner = this;
                    el.setBlock(block);
                }
                this._kids.push(el);
                this.add(el);
            }
        }
    }

    UI.define("md-block", MdBlock);
    UI.define("markdown", Markdown);
    UI.markdown = { parse, inline };
})();
