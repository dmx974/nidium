/*
 * The radio of the island. Its stations are written for this demo: src/audio/score.ts has their notes.
 */
export interface Station { readonly frequency: string; readonly name: string; readonly song: string; readonly band: string; /* The mission that puts it on air */ readonly after?: string }

export const STATIONS: readonly Station[] = [
    { frequency: "--.-", name: "Off", song: "", band: "" },
    { frequency: "98.4", name: "Marea FM", song: "Slow Tide", band: "The Coral Set" },
    { frequency: "104.2", name: "Night Harbor", song: "Causeway at Two", band: "Lagoon Drive" },
    { frequency: "88.8", name: "Undertow", song: "Forty Doors", band: "Lio, and whoever is listening", after: "dead-air" }
];

/* The ones that are on air, for who has told so much of the story */
export const onAir = (told: readonly string[]): readonly Station[] => STATIONS.filter(({ after }) => !after || told.includes(after));
