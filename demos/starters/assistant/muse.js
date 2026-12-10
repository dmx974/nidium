/*
 * Muse: the data and the components of the assistant starter.
 * Defined in an <assets> script: it runs before the layout is created.
 * There is no model: the replies are canned, and streamed word by word.
 */

/* ---------------------------------------------------------------- Data */

const SUGGESTIONS = [
    "Write a function that sorts a list",
    "Compare three ways to learn a language",
    "Plan a weekend trip to the mountains",
    "Explain how a hash table works"
];

const REPLIES = [
    {
        match: /sort|function|code|script|program/i,
        text: "Here is a small, readable way to sort a list of records by a key. It copies the list first, so the original is **left untouched**.\n\n```js\nfunction sortBy(list, key, descending = false) {\n    const sign = descending ? -1 : 1;\n    return [...list].sort((a, b) => {\n        if (a[key] < b[key]) return -sign;\n        if (a[key] > b[key]) return sign;\n        return 0;\n    });\n}\n\nconst people = [{ name: \"Ada\", age: 36 }, { name: \"Bo\", age: 29 }];\nconsole.log(sortBy(people, \"age\"));\n```\n\nA few notes on it:\n\n- `Array.prototype.sort` is stable, so equal items keep their order.\n- For text in several languages, compare with `localeCompare()` instead of `<`.\n- Sorting is **O(n log n)**: fine for thousands of items, measure before going further."
    },
    {
        match: /compare|versus|vs|options|ways/i,
        text: "Here is a quick comparison of the three most common approaches.\n\n| Approach | Cost | Speed | Best for |\n|:--|:-:|:-:|:--|\n| Classes | medium | slow | structure and feedback |\n| Apps and games | low | medium | daily habit |\n| Immersion | high | fast | real conversations |\n\n> The best method is the one you will still be doing in three months.\n\nMy suggestion: **15 minutes a day** with an app, one class a week, and a weekly chat with a native speaker. Want me to turn that into a plan?"
    },
    {
        match: /trip|plan|travel|weekend|itinerary/i,
        text: "Here is a relaxed plan for two days.\n\n## Saturday\n\n1. Leave early and start the main trail before the crowds.\n2. Picnic at the lake around noon.\n3. Check in, then dinner in the village.\n\n## Sunday\n\n1. Slow breakfast, then a short walk to the viewpoint.\n2. Drive back before the traffic.\n\nPack **water, layers and a paper map**: the signal is weak up there. I can adapt it to a budget or to kids if you tell me more."
    },
    {
        match: /hash|table|how|explain|what/i,
        text: "A hash table stores values by **key**, and finds them without searching.\n\n1. A hash function turns the key into a number.\n2. The number picks a *bucket* in an array.\n3. The value is stored in that bucket.\n\nTwo keys can land in the same bucket (a *collision*), so each bucket keeps a short list:\n\n```js\nclass Table {\n    constructor(size = 16) { this.buckets = Array.from({ length: size }, () => []); }\n    index(key) { let h = 0; for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % this.buckets.length; }\n    set(key, value) { this.buckets[this.index(key)].push([key, value]); }\n    get(key) { return this.buckets[this.index(key)].find(([k]) => k === key)?.[1]; }\n}\n```\n\nLookups are O(1) on average, as long as the table grows before the buckets fill up."
    },
    {
        match: /./,
        text: "Good question. Here is how I would think about it:\n\n- **Start small**: pick the simplest version that could work.\n- **Check it early**: show it to someone before it is polished.\n- **Write down what you learn**, so the next step is easier.\n\nIf you share a few more details, I can be more specific. What matters most to you here: speed, quality or cost?"
    }
];

let s_Variant = 0;
function replyFor(prompt, retry) {
    const matches = REPLIES.filter((r) => r.match.test(prompt));
    return matches[(retry ? ++s_Variant : 0) % matches.length].text;
}

const U = (text) => ({ role: "user", text });
const A = (text) => ({ role: "assistant", text });

const CONVERSATIONS = [
    { id: 1, title: "Sorting records by a key", group: "Today", messages: [U("Write a function that sorts a list"), A(REPLIES[0].text)] },
    { id: 2, title: "Weekend in the mountains", group: "Today", messages: [U("Plan a weekend trip to the mountains"), A(REPLIES[2].text)] },
    { id: 3, title: "Meeting notes summary", group: "Today", messages: [U("Summarize my meeting notes in three bullets"), A("Paste the notes here and I will keep it to **three bullets**: the decisions, the open questions and the next steps.")] },
    { id: 4, title: "Learning a language", group: "Yesterday", messages: [U("Compare three ways to learn a language"), A(REPLIES[1].text)] },
    { id: 5, title: "How hash tables work", group: "Yesterday", messages: [U("Explain how a hash table works"), A(REPLIES[3].text)] },
    { id: 6, title: "Birthday gift ideas", group: "Last week", messages: [U("Gift ideas for a friend who loves cooking"), A("A few ideas:\n\n- A good **chef's knife**\n- A cast iron pan\n- A cooking class for two\n- A subscription to a spice box")] },
    { id: 7, title: "Resume feedback", group: "Last week", messages: [U("Can you review my resume headline?"), A("Make it about the **result**, not the title: *Designer who cut onboarding time by 40%* says more than *Senior Designer*.")] },
    { id: 8, title: "Budget spreadsheet", group: "Last week", messages: [U("How should I structure a monthly budget?"), A("Use three sheets: **income**, **fixed costs** and **everyday spending**, with one summary row per month.")] }
];

/* ---------------------------------------------------------------- Conversation row */

class MuseConvRow extends UI.Component {
    get interactive() { return true; }
    constructor(attributes) {
        super(attributes);
        this.style.height = 36;
        this.style.flexShrink = 0;
        this.item = null;
        this.selected = false;
    }
    onPress() {
        this.emit("choose", { item: this.item });
    }
    paint(ctx, w, h) {
        const t = UI.theme;
        if (!this.item) return;
        const hover = this.tween("hover", this.hovered ? 1 : 0, 120);
        ctx.fillStyle = this.selected ? t.accent : UI.alpha(t.accent, hover * 0.7);
        ctx.fillRect(0, 0, w, h, 8);
        UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamily });
        ctx.fillStyle = this.selected ? t.foreground : t.mutedForeground;
        let s = this.item.title;
        while (s.length > 1 && ctx.measureText(s).width > w - 28) s = s.slice(0, -1);
        ctx.fillText(s == this.item.title ? s : s.trimEnd() + "...", 12, h / 2 + 3);
    }
}

/* The pulsing dot of a reply that is still being written, and the "jump" arrow are drawn by the app */
UI.define("muse-conv-row", MuseConvRow);

/* ---------------------------------------------------------------- Composer */

/* A textarea that grows with its text (1 to 8 lines). Enter sends, Shift+Enter adds a line. */
class MuseComposer extends UI.Textarea {
    onEnter(e) {
        if (e.shiftKey) {
            this.insert("\n");
        } else {
            this.emit("send", { value: this.value });
        }
    }
    textChanged() {
        super.textChanged();
        this.fit();
    }
    fit() {
        const n = Math.max(1, Math.min(8, this.lines().length));
        if (n !== this.rows) {
            this.rows = n;
            this._scrollY = 0;
        }
    }
    reset() {
        this.value = "";
        this.rows = 1;
    }
}
UI.define("muse-composer", MuseComposer);
const box = () => new (require("Elements").element)({});
