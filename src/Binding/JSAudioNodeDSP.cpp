/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSAudioNodeDSP.h"

#include <cmath>
#include <string.h>
#include <vector>

#include "AV/dsp/Nodes.h"
#include "Binding/JSUtils.h"

using namespace Nidium::AV;

namespace Nidium {
namespace Binding {

static const char *kTypes[] = { "eq",      "filter",     "svf",       "biquad",   "ladder",
                                "compressor", "limiter", "chorus",    "flanger",  "ensemble",
                                "phaser",  "fdn-reverb", "convolver", "analyser", "stereo-delay",
                                "tape-delay", "saturator", "bitcrusher", "input", nullptr };

bool JSAudioNodeDSP::IsType(const char *type)
{
    for (int i = 0; kTypes[i]; i++) {
        if (strcmp(kTypes[i], type) == 0) {
            return true;
        }
    }
    return false;
}

JSAudioNodeDSP::JSAudioNodeDSP(v8::Isolate *cx, AudioNodeDSP *node)
{
    m_Node = node;
    for (int i = 0; i < node->getParamCount(); i++) {
        m_Values[i] = node->getParam(i).def;
    }
    this->createObject<JSAudioNodeDSP>(cx);
}

int JSAudioNodeDSP::param(v8::Isolate *cx, v8::Local<v8::Value> name)
{
    if (!m_Node) {
        JSUtils::ReportError(cx, "The node was released");
        return -1;
    }
    v8::Local<v8::String> str = JSUtils::ToString(cx, name);
    if (str.IsEmpty()) {
        return -1;
    }
    JSAutoByteString cname(cx, str);
    int idx = this->dsp()->findParam(cname.ptr());
    if (idx < 0) {
        JSUtils::ReportError(cx, "%s has no parameter \"%s\"", this->dsp()->getType(),
                           cname.ptr());
    }
    return idx;
}

bool JSAudioNodeDSP::value(v8::Isolate *cx, int param, v8::Local<v8::Value> v, float *out)
{
    if (v->IsString()) {
        v8::Local<v8::String> str = v.As<v8::String>();
        JSAutoByteString cstr(cx, str);
        const char *pname = this->dsp()->getParam(param).name;
        int type          = this->dsp()->valueFromName(param, cstr.ptr());
        if (type < 0) {
            JSUtils::ReportError(cx, "Invalid value \"%s\" for %s", cstr.ptr(), pname);
            return false;
        }
        *out = static_cast<float>(type);
        return true;
    }
    if (v->IsBoolean()) {
        *out = v->IsTrue() ? 1.f : 0.f;
        return true;
    }
    double d;
    if (!JSUtils::ToNumber(cx, v, &d)) {
        return false;
    }
    if (!std::isfinite(d)) {
        JSUtils::ReportError(cx, "The value of %s isn't finite", this->dsp()->getParam(param).name);
        return false;
    }
    const AudioNodeDSP::Param &p = this->dsp()->getParam(param);
    *out = static_cast<float>(std::min<double>(p.max, std::max<double>(p.min, d)));
    return true;
}

static int64_t ToSamples(Audio *audio, double seconds)
{
    return static_cast<int64_t>(llround(seconds * audio->m_OutputParameters->m_SampleRate));
}

/* set(name, value) or set({ name: value, ... }) : glides to the value */
bool JSAudioNodeDSP::JS_set(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node) {
        JSUtils::ReportError(cx, "The node was released");
        return false;
    }
    const int64_t now = m_Node->m_Audio->getSampleTime();

    if (args.length() == 1 && args[0]->IsObject()) {
        v8::Local<v8::Object> props = args[0].As<v8::Object>();
        v8::Local<v8::Array> ids;
        if (!JSUtils::OwnKeys(cx, props, &ids)) {
            return false;
        }
        for (uint32_t i = 0; i < ids->Length(); i++) {
            v8::HandleScope scope(cx);
            v8::Local<v8::Value> key, val;
            if (!JSUtils::GetElement(cx, ids, i, &key)
                || !JSUtils::GetProperty(cx, props, key, &val)) {
                return false;
            }
            int idx = this->param(cx, key);
            float v;
            if (idx < 0 || !this->value(cx, idx, val, &v)) {
                return false;
            }
            m_Values[idx] = v;
            this->dsp()->pushEvent(idx, AudioNodeDSP::kEvent_Set, v, now, now);
        }
        args.rval().setUndefined();
        return true;
    }

