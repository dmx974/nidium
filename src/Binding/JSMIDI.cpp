/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSMIDI.h"

#include <string.h>
#include <algorithm>

#include "Binding/JSAudioContext.h"
#include "Binding/JSAudioNode.h"
#include "Binding/JSEvents.h"
#include "Binding/JSUtils.h"

using namespace Nidium::AV;

namespace Nidium {
namespace Binding {

static const int kMIDIEvent_Message = 1;

// {{{ JSMIDI
/* [{ id, name }] */
bool JSMIDI::JS_inputs(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<MIDIInput::Device> list = MIDIInput::List();

    v8::Local<v8::Object> arr = JSUtils::NewArray(cx, 0);
    if (arr.IsEmpty()) {
        return false;
    }
    for (size_t i = 0; i < list.size(); i++) {
        v8::Local<v8::Object> o = JSUtils::NewObject(cx);
        v8::Local<v8::String> name = JSUtils::NewString(cx, list[i].name.c_str());
        if (o.IsEmpty() || name.IsEmpty()) {
            return false;
        }
        v8::Local<v8::Value> v = v8::Integer::New(cx, list[i].id);
        if (!JSUtils::SetProperty(cx, o, "id", v)) return false;
        v = name;
        if (!JSUtils::SetProperty(cx, o, "name", v)) return false;
        if (!JSUtils::DefineElement(cx, arr, static_cast<uint32_t>(i), o)) {
            return false;
        }
    }
    args.rval().setObject(arr);
    return true;
}

/* open(id), open(name), open("virtual") : a MIDIInput, or null */
bool JSMIDI::JS_open(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 1) {
        JSUtils::ReportError(cx, "open(id or name)");
        return false;
    }

    int id = -2;
    if (args[0]->IsString()) {
        v8::Local<v8::String> str = args[0].As<v8::String>();
        JSAutoByteString name(cx, str);
        if (strcmp(name.ptr(), "virtual") == 0) {
            id = -1;
        } else {
            for (const MIDIInput::Device &d : MIDIInput::List()) {
                if (d.name == name.ptr()) {
                    id = d.id;
                    break;
                }
            }
        }
    } else {
        if (!JSUtils::ToInt32(cx, args[0], &id)) {
            return false;
        }
        if (id < 0) {
            id = -2;
        }
    }
    if (id == -2) {
        args.rval().setNull();
        return true;
    }

    JSMIDIInput *jinput = new JSMIDIInput(id);
    MIDIInput *input    = MIDIInput::Open(id, jinput);
    if (!input) {
        delete jinput;
        args.rval().setNull();
        return true;
    }
    jinput->setInput(input);

    v8::Local<v8::Object> obj = JSMIDIInput::CreateObject(cx, jinput);
    /* Open : it waits for messages */
    jinput->root();
    args.rval().setObjectOrNull(obj);
    return true;
}

JSFunctionSpec *JSMIDI::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSMIDI, inputs, 0),
        CLASSMAPPER_FN(JSMIDI, open, 1),
        JS_FS_END
    };
    return funcs;
}

void JSMIDI::RegisterObject(v8::Isolate *cx)
{
    JSMIDI::ExposeClass(cx, "NidiumMIDI");
    JSMIDI::CreateUniqueInstance(cx, new JSMIDI(), "MIDI");
}
// }}}

// {{{ JSMIDIInput
JSMIDIInput::~JSMIDIInput()
{
    this->closeInput();
    this->cleanupMessages();
}

void JSMIDIInput::closeInput()
{
    /* Stops the device : no message after it */
    delete m_Input;
    m_Input = nullptr;
}

/* On the thread of the device */
void JSMIDIInput::onMIDIMessage(const MIDIMessage &msg)
{
    MIDIMessage *copy = new MIDIMessage(msg);
    if (!this->postMessage(copy, kMIDIEvent_Message)) {
        delete copy;
    }
}

void JSMIDIInput::onMessageLost(const Core::SharedMessages::Message &msg)
{
    if (msg.event() == kMIDIEvent_Message) {
        delete static_cast<MIDIMessage *>(msg.dataPtr());
    }
}

void JSMIDIInput::onMessage(const Core::SharedMessages::Message &msg)
{
    if (msg.event() != kMIDIEvent_Message) {
        return;
    }
    MIDIMessage *m = static_cast<MIDIMessage *>(msg.dataPtr());
    v8::Isolate *cx  = m_Cx;

    v8::Local<v8::Object> ev = JSEvents::CreateEventObject(cx);
    v8::Local<v8::Object> data = JSUtils::NewArray(cx, m->size);
    if (ev.IsEmpty() || data.IsEmpty()) {
        delete m;
        return;
    }
    for (int b = 0; b < m->size; b++) {
        JSUtils::DefineElement(cx, data, b,
                               v8::Integer::New(cx, m->data[b]));
    }

    /* The time on the timeline of the graph (dsp.currentTime), -1 without one */
    double time            = -1;
    JSAudioContext *actx   = JSAudioContext::GetContext();
    if (actx && actx->m_Audio) {
        double at = actx->m_Audio->sampleTimeAt(m->time);
        if (at >= 0) {
            time = at / actx->m_Audio->m_OutputParameters->m_SampleRate;
        }
    }

    v8::Local<v8::Value> v = data;
    JSUtils::SetProperty(cx, ev, "data", v);
    v = v8::Number::New(cx, time);
    JSUtils::SetProperty(cx, ev, "time", v);
    v = v8::Number::New(cx, m->time * 1000);
    JSUtils::SetProperty(cx, ev, "timestamp", v);
    v = v8::Integer::New(cx, m->data[0] & 0xF0);
    JSUtils::SetProperty(cx, ev, "command", v);
    v = v8::Integer::New(cx, m->data[0] < 0xF0 ? (m->data[0] & 0x0F) : -1);
    JSUtils::SetProperty(cx, ev, "channel", v);
    delete m;

    v8::Local<v8::Value> evv = ev;
    this->fireJSEvent("message", evv);
}

