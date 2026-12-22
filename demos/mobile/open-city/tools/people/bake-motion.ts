/*
 * Makes the file of the clips: node --experimental-transform-types tools/people/bake-motion.ts <captures> assets/motion.bin
 * <captures> has cmu/data and 100style, see ASSETS.md. Without them (-) the steps are the ones gait.ts makes up.
 */
import { writeFileSync } from "node:fs";
import { addCaptured, sits } from "./acted.ts";
import { crouching, standing } from "./captures.ts";
import { LibraryMaker } from "./library.ts";
import { addActs, addStances } from "./repertory.ts";
import { steps } from "./steps.ts";

const [from, to] = process.argv.slice(2), library = new LibraryMaker();
/* In the order of mannerOf() in src/gpu/shaders/people-motion.ts */
if (from == "-") {
    library.manner("man", steps());
    library.manner("woman", steps({ width: 0.055, sway: 1.5, arms: 0.85 }));
    library.manner("crouched", steps({ crouch: 0.26, stoop: 26, arms: 0.4 }, 2.5));
} else {
    library.manner("man", standing(`${from}/cmu/data`, `${from}/100style`));
    /* The same steps: how a body carries itself is in people-motion.ts */
    library.sameManner("woman", "man");
    library.manner("crouched", crouching(`${from}/100style`));
}
addActs(library, ...from == "-" ? [] : sits(`${from}/cmu/data`));
addStances(library);
if (from != "-") addCaptured(library, `${from}/cmu/data`, `${from}/100style`);
const file = library.pack();
writeFileSync(to, new Uint8Array(file));
console.log(`${library.size}, ${(file.byteLength / 1024).toFixed(0)} kB`);
