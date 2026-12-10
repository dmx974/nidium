// hello-module-lib.mjs: the module that hello-module.mjs imports.

// A named export: a function
export function greet(name) {
    return "Hello, " + name + " (from an ES module)";
}

// The default export: a value
export default "hello-module-lib";
