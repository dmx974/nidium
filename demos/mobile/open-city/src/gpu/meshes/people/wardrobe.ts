/*
 * Who somebody is, made once from its record: a head, a body whose collar suits it, a skin, the color of its hair, of
 * its clothes and what is printed on them, its height, its weight and the shape of its face. The ones of the story have
 * theirs in the file of the bodies; for the others everything comes from their number, always the same for one.
 */
import { Outfit, P } from "../../person-record.ts";
import type { BodyHead, Color, Dye, Look, Named } from "./body-file.ts";
import { BOTTOMS, CLOTHES, CURLED, FLOWERED, HAIRS, HEMMED, PRINTED, Print, SKINS, SUITS, SUIT_CLOTHS, TOPS } from "./closet.ts";

/*
 * What the shaders read of somebody (the struct Dress of people-dress.ts), four numbers each: between the eyes, and
 * half of what is between them; the mouth, 1 with a hat; the belt, the print, its seed, 1 for a man; the two dyes; the
 * color of the print, how light the skin of the head is (negative when the hem of the top isn't level: closet.ts); the
 * tones of the skin of the head (1 with glasses) and of the body, and how light that one is; the one of the hair; the
 * face (jaw, chin, nose, width of the nose) and the body (how wide, belly, cheeks)
 */
export const DRESS_FLOATS = 44;
const At = { eyes: 0, mouth: 4, belt: 8, top: 12, bottom: 16, print: 20, headTone: 24, bodyTone: 28, hair: 32, face: 36, shape: 40 };
/* How many times lighter a picture can be made before its grain shows */
const LIGHTER = 7;
const PLAIN: Color = [1, 1, 1], NOTHING: Dye = [0, 0, 0, 0];

export class Wardrobe {
    /* The number of the look each one has the head of, and the body of */
    readonly heads: Uint8Array;
    readonly bodies: Uint8Array;
    readonly dresses: Float32Array<ArrayBuffer>;
    private readonly names = new Map<string, Named>();
    private readonly looks: ReadonlyMap<string, number>;
    private seed = 0;

    constructor(private readonly file: BodyHead, people: number) {
        this.heads = new Uint8Array(people); this.bodies = new Uint8Array(people); this.dresses = new Float32Array(people * DRESS_FLOATS);
        for (const named of file.named) this.names.set(named.name, named);
        this.looks = new Map(file.looks.map((look, i) => [look.name, i]));
    }

    /* Dresses the person whose record is at |at|. Gives how tall it is, next to who its skeleton was made for */
    dress(people: Float32Array, at: number, person: number): number {
        const outfit = people[at + P.Outfit] as Outfit, woman = people[at + P.Body] > 0.5, kind = Outfit[outfit], o = person * DRESS_FLOATS;
        const named = this.names.get(`${kind}:${people[at + P.Costume]}`), uniform = named ? undefined : this.names.get(`${kind}:${woman ? "woman" : "man"}`);
        this.seed = Math.abs(people[at + P.Seed]) + 1;
        this.dresses.fill(0, o, o + DRESS_FLOATS);
        if (named) { this.known(named, o, person); return 1; }
        if (uniform) this.known({ ...uniform, skin: this.skinFor(this.file.looks[uniform.head]) }, o, person); else this.somebody(outfit, woman, o, person);
        return this.shape(o, woman, !!uniform);
    }

    /* 0 to 1, always the same for this person and this question */
    private roll(question: number): number {
        const v = Math.sin(this.seed * 12.9898 + question * 78.233) * 43758.5453;
        return v - Math.floor(v);
    }
    private pick<T>(list: readonly T[], question: number): T { return list[Math.min(list.length - 1, Math.floor(this.roll(question) * list.length))]; }

    private known({ head, body, skin, hair, top, bottom }: Named, o: number, person: number): void {
        const { looks } = this.file;
        this.heads[person] = head; this.bodies[person] = body;
        this.common(o, looks[head], looks[body], skin, hair || PLAIN, top || NOTHING, bottom || NOTHING);
    }

