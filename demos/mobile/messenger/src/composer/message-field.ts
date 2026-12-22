/*
    <ui-message-field>: the text field of the composer. It has the editing of the fields of the UI kit, and what a messenger
    needs of its own: it grows with its text up to six lines, shows emojis (its text is a Paragraph), takes what an input
    method composes, copies and pastes, and Enter sends.

    Events: input { value }, submit, grown { lines }
*/

import OS from "OS";
import { styleOf, type TextLook } from "../design/text.ts";

const SIZE = 16.5;
const PAD_X = 14;
const PAD_Y = 11;
const MOST_LINES = 6;
const isApple = OS.platform == "mac" || OS.platform == "ios";
const isPhone = OS.platform == "ios";

interface Composition { start: number; end: number }

class MessageField extends UI.TextField {
    declare tint: string;
    private paragraph: Paragraph | null = null;
    private laidOut = 0;
    private composition: Composition | null = null;
    private scrollPlace = 0;
    private lines = 1;

    static get props() {
        return { tint: { type: String, default: "" } };
    }

    get multiline(): boolean { return true; }

    measure(): void {}

    /* {{{ Where the characters are */

    private get look(): TextLook {
        return { size: SIZE, color: UI.theme.foreground as string };
    }

    private get lineHeight(): number {
        return styleHeight(this.look);
    }

    private layout(): Paragraph {
        const width = Math.max(40, (this.getDimensions().width || 200) - 2 * PAD_X);
        const { composition } = this;
        if (!this.paragraph) {
            const paragraph = this.paragraph = new Paragraph(), { start, end } = composition || { start: 0, end: 0 };
            paragraph.begin(styleOf(this.look));
            paragraph.text(this.value.slice(0, start));
            paragraph.push(styleOf({ ...this.look, underline: true }));
            paragraph.text(this.value.slice(start, end));
            paragraph.pop();
            paragraph.text(this.value.slice(end));
            this.laidOut = 0;
        }
        if (this.laidOut != width) {
            this.paragraph.layout(width);
            this.laidOut = width;
        }
        return this.paragraph;
    }

    private get textHeight(): number {
        return Math.max(this.lineHeight, this.layout().height);
    }

    hitTest(x: number, y: number): number {
        const paragraph = this.layout(), inside = Math.max(0, Math.min(paragraph.height - 1, y - PAD_Y + this.scrollPlace));
        return paragraph.offsetAt(x - PAD_X, inside) as number;
    }

    lineRange(index: number): [number, number] {
        const lines = this.layout().lines() as number[];
        for (let i = 0; i < lines.length; i += 7) {
            const [start, end] = [lines[i], lines[i + 1]], isLast = i + 7 >= lines.length;
            if (index < end || isLast) {
                return [start, isLast || this.value[end - 1] != "\n" ? end : end - 1];
            }
        }
        return [0, this.value.length];
    }

    verticalMove(lines: number, extend: boolean): void {
        const paragraph = this.layout(), [x, top, height] = caretOf(paragraph, this._caret);
        const goal = this._preferredX ??= x, y = top + height * (lines < 0 ? -0.5 : 1.5);
        const index = y < 0 ? 0 : y > paragraph.height ? this.value.length : paragraph.offsetAt(goal, y) as number;
        this.moveTo(index, extend, true);
    }

    scrollToCaret(): void {
        const [, top, height] = caretOf(this.layout(), this._caret), room = this.lines * this.lineHeight;
        this.scrollPlace = Math.max(0, Math.min(Math.max(top + height - room, Math.min(this.scrollPlace, top)), this.textHeight - room));
        this.tell();
    }

    /* }}} */
    /* {{{ Editing */

    textChanged(): void {
        this._caret = Math.min(this._caret, this.value.length);
        this._anchor = Math.min(this._anchor, this.value.length);
        this.refresh();
    }

    private refresh(): void {
        if (!this.lines) {
            /* Its constructor isn't done */
            return;
        }
        this.paragraph = null;
        const lines = Math.max(1, Math.min(MOST_LINES, Math.round(this.textHeight / this.lineHeight)));
        if (lines != this.lines) {
            this.lines = lines;
            this.emit("grown", { height: Math.ceil(lines * this.lineHeight) + 2 * PAD_Y });
        }
        this.scrollToCaret();
        this.requestPaint();
    }

