/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/TypeScript.h"

#include <string.h>

#include "Binding/JSUtils.h"
#include "nidium_ts.h"

namespace Nidium {
namespace Binding {

static bool EndsWithCI(const char *str, size_t len, const char *suffix)
{
    size_t slen = strlen(suffix);
    if (len < slen) {
        return false;
    }
    return strncasecmp(str + (len - slen), suffix, slen) == 0;
}

bool IsTypeScriptPath(const char *path)
{
    if (!path || !*path) {
        return false;
    }
    /* Strip query string or fragment if present */
    size_t len = strlen(path);
    for (size_t i = 0; i < len; i++) {
        if (path[i] == '?' || path[i] == '#') {
            len = i;
            break;
        }
    }
    if (EndsWithCI(path, len, ".d.ts") || EndsWithCI(path, len, ".d.mts")
        || EndsWithCI(path, len, ".d.cts")) {
        return false;
    }
    return EndsWithCI(path, len, ".ts") || EndsWithCI(path, len, ".mts")
           || EndsWithCI(path, len, ".cts") || EndsWithCI(path, len, ".tsx")
           || EndsWithCI(path, len, ".nts");
}

bool TranspileTypeScript(JSContext *cx,
                         const char *data,
                         size_t len,
                         const char *filename,
                         std::string *out)
{
    const char *fname  = (filename && *filename) ? filename : "inline.ts";
    NidiumTsResult res = nidium_ts_transpile(data ? data : "", len, fname);

    if (!res.ok) {
        if (cx) {
            JS_ReportErrorUTF8(
                cx, "TypeScript error in %s: %s", fname,
                (res.error && res.error_len) ? res.error : "transpile failed");
        }
        nidium_ts_free(res);
        return false;
    }

    if (out) {
        out->assign(res.code ? res.code : "", res.code_len);
    }
    nidium_ts_free(res);
    return true;
}

static bool JS_NidiumStripTypes(JSContext *cx, unsigned argc, JS::Value *vp)
{
    JS::CallArgs args = JS::CallArgsFromVp(argc, vp);

    if (args.length() < 1) {
        JS_ReportErrorUTF8(cx, "Nidium.stripTypes(code, filename?) requires code");
        return false;
    }

    JS::RootedString codeStr(cx, JS::ToString(cx, args[0]));
    if (!codeStr) {
        return false;
    }
    JSAutoByteString codeBytes;
    if (!codeBytes.encodeUtf8(cx, codeStr)) {
        return false;
    }

    std::string filename = "inline.ts";
    if (args.length() >= 2 && !args[1].isUndefined() && !args[1].isNull()) {
        JS::RootedString nameStr(cx, JS::ToString(cx, args[1]));
        if (!nameStr) {
            return false;
        }
        JSAutoByteString nameBytes;
        if (!nameBytes.encodeUtf8(cx, nameStr)) {
            return false;
        }
        if (nameBytes.ptr() && *nameBytes.ptr()) {
            filename = nameBytes.ptr();
        }
    }

    std::string js;
    if (!TranspileTypeScript(cx, codeBytes.ptr(), codeBytes.length(),
                             filename.c_str(), &js)) {
        return false;
    }

    JSString *outStr
        = JSUtils::NewStringWithEncoding(cx, js.data(), js.size(), "utf8");
    if (!outStr) {
        return false;
    }

    args.rval().setString(outStr);
    return true;
}

bool RegisterTypeScriptGlobal(JSContext *cx, JS::HandleObject global)
{
    JS::RootedValue existing(cx);
    if (!JS_GetProperty(cx, global, "Nidium", &existing)) {
        return false;
    }

    JS::RootedObject nidiumObj(cx);
    if (existing.isObject()) {
        nidiumObj = &existing.toObject();
    } else {
        nidiumObj = JS_NewPlainObject(cx);
        if (!nidiumObj
            || !JS_DefineProperty(cx, global, "Nidium", nidiumObj,
                                  JSPROP_ENUMERATE)) {
            return false;
        }
    }

    return JS_DefineFunction(cx, nidiumObj, "stripTypes", JS_NidiumStripTypes,
                             1, JSPROP_ENUMERATE)
           != nullptr;
}

} // namespace Binding
} // namespace Nidium
