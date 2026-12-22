/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    Do the styles follow the document : random elements, a stylesheet of random selectors, then random
    changes. After each one, every element has to have the value of the rules whose selector matches() it,
    and no other. What styles the document (Stylo, or cascade.js) and what matches() is made of (selectors.js)
    are two implementations of the selectors : one that is wrong, or a change that isn't followed, shows as a
    difference between them.

    Then custom properties that change at each step (a light that moves), on elements whose descendants use
    them in all the ways they can : what is computed after each change has to be what the same document gives
    when everything is computed again.

        SEED=<number> ROUNDS=<documents>       another series, a longer one
*/
const rounds = +(process.env.ROUNDS || 40);
let seed = +(process.env.SEED || 7);

const random = (max) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return (seed >> 8) % max;
};
const pick = (list) => list[random(list.length)];

/* {{{ Selectors */
/* A property for each rule : none is inherited, and none has this value otherwise */
const properties = {
    "z-index": "7", "order": "7", "flex-grow": "7", "flex-shrink": "7", "top": "7px", "left": "7px", "right": "7px",
    "bottom": "7px"
};
const names = Object.keys(properties);
const tags = ["div", "span", "p", "ul", "li", "a", "input", "textarea", "select", "option", "button", "fieldset"];
const classes = ["a", "b", "c", "a-b"];
const nth = ["odd", "2", "3n+1", "-n+2", "2 of .a", "even of .b, li"];
const states = [":first-child", ":last-child", ":only-child", ":empty", ":not(:empty)", ":first-of-type", ":last-of-type",
                ":only-of-type", ":checked", ":disabled", ":enabled", ":required", ":optional", ":read-only", ":read-write",
                ":placeholder-shown", ":indeterminate", ":default", ":link", ":any-link", ":lang(fr)", ":lang(en)",
                ":defined", ":root", ":focus", ":focus-within"];
const attributes = ["[title]", "[data-k=x]", "[title~=y]", "[title|=x]", "[class*=a-]", "[class~=b]", "[class]", "[id^=i]",
                    "[id]"];

/* :has() can't be in :has() */
let inHas = false;

function simple() {
    return pick(["." + pick(classes), "." + pick(classes), pick(tags), "#i1", pick(attributes), pick(attributes)]);
}

function pseudo(depth) {
    const functions = [
        () => `:nth-child(${pick(nth)})`, () => `:nth-last-child(${pick(["odd", "2", "n+2"])})`,
        () => `:nth-of-type(${pick(["odd", "2"])})`, () => `:not(${complex(depth + 1)})`,
        () => `:is(${complex(depth + 1)}, ${simple()})`, () => `:where(${complex(depth + 1)})`
    ];

    if (!inHas) {
        functions.push(() => {
            inHas = true;

            const inside = pick(["", "", "> ", "+ ", "~ "]) + complex(depth + 1);

            inHas = false;

            return `:has(${inside})`;
        });
    }

    return random(2) ? pick(states) : pick(functions)();
}

