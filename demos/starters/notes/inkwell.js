/*
 * Inkwell: the data and the components of the notes starter.
 * Defined in an <assets> script: it runs before the layout is created.
 */

/* ---------------------------------------------------------------- Data */

const KINDS = {
    p:      { label: "Text",         hint: "" },
    h1:     { label: "Heading 1",    hint: "#" },
    h2:     { label: "Heading 2",    hint: "##" },
    h3:     { label: "Heading 3",    hint: "###" },
    todo:   { label: "To-do list",   hint: "[]" },
    bullet: { label: "Bulleted list", hint: "-" },
    quote:  { label: "Quote",        hint: ">" },
    code:   { label: "Code",         hint: "```" }
};
const SHORTCUTS = { "#": "h1", "##": "h2", "###": "h3", "-": "bullet", "*": "bullet", "[]": "todo", ">": "quote" };

let s_Id = 1;
const uid = () => "n" + (s_Id++) + Math.floor(Math.random() * 1e6).toString(36);
const B = (type, text, done) => ({ id: uid(), type, text, done: !!done });

function seed() {
    const nodes = [], pages = {};
    const add = (kind, title, parent, blocks, open) => {
        const n = { id: uid(), kind, title, parent, open: !!open };
        nodes.push(n);
        if (kind == "page") pages[n.id] = blocks || [B("p", "")];
        return n;
    };
    const welcome = add("page", "Welcome to Inkwell", null, [
        B("h1", "Write anything"),
        B("p", "Inkwell is a small notes app built on the nidium UI kit. Every block is an editable text field that paints itself."),
        B("h2", "Try it"),
        B("todo", "Press Enter to create a block", true),
        B("todo", "Type / on an empty line for the block menu"),
        B("todo", "Press Backspace on an empty block to remove it"),
        B("todo", "Press Ctrl+K to jump to another page"),
        B("quote", "A good note is one you can find again."),
        B("h2", "Markdown shortcuts"),
        B("bullet", "# then a space makes a heading, - a bullet, [] a to-do, > a quote"),
        B("bullet", "Toggle Preview to read the page as rendered markdown"),
        B("code", "const note = { title: \"Hello\", blocks: [] };\nconsole.log(note.title);")
    ]);
    const projects = add("folder", "Projects", null, null, true);
    add("page", "Roadmap", projects.id, [
        B("h1", "Roadmap"), B("p", "What we ship next, in order."),
        B("h3", "Q1"), B("todo", "Collapsible folders", true), B("todo", "Drag to reorder pages", true),
        B("h3", "Q2"), B("todo", "Search inside pages"), B("todo", "Sync")
    ]);
    add("page", "Meeting notes", projects.id, [
        B("h1", "Meeting notes"), B("p", "Weekly sync, Tuesday."), B("bullet", "Review the open issues"),
        B("bullet", "Plan the release"), B("quote", "Ship small, ship often.")
    ]);
    const personal = add("folder", "Personal", null, null, true);
    add("page", "Reading list", personal.id, [
        B("h1", "Reading list"), B("todo", "The Pragmatic Programmer", true), B("todo", "Designing Data-Intensive Applications"),
        B("todo", "A Philosophy of Software Design")
    ]);
    add("page", "Recipes", personal.id, [
        B("h1", "Recipes"), B("h2", "Slow bread"), B("p", "Flour, water, salt, yeast, and a lot of patience."),
        B("code", "500 g flour\n350 g water\n10 g salt\n1 g yeast")
    ]);
    add("page", "Quick capture", null, [B("p", "")]);
    return { nodes, pages, pageId: welcome.id };
}

/* Persistence: the DB of nidium (LevelDB), in memory when it can't be opened */
let s_DB = null;
try { const DB = require("DB"); s_DB = new DB(window.INKWELL_DB || "inkwell"); } catch (e) { s_DB = null; }

