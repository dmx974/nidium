/*
    XML as feeds write it, right or wrong: a tokenizer that accepts anything and has limits. No regular
    expression over a page, no entity declared by a document.
*/

import { decodeEntities } from "./text.ts";

const MAX_NODES = 40000, MAX_DEPTH = 64, LONGEST_TEXT = 300000;
/* Elements read between two places where the work can stop */
const STEP = 60;

export interface Tag {
    name: string;
    /* </name> */
    close: boolean;
    /* <name/> */
    empty: boolean;
    attributes: Record<string, string>;
    /* The offset after its ">" */
    end: number;
}

export interface MarkupNode {
    name: string;
    attributes: Record<string, string>;
    children: MarkupNode[];
    text: string;
}

const GT = 62, SLASH = 47, EQUAL = 61;

function endsName(c: number): boolean {
    return c <= 32 || c == GT || c == SLASH;
}

/* The tag whose "<" is at |lt| */
export function readTag(s: string, lt: number): Tag {
    let i = lt + 1;
    const close = s[i] == "/";
    if (close) i++;

    let from = i;
    while (i < s.length && !endsName(s.charCodeAt(i))) i++;
    const tag: Tag = { name: s.slice(from, i).toLowerCase(), close, empty: false, attributes: {}, end: s.length };

    while (i < s.length) {
        const c = s.charCodeAt(i);
        if (c == GT) {
            tag.end = i + 1;
            return tag;
        }
        if (c == SLASH || c <= 32) {
            if (c == SLASH) tag.empty = true;
            i++;
            continue;
        }
        tag.empty = false;
        from = i;
        while (i < s.length && !endsName(s.charCodeAt(i)) && s.charCodeAt(i) != EQUAL) i++;
        const key = s.slice(from, i).toLowerCase();
        while (i < s.length && s.charCodeAt(i) <= 32) i++;
        if (s.charCodeAt(i) != EQUAL) {
            tag.attributes[key] = "";
            continue;
        }
        i++;
        while (i < s.length && s.charCodeAt(i) <= 32) i++;
        const quoted = s[i] == '"' || s[i] == "'";
        let end = quoted ? s.indexOf(s[i], i + 1) : i;
        if (end < 0) return tag;
        if (!quoted) while (end < s.length && s.charCodeAt(end) > 32 && s.charCodeAt(end) != GT) end++;
        tag.attributes[key] = decodeEntities(s.slice(quoted ? i + 1 : i, end));
        i = quoted ? end + 1 : end;
    }
    return tag;
}

function after(s: string, what: string, from: number): number {
    const at = s.indexOf(what, from);
    return at < 0 ? s.length : at + what.length;
}

/* The tree of a document. A tag that closes nothing is ignored, one that isn't closed ends with its parent */
export function* parseXml(s: string): Generator<void, MarkupNode> {
    const root: MarkupNode = { name: "#root", attributes: {}, children: [], text: "" };
    const stack: MarkupNode[] = [root];
    let at = 0, count = 0;

    const add = (text: string): void => {
        const top = stack[stack.length - 1];
        if (top.text.length < LONGEST_TEXT) top.text += text;
    };

    while (at < s.length) {
        const lt = s.indexOf("<", at);
        if (lt < 0) break;
        if (lt > at) add(decodeEntities(s.slice(at, lt)));

        if (s.startsWith("<![CDATA[", lt)) {
            at = after(s, "]]>", lt + 9);
            add(s.slice(lt + 9, at - 3));
        } else if (s.startsWith("<!--", lt)) {
            at = after(s, "-->", lt + 4);
        } else if (s[lt + 1] == "?" || s[lt + 1] == "!") {
            at = after(s, ">", lt);
        } else {
            const tag = readTag(s, lt);
            at = tag.end;
            if (tag.close) {
                const open = stack.findLastIndex((node) => node.name == tag.name);
                if (open > 0) stack.length = open;
                continue;
            }
            if (++count > MAX_NODES) throw new Error("too many elements");
            if (count % STEP == 0) yield;
            const node: MarkupNode = { name: tag.name, attributes: tag.attributes, children: [], text: "" };
            stack[stack.length - 1].children.push(node);
            if (!tag.empty && stack.length < MAX_DEPTH) stack.push(node);
        }
    }
    return root;
}

export function child(node: MarkupNode | undefined, name: string): MarkupNode | undefined {
    return node?.children.find((c) => c.name == name);
}

/* The descendants that have a name, but the ones inside of another */
export function all(node: MarkupNode, name: string, out: MarkupNode[] = []): MarkupNode[] {
    for (const c of node.children) {
        if (c.name == name) out.push(c);
        else all(c, name, out);
    }
    return out;
}

/* The text of the first of these children that has some */
export function textOf(node: MarkupNode | undefined, ...names: string[]): string {
    for (const name of names) {
        const text = child(node, name)?.text.trim();
        if (text) return text;
    }
    return "";
}
