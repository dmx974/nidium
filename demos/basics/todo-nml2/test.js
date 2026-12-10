/* Drives index.nml with real mouse events (test.nml) : prints "[todo] PASS/FAIL ..." */
window.addEventListener("ready", () => {
    const all = (cls) => {
        const found = [];
        (function walk(n) {
            if (n instanceof cls) found.push(n);
            for (const c of n.getChildren ? n.getChildren() : []) walk(c);
        })(document.canvas);
        return found;
    };
    const center = (el) => { const b = UI.bounds(el); return [b.left + b.width / 2, b.top + b.height / 2]; };
    const left = (el) => { const b = UI.bounds(el); return [b.left + 10, b.top + b.height / 2]; };
    const check = (name, ok, got) => console.log(`[todo] ${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " (got " + got + ")"}`);
    const text = () => {
        const out = [];
        (function walk(n) {
            if (n.nodeValue !== undefined && typeof n.nodeValue == "string" && /left$/.test(n.nodeValue)) out.push(n.nodeValue);
            for (const c of n.getChildren ? n.getChildren() : []) walk(c);
        })(document.canvas);
        return out[0];
    };
    const labels = () => all(UI.Checkbox).filter(c => c.getParent()).map(c => c.label + (c.checked ? "*" : "")).join(", ");
    const input = document.getElementById("new");

    const steps = [
        () => check("two rows, one left", labels() == "Try the NML 2 templates*, Write a todo with n-for" && text() == "1 item left", labels() + " / " + text()),
        () => window.simulateMouse("click", ...center(input)),
        () => { input.onText("Buy milk"); },
        () => check("n-model : the Add button is enabled by the draft", !all(UI.Button).find(b => b.label == "Add").disabled, "disabled"),
        () => input.onKeyDown({ keyCode: 13 }),
        () => check("Enter adds a row, the input is cleared", labels().endsWith("Buy milk") && input.value == "" && text() == "2 items left", labels() + " / " + input.value + " / " + text()),
        () => window.simulateMouse("click", ...left(all(UI.Checkbox)[1])),
        () => check("a click checks the row, the count follows", labels() == "Try the NML 2 templates*, Write a todo with n-for*, Buy milk" && text() == "1 item left", labels() + " / " + text()),
        () => { const tabs = all(UI.Tabs)[0]; const b = UI.bounds(tabs); window.simulateMouse("click", b.left + 130, b.top + 18); },
        () => check("the Done tab filters", labels() == "Try the NML 2 templates*, Write a todo with n-for*", labels()),
        () => window.simulateMouse("click", ...center(all(UI.Button).find(b => b.label == "Clear done"))),
        () => check("Clear done empties the Done tab, n-if shows the empty text", labels() == "" && !!all(require("Elements").span).find(s => s.getParent() && s.getChildren()[0] && s.getChildren()[0].nodeValue == "Nothing here"), labels()),
        () => { const tabs = all(UI.Tabs)[0]; const b = UI.bounds(tabs); window.simulateMouse("click", b.left + 20, b.top + 18); },
        () => check("back to All : the row left", labels() == "Buy milk", labels())
    ];
    let i = 0;
    const next = () => {
        if (i >= steps.length) return console.log("[todo] done");
        try { steps[i++](); } catch (e) { console.log("[todo] ERROR " + e + "\n" + e.stack); }
        setTimeout(next, 120);
    };
    setTimeout(next, 500);
});
