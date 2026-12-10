/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-code-block language="js" line-numbers="true">const x = 1;</ui-code-block>

    language     : js, json, css, html, cpp, sh (the code is plain text for another one)
    code         : the source (the text of the element, or code="...")
    lineNumbers  : a gutter with the numbers of the lines
    copyButton   : a "Copy" label on the top right while the mouse is over it (default true) :
                   a click puts the code in the clipboard (document.setPasteBuffer()) and flashes "Copied".
    The long lines scroll horizontally (the wheel, with Shift or a horizontal wheel).
    Events : copy { code }

    UI.highlight(code, language) gives the lines as arrays of [type, text] : the
    tokenizer, also used by <ui-markdown>. Types : keyword, string, number, comment,
    function, type, property, variable, tag, attr, punct, plain.
*/
(function() {
    const KEYWORDS = {
        js: "break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await get set",
        cpp: "alignas auto break case catch class const constexpr continue default delete do else enum explicit extern for friend goto if inline namespace new noexcept nullptr operator override private protected public return sizeof static struct switch template this throw try typedef typename union using virtual volatile while true false",
        sh: "if then else elif fi for while until do done case esac function in select time export local return exit cd echo set unset source"
    };
    const TYPES = "int long short char float double void bool unsigned signed size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t string auto";
    const set = (s) => new Set(s.split(" "));
    const JS_KW = set(KEYWORDS.js), CPP_KW = set(KEYWORDS.cpp), SH_KW = set(KEYWORDS.sh), CPP_TY = set(TYPES);
    const LITERALS = set("true false null undefined NaN Infinity");

    /* [type, regex] : tried in order at each position (sticky) */
    const RULES = {
        js: [
            ["comment", /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
            ["string", /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?/y],
            ["number", /0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?/y],
            ["ident", /[A-Za-z_$][\w$]*/y],
            ["punct", /[{}()[\];,.<>+\-*/%=!&|^~?:]+/y]
        ],
        json: [
            ["key", /"(?:[^"\\\n]|\\.)*"(?=\s*:)/y],
            ["string", /"(?:[^"\\\n]|\\.)*"?/y],
            ["number", /-?\d+\.?\d*(?:[eE][+-]?\d+)?/y],
            ["ident", /[A-Za-z_]\w*/y],
            ["punct", /[{}[\],:]/y]
        ],
        css: [
            ["comment", /\/\*[\s\S]*?(?:\*\/|$)/y],
            ["string", /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?/y],
            ["keyword", /@[\w-]+/y],
            ["number", /#[0-9a-fA-F]{3,8}\b|-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?/y],
            ["property", /[a-zA-Z-]+(?=\s*:[^{]*[;}\n])/y],
            ["function", /[.#]?[\w-]+(?=[^{};]*\{)|:[\w-]+(?=[^{};]*\{)/y],
            ["ident", /[\w-]+/y],
            ["punct", /[{}()[\];,:>+~*]+/y]
        ],
        html: [
            ["comment", /<!--[\s\S]*?(?:-->|$)/y],
            ["tag", /<\/?[A-Za-z][\w:-]*/y],
            ["punct", /\/?>/y],
            ["attr", /[\w:@-]+(?=\s*=)/y],
            ["string", /"[^"]*"?|'[^']*'?/y],
            ["punct", /[=]/y]
        ],
        cpp: [
            ["comment", /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
            ["keyword", /#\s*\w+/y],
            ["string", /"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|<[\w./]+>(?=\s*$)/y],
            ["number", /0[xX][0-9a-fA-F]+[uUlL]*|\d+\.?\d*(?:[eE][+-]?\d+)?[fFuUlL]*/y],
            ["ident", /[A-Za-z_]\w*/y],
            ["punct", /[{}()[\];,.<>+\-*/%=!&|^~?:]+/y]
        ],
        sh: [
            ["comment", /#[^\n]*/y],
            ["string", /"(?:[^"\\]|\\[\s\S])*"?|'[^']*'?/y],
            ["variable", /\$\{[^}]*\}|\$[\w@*#?$!-]+/y],
            ["property", /(?<=\s)--?[\w-]+/y],
            ["number", /\d+/y],
            ["ident", /[\w./~-]+/y],
            ["punct", /[|&;<>()=]+/y]
        ]
    };
    RULES.javascript = RULES.js; RULES.c = RULES["c++"] = RULES.h = RULES.hpp = RULES.cc = RULES.cpp;
    RULES.bash = RULES.shell = RULES.zsh = RULES.sh; RULES.xml = RULES.htm = RULES.html; RULES.ts = RULES.js;

    function classify(lang, word, next, prev) {
        if (lang == "js" || lang == "ts" || lang == "javascript") {
            if (JS_KW.has(word)) return "keyword";
            if (LITERALS.has(word)) return "number";
            if (next == "(") return "function";
            if (/^[A-Z]/.test(word)) return "type";
        } else if (lang == "json") {
            return LITERALS.has(word) ? "number" : "plain";
        } else if (lang == "css") {
            return "plain";
        } else if (RULES[lang] === RULES.cpp) {
            if (CPP_KW.has(word)) return "keyword";
            if (CPP_TY.has(word) || /^[A-Z]\w*$/.test(word) && next != "(") return "type";
            if (next == "(") return "function";
        } else if (RULES[lang] === RULES.sh) {
            if (SH_KW.has(word)) return "keyword";
            if (prev === "" || prev === "|" || prev === ";") return "function";
        }
        return "plain";
    }

    /* The tokens of |code| : [[type, text]] */
    function tokenize(code, language) {
        const lang = String(language || "").toLowerCase();
        const rules = RULES[lang];
        const tokens = [];
        if (!rules) {
            return [["plain", code]];
        }
        let i = 0, plain = "", prev = "";
        const flush = () => { plain && tokens.push(["plain", plain]); plain = ""; };
        while (i < code.length) {
            let hit = null;
            for (const [type, re] of rules) {
                re.lastIndex = i;
                const m = re.exec(code);
                if (m && m[0].length) { hit = [type, m[0]]; break; }
            }
            if (!hit) {
                if (code[i] == "\n") prev = "";
                plain += code[i++];
                continue;
            }
            let [type, text] = hit;
            if (type == "ident") {
                const rest = code.slice(i + text.length).match(/^\s*(.)/);
                type = classify(lang, text, rest ? rest[1] : "", prev);
                prev = "x";
            } else if (type == "punct") {
                prev = /[|;]/.test(text) ? text[text.length - 1] : "x";
            } else if (/\n/.test(text)) {
                prev = "";
            }
            if (type == "plain") {
                plain += text;
            } else {
                flush();
                tokens.push([type, text]);
            }
            i += text.length;
            if (text.includes("\n") && (lang == "sh")) prev = "";
        }
        flush();
        return tokens;
    }

    /* The lines of the tokens : a token that has newlines is cut */
    function highlight(code, language) {
        const lines = [[]];
        const src = String(code).replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
        for (const [type, text] of tokenize(src, language)) {
            const parts = text.split("\n");
            parts.forEach((part, k) => {
                if (k > 0) lines.push([]);
                part && lines[lines.length - 1].push([type, part]);
            });
        }
        return lines;
    }
    UI.highlight = highlight;

    /* The colors of the types, for the theme */
    function palette() {
        const t = UI.theme;
        return t.name == "light" ? {
            keyword: "#7c3aed", string: "#15803d", number: "#c2410c", comment: t.mutedForeground,
            function: "#0369a1", type: "#0f766e", property: "#1d4ed8", key: "#1d4ed8", variable: "#be123c",
            tag: "#be123c", attr: "#a16207", punct: "#52525b", plain: t.foreground
        } : {
            keyword: "#c084fc", string: "#86efac", number: "#fdba74", comment: t.mutedForeground,
            function: "#7dd3fc", type: "#5eead4", property: "#93c5fd", key: "#93c5fd", variable: "#fda4af",
            tag: "#fda4af", attr: "#fcd34d", punct: "#a1a1aa", plain: t.foreground
        };
    }

    const FONT = 13, LINE = 20, PAD = 14;

    class CodeBlock extends UI.Component {
        static get props() {
            return {
                code:        { type: String, layout: true },
                language:    { type: String, default: "js" },
                lineNumbers: { type: Boolean },
                copyButton:  { type: Boolean, default: true }
            };
        }
        static get textProp() { return "code"; }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this._lines = null;
            this._copied = 0;
            this.scrollableX = true;
            this.sizer = null;
            this.on("scroll", (e) => {
                if (!e.relX && e.relY) {
                    /* A vertical wheel doesn't scroll sideways : give it to the scroll area around */
                    for (let n = this.getParent(); n; n = n.getParent()) {
                        if (n.scroller && n.scrollBy) { n.scrollBy(e.relY); break; }
                    }
                    this.scrollLeft = this._x;
                    return;
                }
                this._x = this.scrollLeft;
                this.requestPaint();
            });
            this._x = 0;
        }

        /* The code, a leading and trailing empty line removed (the text of an element) */
        get source() {
            return String(this.code || "").replace(/^\n+/, "").replace(/\s+$/, "").replace(/^ {0,16}(?=\S)/gm, (m, off, all) => m);
        }

        propChanged(name) {
            this._lines = null;
            this.measure();
        }

        lines() {
            if (!this._lines) {
                this._lines = highlight(this.source, this.language);
            }
            return this._lines;
        }

        gutter() {
            return this.lineNumbers ? String(this.lines().length).length * 8 + 28 : 0;
        }

        measure() {
            this.style.height = this.lines().length * LINE + PAD * 2 - 4;
            /* The sizer gives the width of the longest line, so that nidium scrolls it */
            const cw = UI.measureText("0", { fontSize: FONT, fontFamily: UI.theme.fontFamilyMono });
            let max = 0;
            for (const l of this.lines()) {
                max = Math.max(max, l.reduce((n, tk) => n + tk[1].length, 0));
            }
            if (!this.sizer) {
                const Elements = require("Elements");
                this.sizer = new Elements.element({});
                this.sizer.style.position = "relative";
                this.sizer.style.left = 0;
                this.sizer.style.top = 0;
                this.sizer.style.height = 1;
                this.add(this.sizer);
            }
            this.sizer.style.width = Math.ceil(max * cw) + this.gutter() + PAD * 2 + 8;
            this._cw = cw;
        }

        onKeyDown() {}

        onPress(e) {
            if (e.layerX === undefined || !this.copyButton) return;
            const w = this.getDimensions().width;
            if (e.layerX > w - 80 && e.layerY < 30) {
                this._copied = Date.now();
                document.setPasteBuffer && document.setPasteBuffer(this.source);
                this.emit("copy", { code: this.source });
                this.requestPaint();
                setTimeout(() => this.requestPaint(), 1600);
            }
        }

        paint(ctx, w, h) {
            const t = UI.theme, pal = palette();
            ctx.fillStyle = t.name == "light" ? "#fafafa" : "#0d0d10";
            ctx.fillRect(0, 0, w, h, t.radius);
            ctx.lineWidth = 1;
            ctx.strokeStyle = t.border;
            ctx.strokeRect(0.5, 0.5, w - 1, h - 1, t.radius);

            const font = { fontSize: FONT, fontFamily: t.fontFamilyMono };
            const cw = this._cw || UI.measureText("0", font);
            const gut = this.gutter();
            const x0 = PAD + gut - (this._x || 0);
            const lines = this.lines();

            ctx.save();
            ctx.beginPath();
            ctx.rect(gut, 0, w - gut, h);
            ctx.clip();
            UI.setFont(ctx, font);
            ctx.textBaseline = "middle";
            lines.forEach((line, i) => {
                let x = x0;
                const y = PAD - 2 + i * LINE + LINE / 2 + 0.5;
                if (y < -LINE || y > h + LINE) return;
                for (const [type, text] of line) {
                    ctx.fillStyle = pal[type] || pal.plain;
                    ctx.fillText(text, x, y);
                    x += text.length * cw;
                }
            });
            ctx.restore();

            if (gut) {
                ctx.fillStyle = t.mutedForeground;
                ctx.globalAlpha = 0.7;
                UI.setFont(ctx, font);
                lines.forEach((l, i) => {
                    const s = String(i + 1);
                    ctx.fillText(s, gut - 12 - s.length * cw, PAD - 2 + i * LINE + LINE / 2 + 0.5);
                });
                ctx.globalAlpha = 1;
            }

            if (this.copyButton) {
                const flashing = Date.now() - this._copied < 1500;
                const a = this.tween("hover", this.hovered || flashing ? 1 : 0, 150);
                if (a > 0) {
                    const label = flashing ? "Copied" : "Copy";
                    UI.setFont(ctx, { fontSize: 12, fontFamily: t.fontFamily });
                    const lw = ctx.measureText(label).width + 20;
                    ctx.globalAlpha = a;
                    ctx.fillStyle = flashing ? t.success : t.accent;
                    ctx.fillRect(w - lw - 8, 8, lw, 24, 6);
                    ctx.fillStyle = flashing ? "#ffffff" : t.foreground;
                    ctx.fillText(label, w - lw + 2, 20.5);
                    ctx.globalAlpha = 1;
                }
            }
        }
    }

    UI.define("code-block", CodeBlock);
})();