    if (args.length() < 2) {
        JSUtils::ReportError(cx, "set(name, value) or set({ name: value })");
        return false;
    }
    int idx = this->param(cx, args[0]);
    float v;
    if (idx < 0 || !this->value(cx, idx, args[1], &v)) {
        return false;
    }
    m_Values[idx] = v;
    if (!this->dsp()->pushEvent(idx, AudioNodeDSP::kEvent_Set, v, now, now)) {
        JSUtils::ReportError(cx, "Too many events waiting for the audio thread");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

bool JSAudioNodeDSP::event(v8::Isolate *cx, JSCallArgs &args, AudioNodeDSP::EventType type)
{
    if (args.length() < 3) {
        JSUtils::ReportError(cx, "Expected (name, value, time)");
        return false;
    }
    int idx = this->param(cx, args[0]);
    float v;
    double t, start = -1;
    if (idx < 0 || !this->value(cx, idx, args[1], &v) || !JSUtils::ToNumber(cx, args[2], &t)) {
        return false;
    }
    if (args.length() > 3 && !args[3]->IsUndefined() && !JSUtils::ToNumber(cx, args[3], &start)) {
        return false;
    }
    Audio *audio      = m_Node->m_Audio;
    const int64_t now = audio->getSampleTime();
    int64_t at        = ToSamples(audio, t);
    int64_t from      = start >= 0 ? ToSamples(audio, start) : now;

    bool ok;
    if (type == AudioNodeDSP::kEvent_Ramp) {
        /* From |from| (now by default) to |at| */
        ok = this->dsp()->pushEvent(idx, type, v, std::max(from, now), at);
    } else {
        ok = this->dsp()->pushEvent(idx, type, v, at, at);
    }
    if (!ok) {
        JSUtils::ReportError(cx, "Too many events waiting for the audio thread");
        return false;
    }
    m_Values[idx] = v;
    args.rval().setUndefined();
    return true;
}

/* setAt(name, value, time) : the value exactly at |time| (seconds, see currentTime) */
bool JSAudioNodeDSP::JS_setAt(v8::Isolate *cx, JSCallArgs &args)
{
    return this->event(cx, args, AudioNodeDSP::kEvent_SetAt);
}

/* rampTo(name, value, endTime[, startTime]) : a linear ramp */
bool JSAudioNodeDSP::JS_rampTo(v8::Isolate *cx, JSCallArgs &args)
{
    return this->event(cx, args, AudioNodeDSP::kEvent_Ramp);
}

/* cancel(name) : the events of the parameter not applied yet are dropped */
bool JSAudioNodeDSP::JS_cancel(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 1) {
        JSUtils::ReportError(cx, "cancel(name)");
        return false;
    }
    int idx = this->param(cx, args[0]);
    if (idx < 0) {
        return false;
    }
    const int64_t now = m_Node->m_Audio->getSampleTime();
    this->dsp()->pushEvent(idx, AudioNodeDSP::kEvent_Cancel, 0, now, now);
    args.rval().setUndefined();
    return true;
}

/* get(name) : the last value given */
bool JSAudioNodeDSP::JS_get(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 1) {
        JSUtils::ReportError(cx, "get(name)");
        return false;
    }
    int idx = this->param(cx, args[0]);
    if (idx < 0) {
        return false;
    }
    args.rval().setNumber(m_Values[idx]);
    return true;
}

/* params() : [{ name, min, max, default, value }] */
bool JSAudioNodeDSP::JS_params(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node) {
        JSUtils::ReportError(cx, "The node was released");
        return false;
    }
    AudioNodeDSP *node = this->dsp();
    v8::Local<v8::Object> arr = JSUtils::NewArray(cx, 0);
    if (arr.IsEmpty()) {
        return false;
    }
    for (int i = 0; i < node->getParamCount(); i++) {
        const AudioNodeDSP::Param &p = node->getParam(i);
        v8::Local<v8::Object> o = JSUtils::NewObject(cx);
        v8::Local<v8::String> name = JSUtils::NewString(cx, p.name);
        if (o.IsEmpty() || name.IsEmpty()) {
            return false;
        }
        v8::Local<v8::Value> v = v8::Local<v8::Value>(name);
        if (!JSUtils::SetProperty(cx, o, "name", v)) return false;
        v = v8::Number::New(cx, p.min);
        if (!JSUtils::SetProperty(cx, o, "min", v)) return false;
        v = v8::Number::New(cx, p.max);
        if (!JSUtils::SetProperty(cx, o, "max", v)) return false;
        v = v8::Number::New(cx, p.def);
        if (!JSUtils::SetProperty(cx, o, "default", v)) return false;
        v = v8::Number::New(cx, m_Values[i]);
        if (!JSUtils::SetProperty(cx, o, "value", v)) return false;
        if (!JSUtils::DefineElement(cx, arr, i, o)) return false;
    }
    args.rval().setObject(arr);
    return true;
}