function compound(depth) {
    let text = random(3) ? simple() : "*";

    if (/^[.#[]/.test(text) && random(3) == 0) {
        text += "." + pick(classes);
    }

    return depth < 3 && random(3) == 0 ? text + pseudo(depth) : text;
}

function complex(depth) {
    let text = compound(depth);

    while (random(3) == 0) {
        text += pick([" ", " > ", " + ", " ~ "]) + compound(depth);
    }

    return text;
}
/* }}} */

/* {{{ Documents */
const root = document.getElementById("root");
const isField = (element) => /^(input|textarea|select)$/.test(element.localName);
const isControl = (element) => isField(element) || /^(button|fieldset|option)$/.test(element.localName);

function createElement(depth) {
    const element = document.createElement(pick(depth > 5 ? ["div", "span", "input"] : tags));

    if (random(3)) element.className = Array.from({ length: random(3) + 1 }, () => pick(classes)).join(" ");
    if (random(5) == 0) element.id = pick(["i1", "i2"]);
    if (random(5) == 0) element.setAttribute(pick(["title", "data-k"]), pick(["x", "x y", "x-y"]));
    if (random(9) == 0) element.lang = pick(["fr", "en-US", "fr-CA"]);

    if (element.localName == "a" && random(2)) {
        element.setAttribute("href", "#");
    } else if (element.localName == "input") {
        element.type = pick(["text", "checkbox", "radio", "submit", "number"]);
        if (random(2)) element.setAttribute("placeholder", "p");
    }

    if (isField(element) && random(3) == 0) element.required = true;
    if (isControl(element) && random(4) == 0) element.disabled = true;
    if (/^(input|textarea)$/.test(element.localName) && random(4) == 0) element.readOnly = true;
    if (!isField(element) && random(3) == 0) element.append("t");

    return element;
}

/* Each one returns false when it has nothing to do to this element */
const changes = {
    class: (element) => { element.className = random(4) ? pick(classes) + " " + pick(classes) : ""; },
    id: (element) => { element.id = pick(["i1", "i2", ""]); },
    attribute: (element) => {
        const name = pick(["title", "data-k", "href", "class"]);

        return random(2) ? element.setAttribute(name, pick(["x", "x y", "x-y"])) : element.removeAttribute(name);
    },
    insert: (element) => !isField(element) && element.insertBefore(createElement(3), random(2) ? element.firstChild : null),
    remove: (element) => { element.remove(); },
    move: (element) => element.parentNode !== root && root.insertBefore(element, root.firstChild),
    text: (element) => {
        if (isField(element)) return false;
        if (random(2)) element.append("more");
        else if (element.firstChild !== null) element.firstChild.remove();
    },
    lang: (element) => (random(2) ? element.setAttribute("lang", pick(["fr", "en"])) : element.removeAttribute("lang")),
    form: (element) => {
        const name = pick(["disabled", "readOnly", "required"]);

        if (!(name in element)) return false;
        element[name] = !element[name];
    },
    focus: (element) => {
        element.focus();
        if (random(4) == 0) element.blur();
    },
    check: (element) => {
        if (element.localName == "option") {
            element.selected = !element.selected;
        } else if (element.localName == "input") {
            element.checked = !element.checked;
            if (random(3) == 0) element.indeterminate = !element.indeterminate;
        } else {
            return false;
        }
    },
    value: (element) => {
        if (!/^(input|textarea)$/.test(element.localName)) return false;
        element.value = random(2) ? "v" : "";
    }
};
/* }}} */

const found = new Map();
const sheet = document.createElement("style");
let checks = 0, differences = 0;

function check(selectors, what) {
    for (const element of [document.documentElement, document.body, root, ...root.querySelectorAll("*")]) {
        const style = getComputedStyle(element);

        selectors.forEach((selector, i) => {
            const matches = element.matches(selector);
            const styled = style.getPropertyValue(names[i]) === properties[names[i]];

            checks++;

            if (matches !== styled) {
                const key = `${what}: ${selector}`;

                differences++;

                if (!found.has(key)) {
                    found.set(key, `matches() ${matches}, styled ${styled}, ${element.cloneNode().outerHTML}`);
                }
            }
        });
    }
}

document.head.append(sheet);

for (let round = 0; round < rounds; round++) {
    const nodes = [[root, 0]];

    root.textContent = "";

    for (let i = 0; i < 30; i++) {
        const [parent, depth] = pick(nodes);
        const element = createElement(depth);

        if (!isField(parent)) {
            parent.append(element);
            nodes.push([element, depth + 1]);
        }
    }

    const selectors = names.map(() => complex(0));

    sheet.textContent = selectors.map((selector, i) => `${selector} { ${names[i]}: ${properties[names[i]]} }`).join("\n");
    check(selectors, "the first time");

    for (let i = 0; i < 12; i++) {
        const elements = root.querySelectorAll("*");
        const what = pick(Object.keys(changes));

        if (elements.length > 0 && changes[what](pick(elements)) !== false) {
            check(selectors, `after ${what}`);
        }
    }
}

/* {{{ Custom properties that are animated */
const read = ["box-shadow", "opacity", "order", "background-color", "color", "letter-spacing", "border-top-left-radius",
              "border-top-color", "z-index", "--x", "--y", "--z"];
const uses = [
    "box-shadow: calc(var(--x) * 2px) calc(var(--y) * -1.5px) 3px 0px rgba(0, 0, 0, 0.5)",
    "box-shadow: inset calc(var(--x) * 1px) 2px #1a2b3c, calc(var(--y) * 1px) 0 calc(var(--x) * 3px) 1px red",
    "box-shadow: calc(var(--x) * 1px) 1px currentcolor", "box-shadow: calc(var(--x) * 1em) 1px blue",
    "box-shadow: 1px 1px calc(var(--x) * var(--y) * 1px) green", "box-shadow: inherit",
    "opacity: calc(var(--x) / 4)", "order: var(--x)", "order: var(--none, var(--y))", "z-index: var(--none)",
    "background-color: rgb(calc(var(--x) * 20), 0, 0)", "background-color: inherit", "opacity: inherit",
    "color: rgb(0, calc(var(--y) * 30), 0)", "letter-spacing: calc(var(--x) * 1px)", "border-top-left-radius: calc(var(--y) * 1px)",
    "border-radius: calc(var(--x) * 1px)", "border-top-color: currentcolor", "--z: calc(var(--x) * 2)", "order: var(--z)",
    "--y: 3", "--x: var(--y)", "--x: initial", "order: 4", "opacity: 0.5 !important"
];

const computedNow = () => [...root.querySelectorAll("*")].map((element) => {
    const style = getComputedStyle(element);

    return read.map((name) => style.getPropertyValue(name).replace(/\s+/g, " "));
});

for (let round = 0; round < rounds; round++) {
    const nodes = [root];
    const lamps = [];

    root.textContent = "";
    root.removeAttribute("style");

    for (let i = 0; i < 24; i++) {
        const parent = pick(nodes), element = document.createElement("div");

        element.className = Array.from({ length: random(3) + 1 }, () => pick(classes)).join(" ");
        if (random(4) == 0) element.setAttribute("style", pick(uses).replace(" !important", ""));
        if (random(4) == 0) lamps.push(element);
        parent.append(element);
        nodes.push(element);
    }

    lamps.push(root);
    sheet.textContent = classes.map((name) => `.${name} { ${pick(uses)}; ${pick(uses)} }`).join("\n")
        + `\n.${pick(classes)} .${pick(classes)} { ${pick(uses)} }`;
    lamps.forEach((lamp) => lamp.style.setProperty("--x", "1"));

    for (let i = 0; i < 10; i++) {
        /* Of another kind too now and then, and with a frame in between : what is displayed takes them */
        for (let n = random(6) + 1; n >= 0; n--) {
            const lamp = pick(lamps);

            switch (random(8)) {
                case 0: pick(nodes).className = pick(classes); break;
                case 1: lamp.style.opacity = random(10) / 10; break;
                case 2: lamp.style.setProperty("--y", pick(["2", "red", "", "0.25"])); break;
                default: lamp.style.setProperty("--x", String(random(40) / 8 - 1));
            }

            /* The change is followed from what was computed before it */
            if (random(4)) {
                computedNow();
            }

            if (random(6) == 0) {
                await new Promise(requestAnimationFrame);
            }
        }

        const followed = computedNow();
        const text = sheet.textContent;

        sheet.textContent = text + " ";

        const whole = computedNow();

        sheet.textContent = text;
        computedNow();

        followed.forEach((list, element) => list.forEach((value, property) => {
            checks++;

            if (value !== whole[element][property]) {
                const key = `${read[property]} with a custom property that changes`;

                differences++;

                if (!found.has(key)) {
                    found.set(key, `${value}, ${whole[element][property]} when it's computed again, element ${element} of ${root.innerHTML} with ${text}`);
                }
            }
        }));
    }
}
/* }}} */

for (const [key, difference] of [...found].slice(0, 20)) {
    console.log(`  FAIL ${key}: ${difference}`);
}

console.log(`STYLES ${checks - differences}/${checks}`);
quit();
