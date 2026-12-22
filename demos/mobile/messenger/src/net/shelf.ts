/*
    What the application keeps on the disk, for one account of one server: a DB of nidium, or a Map for what forgets
    (the demo mode, the tests).
*/

export interface KeyValue {
    get(key: string): unknown;
    set(key: string, value: string | ArrayBuffer): void;
    delete(key: string): void;
}

export class Shelf {
    constructor(private readonly store: KeyValue, private readonly prefix: string) {}

    /* null when there is nothing, or nothing that can be read */
    readJson<T>(name: string): T | null {
        const text = this.read(name);
        try {
            return typeof text == "string" ? JSON.parse(text) as T : null;
        } catch (e) {
            return null;
        }
    }

    readBytes(name: string): ArrayBuffer | null {
        const bytes = this.read(name);
        return bytes instanceof ArrayBuffer ? bytes : null;
    }

    write(name: string, value: object): void {
        try {
            this.store.set(this.prefix + name, value instanceof ArrayBuffer ? value : JSON.stringify(value));
        } catch (e) {
            console.error(`[tern] can't save ${name}: ${e}`);
        }
    }

    remove(name: string): void {
        try {
            this.store.delete(this.prefix + name);
        } catch (e) {
            /* It wasn't there */
        }
    }

    private read(name: string): unknown {
        try {
            return this.store.get(this.prefix + name);
        } catch (e) {
            return null;
        }
    }
}
