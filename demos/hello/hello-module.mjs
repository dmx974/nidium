// hello-module.mjs: an ES module that imports another module (run with nidium-server).

// A named import from the module next to this file
import { greet } from "./hello-module-lib.mjs";

// A default import works the same way: here the lib exports one value as default
import defaultName from "./hello-module-lib.mjs";

console.log(greet("nidium"));
console.log("default name: " + defaultName);