/* close() : stops the input, it fires nothing more */
bool JSMIDIInput::JS_close(v8::Isolate *cx, JSCallArgs &args)
{
    if (m_Input) {
        this->closeInput();
        this->unroot();
    }
    args.rval().setUndefined();
    return true;
}

static JSAudioNodeCustomBase *CustomNode(v8::Isolate *cx, v8::Local<v8::Value> v)
{
    if (!v->IsObject()) {
        return nullptr;
    }
    v8::Local<v8::Object> obj = v.As<v8::Object>();
    JSAudioNodeCustomBase *node = JSAudioNodeCustom::GetInstance(obj);
    if (!node) {
        node = JSAudioNodeCustomSource::GetInstance(obj);
    }
    return node;
}

/* connect(customNode[, latency]) : |latency| in seconds, see JSAudioNodeCustomBase */
bool JSMIDIInput::JS_connect(v8::Isolate *cx, JSCallArgs &args)
{
    JSAudioNodeCustomBase *node = args.length() > 0 ? CustomNode(cx, args[0]) : nullptr;
    if (!node) {
        JSUtils::ReportError(cx, "connect() takes a custom node (\"custom\" or \"custom-source\")");
        return false;
    }
    if (!m_Input) {
        JSUtils::ReportError(cx, "The input is closed");
        return false;
    }
    if (args.length() > 1 && !args[1]->IsUndefined()) {
        double latency;
        if (!JSUtils::ToNumber(cx, args[1], &latency)) {
            return false;
        }
        JSAudioContext *actx = JSAudioContext::GetContext();
        double sr = actx && actx->m_Audio ? actx->m_Audio->m_OutputParameters->m_SampleRate : 48000;
        node->setMIDILatency(static_cast<int>(std::max(0.0, latency) * sr + 0.5));
    }
    m_Input->connect(node->getMIDIQueue());
    args.rval().setUndefined();
    return true;
}

bool JSMIDIInput::JS_disconnect(v8::Isolate *cx, JSCallArgs &args)
{
    JSAudioNodeCustomBase *node = args.length() > 0 ? CustomNode(cx, args[0]) : nullptr;
    if (node && m_Input) {
        m_Input->disconnect(node->getMIDIQueue());
    }
    args.rval().setUndefined();
    return true;
}

/* inject([bytes][, timestamp]) : as if the device sent it (timestamp : ms, see the events) */
bool JSMIDIInput::JS_inject(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_Input) {
        JSUtils::ReportError(cx, "The input is closed");
        return false;
    }
    if (args.length() < 1 || !args[0]->IsObject()) {
        JSUtils::ReportError(cx, "inject([status, data1, data2][, timestamp])");
        return false;
    }
    v8::Local<v8::Object> arr = args[0].As<v8::Object>();
    uint32_t len;
    if (!JSUtils::GetArrayLength(cx, arr, &len)) {
        return false;
    }
    uint8_t bytes[3] = { 0, 0, 0 };
    for (uint32_t i = 0; i < len && i < 3; i++) {
        v8::Local<v8::Value> v;
        int32_t b;
        if (!JSUtils::GetElement(cx, arr, i, &v) || !JSUtils::ToInt32(cx, v, &b)) {
            return false;
        }
        bytes[i] = static_cast<uint8_t>(b);
    }
    double time = -1;
    if (args.length() > 1 && !args[1]->IsUndefined()) {
        if (!JSUtils::ToNumber(cx, args[1], &time)) {
            return false;
        }
        time /= 1000;
    }
    m_Input->inject(bytes, std::min<uint32_t>(len, 3), time);
    args.rval().setUndefined();
    return true;
}

bool JSMIDIInput::JSGetter_name(v8::Isolate *cx, JSRval vp)
{
    if (!m_Input) {
        vp.setNull();
        return true;
    }
    v8::Local<v8::String> str = JSUtils::NewString(cx, m_Input->name().c_str());
    if (str.IsEmpty()) {
        return false;
    }
    vp.setString(str);
    return true;
}

bool JSMIDIInput::JSGetter_id(v8::Isolate *cx, JSRval vp)
{
    vp.setInt32(m_Id);
    return true;
}

JSFunctionSpec *JSMIDIInput::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSMIDIInput, close, 0),
        CLASSMAPPER_FN(JSMIDIInput, connect, 1),
        CLASSMAPPER_FN(JSMIDIInput, disconnect, 1),
        CLASSMAPPER_FN(JSMIDIInput, inject, 1),
        JS_FS_END
    };
    return funcs;
}

JSPropertySpec *JSMIDIInput::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_G(JSMIDIInput, name),
        CLASSMAPPER_PROP_G(JSMIDIInput, id),
        JS_PS_END
    };
    return props;
}

void JSMIDIInput::RegisterObject(v8::Isolate *cx)
{
    JSMIDIInput::ExposeClass<0>(cx, "MIDIInput");
}
// }}}

} // namespace Binding
} // namespace Nidium
