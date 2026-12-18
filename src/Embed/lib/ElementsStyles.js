class StyleContainer {
    static Create(forProto) {
        var sc = StyleContainer.protoStyle.get(forProto);
        if (!sc) {
            sc = function(elem) {
                Object.defineProperty(this, "elem", {
                    enumerable: false,
                    value: elem
                });
            };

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

        Object.defineProperty(inobj.prototype, elementstyle.name, {
            enumerable: true,
            get: function() {
                if (elementstyle.isNative)
                    return elementstyle.readNative(this.elem);
                if (elementstyle.inherit)
                    return elementstyle.readInherit(this.elem);
                return elementstyle.readDefault(this.elem);
            },
            set: function(value) {
                if (elementstyle.isNative)
                    return elementstyle.writeNative(this.elem, value);
                if (elementstyle.inherit)
                    return elementstyle.writeInherit(this.elem, value);
                return elementstyle.writeDefault(this.elem, value);
            }
        });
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
        One function per read/write type to avoid runtime lookup
    */
    readNative(element) {
        return element[this.name];
    }

    readDefault(element) {
        if (!element._styleDefault) element._styleDefault = {};
        return element._styleDefault[this.name];
    }

    readInherit(element) {
        const key = this.key;

        for (let el = element; el; el = el.getParent()) {
            const own = el.__inheritOwn;
            if (own) {
                const value = own[key];
                if (value != undefined) {
                    return value;
                }
            }
        }
    }

    writeNative(element, value) {
        if (this.repaint) {
            element.requestPaint();
        }
        /* "auto" is CSS for "no size of its own" : unset (undefined) for Yoga,
           not the number 0 that parsing the text gives */
        if (value === "auto" && AutoSizes.has(this.name)) {
            value = undefined;
        }
        element[this.name] = value;
    }

    writeDefault(element, value) {
        if (this.repaint) {
            element.requestPaint();
        }
        if (!element._styleDefault) element._styleDefault = {};

        element._styleDefault[this.name] = value;
    }

    writeInherit(element, value) {
        const key = this.key;

        element.inherit[key] = value;

        if (this.repaint) {
            /* The children that don't set it read it from |element| (their
               text nodes) : they paint again too */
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
    }
}

module.exports = {
    ElementStyle,
    StyleContainer
};