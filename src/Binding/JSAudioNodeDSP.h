/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsaudionodedsp_h__
#define binding_jsaudionodedsp_h__

#include "Binding/JSAudioNode.h"
#include "AV/AudioNodeDSP.h"

namespace Nidium {
namespace Binding {

/*
    The native DSP nodes (AV::AudioNodeDSP) : "eq", "filter", "ladder",
    "compressor", "limiter", "chorus", "flanger", "ensemble", "phaser",
    "fdn-reverb", "convolver", "analyser", "clip"... See docs/en/guide/media/audio.md.
*/
class JSAudioNodeDSP : public ClassMapper<JSAudioNodeDSP>, public JSAudioNode
{
public:
    static void RegisterObject(v8::Isolate *cx);
    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

    /* Takes |node| */
    JSAudioNodeDSP(v8::Isolate *cx, AV::AudioNodeDSP *node);
    virtual ~JSAudioNodeDSP()
    {
    }

    /* "eq"... is a type of DSP node */
    static bool IsType(const char *type);

protected:
    NIDIUM_DECL_JSCALL(set);
    NIDIUM_DECL_JSCALL(setAt);
    NIDIUM_DECL_JSCALL(rampTo);
    NIDIUM_DECL_JSCALL(cancel);
    NIDIUM_DECL_JSCALL(get);
    NIDIUM_DECL_JSCALL(params);
    NIDIUM_DECL_JSCALL(meter);
    NIDIUM_DECL_JSCALL(setImpulse);
    NIDIUM_DECL_JSCALL(setSamples);
    NIDIUM_DECL_JSCALL(getSpectrum);
    NIDIUM_DECL_JSCALL(keepSpectrum);
    NIDIUM_DECL_JSCALL(getScope);
    NIDIUM_DECL_JSCALL(resetLoudness);
    /* "input" (JSAudioNodeInput.cpp) */
    NIDIUM_DECL_JSCALL(open);
    NIDIUM_DECL_JSCALL(close);
    NIDIUM_DECL_JSCALL(device);
    NIDIUM_DECL_JSCALL(inject);

    NIDIUM_DECL_JSGETTER(type);
    NIDIUM_DECL_JSGETTER(meters);

private:
    /* Null once the node was released */
    AV::DSP::Kernel *kernel() const
    {
        return m_Node ? static_cast<AV::AudioNodeDSP *>(m_Node)->kernel() : nullptr;
    }
    /* The parameter |name|, or an exception */
    int param(v8::Isolate *cx, v8::Local<v8::Value> name);
    /* A number, or the name of a filter type for the "type" parameters */
    bool value(v8::Isolate *cx, int param, v8::Local<v8::Value> v, float *out);
    bool event(v8::Isolate *cx, JSCallArgs &args, AV::DSP::ParamSet::EventType type);

    /* The last value given to each parameter (the main thread's view) */
    float m_Values[AV::DSP::ParamSet::kMaxParams];
};

} // namespace Binding
} // namespace Nidium

#endif
