/*
    A style container (element.style) and its element.

    The element is a private field : no loop over a style lists it, nothing can
    set it, and Object.assign() or a spread of a style doesn't take it. It's
    read as |style.elem|, as when it was a property made by
    Object.defineProperty() in the constructor of each container : that call
    was a quarter of the time an element takes to create (0.8 us of 3.5, see
    demos/perf), the engine has no fast way to add a property that isn't a
    plain one.

    A Proxy of a style isn't a container and has no field : the accessors of
    the styles, which are called with the proxy, find the element under a
    symbol then, which a proxy gives like any property (ElementOf()). That one
    is a plain property, which a copy does take : only a proxy reads it.
*/
const s_Elem = Symbol("StyleElement");

/* What animates the styles that aren't native, and has to know when one is set */
const { styles } = require("../additions/animate.js");

class StyleBase {
    #elem;

    constructor(elem) {
        this.#elem = elem;
        this[s_Elem] = elem;
    }

    get elem() {
        return StyleBase.ElementOf(this);
    }

    static ElementOf(style) {
        return #elem in style ? style.#elem : style[s_Elem];
    }
}

const ElementOf = StyleBase.ElementOf;

styles.Style = StyleBase;

/*
    What an element says of its own look (element._styleDefault) : every style
    that is neither native nor inherited. All of them are there from the start,
    so that each one is found at the same place in every element : the boxes of
    thousands of elements are read at each frame (_syncBox() in element.js).
*/
class OwnStyles {
    constructor() {
        this.backgroundColor = undefined;
        this.borderColor = undefined;
        this.borderWidth = undefined;
        this.radius = undefined;
        this.boxShadow = undefined;
        this.shadowBlur = undefined;
        this.shadowColor = undefined;
        this.shadowOffsetX = undefined;
        this.shadowOffsetY = undefined;
        this.backdropFilter = undefined;
        this.nativePaint = undefined;
        this.touchAction = undefined;
    }
}

class StyleContainer {
    static Create(forProto) {
        var sc = StyleContainer.protoStyle.get(forProto);
        if (!sc) {
            /* A class for each class of element : its prototype has the styles of that one */
            sc = class extends StyleBase {};

            StyleContainer.protoStyle.set(forProto, sc);
        }

        return sc;
    }

    static Get(forProto) {
        return StyleContainer.protoStyle.get(forProto);
    }
}

StyleContainer.protoStyle = new WeakMap();

const AutoSizes = new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
    "top", "left", "right", "bottom"]);

class ElementStyle {
    constructor(name, options) {
        this.name = name;
        this.key = `_Style_${name}`;
        this.isNative = options.isNative || false;
        this.inherit = options.inherit || false;
        this.repaint = options.repaint || false;
    }

    static Implement(onclass, elementstyle) {
        var inobj = StyleContainer.Create(onclass.prototype);

        Object.defineProperty(inobj.prototype, elementstyle.name, elementstyle.accessors());
    }

    static Inherit(onclass) {
        var inobj = StyleContainer.Create(onclass.prototype);
        var obj = onclass.prototype;

        while (obj) {
            let target = StyleContainer.Get(Object.getPrototypeOf(obj));
            if (!target) {
                return;
            }

            for (let prop in target.prototype) {
                Object.defineProperty(
                    inobj.prototype,
                    prop,
                    Object.getOwnPropertyDescriptor(target.prototype, prop)
                );
            }

            obj = Object.getPrototypeOf(obj);
        }
    }

    /*
        The getter and the setter of this style, for the style containers.

        They are compiled for it, with its name written in them. Until December
        2026 every style had the same two functions, which read and wrote
        element[this.name] : the engine makes nothing fast of an access whose
        name changes at each call, and a style set through them took ten times
        what the same property takes by its name (0.2 us ; an element with a
        class of four styles took 5 us to create, 2.3 now. See demos/perf).
    */
    accessors() {
        const name = JSON.stringify(this.name);
        const key = JSON.stringify(this.key);
        const label = "style_" + this.name.replace(/[^A-Za-z0-9_$]/g, "_");
        const repaint = this.repaint ? "element.requestPaint();" : "";
        let get, set;

        if (this.isNative) {
            get = `return ElementOf(this)[${name}];`;
            /* "auto" is CSS for "no size of its own" : unset (undefined) for Yoga,
               not the number 0 that parsing the text gives */
            set = `const element = ElementOf(this);
                   ${repaint}
                   ${AutoSizes.has(this.name) ? `if (value === "auto") value = undefined;` : ""}
                   element[${name}] = value;`;
        } else if (this.inherit) {
            /* The closest parent that sets it (canvas.inherit, additions/Canvas.js) */
            get = `for (let el = ElementOf(this); el; el = el.getParent()) {
                       const own = el.__inheritOwn;
                       if (own) {
                           const value = own[${key}];
                           if (value != undefined) {
                               return value;
                           }
                       }
                   }`;
            set = `const element = ElementOf(this);
                   if (styles.active) styles.changed(element, ${name}, value);
                   element.inherit[${key}] = value;
                   ${this.repaint ? `repaintInherited(element, ${key});` : ""}`;
        } else {
            get = `const element = ElementOf(this);
                   const own = element._styleDefault;
                   return own ? own[${name}] : undefined;`;
            set = `const element = ElementOf(this);
                   if (styles.active) styles.changed(element, ${name}, value);
                   ${repaint}
                   (element._styleDefault || (element._styleDefault = new OwnStyles()))[${name}] = value;`;
        }

        const made = new Function("ElementOf", "repaintInherited", "OwnStyles", "styles", `return {
            get: function ${label}() { ${get} },
            set: function ${label}(value) { ${set} }
        };`)(ElementOf, RepaintInherited, OwnStyles, styles);

        return { enumerable: true, get: made.get, set: made.set };
    }
}

/*
    The inherited styles |names| of an element, found in one way up its parents. What draws a text asks for seven of
    them, each time it's drawn : one at a time that is as many ways up.
*/
function InheritedReader(names) {
    const each = (code) => names.map((name) => code(name, JSON.stringify("_Style_" + name))).join("\n");

    return new Function("element", `
        let left = ${names.length};
        ${each((name) => `let ${name};`)}
        for (let el = element; el && left; el = el.getParent()) {
            const own = el.__inheritOwn;
            if (own) {
                ${each((name, key) => `if (${name} == undefined && (${name} = own[${key}]) != undefined) left--;`)}
            }
        }
        return { ${names.join(", ")} };`);
}

/*
    An inherited style was set on |element| : the children that don't set it
    read it from there (their text nodes), they paint again too.
*/
function RepaintInherited(element, key) {
    (function repaint(el) {
        /* A box painted by nidium has no text of its own to draw again */
        if (!el.__nativeBox) {
            el.requestPaint();
        }
        const children = el.getChildren ? el.getChildren() : [];
        for (const child of children) {
            if (!child.__inheritOwn || !Object.prototype.hasOwnProperty.call(child.__inheritOwn, key)) {
                repaint(child);
            }
        }
    })(element);
}

module.exports = {
    ElementStyle,
    InheritedReader,
    OwnStyles,
    StyleContainer
};