/* meter(name) : a value measured by the audio thread */
bool JSAudioNodeDSP::JS_meter(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node || args.length() < 1) {
        JSUtils::ReportError(cx, "meter(name)");
        return false;
    }
    v8::Local<v8::String> str = JSUtils::ToString(cx, args[0]);
    if (str.IsEmpty()) {
        return false;
    }
    JSAutoByteString cname(cx, str);
    int idx = this->dsp()->findMeter(cname.ptr());
    if (idx < 0) {
        JSUtils::ReportError(cx, "%s has no meter \"%s\"", this->dsp()->getType(), cname.ptr());
        return false;
    }
    args.rval().setNumber(this->dsp()->getMeter(idx));
    return true;
}

bool JSAudioNodeDSP::JSGetter_meters(v8::Isolate *cx, JSRval vp)
{
    if (!m_Node) {
        vp.setNull();
        return true;
    }
    v8::Local<v8::Object> o = JSUtils::NewObject(cx);
    if (o.IsEmpty()) {
        return false;
    }
    AudioNodeDSP *node = this->dsp();
    for (int i = 0; i < node->getMeterCount(); i++) {
        v8::Local<v8::Value> v = v8::Number::New(cx, node->getMeter(i));
        if (!JSUtils::SetProperty(cx, o, node->getMeterName(i), v)) {
            return false;
        }
    }
    vp.setObject(o);
    return true;
}

bool JSAudioNodeDSP::JSGetter_type(v8::Isolate *cx, JSRval vp)
{
    if (!m_Node) {
        vp.setNull();
        return true;
    }
    v8::Local<v8::String> str = JSUtils::NewString(cx, this->dsp()->getType());
    if (str.IsEmpty()) {
        return false;
    }
    vp.setString(str);
    return true;
}

/*
    setImpulse(Float32Array) or setImpulse([Float32Array, Float32Array...]) :
    the impulse of a convolver, one channel or one per output.
*/
bool JSAudioNodeDSP::JS_setImpulse(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node || strcmp(this->dsp()->getType(), "convolver") != 0) {
        JSUtils::ReportError(cx, "setImpulse() is a method of the convolver");
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject()) {
        JSUtils::ReportError(cx, "setImpulse(Float32Array or [Float32Array...])");
        return false;
    }

    v8::Local<v8::Object> arg = args[0].As<v8::Object>();
    std::vector<v8::Local<v8::Object>> arrays;

    bool isArray = false;
    if (!JSUtils::IsArrayObject(cx, arg, &isArray)) {
        return false;
    }
    if (isArray) {
        uint32_t len;
        if (!JSUtils::GetArrayLength(cx, arg, &len)) {
            return false;
        }
        for (uint32_t i = 0; i < len; i++) {
            v8::Local<v8::Value> v;
            if (!JSUtils::GetElement(cx, arg, i, &v)) {
                return false;
            }
            if (!v->IsObject() || !v->IsFloat32Array()) {
                JSUtils::ReportError(cx, "setImpulse() takes Float32Arrays");
                return false;
            }
            arrays.push_back(v.As<v8::Object>());
        }
    } else if (arg->IsFloat32Array()) {
        arrays.push_back(arg);
    } else {
        JSUtils::ReportError(cx, "setImpulse() takes Float32Arrays");
        return false;
    }

    if (arrays.size() == 0 || arrays.size() > NIDIUM_DSP_MAX_CHANNELS) {
        JSUtils::ReportError(cx, "setImpulse() takes 1 to 8 channels");
        return false;
    }

    /* Copied : the channels may differ in length, the shorter ones get zeros */
    size_t length = 0;
    for (size_t i = 0; i < arrays.size(); i++) {
        length = std::max(length, arrays[i].As<v8::TypedArray>()->Length());
    }
    if (length == 0) {
        JSUtils::ReportError(cx, "The impulse is empty");
        return false;
    }
    std::vector<std::vector<float>> copies(arrays.size(), std::vector<float>(length, 0.f));
    std::vector<const float *> ptrs;
    for (size_t i = 0; i < arrays.size(); i++) {
        const float *data = static_cast<float *>(JSUtils::ViewData(arrays[i]));
        size_t n          = arrays[i].As<v8::TypedArray>()->Length();
        if (data && n) {
            memcpy(copies[i].data(), data, n * sizeof(float));
        }
        ptrs.push_back(copies[i].data());
    }

    DSPConvolver *conv = static_cast<DSPConvolver *>(this->dsp());
    if (!conv->setImpulse(ptrs.data(), static_cast<int>(ptrs.size()), length)) {
        JSUtils::ReportError(cx, "Failed to set the impulse");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

static DSPAnalyser *Analyser(v8::Isolate *cx, AudioNodeDSP *node, const char *method)
{
    if (!node || strcmp(node->getType(), "analyser") != 0) {
        JSUtils::ReportError(cx, "%s() is a method of the analyser", method);
        return nullptr;
    }
    return static_cast<DSPAnalyser *>(node);
}

/*
    getSpectrum(Float32Array[, channel = -1[, smoothing = 0]]) : its length
    (a power of 2, up to 8192) magnitudes in dB, from 0 to the Nyquist
    frequency. Returns false if nothing could be read.
*/
bool JSAudioNodeDSP::JS_getSpectrum(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, m_Node ? this->dsp() : nullptr, "getSpectrum");
    if (!an) {
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject() || !args[0]->IsFloat32Array()) {
        JSUtils::ReportError(cx, "getSpectrum(Float32Array[, channel[, smoothing]])");
        return false;
    }
    int channel      = -1;
    double smoothing = 0;
    if (args.length() > 1 && !args[1]->IsUndefined() && !JSUtils::ToInt32(cx, args[1], &channel)) {
        return false;
    }
    if (args.length() > 2 && !args[2]->IsUndefined() && !JSUtils::ToNumber(cx, args[2], &smoothing)) {
        return false;
    }
    v8::Local<v8::Object> arr = args[0].As<v8::Object>();
    size_t len = arr.As<v8::TypedArray>()->Length();
    if (len < 2 || (len & (len - 1)) != 0 || len * 2 > DSPAnalyser::kMaxFFT) {
        JSUtils::ReportError(cx, "The length of the array must be a power of 2, up to %d",
                           DSPAnalyser::kMaxFFT / 2);
        return false;
    }
    bool ok;
    {
        float *data = static_cast<float *>(JSUtils::ViewData(arr));
        ok = an->getSpectrum(data, static_cast<int>(len), channel, static_cast<float>(smoothing));
    }
    args.rval().setBoolean(ok);
    return true;
}

