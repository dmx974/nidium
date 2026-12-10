/*
 * Inkwell: the data of the notes starter, as a store (see docs/en/guide/ui/nml2.md, "Stores").
 * The state is saved by the store itself (persist), the components only read it and call its actions.
 */
const { defineStore } = require("Store");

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
    return { nodes, pages, pageId: welcome.id, selected: null };
}

const useNotes = defineStore("inkwell", {
    state: seed,

    getters: {
        page() {
            return this.nodes.find((n) => n.id == this.pageId) || this.nodes.find((n) => n.kind == "page");
        },
        blocks() {
            return this.pages[this.page.id];
        },
        /* The rows of the tree: the folders, and the pages of the open ones */
        rows() {
            const out = [];
            const kids = (id) => this.nodes.filter((n) => n.parent == id);
            const row = (n, depth) => ({ id: n.id, kind: n.kind, title: n.title, open: n.open, depth });
            this.nodes.filter((n) => n.parent == null).forEach((n) => {
                out.push(row(n, 0));
                if (n.kind == "folder" && n.open) kids(n.id).forEach((c) => out.push(row(c, 1)));
            });
            return out;
        },
        crumb() {
            const n = this.page;
            const parent = n.parent && this.nodes.find((p) => p.id == n.parent);
            return parent ? parent.title + "  /  " + n.title : n.title;
        },
        outline() {
            return this.blocks.filter((b) => /^h[123]$/.test(b.type) && b.text.trim())
                              .map((b) => ({ id: b.id, type: b.type, text: b.text }));
        },
        markdown() {
            const out = ["# " + (this.page.title || "Untitled"), ""];
            this.blocks.forEach((b) => {
                const t = b.text;
                switch (b.type) {
                    case "h1": out.push("## " + t); break;
                    case "h2": out.push("### " + t); break;
                    case "h3": out.push("#### " + t); break;
                    case "todo": out.push("- " + (b.done ? "[x] " : "[ ] ") + t); break;
                    case "bullet": out.push("- " + t); break;
                    case "quote": out.push("> " + t); break;
                    case "code": out.push("```", t, "```"); break;
                    default: out.push(t);
                }
                if (b.type == "p" || b.type == "code" || /^h/.test(b.type)) out.push("");
            });
            return out.join("\n");
        },
        pageItems() {
            return this.nodes.filter((n) => n.kind == "page").map((n) => ({
                label: n.title || "Untitled",
                group: n.parent ? this.nodes.find((p) => p.id == n.parent).title : "Pages",
                icon: "ion-document-text", value: n.id
            }));
        }
    },

    actions: {
        openPage(id) {
            this.pageId = id;
            this.selected = id;
        },
        newPage() {
            const sel = this.selected && this.nodes.find((n) => n.id == this.selected);
            const parent = sel ? (sel.kind == "folder" ? sel.id : sel.parent) : null;
            const n = { id: uid(), kind: "page", title: "", parent, open: false };
            this.nodes.push(n);
            this.pages[n.id] = [B("p", "")];
            this.openPage(n.id);
            return n.id;
        },
        toggleFolder(id) {
            const n = this.nodes.find((x) => x.id == id);
            n.open = !n.open;
        },
        /* A row dropped on another one (the folder rules are the ones of the tree) */
        moveNode(id, targetId, down) {
            const node = this.nodes.find((n) => n.id == id), target = this.nodes.find((n) => n.id == targetId);
            if (!node || !target || node === target) return;
            let parent = null;
            if (node.kind == "page") {
                if (target.kind == "page") parent = target.parent;
                else parent = down && target.open ? target.id : null;
            }
            const arr = this.nodes.slice();
            arr.splice(arr.indexOf(node), 1);
            let idx = arr.indexOf(target);
            if (target.kind == "folder" && node.kind == "page" && parent == target.id) idx += 1;
            else if (down) idx += 1;
            arr.splice(idx, 0, node);
            node.parent = parent;
            this.nodes = arr;
        },
        /* Enter: the block splits at the caret, a list continues */
        splitBlock(id, caret) {
            const list = this.blocks, i = list.findIndex((b) => b.id == id), m = list[i];
            const tail = m.text.slice(caret);
            const keep = m.type == "bullet" || m.type == "todo";
            m.text = m.text.slice(0, caret);
            const nb = B(keep ? m.type : "p", tail);
            list.splice(i + 1, 0, nb);
            return nb.id;
        },
        convertBlock(id, kind, clear) {
            const m = this.blocks.find((b) => b.id == id);
            m.type = kind;
            if (clear) m.text = "";
        },
        /* Returns the block to focus */
        removeBlock(id) {
            const list = this.blocks, i = list.findIndex((b) => b.id == id);
            if (list.length <= 1) { list[0].type = "p"; return null; }
            list.splice(i, 1);
            return list[Math.max(0, i - 1)].id;
        },
        /* Backspace at the start of a paragraph: into the previous block, at the place where they join */
        mergeBlock(id) {
            const list = this.blocks, i = list.findIndex((b) => b.id == id);
            if (i == 0) return null;
            const prev = list[i - 1], at = prev.text.length;
            prev.text += list[i].text;
            list.splice(i, 1);
            return { id: prev.id, at };
        }
    },

    persist: { key: "inkwell", paths: ["nodes", "pages", "pageId"] }
});

module.exports = { useNotes, KINDS, SHORTCUTS };
