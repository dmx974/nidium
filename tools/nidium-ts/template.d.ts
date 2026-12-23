/*
 * What templates.js writes the templates and the styles of the components with, for the type checker only.
 */

/** Any value, where the checker has nothing to say */
declare const __nidiumAny: any;

/** What a n-for goes through: [item, index, index], or [value, key, index] for an object */
declare function __nidiumEach(list: number): [number, number, number][];
declare function __nidiumEach<T>(list: Iterable<T> | null | undefined): [T, number, number][];
declare function __nidiumEach<T extends object>(list: T | null | undefined): [T[keyof T], string, number][];

/** The styles that exist: NidiumElementStyle takes any other name too, and a mistake with it */
type __NidiumStyleNames = { [K in keyof NidiumElementStyle as string extends K ? never : K]: NidiumElementStyle[K] };

/** :style="..." */
declare function __nidiumStyle(style: __NidiumStyleNames | readonly (__NidiumStyleNames | null | undefined | false)[] | string | null | undefined | false): void;

/** <nss> */
declare function __nidiumStyles(styles: Record<string, __NidiumStyleNames>): void;

/** :prop="..." of a component */
declare function __nidiumProp<P, K extends keyof P>(value: P[K] | null | undefined): void;
