/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_typescript_h__
#define binding_typescript_h__

#include <stddef.h>
#include <string>

#include "Binding/JSApi.h"

namespace Nidium {
namespace Binding {

/*
    Native TypeScript transpilation backed by oxc (third-party/nidium-ts).
    Single-pass Rust AST strip/lower (types, interfaces, enums, namespaces,
    parameter properties, import/export type) at native speed.
*/
bool IsTypeScriptPath(const char *path);

/*
    Transpiles TypeScript |data| (length |len|) for |filename| into |out|.
    Reports a JS syntax error on |cx| and returns false on failure.
*/
bool TranspileTypeScript(v8::Isolate *cx,
                         const char *data,
                         size_t len,
                         const char *filename,
                         std::string *out);

/* Defines global Nidium.stripTypes(code, filename?) */
bool RegisterTypeScriptGlobal(v8::Isolate *cx, v8::Local<v8::Object> global);

} // namespace Binding
} // namespace Nidium

#endif