    private somebody(outfit: Outfit, woman: boolean, o: number, person: number): void {
        const { looks } = this.file, { dresses } = this, name = this.pick((CLOTHES[outfit] || CLOTHES[Outfit.Casual]!)[+!woman], 1), b = this.looks.get(name)!, body = looks[b];
        const bare = body.heads.filter((i) => !looks[i].hat), h = this.pick(bare.length && this.roll(2) > 0.2 ? bare : body.heads, 3), head = looks[h], beach = outfit == Outfit.Beach;
        this.heads[person] = h; this.bodies[person] = b;
        const skin = this.skinFor(head), suit = SUITS.includes(name), cloth = this.pick(suit ? SUIT_CLOTHS : TOPS, 7), below = suit ? cloth : this.pick(BOTTOMS, 9), shade = 0.8 + 0.4 * this.roll(10);
        const dyed = (color: Color): Dye => [color[0] * shade, color[1] * shade, color[2] * shade, 0.9];
        this.common(o, head, body, skin, this.hairFor(head, skin[0] < 0.30), dyed(cloth), !suit && this.roll(8) < 0.42 ? NOTHING : dyed(below));
        if (PRINTED.includes(name) && this.roll(11) < (beach ? 0.65 : 0.3)) {
            dresses[o + At.belt + 1] = FLOWERED.includes(name) && this.roll(12) < (beach ? 0.75 : 0.3) ? Print.Flowers : this.roll(13) < 0.6 ? Print.Stripes : Print.Checks;
            dresses[o + At.belt + 2] = this.roll(14);
            /* A light print on a dark cloth, a dark one on a light one */
            dresses.set(blend(this.pick(TOPS, 15), cloth[1] > 0.2 ? [0.02, 0.05, 0.09] : [0.70, 0.66, 0.58], 0.65), o + At.print);
        }
        dresses[o + At.headTone + 3] = +(!head.hat && this.roll(16) < (beach ? 0.5 : outfit == Outfit.Night ? 0.05 : 0.22));
    }

    /* A skin the pictures of the head can have, between two of the list */
    private skinFor(head: Look): Color {
        const reach = SKINS.filter((skin) => skin[0] < head.skin[0] * 2.4 && skin[0] > head.skin[0] * (isFair(head) ? 0.55 : 0.17)), t = this.roll(4) ** 1.2 * (reach.length - 1), i = Math.max(0, Math.min(reach.length - 2, Math.floor(t)));
        return blend(reach[i], reach[i + 1] || reach[i], t - i);
    }
    private hairFor(head: Look, dark: boolean): Color {
        const { hair } = head;
        if (isFair(head)) { const more = 0.8 + 0.45 * this.roll(6); return [more, more * (0.93 + 0.1 * this.roll(5)), more * (0.85 + 0.2 * this.roll(5))]; }
        const wanted = HAIRS[this.roll(5) > 0.9 ? HAIRS.length - 1 : Math.floor(this.roll(6) * (dark ? 3 : HAIRS.length - 1))], x = wanted[0] / hair[0], y = wanted[1] / hair[1], z = wanted[2] / hair[2], less = Math.min(1, LIGHTER / Math.max(x, y, z));
        return [x * less, y * less, z * less];
    }

    private common(o: number, head: Look, body: Look, skin: Color | undefined, hair: Color, top: Dye, bottom: Dye): void {
        const { dresses } = this, face = this.file.faces[+head.woman], tone = (from: Color): Color => skin ? [skin[0] / from[0], skin[1] / from[1], skin[2] / from[2]] : PLAIN;
        dresses.set(face.eyes, o + At.eyes); dresses.set(face.mouth, o + At.mouth); dresses[o + At.mouth + 3] = +head.hat;
        dresses[o + At.belt] = face.belt; dresses[o + At.belt + 3] = +!head.woman;
        dresses.set(top, o + At.top); dresses.set(bottom, o + At.bottom);
        dresses.set(tone(head.skin), o + At.headTone); dresses.set(tone(body.skin), o + At.bodyTone); dresses.set(hair, o + At.hair);
        dresses[o + At.hair + 3] = +CURLED.includes(head.name);
        /* How light the skins of the two pictures are where no shadow is painted: a neck and a chest meet in that */
        dresses[o + At.print + 3] = lightness(head.skin) * UNSHADED * (HEMMED.includes(body.name) ? -1 : 1); dresses[o + At.bodyTone + 3] = lightness(body.skin) * UNSHADED;
    }

    /* Nobody has the face of somebody else, nor its waist; most are close to the middle. Gives the height */
    private shape(o: number, woman: boolean, fit: boolean): number {
        const { dresses } = this, around = (question: number): number => this.roll(question) + this.roll(question + 0.5) - 1;
        for (let k = 0; k < 4; k++) dresses[o + At.face + k] = around(20 + k);
        const heavy = fit ? 0 : this.roll(24) ** 2.2 * 1.6 - 0.4;
        dresses[o + At.shape] = heavy; dresses[o + At.shape + 1] = Math.max(0, heavy) * this.roll(25) * (woman ? 0.6 : 1.2); dresses[o + At.shape + 2] = around(26) * 0.7 + heavy * 0.6;
        return 1 + around(27) * (woman ? 0.05 : 0.055);
    }
}

const UNSHADED = 0.72;
const lightness = ([r, g, b]: Color): number => r * 0.2126 + g * 0.7152 + b * 0.0722;
/* In its picture fair hair is as light as skin, which can't be told from it: it stays fair */
const isFair = ({ hair }: Look): boolean => hair[0] > 0.15;
const blend = (a: Color, b: Color, t: number): Color => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