/* getScope(Float32Array[, channel = -1[, trigger = true]]) : the last samples */
bool JSAudioNodeDSP::JS_getScope(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, m_Node ? this->dsp() : nullptr, "getScope");
    if (!an) {
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject() || !args[0]->IsFloat32Array()) {
        JSUtils::ReportError(cx, "getScope(Float32Array[, channel[, trigger]])");
        return false;
    }
    int channel  = -1;
    bool trigger = true;
    if (args.length() > 1 && !args[1]->IsUndefined() && !JSUtils::ToInt32(cx, args[1], &channel)) {
        return false;
    }
    if (args.length() > 2) {
        trigger = JSUtils::ToBoolean(cx, args[2]);
    }
    v8::Local<v8::Object> arr = args[0].As<v8::Object>();
    size_t len = arr.As<v8::TypedArray>()->Length();
    if (len == 0 || len * 2 > DSPAnalyser::kMaxFFT) {
        JSUtils::ReportError(cx, "The array must have 1 to %d samples", DSPAnalyser::kMaxFFT / 2);
        return false;
    }
    bool ok;
    {
        float *data = static_cast<float *>(JSUtils::ViewData(arr));
        ok          = an->getScope(data, static_cast<int>(len), channel, trigger);
    }
    args.rval().setBoolean(ok);
    return true;
}

/* resetLoudness() : the integrated loudness starts again */
bool JSAudioNodeDSP::JS_resetLoudness(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, m_Node ? this->dsp() : nullptr, "resetLoudness");
    if (!an) {
        return false;
    }
    an->resetLoudness();
    args.rval().setUndefined();
    return true;
}

JSFunctionSpec *JSAudioNodeDSP::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSAudioNodeDSP, set, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, setAt, 3),
        CLASSMAPPER_FN(JSAudioNodeDSP, rampTo, 3),
        CLASSMAPPER_FN(JSAudioNodeDSP, cancel, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, get, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, params, 0),
        CLASSMAPPER_FN(JSAudioNodeDSP, meter, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, setImpulse, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, getSpectrum, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, getScope, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, resetLoudness, 0),
        /* The input node : JSAudioNodeInput.cpp */
        CLASSMAPPER_FN(JSAudioNodeDSP, open, 0),
        CLASSMAPPER_FN(JSAudioNodeDSP, close, 0),
        CLASSMAPPER_FN(JSAudioNodeDSP, device, 0),
        CLASSMAPPER_FN(JSAudioNodeDSP, inject, 1),
        JS_FS_END
    };
    return funcs;
}

JSPropertySpec *JSAudioNodeDSP::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_G(JSAudioNodeDSP, type),
        CLASSMAPPER_PROP_G(JSAudioNodeDSP, meters),
        JS_PS_END
    };
    return props;
}

void JSAudioNodeDSP::RegisterObject(v8::Isolate *cx)
{
    JSAudioNodeDSP::ExposeClass<0>(cx, "AudioNodeDSP");
}

} // namespace Binding
} // namespace Nidium
