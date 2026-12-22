/* A row a finger scrolls sideways: ui-scroll-area only scrolls down, so the element does it natively. */
export function scrollSideways(row: NidiumElement | null): void {
    if (!row) return;
    row.scrollableX = true;
    row.overflow = false;
}
