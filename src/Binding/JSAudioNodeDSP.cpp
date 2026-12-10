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

JSAudioNodeDSP::JSAudioNodeDSP(JSContext *cx, AudioNodeDSP *node)
{
    m_Node = node;
    for (int i = 0; i < node->getParamCount(); i++) {
        m_Values[i] = node->getParam(i).def;
    }
    this->createObject<JSAudioNodeDSP>(cx);
}

int JSAudioNodeDSP::param(JSContext *cx, JS::HandleValue name)
{
    if (!m_Node) {
        JS_ReportErrorUTF8(cx, "The node was released");
        return -1;
    }
    JS::RootedString str(cx, JS::ToString(cx, name));
    if (!str) {
        return -1;
    }
    JSAutoByteString cname(cx, str);
    int idx = this->dsp()->findParam(cname.ptr());
    if (idx < 0) {
        JS_ReportErrorUTF8(cx, "%s has no parameter \"%s\"", this->dsp()->getType(),
                           cname.ptr());
    }
    return idx;
}

bool JSAudioNodeDSP::value(JSContext *cx, int param, JS::HandleValue v, float *out)
{
    if (v.isString()) {
        JS::RootedString str(cx, v.toString());
        JSAutoByteString cstr(cx, str);
        const char *pname = this->dsp()->getParam(param).name;
        int type          = this->dsp()->valueFromName(param, cstr.ptr());
        if (type < 0) {
            JS_ReportErrorUTF8(cx, "Invalid value \"%s\" for %s", cstr.ptr(), pname);
            return false;
        }
        *out = static_cast<float>(type);
        return true;
    }
    if (v.isBoolean()) {
        *out = v.toBoolean() ? 1.f : 0.f;
        return true;
    }
    double d;
    if (!JS::ToNumber(cx, v, &d)) {
        return false;
    }
    if (!std::isfinite(d)) {
        JS_ReportErrorUTF8(cx, "The value of %s isn't finite", this->dsp()->getParam(param).name);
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
bool JSAudioNodeDSP::JS_set(JSContext *cx, JS::CallArgs &args)
{
    if (!m_Node) {
        JS_ReportErrorUTF8(cx, "The node was released");
        return false;
    }
    const int64_t now = m_Node->m_Audio->getSampleTime();

    if (args.length() == 1 && args[0].isObject()) {
        JS::RootedObject props(cx, &args[0].toObject());
        JS::Rooted<JS::IdVector> ids(cx, JS::IdVector(cx));
        if (!JS_Enumerate(cx, props, &ids)) {
            return false;
        }
        for (size_t i = 0; i < ids.length(); i++) {
            JS::RootedValue key(cx), val(cx);
            if (!JS_IdToValue(cx, ids[i], &key) || !JS_GetPropertyById(cx, props, ids[i], &val)) {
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
        JS_ReportErrorUTF8(cx, "set(name, value) or set({ name: value })");
        return false;
    }
    int idx = this->param(cx, args[0]);
    float v;
    if (idx < 0 || !this->value(cx, idx, args[1], &v)) {
        return false;
    }
    m_Values[idx] = v;
    if (!this->dsp()->pushEvent(idx, AudioNodeDSP::kEvent_Set, v, now, now)) {
        JS_ReportErrorUTF8(cx, "Too many events waiting for the audio thread");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

bool JSAudioNodeDSP::event(JSContext *cx, JS::CallArgs &args, AudioNodeDSP::EventType type)
{
    if (args.length() < 3) {
        JS_ReportErrorUTF8(cx, "Expected (name, value, time)");
        return false;
    }
    int idx = this->param(cx, args[0]);
    float v;
    double t, start = -1;
    if (idx < 0 || !this->value(cx, idx, args[1], &v) || !JS::ToNumber(cx, args[2], &t)) {
        return false;
    }
    if (args.length() > 3 && !args[3].isUndefined() && !JS::ToNumber(cx, args[3], &start)) {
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
        JS_ReportErrorUTF8(cx, "Too many events waiting for the audio thread");
        return false;
    }
    m_Values[idx] = v;
    args.rval().setUndefined();
    return true;
}

/* setAt(name, value, time) : the value exactly at |time| (seconds, see currentTime) */
bool JSAudioNodeDSP::JS_setAt(JSContext *cx, JS::CallArgs &args)
{
    return this->event(cx, args, AudioNodeDSP::kEvent_SetAt);
}

/* rampTo(name, value, endTime[, startTime]) : a linear ramp */
bool JSAudioNodeDSP::JS_rampTo(JSContext *cx, JS::CallArgs &args)
{
    return this->event(cx, args, AudioNodeDSP::kEvent_Ramp);
}

/* cancel(name) : the events of the parameter not applied yet are dropped */
bool JSAudioNodeDSP::JS_cancel(JSContext *cx, JS::CallArgs &args)
{
    if (args.length() < 1) {
        JS_ReportErrorUTF8(cx, "cancel(name)");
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
bool JSAudioNodeDSP::JS_get(JSContext *cx, JS::CallArgs &args)
{
    if (args.length() < 1) {
        JS_ReportErrorUTF8(cx, "get(name)");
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
bool JSAudioNodeDSP::JS_params(JSContext *cx, JS::CallArgs &args)
{
    if (!m_Node) {
        JS_ReportErrorUTF8(cx, "The node was released");
        return false;
    }
    AudioNodeDSP *node = this->dsp();
    JS::RootedObject arr(cx, JS::NewArrayObject(cx, 0));
    if (!arr) {
        return false;
    }
    for (int i = 0; i < node->getParamCount(); i++) {
        const AudioNodeDSP::Param &p = node->getParam(i);
        JS::RootedObject o(cx, JS_NewPlainObject(cx));
        JS::RootedString name(cx, JS_NewStringCopyZ(cx, p.name));
        if (!o || !name) {
            return false;
        }
        JS::RootedValue v(cx, JS::StringValue(name));
        if (!JS_SetProperty(cx, o, "name", v)) return false;
        v.setNumber(p.min);
        if (!JS_SetProperty(cx, o, "min", v)) return false;
        v.setNumber(p.max);
        if (!JS_SetProperty(cx, o, "max", v)) return false;
        v.setNumber(p.def);
        if (!JS_SetProperty(cx, o, "default", v)) return false;
        v.setNumber(m_Values[i]);
        if (!JS_SetProperty(cx, o, "value", v)) return false;
        if (!JS_DefineElement(cx, arr, i, o, JSPROP_ENUMERATE)) return false;
    }
    args.rval().setObject(*arr);
    return true;
}

/* meter(name) : a value measured by the audio thread */
bool JSAudioNodeDSP::JS_meter(JSContext *cx, JS::CallArgs &args)
{
    if (!m_Node || args.length() < 1) {
        JS_ReportErrorUTF8(cx, "meter(name)");
        return false;
    }
    JS::RootedString str(cx, JS::ToString(cx, args[0]));
    if (!str) {
        return false;
    }
    JSAutoByteString cname(cx, str);
    int idx = this->dsp()->findMeter(cname.ptr());
    if (idx < 0) {
        JS_ReportErrorUTF8(cx, "%s has no meter \"%s\"", this->dsp()->getType(), cname.ptr());
        return false;
    }
    args.rval().setNumber(this->dsp()->getMeter(idx));
    return true;
}

bool JSAudioNodeDSP::JSGetter_meters(JSContext *cx, JS::MutableHandleValue vp)
{
    if (!m_Node) {
        vp.setNull();
        return true;
    }
    JS::RootedObject o(cx, JS_NewPlainObject(cx));
    if (!o) {
        return false;
    }
    AudioNodeDSP *node = this->dsp();
    for (int i = 0; i < node->getMeterCount(); i++) {
        JS::RootedValue v(cx, JS::NumberValue(node->getMeter(i)));
        if (!JS_SetProperty(cx, o, node->getMeterName(i), v)) {
            return false;
        }
    }
    vp.setObject(*o);
    return true;
}

bool JSAudioNodeDSP::JSGetter_type(JSContext *cx, JS::MutableHandleValue vp)
{
    if (!m_Node) {
        vp.setNull();
        return true;
    }
    JS::RootedString str(cx, JS_NewStringCopyZ(cx, this->dsp()->getType()));
    if (!str) {
        return false;
    }
    vp.setString(str);
    return true;
}

/*
    setImpulse(Float32Array) or setImpulse([Float32Array, Float32Array...]) :
    the impulse of a convolver, one channel or one per output.
*/
bool JSAudioNodeDSP::JS_setImpulse(JSContext *cx, JS::CallArgs &args)
{
    if (!m_Node || strcmp(this->dsp()->getType(), "convolver") != 0) {
        JS_ReportErrorUTF8(cx, "setImpulse() is a method of the convolver");
        return false;
    }
    if (args.length() < 1 || !args[0].isObject()) {
        JS_ReportErrorUTF8(cx, "setImpulse(Float32Array or [Float32Array...])");
        return false;
    }

    JS::RootedObject arg(cx, &args[0].toObject());
    JS::RootedObjectVector arrays(cx);

    bool isArray = false;
    if (!JS::IsArrayObject(cx, arg, &isArray)) {
        return false;
    }
    if (isArray) {
        uint32_t len;
        if (!JS::GetArrayLength(cx, arg, &len)) {
            return false;
        }
        for (uint32_t i = 0; i < len; i++) {
            JS::RootedValue v(cx);
            if (!JS_GetElement(cx, arg, i, &v)) {
                return false;
            }
            if (!v.isObject() || !JS_IsFloat32Array(&v.toObject())) {
                JS_ReportErrorUTF8(cx, "setImpulse() takes Float32Arrays");
                return false;
            }
            if (!arrays.append(&v.toObject())) {
                return false;
            }
        }
    } else if (JS_IsFloat32Array(arg)) {
        if (!arrays.append(arg)) {
            return false;
        }
    } else {
        JS_ReportErrorUTF8(cx, "setImpulse() takes Float32Arrays");
        return false;
    }

    if (arrays.length() == 0 || arrays.length() > NIDIUM_DSP_MAX_CHANNELS) {
        JS_ReportErrorUTF8(cx, "setImpulse() takes 1 to 8 channels");
        return false;
    }

    /* Copied : the channels may differ in length, the shorter ones get zeros */
    size_t length = 0;
    for (size_t i = 0; i < arrays.length(); i++) {
        length = std::max(length, JS_GetTypedArrayLength(arrays[i]));
    }
    if (length == 0) {
        JS_ReportErrorUTF8(cx, "The impulse is empty");
        return false;
    }
    std::vector<std::vector<float>> copies(arrays.length(), std::vector<float>(length, 0.f));
    std::vector<const float *> ptrs;
    for (size_t i = 0; i < arrays.length(); i++) {
        JS::AutoCheckCannotGC nogc;
        bool shared;
        const float *data = JS_GetFloat32ArrayData(arrays[i], &shared, nogc);
        size_t n          = JS_GetTypedArrayLength(arrays[i]);
        if (data && n) {
            memcpy(copies[i].data(), data, n * sizeof(float));
        }
        ptrs.push_back(copies[i].data());
    }

    DSPConvolver *conv = static_cast<DSPConvolver *>(this->dsp());
    if (!conv->setImpulse(ptrs.data(), static_cast<int>(ptrs.size()), length)) {
        JS_ReportErrorUTF8(cx, "Failed to set the impulse");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

static DSPAnalyser *Analyser(JSContext *cx, AudioNodeDSP *node, const char *method)
{
    if (!node || strcmp(node->getType(), "analyser") != 0) {
        JS_ReportErrorUTF8(cx, "%s() is a method of the analyser", method);
        return nullptr;
    }
    return static_cast<DSPAnalyser *>(node);
}

/*
    getSpectrum(Float32Array[, channel = -1[, smoothing = 0]]) : its length
    (a power of 2, up to 8192) magnitudes in dB, from 0 to the Nyquist
    frequency. Returns false if nothing could be read.
*/
bool JSAudioNodeDSP::JS_getSpectrum(JSContext *cx, JS::CallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, m_Node ? this->dsp() : nullptr, "getSpectrum");
    if (!an) {
        return false;
    }
    if (args.length() < 1 || !args[0].isObject() || !JS_IsFloat32Array(&args[0].toObject())) {
        JS_ReportErrorUTF8(cx, "getSpectrum(Float32Array[, channel[, smoothing]])");
        return false;
    }
    int channel      = -1;
    double smoothing = 0;
    if (args.length() > 1 && !args[1].isUndefined() && !JS::ToInt32(cx, args[1], &channel)) {
        return false;
    }
    if (args.length() > 2 && !args[2].isUndefined() && !JS::ToNumber(cx, args[2], &smoothing)) {
        return false;
    }
    JS::RootedObject arr(cx, &args[0].toObject());
    size_t len = JS_GetTypedArrayLength(arr);
    if (len < 2 || (len & (len - 1)) != 0 || len * 2 > DSPAnalyser::kMaxFFT) {
        JS_ReportErrorUTF8(cx, "The length of the array must be a power of 2, up to %d",
                           DSPAnalyser::kMaxFFT / 2);
        return false;
    }
    bool ok;
    {
        JS::AutoCheckCannotGC nogc;
        bool shared;
        float *data = JS_GetFloat32ArrayData(arr, &shared, nogc);
        ok = an->getSpectrum(data, static_cast<int>(len), channel, static_cast<float>(smoothing));
    }
    args.rval().setBoolean(ok);
    return true;
}

/* getScope(Float32Array[, channel = -1[, trigger = true]]) : the last samples */
bool JSAudioNodeDSP::JS_getScope(JSContext *cx, JS::CallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, m_Node ? this->dsp() : nullptr, "getScope");
    if (!an) {
        return false;
    }
    if (args.length() < 1 || !args[0].isObject() || !JS_IsFloat32Array(&args[0].toObject())) {
        JS_ReportErrorUTF8(cx, "getScope(Float32Array[, channel[, trigger]])");
        return false;
    }
    int channel  = -1;
    bool trigger = true;
    if (args.length() > 1 && !args[1].isUndefined() && !JS::ToInt32(cx, args[1], &channel)) {
        return false;
    }
    if (args.length() > 2) {
        trigger = JS::ToBoolean(args[2]);
    }
    JS::RootedObject arr(cx, &args[0].toObject());
    size_t len = JS_GetTypedArrayLength(arr);
    if (len == 0 || len * 2 > DSPAnalyser::kMaxFFT) {
        JS_ReportErrorUTF8(cx, "The array must have 1 to %d samples", DSPAnalyser::kMaxFFT / 2);
        return false;
    }
    bool ok;
    {
        JS::AutoCheckCannotGC nogc;
        bool shared;
        float *data = JS_GetFloat32ArrayData(arr, &shared, nogc);
        ok          = an->getScope(data, static_cast<int>(len), channel, trigger);
    }
    args.rval().setBoolean(ok);
    return true;
}

/* resetLoudness() : the integrated loudness starts again */
bool JSAudioNodeDSP::JS_resetLoudness(JSContext *cx, JS::CallArgs &args)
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

void JSAudioNodeDSP::RegisterObject(JSContext *cx)
{
    JSAudioNodeDSP::ExposeClass<0>(cx, "AudioNodeDSP");
}

} // namespace Binding
} // namespace Nidium
