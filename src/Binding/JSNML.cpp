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

bool JSNML::JSStatic_parse(v8::Isolate *cx, JSCallArgs &args)
{
    if (!args[0]->IsString()) {
        JSUtils::ReportError(cx, "parse() first argument must be a string");
        return false;
    }

    /*
        NML.parse(text, [error]) : null if |text| isn't valid NML, and then
        |error| (an object) gets its line and message
    */
    v8::Local<v8::Object> errorObj;

    if (args.length() > 1 && args[1]->IsObject()) {
        errorObj = args[1].As<v8::Object>();
    }

    JSAutoByteString str;

    str.encodeUtf8(cx, args[0].As<v8::String>());

    int errorLine = 0;
    std::string error;
    v8::Local<v8::Object> tree = Frontend::NML::BuildLST(cx, str.ptr(), &errorLine,
                                                      !errorObj.IsEmpty() ? &error : nullptr);

    // NML::BuildLST() may throw an exception is case of multiple
    // properties defined with the same name.
    if (JSUtils::IsExceptionPending(cx)) {
        return false;
    }

    if (tree.IsEmpty() && !errorObj.IsEmpty() && !error.empty()) {
        v8::Local<v8::Value> line = v8::Integer::New(cx, errorLine);
        v8::Local<v8::String> msg = JSUtils::NewString(cx, error.c_str());

        if (msg.IsEmpty() || !JSUtils::SetProperty(cx, errorObj, "line", line)) {
            return false;
        }

        v8::Local<v8::Value> msgValue = v8::Local<v8::Value>(msg);

        if (!JSUtils::SetProperty(cx, errorObj, "message", msgValue)) {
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


void JSNML::RegisterObject(v8::Isolate *cx)
{
    JSNML::ExposeClass<0>(cx, "NML");
}


} // namespace Binding
} // namespace Nidium
