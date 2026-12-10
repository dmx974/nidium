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

static AudioNodeInput *Input(JSContext *cx, AudioNodeDSP *node, const char *method)
{
    if (!node || strcmp(node->getType(), "input") != 0) {
        JS_ReportErrorUTF8(cx, "%s() is a method of the input node", method);
        return nullptr;
    }
    return static_cast<AudioNodeInput *>(node);
}

static bool SetString(JSContext *cx, JS::HandleObject obj, const char *name, const std::string &value)
{
    JS::RootedString str(cx, JSUtils::NewString(cx, value.c_str(), value.size()));
    if (!str) {
        return false;
    }
    JS::RootedValue v(cx, JS::StringValue(str));
    return JS_SetProperty(cx, obj, name, v);
}

static bool SetNumber(JSContext *cx, JS::HandleObject obj, const char *name, double value)
{
    JS::RootedValue v(cx, JS::NumberValue(value));
    return JS_SetProperty(cx, obj, name, v);
}

/* { id, name, backend, sampleRate, channels, period, latency } of the device played, or null */
static bool DeviceInfo(JSContext *cx, AudioInput *dev, JS::MutableHandleValue rval)
{
    if (dev == nullptr) {
        rval.setNull();
        return true;
    }
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));
    if (!obj || !SetString(cx, obj, "id", dev->id()) || !SetString(cx, obj, "name", dev->name())
        || !SetString(cx, obj, "backend", dev->backend())
        || !SetNumber(cx, obj, "sampleRate", dev->sampleRate())
        || !SetNumber(cx, obj, "channels", dev->channels())
        || !SetNumber(cx, obj, "period", dev->periodFrames())
        || !SetNumber(cx, obj, "latency", dev->deviceLatency())) {
        return false;
    }
    rval.setObject(*obj);
    return true;
}

/*
    open([id = "default"]) : plays the capture device |id| (an id of
    Audio.inputs(), "default", "loopback", "virtual[:options]"). Returns
    what device() returns, throws if it can't be opened.
*/
bool JSAudioNodeDSP::JS_open(JSContext *cx, JS::CallArgs &args)
{
    AudioNodeInput *input = Input(cx, this->dsp(), "open");
    if (!input) {
        return false;
    }
    std::string id = "default";
    if (args.length() > 0 && !args[0].isUndefined() && !args[0].isNull()) {
        JS::RootedString str(cx, JS::ToString(cx, args[0]));
        if (!str) {
            return false;
        }
        JSAutoByteString cid(cx, str);
        id = cid.ptr();
    }
    std::string error;
    if (!input->open(id, &error)) {
        JS_ReportErrorUTF8(cx, "Cannot open the input \"%s\" : %s", id.c_str(), error.c_str());
        return false;
    }
    return DeviceInfo(cx, input->device(), args.rval());
}

/* close() : stops playing the device (the node gives silence) */
bool JSAudioNodeDSP::JS_close(JSContext *cx, JS::CallArgs &args)
{
    AudioNodeInput *input = Input(cx, this->dsp(), "close");
    if (!input) {
        return false;
    }
    input->close();
    args.rval().setUndefined();
    return true;
}

/* device() : { id, name, backend, sampleRate, channels, period, latency }, or null */
bool JSAudioNodeDSP::JS_device(JSContext *cx, JS::CallArgs &args)
{
    AudioNodeInput *input = Input(cx, this->dsp(), "device");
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
bool JSAudioNodeDSP::JS_inject(JSContext *cx, JS::CallArgs &args)
{
    AudioNodeInput *input = Input(cx, this->dsp(), "inject");
    if (!input) {
        return false;
    }
    if (args.length() < 1 || !args[0].isObject() || !JS_IsFloat32Array(&args[0].toObject())) {
        JS_ReportErrorUTF8(cx, "inject(Float32Array[, channels[, loop]])");
        return false;
    }
    int channels = 1;
    if (args.length() > 1 && !JS::ToInt32(cx, args[1], &channels)) {
        return false;
    }
    if (channels < 1 || channels > 2) {
        JS_ReportErrorUTF8(cx, "inject() takes 1 or 2 channels");
        return false;
    }
    bool loop = args.length() > 2 && JS::ToBoolean(args[2]);

    AudioInput *dev = input->device();
    if (!dev) {
        args.rval().setBoolean(false);
        return true;
    }
    JS::RootedObject arr(cx, &args[0].toObject());
    std::vector<float> copy;
    {
        JS::AutoCheckCannotGC nogc;
        bool shared;
        const float *data = JS_GetFloat32ArrayData(arr, &shared, nogc);
        size_t n          = JS_GetTypedArrayLength(arr);
        copy.assign(data, data + n);
    }
    args.rval().setBoolean(dev->inject(copy.data(), copy.size() / channels, channels, loop));
    return true;
}

/* Audio.inputs() : [{ id, name, channels, sampleRate, isDefault }], the default one first */
bool JSAudio::JS_inputs(JSContext *cx, JS::CallArgs &args)
{
    std::vector<AudioInput::Device> list = AudioInput::List();
    JS::RootedObject arr(cx, JS::NewArrayObject(cx, list.size()));
    if (!arr) {
        return false;
    }
    for (size_t i = 0; i < list.size(); i++) {
        const AudioInput::Device &d = list[i];
        JS::RootedObject obj(cx, JS_NewPlainObject(cx));
        if (!obj || !SetString(cx, obj, "id", d.id) || !SetString(cx, obj, "name", d.name)
            || !SetNumber(cx, obj, "channels", d.channels) || !SetNumber(cx, obj, "sampleRate", d.sampleRate)) {
            return false;
        }
        JS::RootedValue isDefault(cx, JS::BooleanValue(d.isDefault));
        JS::RootedValue v(cx, JS::ObjectValue(*obj));
        if (!JS_SetProperty(cx, obj, "isDefault", isDefault) || !JS_SetElement(cx, arr, i, v)) {
            return false;
        }
    }
    args.rval().setObject(*arr);
    return true;
}

} // namespace Binding
} // namespace Nidium