function load() {
    try {
        const raw = s_DB && s_DB.get("state");
        if (raw) {
            const d = JSON.parse(raw);
            if (d && d.nodes && d.pages) return d;
        }
    } catch (e) { /* a corrupted state: start again */ }
    return seed();
}

const store = reactive(Object.assign(load(), { previewing: false, selected: null }));
if (!store.nodes.some((n) => n.id == store.pageId)) store.pageId = store.nodes.find((n) => n.kind == "page").id;

let s_SaveTimer = null;
function saveSoon() {
    clearTimeout(s_SaveTimer);
    s_SaveTimer = setTimeout(() => {
        try { s_DB && s_DB.set("state", JSON.stringify({ nodes: store.nodes, pages: store.pages, pageId: store.pageId })); } catch (e) { /* in memory only */ }
    }, 400);
}

const pageNode = (id) => store.nodes.find((n) => n.id == id);
const currentBlocks = () => store.pages[store.pageId];

/* ---------------------------------------------------------- Components */

{
    const FONTS = {
        title:  { size: 38, strong: true,  x: 0,  y: 6 },
        h1:     { size: 30, strong: true,  x: 0,  y: 8 },
        h2:     { size: 24, strong: true,  x: 0,  y: 6 },
        h3:     { size: 19, strong: true,  x: 0,  y: 4 },
        p:      { size: 15, strong: false, x: 0,  y: 4 },
        todo:   { size: 15, strong: false, x: 30, y: 4 },
        bullet: { size: 15, strong: false, x: 26, y: 4 },
        quote:  { size: 16, strong: false, x: 20, y: 6 },
        code:   { size: 13, strong: false, x: 16, y: 10, mono: true }
    };
    const PLACEHOLDER = { title: "Untitled", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", p: "Type '/' for commands", todo: "To-do", bullet: "List item", quote: "Quote" };

    /* One block of a page: an editable, wrapped text with the look of its kind */
    class InkBlock extends UI.Textarea {
        static get props() {
            return { kind: { type: String, default: "p", layout: true }, done: { type: Boolean } };
        }

        constructor(attributes) {
            super(attributes);
            this.scrollableY = false;   /* the wheel scrolls the page, not the block */
            this.coating = 0;
            this.boxWidth = 700;
            this.style.flexShrink = 0;
            this.measure();
        }

        get spec() { return FONTS[this.kind] || FONTS.p; }
        get font() {
            const t = UI.theme, s = this.spec;
            return { fontSize: s.size, fontFamily: s.mono ? t.fontFamilyMono : (s.strong ? t.fontFamilyStrong : t.fontFamily) };
        }
        get lineHeight() { return Math.round(this.spec.size * (this.spec.mono ? 1.55 : 1.5)); }
        innerWidth() { return Math.max(40, this.boxWidth - this.spec.x - (this.kind == "code" ? 16 : 6)); }

        setBoxWidth(w) {
            this.boxWidth = w;
            this.style.width = w;
            this._layout = null;
            this.measure();
        }

        measure() {
            if (!this.boxWidth) return;
            const s = this.spec;
            this.style.height = this.lines().length * this.lineHeight + s.y * 2;
            InkBlock.onResize && InkBlock.onResize(this);
        }

        textChanged() {
            this._caret = Math.min(this._caret, this.value.length);
            this._anchor = Math.min(this._anchor, this.value.length);
            this._layout = null;
            this.measure();
            this.requestPaint();
        }

        propChanged(name, value, old, initial) {
            super.propChanged && super.propChanged(name, value, old, initial);
            if (name == "kind") { this._layout = null; this.measure(); }
        }

        hitTest(x, y) {
            const s = this.spec, lh = this.lineHeight;
            const l = Math.floor((y - s.y) / lh);
            if (l < 0) return 0;
            if (l >= this.lines().length) return this.value.length;
            return this.indexAt(l, x - s.x - (this.kind == "code" ? 0 : 0));
        }

        /* {{{ Editing events */

        action(name, extra) { this.emit("blockaction", Object.assign({ action: name }, extra || {})); }

        onText(text) {
            if (text == "/" && !this.value && this.kind != "title" && this.kind != "code") {
                this.action("slash");
                return;
            }
            /* Markdown shortcuts: "# " "- " "[] " "> " at the start of an empty-looking paragraph */
            if (text == " " && this.kind == "p" && SHORTCUTS[this.value] && this._caret == this.value.length) {
                const kind = SHORTCUTS[this.value];
                this.value = "";
                this._caret = this._anchor = 0;
                this.action("convert", { kind });
                return;
            }
            super.onText(text);
        }

        onEnter(e) {
            if (this.kind == "code" && !e.ctrlKey) {
                this.insert("\n");
                return;
            }
            if (!this.value && (this.kind == "bullet" || this.kind == "todo" || this.kind == "quote")) {
                this.action("convert", { kind: "p" });
                return;
            }
            this.action("enter", { caret: this._caret });
        }

        onKeyDown(e) {
            const k = e.keyCode;
            if (k == 8 && !this.hasSelection && this._caret == 0 && this.kind != "title") {
                if (!this.value) { this.action("remove"); return; }
                if (this.kind != "p") { this.action("convert", { kind: "p" }); return; }
                this.action("merge");
                return;
            }
            if (k == 38 && !e.shiftKey && this.caretPos(this._caret).line == 0) { this.action("prev"); return; }
            if (k == 40 && !e.shiftKey && this.caretPos(this._caret).line == this.lines().length - 1) { this.action("next"); return; }
            super.onKeyDown(e);
        }

        onPointerDown(e) {
            if (this.kind == "todo" && e.layerX < 28) {
                this._skip = true;
                this.done = !this.done;
                this.action("todo");
                return;
            }
            this._skip = false;
            super.onPointerDown(e);
        }
        onPointerMove(dx, dy, e) { if (!this._skip) super.onPointerMove(dx, dy, e); }
        onPointerUp(dx, dy, e) { if (!this._skip) super.onPointerUp && super.onPointerUp(dx, dy, e); }

        /* }}} */

        paint(ctx, w, h) {
            const t = UI.theme, s = this.spec, lh = this.lineHeight, kind = this.kind;
            const font = this.font;
            ctx.textBaseline = "middle";

            if (kind == "code") {
                ctx.fillStyle = t.secondary;
                ctx.fillRect(0, 0, w, h, 8);
            } else if (kind == "quote") {
                ctx.fillStyle = t.primary;
                ctx.fillRect(2, 4, 3, h - 8, 1.5);
            } else if (kind == "bullet") {
                ctx.fillStyle = t.foreground;
                ctx.beginPath(); ctx.arc(10, s.y + lh / 2, 3, 0, Math.PI * 2); ctx.fill();
            } else if (kind == "todo") {
                const cy = s.y + lh / 2, on = this.tween("done", this.done ? 1 : 0, 180);
                if (on > 0.01) {
                    ctx.globalAlpha = on; ctx.fillStyle = t.primary;
                    ctx.fillRect(3, cy - 9, 18, 18, 5); ctx.globalAlpha = 1;
                }
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = this.done ? t.primary : t.mutedForeground;
                ctx.strokeRect(3.75, cy - 8.25, 16.5, 16.5, 5);
                if (on > 0.3) {
                    ctx.strokeStyle = t.primaryForeground; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.lineJoin = "round";
                    ctx.beginPath(); ctx.moveTo(7.5, cy); ctx.lineTo(11, cy + 3.5); ctx.lineTo(16.5, cy - 3.5); ctx.stroke();
                }
            }

            UI.setFont(ctx, font);
            const ox = s.x + (kind == "code" ? 0 : 0);
            if (!this.value && (this.focused || kind == "title") && PLACEHOLDER[kind]) {
                ctx.fillStyle = UI.alpha(t.mutedForeground, 0.7);
                ctx.fillText(PLACEHOLDER[kind], ox, s.y + lh / 2 + 0.5);
            }
            const lines = this.lines(), ss = this.selectionStart, se = this.selectionEnd;
            lines.forEach((line, l) => {
                const y = s.y + l * lh;
                if (this.hasSelection && se >= line.start && ss <= line.end) {
                    const widths = UI.prefixWidths(line.text, font);
                    const a = widths[Math.max(0, ss - line.start)];
                    let b = widths[Math.min(line.text.length, se - line.start)];
                    if (se > line.end && !line.soft) b += 6;
                    this.paintSelection(ctx, ox + a, y, b - a, lh);
                }
                if (line.text) {
                    const dim = kind == "todo" && this.done;
                    ctx.fillStyle = dim ? t.mutedForeground : (kind == "quote" ? t.mutedForeground : t.foreground);
                    ctx.fillText(line.text, ox, y + lh / 2 + 0.5);
                    if (dim) {
                        const tw = UI.measureText(line.text.trimEnd(), font);
                        ctx.fillRect(ox, y + lh / 2, tw, 1);
                    }
                }
            });
            const pos = this.caretPos(this._caret);
            this.paintCaret(ctx, ox + pos.x, s.y + pos.y, lh);
        }
    }
    UI.define("ink-block", InkBlock);

    /* The tree of pages: folders open and close, pages open, rows drag to reorder */
    const ROW = 32;
    class InkTree extends UI.Component {
        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.rows = [];
            this.drag = null;
        }

        visible() {
            const out = [];
            const kids = (id) => store.nodes.filter((n) => n.parent == id);
            store.nodes.filter((n) => n.parent == null).forEach((n) => {
                out.push({ node: n, depth: 0 });
                if (n.kind == "folder" && n.open) kids(n.id).forEach((c) => out.push({ node: c, depth: 1 }));
            });
            return out;
        }

        refresh() {
            this.rows = this.visible();
            this.style.height = this.rows.length * ROW + 8;
            this.requestPaint();
        }

        rowAt(y) { return Math.floor((y - 4) / ROW); }

        onPointerDown(e) { this.drag = { row: this.rowAt(e.layerY), dy: 0, active: false }; }
        onPointerMove(dx, dy) {
            const d = this.drag;
            if (!d) return;
            if (!d.active && Math.abs(dy) > 5) d.active = true;
            if (d.active) {
                d.dy = dy;
                d.target = Math.max(0, Math.min(this.rows.length - 1, Math.round(d.row + dy / ROW)));
                this.requestPaint();
            }
        }
        onPointerUp() {
            const d = this.drag;
            this.drag = null;
            this._moved = false;
            if (d && d.active) {
                this._moved = true;
                this.moveRow(d.row, d.target);
            }
            this.requestPaint();
        }

        moveRow(from, to) {
            if (from == to || !this.rows[from] || !this.rows[to]) return;
            const node = this.rows[from].node, target = this.rows[to].node;
            if (node === target) return;
            const down = to > from;
            let parent = null;
            if (node.kind == "page") {
                if (target.kind == "page") parent = target.parent;
                else parent = down && target.open ? target.id : null;
            }
            const arr = store.nodes.slice();
            arr.splice(arr.indexOf(node), 1);
            let idx = arr.indexOf(target);
            if (target.kind == "folder" && node.kind == "page" && parent == target.id) idx += 1;
            else if (down) idx += 1;
            arr.splice(idx, 0, node);
            node.parent = parent;
            store.nodes = arr;
            this.refresh();
            saveSoon();
        }

        onPress(e) {
            if (this._moved) { this._moved = false; return; }
            const r = this.rows[this.rowAt(e.layerY)];
            if (!r) return;
            if (r.node.kind == "folder") { r.node.open = !r.node.open; this.refresh(); saveSoon(); }
            else window.openPage(r.node.id);
        }

        paint(ctx, w, h) {
            const t = UI.theme, d = this.drag;
            ctx.textBaseline = "middle";
            this.rows.forEach((r, i) => {
                const n = r.node, dragging = d && d.active && d.row == i;
                let y = 4 + i * ROW;
                const sel = n.kind == "page" && n.id == store.pageId;
                const rowHover = this.hovered && !d ? 0 : 0;
                if (sel) {
                    ctx.fillStyle = t.accent;
                    ctx.fillRect(8, y, w - 16, ROW - 2, 7);
                    ctx.fillStyle = t.primary;
                    ctx.fillRect(8, y + 8, 3, ROW - 18, 1.5);
                }
                if (dragging) { y += d.dy; ctx.globalAlpha = 0.85; ctx.fillStyle = t.popover; ctx.fillRect(8, y, w - 16, ROW - 2, 7); }
                const x = 16 + r.depth * 18, cy = y + (ROW - 2) / 2;
                if (n.kind == "folder") {
                    const o = this.tween("o" + n.id, n.open ? 1 : 0, 150);
                    ctx.save();
                    ctx.translate(x + 5, cy); ctx.rotate(o * Math.PI / 2);
                    ctx.strokeStyle = t.mutedForeground; ctx.lineWidth = 1.6; ctx.lineCap = "round"; ctx.lineJoin = "round";
                    ctx.beginPath(); ctx.moveTo(-2, -4); ctx.lineTo(2.5, 0); ctx.lineTo(-2, 4); ctx.stroke();
                    ctx.restore();
                    UI.drawIcon(ctx, "ion-folder", x + 28, cy, 15, t.mutedForeground);
                } else {
                    UI.drawIcon(ctx, "ion-document-text", x + 12, cy, 14, sel ? t.primary : t.mutedForeground);
                }
                const f = { fontSize: 14, fontFamily: sel ? t.fontFamilyStrong : t.fontFamily };
                UI.setFont(ctx, f);
                ctx.fillStyle = sel ? t.foreground : (n.kind == "folder" ? t.foreground : t.mutedForeground);
                let title = n.title || "Untitled";
                const tx = x + (n.kind == "folder" ? 44 : 28), room = w - tx - 14;
                while (title.length > 2 && UI.measureText(title, f) > room) title = title.slice(0, -2);
                ctx.fillText(title, tx, cy + 0.5);
                ctx.globalAlpha = 1;
            });
            if (d && d.active && d.target !== undefined) {
                const ly = 4 + (d.target + (d.target > d.row ? 1 : 0)) * ROW - 1;
                ctx.fillStyle = t.primary;
                ctx.fillRect(12, ly, w - 24, 2, 1);
            }
        }
    }
    UI.define("ink-tree", InkTree);

    /* The outline: the headings of the page, a click scrolls to them */
    class InkOutline extends UI.Component {
        constructor(attributes) { super(attributes); this.items = []; this.style.flexShrink = 0; }
        refresh() {
            this.items = (currentBlocks() || []).filter((b) => /^h[123]$/.test(b.type) && b.text.trim());
            this.style.height = Math.max(40, this.items.length * 28 + 8);
            this.requestPaint();
        }
        onPress(e) {
            const it = this.items[Math.floor((e.layerY - 4) / 28)];
            if (it) window.scrollToBlock(it.id);
        }
        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.textBaseline = "middle";
            if (!this.items.length) {
                UI.setFont(ctx, { fontSize: 13, fontFamily: t.fontFamily });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText("No headings yet", 4, 20);
                return;
            }
            const hover = this.hovered;
            this.items.forEach((b, i) => {
                const lvl = Number(b.type[1]);
                const f = { fontSize: 13, fontFamily: lvl == 1 ? t.fontFamilyStrong : t.fontFamily };
                UI.setFont(ctx, f);
                ctx.fillStyle = lvl == 1 ? t.foreground : t.mutedForeground;
                let s = b.text, x = 4 + (lvl - 1) * 14;
                while (s.length > 2 && UI.measureText(s, f) > w - x - 8) s = s.slice(0, -2);
                ctx.fillText(s, x, 4 + i * 28 + 14);
            });
        }
    }
    UI.define("ink-outline", InkOutline);
}
