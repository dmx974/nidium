# Native modules

A native module is C++ that gives functions and classes to JavaScript, as the modules of nidium (`OS`, `DB`) do. It's
**linked into the application**: built with nidium, for whatever nidium is built for, and imported by its name.

It's the way to ship native code where an application can't load a library: iOS, which only runs the code an
application was signed with (no `ctypes`, no shared library), and Windows, where nidium has no `ctypes` and loads no
module as a library. On macOS and Linux the same source can also be built as a shared library.

A module is linked when nidium is built: it needs nidium built from its sources (see the `README.md` of the
repository). Tried on Windows with a module of C++ (`tests/jsunittest/Modules`). The build files for macOS, Linux and
iOS are upstream's and weren't run on this fork yet; a library of Rust only links on the platforms of Apple.

- [A module](#a-module)
- [Building it into the application](#building-it-into-the-application)
- [Calling it](#calling-it)
- [With Vite and TypeScript](#with-vite-and-typescript)
- [Calling a library in Rust or C](#calling-a-library-in-rust-or-c)
- [On the thread of the audio and in a Thread](#on-the-thread-of-the-audio-and-in-a-thread)
- [Typed arrays](#typed-arrays)
- [As a shared library](#as-a-shared-library)

## A module

`greeter/greeter.cpp`:

```cpp
#include "Binding/NativeModule.h"
#include "Binding/JSUtils.h"

using namespace Nidium::Binding;

/* greet(name) : "Hello, name" */
static bool Greet(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> name = JSUtils::ToString(cx, args[0]);

    if (name.IsEmpty()) {
        return false;
    }

    JSAutoByteString text(cx, name);
    std::string greeting = std::string("Hello, ") + (text.ptr() ? text.ptr() : "");
    v8::Local<v8::String> result = JSUtils::NewString(cx, greeting.c_str());

    if (result.IsEmpty()) {
        return false;
    }

    args.rval().setString(result);

    return true;
}

static JSFunctionSpec functions[] = { JS_FN("greet", JSNativeCall<Greet>, 1, 0), JS_FS_END };

/* Called once in each context that imports the module, with the object it exports */
static bool Register(v8::Isolate *cx, v8::Local<v8::Object> exports)
{
    return JSUtils::DefineFunctions(cx, exports, functions);
}

NIDIUM_JS_MODULE("greeter", Register)
```

`NIDIUM_JS_MODULE(name, register)` names the module: the same name as in `CMakeLists.txt` below (the build stops
when they differ). `register` puts what JavaScript gets on `exports`, once in each context (the main one, a `Thread`,
the thread of the audio): functions, values, and classes, made with `ClassMapper` as the classes of nidium are
(`tests/jsunittest/Modules/hello.cpp` has one). The names of its properties have to be identifiers to be named
exports.

The rules of native code in nidium hold: the engine is V8, a `v8::Local` only lives in the `HandleScope` of the call
(native code keeps a `JSHeap` it traces, or a `JSPersistent`), strings are UTF-8, and a function that fails throws
(`JSUtils::ReportError()`) and returns `false`. A module sees the headers of the core of nidium (`Binding/`, `Core/`,
`IO/`, `Net/`), not the ones of the window.

`greeter/CMakeLists.txt`:

```cmake
nidium_module(greeter SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/greeter.cpp)
```

## Building it into the application

`NIDIUM_MODULES` lists the directories of the modules of the application, by their absolute paths (separated by `;`):

```sh
cmake --preset release -DNIDIUM_MODULES="/path/to/myapp/greeter"
cmake --build --preset release
```

Each one is built for the target of the build with the headers and the options of nidium, and linked whole into the
executable of the frontend, where it registers its name before the application starts. The configure says which:
`Native modules linked into nidium : nidium-module-greeter`.

`nidium_module(<name> SOURCES <files> [LIBRARIES <libraries>])`:

- `<name>` is the name of the module, the one `NIDIUM_JS_MODULE()` gives. Its target is `nidium-module-<name>`.
- `SOURCES`: C++, or Objective-C++ (`.mm`) for the frameworks of Apple.
- `LIBRARIES`: what the module calls, static libraries, frameworks (`"-framework Security"`), and the targets of
  `nidium_cargo_library()`.

It needs CMake 3.27 or later. A name linked twice keeps the first module and says so when the application starts.
Modules are linked into the frontend, not into `nidium-server`.

## Calling it

```js
import greeter, { greet } from "greeter";

greet("you");            // "Hello, you"
greeter.greet("you");    // the same: what Register() filled is the default export

const same = require("greeter");   // and what require() gives, in a script that isn't a module
```

A module of the application is found by its plain name before the packages of `node_modules` with the same name:
give it a name no package of the application has. `nativeModule("greeter")` gives the same object, and its error
says which names are linked when the one asked isn't.

## With Vite and TypeScript

Vite bundles what an application imports: tell the plugin (`tools/vite-plugin-nidium`) which names are modules, so
that they stay imports for nidium:

```js
nidium({ nativeModules: ["greeter"] })
```

For TypeScript, declare what the module gives:

```ts
declare module "greeter" {
    export function greet(name: string): string;
}
declare function nativeModule(name: "greeter"): typeof import("greeter");
```

## Calling a library in Rust or C

The module is the link between JavaScript and the library: it declares its C functions and calls them.

```cpp
extern "C" int decoder_take(float *out, int max);
```

**C, C++, Objective-C**: a static library (`LIBRARIES /path/to/libfoo.a`), or its sources in the `SOURCES` of the
module.

**Rust** (macOS and iOS; not run on this fork yet): `nidium_cargo_library()` builds a crate as a static library of
the target, whatever its `crate-type` says.

```cmake
nidium_cargo_library(decoder-rust
    MANIFEST ../decoder/Cargo.toml   # from this directory
    LIB decoder)                     # the name of the [lib] of the crate

nidium_module(decoder
    SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/decoder.cpp
    LIBRARIES decoder-rust "-framework Security")
```

Cargo runs at each build, and does nothing when nothing changed; with the `Cargo.lock` of the crate as it is
(`--locked`). What else the library needs (the frameworks of its crates) is said by
`cargo rustc --lib --crate-type staticlib -- --print native-static-libs`. On Linux and Windows the standard library
of Rust would be in the executable twice when nidium has its own (the style engine), which their linkers refuse:
`nidium_cargo_library()` stops there for now.

## On the thread of the audio and in a Thread

`import` and `require()` only work in the main context. Elsewhere, the function `nativeModule(name)` gives what a
module exports:

```js
const decoder = nativeModule("decoder");
```

The JavaScript of an audio node that plays what a library gives (a `custom-source`) runs on the thread of the audio,
and asks it for each block from there:

```js
source.assignProcessor(function (frames) {
    this.decoder = this.decoder || nativeModule("decoder");
    const count = this.decoder.take(frames.data[0]);
    // ...
});
```

`Register()` is then called on that thread, in that context: a function that is called from several threads has to
be safe there, as for any native code. In each context `nativeModule()`, `import` and `require()` give the same
object.

## Typed arrays

A typed array is given to C without a copy: `JSUtils::WithTypedArray<T>()` gives its memory and its length (in
elements) to a function, or throws when the value is something else. The function may not call the engine (nothing
may be collected while it has the pointer).

```cpp
extern "C" int decoder_take(float *out, int max);

/* take(out: Float32Array) : how many samples were written in |out| */
static bool Take(v8::Isolate *cx, JSCallArgs &args)
{
    return JSUtils::WithTypedArray<float>(cx, args[0], [&](float *out, size_t length) {
        args.rval().setInt32(decoder_take(out, static_cast<int>(length)));
    });
}
```

`T` is `float` (a `Float32Array`), `double`, `int32_t`, `uint32_t`, `int16_t`, `uint16_t`, `int8_t` or `uint8_t`.
Give the library the length of the array, always, and never more than it: C writes past the end without a word.

## As a shared library

On macOS and Linux, the same source built as a shared library (without `nidium_module()`, so without
`NIDIUM_LINKED_MODULE`) is imported by its path, without rebuilding nidium:

```js
import { greet } from "./libgreeter.dylib";
```

It must be built against the version of nidium and of V8 that runs it, with its headers and definitions, and without
linking what nidium has (on macOS: `-undefined dynamic_lookup`): see [Modules](modules.md#shared-libraries).
