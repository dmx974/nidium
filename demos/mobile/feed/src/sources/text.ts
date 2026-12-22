/*
    Text from the network: markup removed, entities decoded, on one line (or a few), without control
    characters nor what turns the direction of the text around it. It's only ever drawn as text.
*/

import { readTag } from "./markup.ts";

const NAMED: Readonly<Record<string, string>> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013",
    lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", laquo: "\u00ab", raquo: "\u00bb",
    eacute: "\u00e9", egrave: "\u00e8", ecirc: "\u00ea", agrave: "\u00e0", acirc: "\u00e2", ccedil: "\u00e7",
    ocirc: "\u00f4", icirc: "\u00ee", iuml: "\u00ef", ugrave: "\u00f9", ucirc: "\u00fb", oelig: "\u0153",
    auml: "\u00e4", ouml: "\u00f6", uuml: "\u00fc", szlig: "\u00df", ntilde: "\u00f1", aacute: "\u00e1",
    iacute: "\u00ed", oacute: "\u00f3", uacute: "\u00fa", euro: "\u20ac", pound: "\u00a3", copy: "\u00a9",
    reg: "\u00ae", trade: "\u2122", deg: "\u00b0", middot: "\u00b7", bull: "\u2022", times: "\u00d7",
    iexcl: "\u00a1", iquest: "\u00bf", shy: ""
};

const BLOCKS: ReadonlySet<string> = new Set(["p", "br", "div", "li", "h1", "h2", "h3", "h4", "tr", "blockquote", "figcaption"]);
const LONGEST_HTML = 200000;

function entity(name: string): string | undefined {
    if (name[0] != "#") {
        return Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
    }
    const code = name[1] == "x" || name[1] == "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000);
    return valid ? String.fromCodePoint(code) : undefined;
}

export function decodeEntities(s: string): string {
    let at = s.indexOf("&");
    if (at < 0) return s;

    let out = "", from = 0;
    while (at >= 0) {
        const end = s.indexOf(";", at);
        if (end < 0) break;

        const value = end - at > 1 && end - at < 12 ? entity(s.slice(at + 1, end)) : undefined;
        if (value === undefined) {
            at = s.indexOf("&", at + 1);
        } else {
            out += s.slice(from, at) + value;
            from = end + 1;
            at = s.indexOf("&", from);
        }
    }
    return out + s.slice(from);
}

function isSpace(c: number): boolean {
    return c <= 32 || c == 0xa0 || c == 0x2028 || c == 0x2029;
}

/* Controls, the marks that turn the direction of a text, and what has no shape */
function isDropped(c: number): boolean {
    return (c >= 0x7f && c < 0xa0) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)
        || c == 0xfeff || c == 0xfffc || c == 0x200b;
}

/* At most |max| characters, cut between two words. |lines|: line feeds are kept, two in a row at most */
export function tidy(s: string, max: number, lines: boolean = false): string {
    let out = "", space = true, breaks = 2;

    for (let i = 0; i < s.length && out.length < max; i++) {
        const c = s.charCodeAt(i);
        if (c == 10 && lines) {
            if (breaks++ < 2) out = out.trimEnd() + "\n";
            space = true;
        } else if (isSpace(c)) {
            if (!space) out += " ";
            space = true;
        } else if (!isDropped(c)) {
            out += s[i];
            space = false;
            breaks = 0;
        }
    }
    out = out.trimEnd();
    if (out.length < max) return out;

    const cut = out.lastIndexOf(" ");
    return out.slice(0, cut > max * 0.7 ? cut : max - 1).trimEnd() + "\u2026";
}

export interface Extract {
    text: string;
    /* The address of its first picture, as it's written */
    image?: string;
}

/* The text of a piece of HTML */
export function fromHtml(s: string, max: number): Extract {
    const limit = Math.min(s.length, LONGEST_HTML);
    let out = "", at = 0, image: string | undefined;

    while (at < limit) {
        const lt = s.indexOf("<", at);
        if (lt < 0 || lt >= limit) {
            out += s.slice(at, limit);
            break;
        }
        out += s.slice(at, lt);
        if (s.startsWith("<!--", lt)) {
            const end = s.indexOf("-->", lt + 4);
            at = end < 0 ? limit : end + 3;
            continue;
        }
        if (!/[a-z/!]/i.test(s[lt + 1] || "")) {
            /* "3 < 4" */
            out += "<";
            at = lt + 1;
            continue;
        }
        const tag = readTag(s, lt);
        at = tag.end;
        if ((tag.name == "script" || tag.name == "style") && !tag.close) {
            const end = s.toLowerCase().indexOf("</" + tag.name, at);
            at = end < 0 ? limit : end;
        } else if (BLOCKS.has(tag.name)) {
            out += "\n";
        } else if (tag.name == "img" && !image) {
            image = tag.attributes.src;
        }
    }
    return { text: tidy(decodeEntities(out), max, true), image };
}
