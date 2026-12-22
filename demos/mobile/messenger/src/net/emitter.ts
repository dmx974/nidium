/* Who wants to know, by event: the map of the arguments of each event is the type of the emitter */

type Listener<A extends unknown[]> = (...args: A) => void;

export class Emitter<Events extends { [name in keyof Events]: unknown[] }> {
    private readonly listeners = new Map<keyof Events, Set<Listener<never>>>();

    /* Returns what stops listening */
    on<Name extends keyof Events>(name: Name, listener: Listener<Events[Name]>): () => void {
        const all = this.listeners.get(name) || new Set();
        this.listeners.set(name, all.add(listener));
        return () => void all.delete(listener);
    }

    emit<Name extends keyof Events>(name: Name, ...args: Events[Name]): void {
        for (const listener of [...(this.listeners.get(name) || [])]) {
            try {
                (listener as Listener<Events[Name]>)(...args);
            } catch (e) {
                /* One that fails doesn't keep the others from being told */
                console.error(`[tern] ${String(name)}: ${(e as Error).stack}`);
            }
        }
    }
}
