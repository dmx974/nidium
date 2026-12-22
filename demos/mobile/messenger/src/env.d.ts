/* What the application uses of nidium that types/nidium.d.ts doesn't have (or not with this shape) */

export {};

declare global {
    interface File {
        /* Removes the file */
        rm(): void;
    }
}

declare global {
    interface Paragraph {
        begin(style: TextStyle, options?: { align?: string; maxLines?: number; ellipsis?: string; wrap?: boolean }): this;
        readonly longestLine: number;
        readonly lineCount: number;
    }

    interface CanvasRenderingContext2D {
        /* A rectangle with round corners */
        fillRect(x: number, y: number, w: number, h: number, radius: number): void;
    }
}

declare global {
    interface NidiumMouseEvent {
        /* The system took the finger: it scrolls something */
        cancelled?: boolean;
    }
}

declare module "Router" {
    export interface RouterInstance {
        readonly path: NidiumComputedRef<string>;
        readonly params: NidiumComputedRef<Record<string, string>>;
        readonly name: NidiumComputedRef<string | undefined>;
        readonly canGoBack: NidiumComputedRef<boolean>;
    }
}

declare global {
    interface AudioNode {
        /* The bytes of a file */
        open(source: ArrayBuffer): void;
    }
}

declare global {
    /* What the text fields of the UI kit are made of (src/Embed/framework/ui/input.js): the selection, the keyboard, the
       mouse. A subclass says where its characters are */
    class NidiumTextField extends NidiumUIComponent {
        value: string;
        placeholder: string;
        readonly selectionStart: number;
        readonly selectionEnd: number;
        readonly hasSelection: boolean;
        readonly selectedText: string;
        get multiline(): boolean;
        protected _caret: number;
        protected _anchor: number;
        protected _preferredX: number | null;
        select(start?: number, end?: number): void;
        moveTo(index: number, extend?: boolean, keepX?: boolean): void;
        insert(text: string): void;
        deleteBackward(word?: boolean): void;
        scrollToCaret(): void;
        textChanged(): void;
        hitTest(x: number, y: number): number;
        lineRange(index: number): [number, number];
        verticalMove(lines: number, extend: boolean): void;
        onEnter(e: NidiumKeyEvent): void;
        caretVisible(): boolean;
        protected _edit(value: string, caret: number): void;
        textInputOptions(): Record<string, unknown>;
    }

    interface NidiumUI {
        TextField: typeof NidiumTextField;
    }
}
