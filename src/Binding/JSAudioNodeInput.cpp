/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    The methods of the "input" node (JSAudioNodeDSP of the type "input",
    AV::AudioNodeInput) and Audio.inputs() : the capture devices. See
    docs/en/guide/media/audio.md, "Audio input".
*/
#include "Binding/JSAudioNodeDSP.h"
#include "Binding/JSAudio.h"
#include "Binding/JSUtils.h"

#include <string.h>
#include <vector>

#include "AV/AudioInput.h"
#include "AV/AudioNodeInput.h"

using namespace Nidium::AV;

namespace Nidium {
namespace Binding {

static InputKernel *Input(v8::Isolate *cx, DSP::Kernel *kernel, const char *method)
{
    if (!kernel || strcmp(kernel->getType(), "input") != 0) {
        JSUtils::ReportError(cx, "%s() is a method of the input node", method);
        return nullptr;
    }
    return static_cast<InputKernel *>(kernel);
}

static bool SetString(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name, const std::string &value)
{
    v8::Local<v8::String> str = JSUtils::NewString(cx, value.c_str(), value.size());
    if (str.IsEmpty()) {
        return false;
    }
    v8::Local<v8::Value> v = v8::Local<v8::Value>(str);
    return JSUtils::SetProperty(cx, obj, name, v);
}

static bool SetNumber(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name, double value)
{
    v8::Local<v8::Value> v = v8::Number::New(cx, value);
    return JSUtils::SetProperty(cx, obj, name, v);
}

/* { id, name, backend, sampleRate, channels, period, latency } of the device played, or null */
static bool DeviceInfo(v8::Isolate *cx, AudioInput *dev, JSRval rval)
{
    if (dev == nullptr) {
        rval.setNull();
        return true;
    }
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    if (obj.IsEmpty() || !SetString(cx, obj, "id", dev->id()) || !SetString(cx, obj, "name", dev->name())
        || !SetString(cx, obj, "backend", dev->backend())
        || !SetNumber(cx, obj, "sampleRate", dev->sampleRate())
        || !SetNumber(cx, obj, "channels", dev->channels())
        || !SetNumber(cx, obj, "period", dev->periodFrames())
        || !SetNumber(cx, obj, "latency", dev->deviceLatency())) {
        return false;
    }
    rval.setObject(obj);
    return true;
}

/*
    open([id = "default"]) : plays the capture device |id| (an id of
    Audio.inputs(), "default", "loopback", "virtual[:options]"). Returns
    what device() returns, throws if it can't be opened.
*/
bool JSAudioNodeDSP::JS_open(v8::Isolate *cx, JSCallArgs &args)
{
    InputKernel *input = Input(cx, this->kernel(), "open");
    if (!input) {
        return false;
    }
    std::string id = "default";
    if (args.length() > 0 && !args[0]->IsUndefined() && !args[0]->IsNull()) {
        v8::Local<v8::String> str = JSUtils::ToString(cx, args[0]);
        if (str.IsEmpty()) {
            return false;
        }
        JSAutoByteString cid(cx, str);
        id = cid.ptr();
    }
    std::string error;
    if (!input->open(id, &error)) {
        JSUtils::ReportError(cx, "Cannot open the input \"%s\" : %s", id.c_str(), error.c_str());
        return false;
    }
    return DeviceInfo(cx, input->device(), args.rval());
}

/* close() : stops playing the device (the node gives silence) */
bool JSAudioNodeDSP::JS_close(v8::Isolate *cx, JSCallArgs &args)
{
    InputKernel *input = Input(cx, this->kernel(), "close");
    if (!input) {
        return false;
    }
    input->close();
    args.rval().setUndefined();
    return true;
}

/* device() : { id, name, backend, sampleRate, channels, period, latency }, or null */
bool JSAudioNodeDSP::JS_device(v8::Isolate *cx, JSCallArgs &args)
{
    InputKernel *input = Input(cx, this->kernel(), "device");
    if (!input) {
        return false;
    }
    return DeviceInfo(cx, input->device(), args.rval());
}

/*
    inject(Float32Array[, channels = 1[, loop = false]]) : the virtual device
    plays these samples (|channels| interleaved), once after what it was
    given before, or in a loop. False for a real device.
*/
bool JSAudioNodeDSP::JS_inject(v8::Isolate *cx, JSCallArgs &args)
{
    InputKernel *input = Input(cx, this->kernel(), "inject");
    if (!input) {
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject() || !args[0]->IsFloat32Array()) {
        JSUtils::ReportError(cx, "inject(Float32Array[, channels[, loop]])");
        return false;
    }
    int channels = 1;
    if (args.length() > 1 && !JSUtils::ToInt32(cx, args[1], &channels)) {
        return false;
    }
    if (channels < 1 || channels > 2) {
        JSUtils::ReportError(cx, "inject() takes 1 or 2 channels");
        return false;
    }
    bool loop = args.length() > 2 && JSUtils::ToBoolean(cx, args[2]);

    AudioInput *dev = input->device();
    if (!dev) {
        args.rval().setBoolean(false);
        return true;
    }
    v8::Local<v8::Object> arr = args[0].As<v8::Object>();
    std::vector<float> copy;
    {
        const float *data = static_cast<float *>(JSUtils::ViewData(arr));
        size_t n          = arr.As<v8::TypedArray>()->Length();
        copy.assign(data, data + n);
    }
    args.rval().setBoolean(dev->inject(copy.data(), copy.size() / channels, channels, loop));
    return true;
}

/* Audio.inputs() : [{ id, name, channels, sampleRate, isDefault }], the default one first */
bool JSAudio::JS_inputs(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<AudioInput::Device> list = AudioInput::List();
    v8::Local<v8::Object> arr = JSUtils::NewArray(cx, static_cast<uint32_t>(list.size()));
    if (arr.IsEmpty()) {
        return false;
    }
    for (size_t i = 0; i < list.size(); i++) {
        const AudioInput::Device &d = list[i];
        v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
        if (obj.IsEmpty() || !SetString(cx, obj, "id", d.id) || !SetString(cx, obj, "name", d.name)
            || !SetNumber(cx, obj, "channels", d.channels) || !SetNumber(cx, obj, "sampleRate", d.sampleRate)) {
            return false;
        }
        v8::Local<v8::Value> isDefault = v8::Boolean::New(cx, d.isDefault);
        v8::Local<v8::Value> v = obj;
        if (!JSUtils::SetProperty(cx, obj, "isDefault", isDefault) || !JSUtils::SetElement(cx, arr, static_cast<uint32_t>(i), v)) {
            return false;
        }
    }
    args.rval().setObject(arr);
    return true;
}

} // namespace Binding
} // namespace Nidium
