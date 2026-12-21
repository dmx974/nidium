/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    A native module, built both ways : linked into the application
    (NIDIUM_MODULES=<this directory>, the CMakeLists.txt here, what Modules_linked.js tests), or a
    shared library that is linked with the executable when it's imported, on macOS and Linux
    (Modules_libHello.js, which nothing builds on this fork). It uses what such a module does : a
    class of ClassMapper, a plain function, the API of V8, a class of nidium, a typed array.
*/

#include "Binding/NativeModule.h"
#include "Binding/JSUtils.h"
#include "Core/Path.h"

#include <string>

using namespace Nidium::Binding;

class JSHello : public ClassMapper<JSHello>
{
public:
    static JSHello *
    Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj)
    {
        v8::Local<v8::String> name = JSUtils::ToString(cx, args[0]);
        if (name.IsEmpty()) {
            return nullptr;
        }

        return new JSHello();
    }

    static JSFunctionSpec *ListMethods()
    {
        static JSFunctionSpec funcs[] = {
            CLASSMAPPER_FN(JSHello, foobar, 1),
            CLASSMAPPER_FN(JSHello, cwd, 0),
            CLASSMAPPER_FN(JSHello, keep, 1),
            CLASSMAPPER_FN(JSHello, call, 0),
            CLASSMAPPER_FN(JSHello, sum, 1),
            JS_FS_END
        };

        return funcs;
    }

    /* What a module keeps of JS : a JSHeap it traces (the inline API of V8 calls V8 for it) */
    void jsTrace(JSTracer *trc) override
    {
        m_Kept.trace(trc);
    }

protected:
    NIDIUM_DECL_JSCALL(foobar);
    NIDIUM_DECL_JSCALL(cwd);
    NIDIUM_DECL_JSCALL(keep);
    NIDIUM_DECL_JSCALL(call);
    NIDIUM_DECL_JSCALL(sum);

private:
    JSHeap<v8::Function> m_Kept;
};

/* keep(fn) : kept until call() */
bool JSHello::JS_keep(v8::Isolate *cx, JSCallArgs &args)
{
    if (!args[0]->IsFunction()) {
        return JSUtils::ReportError(cx, "keep() : a function");
    }

    m_Kept.set(cx, args[0].As<v8::Function>());

    return true;
}

/* call() : what the function given to keep() returns */
bool JSHello::JS_call(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Value> rval = v8::Undefined(cx);

    if (!m_Kept
        || !JSUtils::CallFunctionValue(cx, {}, m_Kept.get(cx), JSCallValues(),
                                       &rval)) {
        return false;
    }

    args.rval().set(rval);

    return true;
}

/* sum(samples: Float32Array) : the sum of its numbers, read where they are (how a module gives an array to C) */
bool JSHello::JS_sum(v8::Isolate *cx, JSCallArgs &args)
{
    double sum = 0;

    if (!JSUtils::WithTypedArray<float>(cx, args[0],
                                        [&](float *data, size_t length) {
                                            for (size_t i = 0; i < length; i++) {
                                                sum += data[i];
                                            }
                                        })) {
        return false;
    }

    args.rval().setDouble(sum);

    return true;
}

bool JSHello::JS_foobar(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t value;

    if (!JSUtils::ToInt32(cx, args[0], &value)) {
        return false;
    }

    return true;
}

bool JSHello::JS_cwd(v8::Isolate *cx, JSCallArgs &args)
{
    const char *cwd = Nidium::Core::Path::GetCwd();

    v8::Local<v8::String> str = JSUtils::NewString(cx, cwd ? cwd : "");
    if (str.IsEmpty()) {
        return false;
    }
    args.rval().setString(str);

    return true;
}

/* greet(name) : "Hello, name". A plain function of the module (the example of the guide of native modules) */
static bool Greet(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> name = JSUtils::ToString(cx, args[0]);

    if (name.IsEmpty()) {
        return false;
    }

    JSAutoByteString text(cx, name);
    std::string greeting
        = std::string("Hello, ") + (text.ptr() ? text.ptr() : "");
    v8::Local<v8::String> result = JSUtils::NewString(cx, greeting.c_str());

    if (result.IsEmpty()) {
        return false;
    }

    args.rval().setString(result);

    return true;
}

static JSFunctionSpec functions[]
    = { JS_FN("greet", JSNativeCall<Greet>, 1, 0), JS_FS_END };

static bool RegisterHello(v8::Isolate *cx, v8::Local<v8::Object> exports)
{
    return JSUtils::DefineFunctions(cx, exports, functions)
           && !JSHello::ExposeClass<1>(cx, "hello", 0,
                                       JSHello::kEmpty_ExposeFlag, exports)
                   .IsEmpty();
}

/* Imported by its path when it's a shared library, by its name ("hello") when it's linked into the application */
NIDIUM_JS_MODULE("hello", RegisterHello)
