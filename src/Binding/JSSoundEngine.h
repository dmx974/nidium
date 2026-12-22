/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jssoundengine_h__
#define binding_jssoundengine_h__

#include <memory>
#include <vector>

#include "AV/SoundEngine.h"
#include "Binding/ClassMapper.h"

namespace Nidium {
namespace Binding {

/* What the commands and the reports of the sound engine are in JS : the ones of src/Embed/lib/SoundCore.js */
namespace SoundJS {

/*
    Adds what |value| asks to |commands| : a command, or a list of them. What isn't a command, a name that
    doesn't exist and a number that isn't finite are as if they weren't given. False when JS threw (a getter).
*/
bool ReadCommands(v8::Isolate *cx, v8::Local<v8::Value> value, std::vector<AV::SoundEngine::Command> *commands);
/* { voices, modal, spatial, seed } */
bool ReadOptions(v8::Isolate *cx, v8::Local<v8::Value> value, AV::SoundEngine::Options *options);
v8::Local<v8::Object> Names(v8::Isolate *cx);
v8::Local<v8::Object> Report(v8::Isolate *cx, const AV::SoundEngine::Meter &meter);

} // namespace SoundJS

// {{{ JSSoundEngine
/*
    An engine a script runs itself, without audio output : new SoundEngine(sampleRate, options), then cmd() and
    process() as with SoundCore.js. The one that is heard is a node (JSAudioNodeSoundEngine).
*/
class JSSoundEngine : public ClassMapper<JSSoundEngine>
{
public:
    JSSoundEngine(double sampleRate, const AV::SoundEngine::Options &options) : m_Engine(sampleRate, options)
    {
    }

    static void RegisterObject(v8::Isolate *cx)
    {
        JSSoundEngine::ExposeClass<1>(cx, "SoundEngine");
    }
    static JSSoundEngine *Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj);
    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

protected:
    NIDIUM_DECL_JSCALL(cmd);
    NIDIUM_DECL_JSCALL(process);
    NIDIUM_DECL_JSCALL(meter);
    NIDIUM_DECL_JSCALL(names);
    NIDIUM_DECL_JSCALL(time);

    NIDIUM_DECL_JSGETTER(sampleRate);
    NIDIUM_DECL_JSGETTER(latency);

private:
    AV::SoundEngine m_Engine;
};
// }}}

} // namespace Binding
} // namespace Nidium

#endif
