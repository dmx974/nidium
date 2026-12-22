/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSAudioNodeDSP.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <string.h>
#include <vector>

#include "AV/dsp/Kernels.h"
#include "Binding/JSUtils.h"

using namespace Nidium::AV;

namespace Nidium {
namespace Binding {

bool JSAudioNodeDSP::IsType(const char *type)
{
    return AudioNodeDSP::HasType(type);
}

JSAudioNodeDSP::JSAudioNodeDSP(v8::Isolate *cx, AudioNodeDSP *node)
{
    m_Node = node;
    const DSP::ParamSet &params = node->kernel()->params();
    for (int i = 0; i < params.count(); i++) {
        m_Values[i] = params[i].def;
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
    int idx = this->kernel()->params().find(cname.ptr());
    if (idx < 0) {
        JSUtils::ReportError(cx, "%s has no parameter \"%s\"", this->kernel()->getType(),
                           cname.ptr());
    }
    return idx;
}

bool JSAudioNodeDSP::value(v8::Isolate *cx, int param, v8::Local<v8::Value> v, float *out)
{
    if (v->IsString()) {
        v8::Local<v8::String> str = v.As<v8::String>();
        JSAutoByteString cstr(cx, str);
        const char *pname = this->kernel()->params()[param].name;
        int type          = this->kernel()->valueFromName(param, cstr.ptr());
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
        JSUtils::ReportError(cx, "The value of %s isn't finite", this->kernel()->params()[param].name);
        return false;
    }
    const DSP::Param &p = this->kernel()->params()[param];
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
            this->kernel()->params().push(idx, DSP::ParamSet::kEvent_Set, v, now, now);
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
    if (!this->kernel()->params().push(idx, DSP::ParamSet::kEvent_Set, v, now, now)) {
        JSUtils::ReportError(cx, "Too many events waiting for the audio thread");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

bool JSAudioNodeDSP::event(v8::Isolate *cx, JSCallArgs &args, DSP::ParamSet::EventType type)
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
    if (type == DSP::ParamSet::kEvent_Ramp) {
        /* From |from| (now by default) to |at| */
        ok = this->kernel()->params().push(idx, type, v, std::max(from, now), at);
    } else {
        ok = this->kernel()->params().push(idx, type, v, at, at);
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
    return this->event(cx, args, DSP::ParamSet::kEvent_SetAt);
}

/* rampTo(name, value, endTime[, startTime]) : a linear ramp */
bool JSAudioNodeDSP::JS_rampTo(v8::Isolate *cx, JSCallArgs &args)
{
    return this->event(cx, args, DSP::ParamSet::kEvent_Ramp);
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
    this->kernel()->params().push(idx, DSP::ParamSet::kEvent_Cancel, 0, now, now);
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
    const DSP::ParamSet &params = this->kernel()->params();
    v8::Local<v8::Object> arr = JSUtils::NewArray(cx, 0);
    if (arr.IsEmpty()) {
        return false;
    }
    for (int i = 0; i < params.count(); i++) {
        const DSP::Param &p = params[i];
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
    int idx = this->kernel()->findMeter(cname.ptr());
    if (idx < 0) {
        JSUtils::ReportError(cx, "%s has no meter \"%s\"", this->kernel()->getType(), cname.ptr());
        return false;
    }
    args.rval().setNumber(this->kernel()->getMeter(idx));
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
    const DSP::Kernel *kernel = this->kernel();
    for (int i = 0; i < kernel->getMeterCount(); i++) {
        v8::Local<v8::Value> v = v8::Number::New(cx, kernel->getMeter(i));
        if (!JSUtils::SetProperty(cx, o, kernel->getMeterName(i), v)) {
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
    v8::Local<v8::String> str = JSUtils::NewString(cx, this->kernel()->getType());
    if (str.IsEmpty()) {
        return false;
    }
    vp.setString(str);
    return true;
}

/*
    A Float32Array, or an array of them, one per channel : copied, the channels
    that are shorter than the longest one end with zeros. Throws otherwise.
*/
static bool ReadChannels(v8::Isolate *cx,
                         v8::Local<v8::Value> value,
                         const char *method,
                         std::vector<std::vector<float>> *channels)
{
    std::vector<v8::Local<v8::Float32Array>> arrays;
    bool isArray = false;

    if (value->IsFloat32Array()) {
        arrays.push_back(value.As<v8::Float32Array>());
    } else if (value->IsObject()) {
        v8::Local<v8::Object> list = value.As<v8::Object>();
        uint32_t count             = 0;

        if (!JSUtils::IsArrayObject(cx, list, &isArray)
            || (isArray && !JSUtils::GetArrayLength(cx, list, &count))) {
            return false;
        }
        for (uint32_t i = 0; i < count; i++) {
            v8::Local<v8::Value> channel;
            if (!JSUtils::GetElement(cx, list, i, &channel)) {
                return false;
            }
            if (!channel->IsFloat32Array()) {
                arrays.clear();
                break;
            }
            arrays.push_back(channel.As<v8::Float32Array>());
        }
    }

    if (arrays.empty()) {
        JSUtils::ReportError(cx, "%s() takes a Float32Array, or an array of them", method);
        return false;
    }
    if (arrays.size() > NIDIUM_DSP_MAX_CHANNELS) {
        JSUtils::ReportError(cx, "%s() takes %d channels at most", method, NIDIUM_DSP_MAX_CHANNELS);
        return false;
    }

    size_t length = 0;
    for (const auto &array : arrays) {
        length = std::max(length, array->Length());
    }
    if (length == 0) {
        JSUtils::ReportError(cx, "%s() was given no samples", method);
        return false;
    }

    channels->assign(arrays.size(), std::vector<float>(length, 0.f));
    for (size_t i = 0; i < arrays.size(); i++) {
        arrays[i]->CopyContents((*channels)[i].data(), length * sizeof(float));
    }

    return true;
}

/*
    setImpulse(Float32Array) or setImpulse([Float32Array, Float32Array...]) :
    the impulse of a convolver, one channel or one per output.
*/
bool JSAudioNodeDSP::JS_setImpulse(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node || strcmp(this->kernel()->getType(), "convolver") != 0) {
        JSUtils::ReportError(cx, "setImpulse() is a method of the convolver");
        return false;
    }

    std::vector<std::vector<float>> channels;
    if (!ReadChannels(cx, args.get(0), "setImpulse", &channels)) {
        return false;
    }
    std::vector<const float *> ptrs;
    for (const auto &channel : channels) {
        ptrs.push_back(channel.data());
    }

    DSPConvolver *conv = static_cast<DSPConvolver *>(this->kernel());
    if (!conv->setImpulse(ptrs.data(), static_cast<int>(ptrs.size()), channels[0].size())) {
        JSUtils::ReportError(cx, "Failed to set the impulse");
        return false;
    }
    args.rval().setUndefined();
    return true;
}

/*
    setSamples(Float32Array or [Float32Array...][, sampleRate]) : what a clip
    plays, copied. setSamples(clip) : what another clip has, shared with it.
    setSamples(null) : nothing.
*/
bool JSAudioNodeDSP::JS_setSamples(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Node || strcmp(this->kernel()->getType(), "clip") != 0) {
        JSUtils::ReportError(cx, "setSamples() is a method of the clip");
        return false;
    }

    DSPClip *clip              = static_cast<DSPClip *>(this->kernel());
    v8::Local<v8::Value> value = args.get(0);
    args.rval().setUndefined();

    if (value->IsNull()) {
        clip->setSamples(nullptr);
        return true;
    }

    JSAudioNodeDSP *other = value->IsObject() ? JSAudioNodeDSP::GetInstance(value.As<v8::Object>()) : nullptr;
    if (other) {
        if (!other->m_Node || strcmp(other->kernel()->getType(), "clip") != 0) {
            JSUtils::ReportError(cx, "setSamples() shares the samples of a clip");
            return false;
        }
        clip->setSamples(static_cast<DSPClip *>(other->kernel())->getSamples());
        return true;
    }

    auto samples        = std::make_shared<DSPClip::Samples>();
    samples->sampleRate = clip->sampleRate();
    if (!ReadChannels(cx, value, "setSamples", &samples->channels)
        || (!args.get(1)->IsUndefined() && !JSUtils::ToNumber(cx, args.get(1), &samples->sampleRate))) {
        return false;
    }
    if (!(samples->sampleRate >= 1000 && samples->sampleRate <= 768000)) {
        JSUtils::ReportError(cx, "The sample rate must be 1000 to 768000");
        return false;
    }
    samples->length = static_cast<int64_t>(samples->channels[0].size());
    clip->setSamples(std::move(samples));

    return true;
}

static DSPAnalyser *Analyser(v8::Isolate *cx, DSP::Kernel *kernel, const char *method)
{
    if (!kernel || strcmp(kernel->getType(), "analyser") != 0) {
        JSUtils::ReportError(cx, "%s() is a method of the analyser", method);
        return nullptr;
    }
    return static_cast<DSPAnalyser *>(kernel);
}

/*
    getSpectrum(Float32Array[, channel = -1[, smoothing = 0]]) : its length
    (a power of 2, up to 8192) magnitudes in dB, from 0 to the Nyquist
    frequency. Returns false if nothing could be read.
    With the array alone, of the length the audio thread keeps a spectrum of
    (keepSpectrum()) : a copy of that one.
*/
bool JSAudioNodeDSP::JS_getSpectrum(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, this->kernel(), "getSpectrum");
    if (!an) {
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject() || !args[0]->IsFloat32Array()) {
        JSUtils::ReportError(cx, "getSpectrum(Float32Array[, channel[, smoothing]])");
        return false;
    }
    if (args.length() == 1 && an->keptBins()
        && args[0].As<v8::TypedArray>()->Length() == static_cast<size_t>(an->keptBins())) {
        args.rval().setBoolean(
            an->readSpectrum(static_cast<float *>(JSUtils::ViewData(args[0].As<v8::Object>()))));
        return true;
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

/*
    keepSpectrum(bins[, channel = -1[, smoothing = 0]]) : the audio thread
    makes this spectrum after each block, and getSpectrum(array) copies it.
    keepSpectrum(0) : not anymore.
*/
bool JSAudioNodeDSP::JS_keepSpectrum(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, this->kernel(), "keepSpectrum");
    int bins, channel = -1;
    double smoothing = 0;

    if (!an || !ConvertArgs(cx, args, 1, &bins, &channel, &smoothing)) {
        return false;
    }
    if (!an->keepSpectrum(bins, channel, static_cast<float>(smoothing))) {
        JSUtils::ReportError(cx, "keepSpectrum() takes a power of 2, up to %d", DSP::Spectrum::kMaxBins);
        return false;
    }
    args.rval().setUndefined();

    return true;
}

/* getScope(Float32Array[, channel = -1[, trigger = true]]) : the last samples */
bool JSAudioNodeDSP::JS_getScope(v8::Isolate *cx, JSCallArgs &args)
{
    DSPAnalyser *an = Analyser(cx, this->kernel(), "getScope");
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
    DSPAnalyser *an = Analyser(cx, this->kernel(), "resetLoudness");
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
        CLASSMAPPER_FN(JSAudioNodeDSP, setSamples, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, getSpectrum, 1),
        CLASSMAPPER_FN(JSAudioNodeDSP, keepSpectrum, 1),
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
