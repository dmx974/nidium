/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSNML.h"
#include "Frontend/NML.h"

#include <string>


namespace Nidium {
namespace Binding {

bool JSNML::JSStatic_parse(JSContext *cx, JS::CallArgs &args)
{
    if (!args[0].isString()) {
        JS_ReportErrorUTF8(cx, "parse() first argument must be a string");
        return false;
    }

    /*
        NML.parse(text, [error]) : null if |text| isn't valid NML, and then
        |error| (an object) gets its line and message
    */
    JS::RootedObject errorObj(cx);

    if (args.length() > 1 && args[1].isObject()) {
        errorObj = &args[1].toObject();
    }

    JSAutoByteString str;

    str.encodeUtf8(cx, JS::RootedString(cx, args[0].toString()));

    int errorLine = 0;
    std::string error;
    JS::RootedObject tree(cx, Frontend::NML::BuildLST(cx, str.ptr(), &errorLine,
                                                      errorObj ? &error : nullptr));

    // NML::BuildLST() may throw an exception is case of multiple
    // properties defined with the same name.
    if (JS_IsExceptionPending(cx)) {
        return false;
    }

    if (!tree && errorObj && !error.empty()) {
        JS::RootedValue line(cx, JS::Int32Value(errorLine));
        JS::RootedString msg(cx, JS_NewStringCopyZ(cx, error.c_str()));

        if (!msg || !JS_SetProperty(cx, errorObj, "line", line)) {
            return false;
        }

        JS::RootedValue msgValue(cx, JS::StringValue(msg));

        if (!JS_SetProperty(cx, errorObj, "message", msgValue)) {
            return false;
        }
    }

    args.rval().setObjectOrNull(tree);

    return true;
}

JSFunctionSpec *JSNML::ListStaticMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_STATIC(JSNML, parse, 1),
        JS_FS_END
    };

    return funcs;
}


void JSNML::RegisterObject(JSContext *cx)
{
    JSNML::ExposeClass<0>(cx, "NML");
}


} // namespace Binding
} // namespace Nidium
