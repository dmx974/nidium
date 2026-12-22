/*
    Work to do before the application ends, whoever ends it: its window that closes, itself, or the home
    screen it goes back to. It's given a moment: what it lets go of is only gone some turns of the loop later.
*/

type Leave = (...args: unknown[]) => unknown;

export function onLeave(work: () => void, moment: number): void {
    let left = false;

    /* Says yes at once, as the original does, and leaves after the work */
    const before = (object: object, name: string): Leave => {
        const methods = object as Record<string, Leave | undefined>, original = methods[name];
        return methods[name] = (...args) => {
            if (left) return true;
            left = true;
            work();
            setTimeout(() => original?.apply(object, args), moment);
            return true;
        };
    };
    const quit = before(window, "quit");
    before(document, "back");
    before(document, "run");
    /* The window stays until then */
    (window as unknown as { _onbeforeclose(): boolean })._onbeforeclose = () => {
        quit();
        return false;
    };
}
