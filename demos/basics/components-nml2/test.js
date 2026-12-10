/* Drives index.nml with real mouse events (test.nml) : prints "[components] PASS/FAIL ..." */
window.addEventListener("ready", () => {
    const Elements = require("Elements");
    const TPL = require("Template");
    const all = (cls) => {
        const found = [];
        (function walk(n) {
            if (n instanceof cls && n.getParent()) found.push(n);
            for (const c of n.getChildren ? n.getChildren() : []) walk(c);
        })(document.canvas);
        return found;
    };
    const textOf = (el) => {
        const out = [];
        (function walk(n) {
            if (typeof n.nodeValue == "string" && n.tagName != "comment" && !(n instanceof Elements.comment)) out.push(n.nodeValue);
            for (const c of n.getChildren ? n.getChildren() : []) walk(c);
        })(el);
        return out.join(" ").replace(/\s+/g, " ").trim();
    };
    const center = (el) => { const b = UI.bounds(el); return [b.left + b.width / 2, b.top + b.height / 2]; };
    const left = (el) => { const b = UI.bounds(el); return [b.left + 10, b.top + b.height / 2]; };
    const check = (name, ok, got) => console.log(`[components] ${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " (got " + got + ")"}`);
    const button = (label, inside) => all(UI.Button).find(b => b.label == label && (!inside || isIn(b, inside)));
    const isIn = (el, p) => { for (let n = el; n; n = n.getParent()) if (n === p) return true; return false; };

    const cards = () => all(Elements["x-card"]);
    const counters = () => all(Elements["x-counter"]);
    const rows = () => all(Elements["x-list-item"]);
    const values = () => counters().map(c => c.getChildren().filter(k => k.tagName == "span")[1]).map(textOf).join(",");
    const badge = () => textOf(cards()[0].getChildren()[0]).replace("Counters ", "");
    const labels = () => rows().map(r => r.label + (r.done ? "*" : "")).join(", ");
    const footer = () => textOf(cards()[1].getChildren().filter(k => k.tagName == "section")[2]).replace(/ Sort Add$/, "");
    let apples, moves;

    const steps = [
        () => check("3 components : 2 cards, 2 counters, 3 rows", cards().length == 2 && counters().length == 2 && rows().length == 3,
                    cards().length + "/" + counters().length + "/" + rows().length),
        () => check("props : start=2, the header slot, the fallback title", values() == "2,0" && badge() == "net change 0" &&
                    textOf(cards()[1].getChildren()[0]) == "Groceries", values() + " / " + badge()),
        () => window.simulateMouse("click", ...center(button("+1"))),
        () => check("+1 : the counter and the event (net change)", values() == "3,0" && badge() == "net change 1", values() + " / " + badge()),
        () => window.simulateMouse("click", ...center(button("+250"))),
        () => window.simulateMouse("click", ...center(button("-1"))),
        () => check("+250 then -1", values() == "2,250" && badge() == "net change 250", values() + " / " + badge()),
        () => window.simulateMouse("click", ...center(button("Reset"))),
        () => check("Reset : defineExpose() and ref=", values() == "2,0" && badge() == "net change 0", values() + " / " + badge()),
        () => check("rows from props, footer slot", labels() == "Apples, Bread*, Coffee beans" && footer() == "2 of 3 left", labels() + " / " + footer()),
        () => { apples = rows()[0]; window.simulateMouse("click", ...left(all(UI.Checkbox)[0])); },
        () => check("a click on a row : toggle event, the prop comes back", labels() == "Apples*, Bread*, Coffee beans" && footer() == "1 of 3 left", labels() + " / " + footer()),
        () => window.simulateMouse("click", ...center(button("Remove", rows()[1]))),
        () => check("Remove : the remove event", labels() == "Apples*, Coffee beans" && footer() == "1 of 2 left", labels() + " / " + footer()),
        () => window.simulateMouse("click", ...center(button("Add"))),
        () => check("Add : a new row", labels() == "Apples*, Coffee beans, Milk" && footer() == "2 of 3 left", labels() + " / " + footer()),
        () => { moves = TPL.stats.moves; window.simulateMouse("click", ...center(button("Sort"))); },
        () => check("Sort : one row moved, the same component", labels() == "Coffee beans, Milk, Apples*" && rows()[2] === apples && TPL.stats.moves - moves == 1,
                    labels() + " / moves " + (TPL.stats.moves - moves)),
        () => { const b = UI.bounds(cards()[0]); check("scoped NSS : :host of the card (width 460)", Math.round(b.width) == 460, b.width); }
    ];

    let i = 0;
    const run = () => {
        if (i >= steps.length) {
            console.log("[components] done");
            return;
        }
        try {
            steps[i++]();
        } catch (e) {
            console.log("[components] FAIL step " + i + " : " + e + "\n" + e.stack);
        }
        setTimeout(run, 250);
    };
    setTimeout(run, 800);
});
