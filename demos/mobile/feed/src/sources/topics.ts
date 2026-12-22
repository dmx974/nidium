/* What an item is about: the words of its text, in the languages of the default sources */

import type { Topic } from "./types.ts";

const WORDS: Readonly<Record<Topic, string>> = {
    space: "nasa esa space spatial spatiale moon lune mond lunar mars rocket fus\u00e9e orbit asteroid comet galaxy galaxie telescope webb hubble astronaut astronaute artemis satellite spacecraft planet star stars universe cosmic weltraum jupiter saturn",
    science: "science sciences scientist scientists researchers research study \u00e9tude studie forscher wissenschaft physics biology chemistry fossil species archaeologists dna genome brain neuroscience quantum discovery laboratory",
    tech: "ai tech technology technologie software chip chips robot robots cyber hackers smartphone internet algorithm startup intelligence artificielle ki app apps computer data",
    climate: "climate climat klima warming carbon emissions flood floods inondations storm cyclone hurricane typhoon wildfire wildfires incendies drought heatwave earthquake s\u00e9isme erdbeben volcano environment environnement umwelt biodiversity ocean glacier",
    business: "economy \u00e9conomie wirtschaft market markets stocks inflation bank banks banque trade tariff tariffs business company companies jobs oil gas prices billion euro dollar investors budget deficit",
    health: "health sant\u00e9 gesundheit hospital hospitals doctors vaccine vaccines virus disease cancer patients covid flu medical medicine drug drugs mental outbreak",
    culture: "film films music musique musik cinema cin\u00e9ma book books livre art arts museum mus\u00e9e festival series actor actress singer theatre fashion architecture photography kultur concert album",
    sport: "sport sports football soccer match cup olympic olympics tennis rugby cricket basketball nba fifa uefa league goal player team champion championship medal cycling formula",
    world: "war guerre krieg president pr\u00e9sident minister ministre election elections \u00e9lection vote parliament government gouvernement regierung ukraine russia russie israel gaza iran china chine syria un nato eu ceasefire troops military police court protest protests attack killed diplomatic treaty sanctions refugees border strike strikes"
};

const topicsByWord = new Map<string, Topic[]>();

for (const [topic, words] of Object.entries(WORDS) as Array<[Topic, string]>) {
    for (const word of words.split(" ")) {
        topicsByWord.set(word, [...(topicsByWord.get(word) || []), topic]);
    }
}

const MAX_TOPICS = 3, LONGEST = 700;

/* The three it has the most words of */
export function topicsOf(text: string): Topic[] {
    const counts = new Map<Topic, number>();

    for (const word of text.slice(0, LONGEST).toLowerCase().split(/[^\p{L}\p{N}-]+/u)) {
        for (const topic of topicsByWord.get(word) || []) {
            counts.set(topic, (counts.get(topic) || 0) + 1);
        }
    }
    return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!).slice(0, MAX_TOPICS);
}
