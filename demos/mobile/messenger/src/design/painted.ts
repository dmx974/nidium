/* An element that is drawn by hand: painted again when something |depends| reads changes. For the setup of a component */

export type Painter = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

export function painted(element: NidiumRef<NidiumElement | null>, paint: Painter, depends: () => unknown = () => null): void {
    watchEffect(() => {
        /* Null until the template of the component is there */
        const el = element.value;
        depends();
        if (el) {
            el.paint = paint;
            el.requestPaint();
        }
    });
}
