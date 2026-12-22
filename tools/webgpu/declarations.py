#!/usr/bin/env python3
# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

"""
    Writes types/webgpu.d.ts, the TypeScript declarations of WebGPU, from the IDL the bindings are
    generated from (generate.py) : what an application sees is what the bindings have.

        python3 tools/webgpu/declarations.py [build/deps/dawn/third_party/gpuweb/webgpu.idl]

    To run after an update of Dawn, and to commit with it.
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "webidl")]

import idl as webidl  # noqa: E402
import rules  # noqa: E402

NUMBERS = {"byte", "octet", "short", "unsigned short", "long", "unsigned long", "long long",
           "unsigned long long", "float", "unrestricted float", "double", "unrestricted double"}

NAMES = {
    "undefined": "void",
    "any": "any",
    "object": "object",
    "boolean": "boolean",
    "DOMString": "string",
    "USVString": "string",
    "ByteString": "string",
    "ArrayBuffer": "ArrayBuffer",
    "SharedArrayBuffer": "SharedArrayBuffer",
    "Uint8Array": "Uint8Array",
    "Uint32Array": "Uint32Array",
    "BufferSource": "ArrayBuffer | ArrayBufferView",
    "AllowSharedBufferSource": "ArrayBufferLike | ArrayBufferView",
    "DOMException": "Error",
    "PredefinedColorSpace": '"srgb" | "display-p3"',
    "EventHandler": "((event: any) => void) | null",
}

# What nidium takes where the specification names the classes of a browser
OURS = {
    "GPUCopyExternalImageSource":
        "Image | Canvas | NidiumElement | { data: ArrayBufferView; width: number; height: number }",
}

# The interfaces that are of a page of the web
SKIPPED = {"Navigator", "WorkerNavigator", "NavigatorGPU", "GPUExternalTexture"}
SKIPPED_DICTIONARIES = {"GPUExternalTextureDescriptor", "GPUExternalTextureBindingLayout"}

HEADER = """/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 *
 * WebGPU, as nidium has it (__nidium__.gpu, navigator.gpu in a standard application).
 * Written by tools/webgpu/declarations.py from the IDL of the specification: don't edit.
 */
"""


class Writer:
    def __init__(self, idl):
        self.idl = idl
        self.known = (set(idl.interfaces) | set(idl.dictionaries) | set(idl.enums) | set(idl.typedefs)) - SKIPPED

    def type(self, type, given):
        """ given : what the application gives (anything iterable), not what it's given (an array) """
        text = self.plain(type, given)

        return text + " | null" if type.nullable and not text.endswith("| null") else text

    def plain(self, type, given):
        name = type.name

        if name == "union":
            texts = [self.type(arg, given) for arg in type.args if arg.name not in SKIPPED]
            return " | ".join(dict.fromkeys(texts))
        if name in ("sequence", "FrozenArray"):
            inner = self.type(type.args[0], given)
            return "Iterable<%s>" % inner if given else "readonly (%s)[]" % inner if " " in inner else "readonly %s[]" % inner
        if name == "Promise":
            return "Promise<%s>" % self.type(type.args[0], given)
        if name == "record":
            return "Record<string, %s>" % self.type(type.args[1], given)
        if name in NUMBERS:
            return "number"
        if name in NAMES:
            return NAMES[name]
        if name in self.known:
            return name

        raise SystemExit("declarations.py: no TypeScript type for %s" % type)

    def arguments(self, args):
        return ", ".join("%s%s: %s" % (arg.name, "?" if arg.optional else "", self.type(arg.type, True)) for arg in args)

    def interface(self, name):
        definition = self.idl.interfaces[name]
        # The parser gave it the members of its mixins
        members = definition.members
        parent = definition.parent
        events = parent == "EventTarget"
        lines = []

        constructors = [m for m in members if m.kind == "constructor"]
        for m in constructors:
            lines.append("constructor(%s);" % self.arguments(m.args))
        if not constructors:
            lines.append("private constructor();")
        if not parent or events:
            # Two classes that have the same members (a sampler, the view of a texture) aren't the same type
            lines.append("private readonly __interface: \"%s\";" % name)

        for m in members:
            if "%s.%s" % (name, m.name) in rules.UNSUPPORTED:
                continue
            if m.kind == "attribute":
                if name == "GPUCanvasContext" and m.name == "canvas":
                    lines.append("readonly canvas: Canvas;")
                    continue
                lines.append("%s%s: %s;" % ("readonly " if m.readonly else "", m.name, self.type(m.type, False)))
            elif m.kind == "operation":
                lines.append("%s(%s): %s;" % (m.name, self.arguments(m.args), self.type(m.type, False)))
            elif m.kind == "setlike":
                lines += ["readonly size: number;", "has(value: string): boolean;",
                          "forEach(callback: (value: string) => void): void;", "keys(): IterableIterator<string>;",
                          "values(): IterableIterator<string>;", "[Symbol.iterator](): IterableIterator<string>;"]

        if events:
            lines += ["addEventListener(type: string, listener: (event: any) => void, options?: any): void;",
                      "removeEventListener(type: string, listener: (event: any) => void, options?: any): void;"]

        extends = " extends %s" % parent if parent in self.known else ""
        return "declare class %s%s {\n%s}\n" % (name, extends, "".join("    %s\n" % line for line in lines))

    def dictionary(self, name):
        definition = self.idl.dictionaries[name]
        lines = []

        for m in definition.members:
            if "%s.%s" % (name, m.name) in rules.UNSUPPORTED_MEMBERS:
                continue
            lines.append("    %s%s: %s;\n" % (m.name, "" if m.required else "?", self.type(m.type, True)))

        extends = " extends %s" % definition.parent if definition.parent in self.known else ""
        return "interface %s%s {\n%s}\n" % (name, extends, "".join(lines))

    def namespace(self, name):
        members = self.idl.namespaces[name].members

        return "declare const %s: {\n%s};\n" % (name, "".join("    readonly %s: number;\n" % m.name for m in members))

    def write(self):
        parts = [HEADER]

        for name, values in self.idl.enums.items():
            values = getattr(values, "members", values)
            texts = ['"%s"' % str(getattr(v, "name", v)).strip('"') for v in values]
            parts.append("type %s =%s;\n" % (name, "".join("\n    | " + text for text in texts)))
        for name, type in self.idl.typedefs.items():
            parts.append("type %s = %s;\n" % (name, OURS.get(name) or self.type(type, True)))
        for name in self.idl.namespaces:
            parts.append(self.namespace(name))
        for name in self.idl.dictionaries:
            if name not in SKIPPED_DICTIONARIES:
                parts.append(self.dictionary(name))
        for name in self.idl.interfaces:
            if name not in SKIPPED:
                parts.append(self.interface(name))

        return "\n".join(parts)


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "build/deps/dawn/third_party/gpuweb/webgpu.idl")

    with open(source, encoding="utf-8") as f:
        text = Writer(webidl.parse(f.read(), source)).write()
    with open(os.path.join(ROOT, "types", "webgpu.d.ts"), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


main()
