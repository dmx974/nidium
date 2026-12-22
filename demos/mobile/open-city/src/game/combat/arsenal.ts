/*
 * What the player carries: weapons, and the rounds for each of them.
 */
import { ALL_WEAPONS, WEAPONS, Weapon } from "./weapons.ts";

/* As it's saved: the weapon, and all its rounds */
export type Carried = readonly (readonly [Weapon, number])[];

const MOST_ROUNDS = 360;

export class Arsenal {
    current = Weapon.Fists;
    private readonly spare = new Map<Weapon, number>([[Weapon.Fists, 0]]);
    private readonly loaded = new Map<Weapon, number>();

    get list(): Weapon[] { return ALL_WEAPONS.filter((weapon) => this.spare.has(weapon)); }
    /* In the weapon it holds, and in its pockets */
    get rounds(): number { return this.loaded.get(this.current) ?? 0; }
    get pocket(): number { return this.spare.get(this.current) ?? 0; }

    has(weapon: Weapon): boolean { return this.spare.has(weapon); }

    give(weapon: Weapon, rounds: number): void {
        this.spare.set(weapon, Math.min(MOST_ROUNDS, (this.spare.get(weapon) ?? 0) + rounds));
        this.load(weapon);
    }

    select(weapon: Weapon): void {
        if (this.has(weapon)) this.current = weapon;
    }

    next(): void {
        const { list } = this;
        this.current = list[(list.indexOf(this.current) + 1) % list.length];
    }

    /* Takes a round; false when it's empty */
    fire(): boolean {
        const { rounds } = this;
        if (WEAPONS[this.current].clip == 0) return true;
        if (rounds == 0) return false;
        this.loaded.set(this.current, rounds - 1);
        return true;
    }

    /* From the pocket; false when there is nothing there, or no room */
    load(weapon = this.current): boolean {
        const { clip } = WEAPONS[weapon], rounds = this.loaded.get(weapon) ?? 0, spare = this.spare.get(weapon) ?? 0, taken = Math.min(clip - rounds, spare);
        if (taken <= 0) return false;
        this.loaded.set(weapon, rounds + taken);
        this.spare.set(weapon, spare - taken);
        return true;
    }

    save(): Carried {
        return this.list.map((weapon) => [weapon, (this.spare.get(weapon) ?? 0) + (this.loaded.get(weapon) ?? 0)] as const);
    }

    restore(carried: Carried): void {
        this.spare.clear(); this.loaded.clear();
        this.spare.set(Weapon.Fists, 0);
        this.current = Weapon.Fists;
        for (const [weapon, rounds] of carried) if (weapon in WEAPONS) this.give(weapon, rounds);
    }
}