    /* An emoji made of several code points goes at once */
    deleteBackward(word?: boolean): void {
        if (!word && !this.hasSelection && this._caret > 0) {
            this._anchor = (this.layout().cluster(this._caret - 1) as unknown as number[])[0];
            this.insert("");
        } else {
            super.deleteBackward(word);
        }
    }

    /* The text of an input method, until it's typed: an empty one ends it */
    compose(text: string): void {
        const { start, end } = this.composition || { start: this.selectionStart, end: this.selectionEnd };
        if (text || this.composition) {
            this.composition = text ? { start, end: start + text.length } : null;
            this._edit(this.value.slice(0, start) + text + this.value.slice(end), start + text.length);
            this.refresh();
        }
    }

    onKeyDown(e: NidiumKeyEvent): void {
        const isCommand = isApple ? e.metaKey : e.ctrlKey;
        if (this.composition) {
            return;
        }
        if (isCommand && e.keyCode == 86) {
            this.insert(String(document.getPasteBuffer() || "").replace(/\r\n?/g, "\n"));
        } else if (isCommand && (e.keyCode == 67 || e.keyCode == 88) && this.hasSelection) {
            document.setPasteBuffer(this.selectedText);
            if (e.keyCode == 88) {
                this.insert("");
            }
        } else {
            super.onKeyDown(e);
        }
    }

    /* A phone has a button to send, and its key makes a line */
    onEnter(e: NidiumKeyEvent): void {
        if (isPhone || e.shiftKey || e.altKey) {
            this.insert("\n");
        } else {
            this.emit("submit", { value: this.value });
        }
    }

    onFocus(): void {
        super.onFocus();
        window._ontextedit = (e: { val: string }) => this.compose(e.val);
        window._ontextselect = (e: { start: number; end: number }) => this.select(e.start, e.end);
        this.tell();
    }

    onBlur(): void {
        this.composition = null;
        super.onBlur();
        window._ontextedit = window._ontextselect = undefined;
    }

    /* A system that edits a copy of the text is told of it */
    private tell(): void {
        if (this.focused) {
            window.setTextInputState?.(this.value, this.selectionStart, this.selectionEnd);
        }
    }

    /* }}} */

    paint(ctx: CanvasRenderingContext2D, width: number, height: number): void {
        const { theme } = UI, paragraph = this.layout(), x = PAD_X, y = PAD_Y - this.scrollPlace;
        const [caretX, caretTop, caretHeight] = caretOf(paragraph, this._caret);
        const isDrawnBySystem = this.focused && window.setTextInputLayout?.(this, paragraph, x, y, theme.primary as string) === true;

        ctx.fillStyle = this.tint || theme.muted as string;
        ctx.fillRect(0, 0, width, height, Math.min(22, height / 2));
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 4, width, height - 8);
        ctx.clip();
        if (!this.value) {
            const hint = new Paragraph();
            hint.begin(styleOf({ size: SIZE, color: theme.mutedForeground as string }), { maxLines: 1, ellipsis: "\u2026" });
            hint.text(this.placeholder);
            hint.layout(width - 2 * PAD_X);
            ctx.drawParagraph(hint, x, y);
        }
        if (this.hasSelection && !isDrawnBySystem) {
            const boxes = paragraph.rects(this.selectionStart, this.selectionEnd) as unknown as number[];
            ctx.fillStyle = UI.alpha(theme.primary as string, 0.28);
            for (let i = 0; i < boxes.length; i += 4) {
                ctx.fillRect(x + boxes[i], y + boxes[i + 1], boxes[i + 2], boxes[i + 3]);
            }
        }
        ctx.drawParagraph(paragraph, x, y);
        if (!isDrawnBySystem && this.caretVisible()) {
            ctx.fillStyle = theme.primary as string;
            ctx.fillRect(x + caretX - 0.5, y + caretTop + 1, 2, caretHeight - 2);
        }
        ctx.restore();
        if (this.focused) {
            const { left, top } = UI.windowRect(this) as { left: number; top: number };
            window.setTextInputArea?.(left + x + caretX, top + y + caretTop, 1, caretHeight);
        }
    }
}

/* Its left, its top, its height */
const caretOf = (paragraph: Paragraph, index: number): number[] => paragraph.caret(index) as unknown as number[];

let height = 0;
function styleHeight(look: TextLook): number {
    if (!height) {
        const paragraph = new Paragraph();
        paragraph.begin(styleOf(look));
        paragraph.text("Ag");
        paragraph.layout(1000);
        height = paragraph.height;
    }
    return height;
}

UI.define("message-field", MessageField);
