/* The texts that are drawn by hand: a Paragraph each (emojis, any script), shaped once and kept */

import OS from "OS";

const apple = OS.platform == "mac" || OS.platform == "ios";
export const FAMILY = apple ? [".AppleSystemUIFont", "Helvetica Neue"]
    : OS.platform == "windows" ? ["Segoe UI"] : ["Inter", "Ubuntu", "Noto Sans", "DejaVu Sans"];
const MONO = apple ? ["Menlo"] : OS.platform == "windows" ? ["Consolas"] : ["DejaVu Sans Mono", "monospace"];

export interface TextLook {
    size: number;
    weight?: number;
    color: string;
    italic?: boolean;
    underline?: boolean;
    mono?: boolean;
}

const styles = new Map<string, TextStyle>();

const keyOf = ({ size, weight = 400, color, italic, underline, mono }: TextLook): string =>
    `${size} ${weight} ${color}${italic ? " i" : ""}${underline ? " u" : ""}${mono ? " m" : ""}`;

export function styleOf(look: TextLook): TextStyle {
    const key = keyOf(look);
    let style = styles.get(key);
    if (!style) {
        const { size, weight = 400, color, italic, underline, mono } = look;
        style = new TextStyle({
            family: mono ? MONO : FAMILY, size, weight, color,
            ...(italic && { italic: true }), ...(underline && { decoration: 1 })
        });
        styles.set(key, style);
    }
    return style;
}

/* {{{ One line, cut with an ellipsis at |width| */

const LABELS = 1500;
const labels = new Map<string, Paragraph>();

export function label(text: string, look: TextLook, width = 1e5): Paragraph {
    const key = `${keyOf(look)}\n${width | 0}\n${text}`;
    let paragraph = labels.get(key);
    if (paragraph) {
        /* The last one used is the last one to go */
        labels.delete(key);
    } else {
        paragraph = new Paragraph();
        paragraph.begin(styleOf(look), { maxLines: 1, ellipsis: "\u2026" });
        paragraph.text(text.replace(/\s+/g, " "));
        paragraph.layout(Math.max(1, width));
        if (labels.size >= LABELS) {
            labels.delete(labels.keys().next().value!);
        }
    }
    labels.set(key, paragraph);
    return paragraph;
}

export const widthOf = (text: string, look: TextLook): number => label(text, look).longestLine;

export interface LabelPlace {
    width?: number;
    align?: "left" | "center" | "right";
}

/* |y| is the middle of the line. Returns its width */
export function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, look: TextLook, place: LabelPlace = {}): number {
    const paragraph = label(text, look, place.width);
    const width = paragraph.longestLine;
    const left = place.align == "right" ? x - width : place.align == "center" ? x - width / 2 : x;
    ctx.drawParagraph(paragraph, left, y - paragraph.height / 2);
    return width;
}

/* }}} */
/* {{{ The light markup of the messages: **bold**, _italic_, `code`, links, @names */

const TOKENS = /(\*\*[^*\n]+\*\*)|(`[^`\n]+`)|(\b_[^_\n]+_\b)|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])|(@[\p{L}\p{N}_]{2,24})/gu;

type SpanKind = "plain" | "bold" | "code" | "italic" | "link" | "name";
interface Span { kind: SpanKind; text: string }

function spansOf(text: string): Span[] {
    const spans: Span[] = [];
    let at = 0;
    for (const match of text.matchAll(TOKENS)) {
        const [all, bold, code, italic, link] = match;
        if (match.index > at) {
            spans.push({ kind: "plain", text: text.slice(at, match.index) });
        }
        spans.push(bold ? { kind: "bold", text: all.slice(2, -2) }
            : code ? { kind: "code", text: all.slice(1, -1) }
            : italic ? { kind: "italic", text: all.slice(1, -1) }
            : { kind: link ? "link" : "name", text: all });
        at = match.index + all.length;
    }
    if (at < text.length) {
        spans.push({ kind: "plain", text: text.slice(at) });
    }
    return spans;
}

/* What a preview shows of a text: without its marks */
export const plainText = (text: string): string => spansOf(text).map((span) => span.text).join("");

export interface RichText {
    paragraph: Paragraph;
    links: { start: number; end: number; url: string }[];
}

export function richText(text: string, size: number, color: string, accent: string, width: number): RichText {
    const looks: Record<SpanKind, TextLook> = {
        plain: { size, color },
        bold: { size, color, weight: 700 },
        italic: { size, color, italic: true },
        code: { size: size - 1.5, color: accent, weight: 500, mono: true },
        link: { size, color: accent, underline: true },
        name: { size, color: accent }
    };
    const paragraph = new Paragraph();
    const links: RichText["links"] = [];
    let at = 0;
    paragraph.begin(styleOf(looks.plain));
    for (const span of spansOf(text)) {
        paragraph.push(styleOf(looks[span.kind]));
        paragraph.text(span.text);
        paragraph.pop();
        if (span.kind == "link") {
            links.push({ start: at, end: at + span.text.length, url: span.text });
        }
        at += span.text.length;
    }
    paragraph.layout(width);
    return { paragraph, links };
}

/* }}} */

/* One to three emojis alone are shown big, without a bubble */
const EMOJIS = /^(?:\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:\u200d\p{Extended_Pictographic}\ufe0f?)*|\p{Regional_Indicator}{2}){1,3}$/u;
export const isOnlyEmojis = (text: string): boolean => text.length <= 24 && EMOJIS.test(text.trim());
