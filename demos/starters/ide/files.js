/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The sample project of Forge : files in memory (path -> text) */
window.ForgeFiles = {
    "package.json": `{
    "name": "orbit",
    "version": "0.3.0",
    "description": "A tiny task tracker",
    "main": "src/main.js",
    "scripts": {
        "start": "nidium src/main.js",
        "test": "nidium tests/run.js"
    },
    "license": "MIT",
    "dependencies": {}
}
`,
    "README.md": `# Orbit

A tiny task tracker, used as the sample project of Forge.

- src/main.js : the entry point
- src/store.js : the tasks, in memory
- src/utils : formatting and math helpers
- styles : the theme

Try "run src/main.js" in the terminal.
`,
    "src/main.js": `/* Orbit : the entry point */
import { Store } from "./store.js";
import { formatDate, plural } from "./utils/format.js";

const store = new Store();

store.add("Write the release notes", { tags: ["docs"], due: 2 });
store.add("Fix the layout of the sidebar", { tags: ["ui", "bug"], due: 1 });
store.add("Profile the start time", { tags: ["perf"] });
store.add("Answer the issues", { tags: ["community"], due: 5 });

function summary(tasks) {
    const open = tasks.filter((t) => !t.done);
    const late = open.filter((t) => t.due !== undefined && t.due < 2);
    return {
        open: open.length,
        late: late.length,
        text: open.length + " " + plural(open.length, "task") + " open, " + late.length + " due soon"
    };
}

store.complete(2);

for (const task of store.list()) {
    const mark = task.done ? "[x]" : "[ ]";
    console.log(mark + " " + task.title + "  " + task.tags.map((t) => "#" + t).join(" "));
}

console.log(summary(store.list()).text);
console.log("Generated " + formatDate(new Date(2026, 11, 10)));
`,
    "src/store.js": `/* The tasks, in memory */
export class Store {
    constructor() {
        this.tasks = [];
        this.nextId = 1;
        this.listeners = new Set();
    }

    add(title, { tags = [], due } = {}) {
        const task = { id: this.nextId++, title, tags, due, done: false, created: Date.now() };
        this.tasks.push(task);
        this.emit("add", task);
        return task;
    }

    complete(id) {
        const task = this.tasks.find((t) => t.id === id);
        if (!task) {
            throw new Error("No task " + id);
        }
        task.done = true;
        this.emit("complete", task);
    }

    remove(id) {
        const i = this.tasks.findIndex((t) => t.id === id);
        if (i >= 0) {
            const [task] = this.tasks.splice(i, 1);
            this.emit("remove", task);
        }
    }

    list({ tag, done } = {}) {
        return this.tasks.filter((t) =>
            (tag === undefined || t.tags.includes(tag)) &&
            (done === undefined || t.done === done));
    }

    on(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    emit(type, task) {
        for (const fn of this.listeners) {
            fn(type, task);
        }
    }
}
`,
    "src/utils/format.js": `/* Formatting helpers */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(d) {
    return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
}

export function plural(n, word) {
    return n === 1 ? word : word + "s";
}

export function truncate(s, max = 40) {
    return s.length > max ? s.slice(0, max - 1) + "\\u2026" : s;
}

export function pad(n, width = 2) {
    return String(n).padStart(width, "0");
}
`,
    "src/utils/math.js": `/* Math helpers */
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function average(values) {
    if (!values.length) {
        return 0;
    }
    return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    const i = clamp(Math.round((sorted.length - 1) * p), 0, sorted.length - 1);
    return sorted[i];
}
`,
    "styles/app.css": `/* Orbit : the layout */
.app {
    display: flex;
    flex-direction: row;
    height: 100vh;
    background: var(--background);
}

.sidebar {
    width: 260px;
    padding: 16px 12px;
    border-right: 1px solid var(--border);
}

.task {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 6px;
}

.task:hover {
    background: rgba(255, 255, 255, 0.04);
}

.task.done .title {
    color: var(--muted);
    text-decoration: line-through;
}
`,
    "styles/theme.css": `/* Orbit : the colors */
:root {
    --background: #09090b;
    --foreground: #fafafa;
    --muted: #a1a1aa;
    --border: #27272a;
    --accent: #f97316;
    --radius: 8px;
}

@media (prefers-color-scheme: light) {
    :root {
        --background: #ffffff;
        --foreground: #09090b;
        --border: #e4e4e7;
    }
}
`,
    "config/settings.json": `{
    "editor.tabSize": 4,
    "editor.fontFamily": "Consolas",
    "editor.lineNumbers": true,
    "files.exclude": ["node_modules", ".git"],
    "terminal.shell": "forge",
    "theme": "dark"
}
`
};

/* A big file : |lines| lines of generated JavaScript */
window.ForgeGenerate = function(lines = 10000) {
    const out = ["/* Generated : " + lines + " lines */", ""];
    let i = 0;
    while (out.length < lines - 8) {
        out.push("/* Block " + i + " : a function and a class */");
        out.push("export function compute" + i + "(values, factor = " + (i % 7 + 1) + ") {");
        out.push("    const result = [];");
        out.push("    for (let k = 0; k < values.length; k++) {");
        out.push("        result.push(values[k] * factor + " + (i % 13) + ");");
        out.push("    }");
        out.push("    return result.filter((v) => v % 2 === 0); // even ones");
        out.push("}");
        out.push("");
        out.push("export class Widget" + i + " {");
        out.push("    constructor(name) {");
        out.push("        this.name = name || \"widget-" + i + "\";");
        out.push("        this.size = " + (i * 3 % 100) + ";");
        out.push("    }");
        out.push("}");
        out.push("");
        i++;
    }
    out.length = Math.min(out.length, lines - 1);
    while (out.length < lines) out.push("// end");
    return out.join("\n");
};
