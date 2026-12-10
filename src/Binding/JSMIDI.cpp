/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSMIDI.h"

#include <string.h>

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
bool JSMIDI::JS_inputs(JSContext *cx, JS::CallArgs &args)
{
    std::vector<MIDIInput::Device> list = MIDIInput::List();

    JS::RootedObject arr(cx, JS::NewArrayObject(cx, 0));
    if (!arr) {
        return false;
    }
    for (size_t i = 0; i < list.size(); i++) {
        JS::RootedObject o(cx, JS_NewPlainObject(cx));
        JS::RootedString name(cx, JSUtils::NewString(cx, list[i].name.c_str()));
        if (!o || !name) {
            return false;
        }
        JS::RootedValue v(cx, JS::Int32Value(list[i].id));
        if (!JS_SetProperty(cx, o, "id", v)) return false;
        v.setString(name);
        if (!JS_SetProperty(cx, o, "name", v)) return false;
        if (!JS_DefineElement(cx, arr, static_cast<uint32_t>(i), o, JSPROP_ENUMERATE)) {
            return false;
        }
    }
    args.rval().setObject(*arr);
    return true;
}

/* open(id), open(name), open("virtual") : a MIDIInput, or null */
bool JSMIDI::JS_open(JSContext *cx, JS::CallArgs &args)
{
    if (args.length() < 1) {
        JS_ReportErrorUTF8(cx, "open(id or name)");
        return false;
    }

    int id = -2;
    if (args[0].isString()) {
        JS::RootedString str(cx, args[0].toString());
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
        if (!JS::ToInt32(cx, args[0], &id)) {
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

    JS::RootedObject obj(cx, JSMIDIInput::CreateObject(cx, jinput));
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

void JSMIDI::RegisterObject(JSContext *cx)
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
    JSContext *cx  = m_Cx;

    JS::RootedObject ev(cx, JSEvents::CreateEventObject(cx));
    JS::RootedObject data(cx, JS::NewArrayObject(cx, m->size));
    if (!ev || !data) {
        delete m;
        return;
    }
    for (int b = 0; b < m->size; b++) {
        JS_DefineElement(cx, data, b, m->data[b], JSPROP_ENUMERATE);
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

    JS::RootedValue v(cx, JS::ObjectValue(*data));
    JS_SetProperty(cx, ev, "data", v);
    v.setNumber(time);
    JS_SetProperty(cx, ev, "time", v);
    v.setNumber(m->time * 1000);
    JS_SetProperty(cx, ev, "timestamp", v);
    v.setInt32(m->data[0] & 0xF0);
    JS_SetProperty(cx, ev, "command", v);
    v.setInt32(m->data[0] < 0xF0 ? (m->data[0] & 0x0F) : -1);
    JS_SetProperty(cx, ev, "channel", v);
    delete m;

    JS::RootedValue evv(cx, JS::ObjectValue(*ev));
    this->fireJSEvent("message", &evv);
}

/* close() : stops the input, it fires nothing more */
bool JSMIDIInput::JS_close(JSContext *cx, JS::CallArgs &args)
{
    if (m_Input) {
        this->closeInput();
        this->unroot();
    }
    args.rval().setUndefined();
    return true;
}

static JSAudioNodeCustomBase *CustomNode(JSContext *cx, JS::HandleValue v)
{
    if (!v.isObject()) {
        return nullptr;
    }
    JS::RootedObject obj(cx, &v.toObject());
    JSAudioNodeCustomBase *node = JSAudioNodeCustom::GetInstance(obj);
    if (!node) {
        node = JSAudioNodeCustomSource::GetInstance(obj);
    }
    return node;
}

/* connect(customNode[, latency]) : |latency| in seconds, see JSAudioNodeCustomBase */
bool JSMIDIInput::JS_connect(JSContext *cx, JS::CallArgs &args)
{
    JSAudioNodeCustomBase *node = args.length() > 0 ? CustomNode(cx, args[0]) : nullptr;
    if (!node) {
        JS_ReportErrorUTF8(cx, "connect() takes a custom node (\"custom\" or \"custom-source\")");
        return false;
    }
    if (!m_Input) {
        JS_ReportErrorUTF8(cx, "The input is closed");
        return false;
    }
    if (args.length() > 1 && !args[1].isUndefined()) {
        double latency;
        if (!JS::ToNumber(cx, args[1], &latency)) {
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

bool JSMIDIInput::JS_disconnect(JSContext *cx, JS::CallArgs &args)
{
    JSAudioNodeCustomBase *node = args.length() > 0 ? CustomNode(cx, args[0]) : nullptr;
    if (node && m_Input) {
        m_Input->disconnect(node->getMIDIQueue());
    }
    args.rval().setUndefined();
    return true;
}

/* inject([bytes][, timestamp]) : as if the device sent it (timestamp : ms, see the events) */
bool JSMIDIInput::JS_inject(JSContext *cx, JS::CallArgs &args)
{
    if (!m_Input) {
        JS_ReportErrorUTF8(cx, "The input is closed");
        return false;
    }
    if (args.length() < 1 || !args[0].isObject()) {
        JS_ReportErrorUTF8(cx, "inject([status, data1, data2][, timestamp])");
        return false;
    }
    JS::RootedObject arr(cx, &args[0].toObject());
    uint32_t len;
    if (!JS::GetArrayLength(cx, arr, &len)) {
        return false;
    }
    uint8_t bytes[3] = { 0, 0, 0 };
    for (uint32_t i = 0; i < len && i < 3; i++) {
        JS::RootedValue v(cx);
        int32_t b;
        if (!JS_GetElement(cx, arr, i, &v) || !JS::ToInt32(cx, v, &b)) {
            return false;
        }
        bytes[i] = static_cast<uint8_t>(b);
    }
    double time = -1;
    if (args.length() > 1 && !args[1].isUndefined()) {
        if (!JS::ToNumber(cx, args[1], &time)) {
            return false;
        }
        time /= 1000;
    }
    m_Input->inject(bytes, std::min<uint32_t>(len, 3), time);
    args.rval().setUndefined();
    return true;
}

bool JSMIDIInput::JSGetter_name(JSContext *cx, JS::MutableHandleValue vp)
{
    if (!m_Input) {
        vp.setNull();
        return true;
    }
    JS::RootedString str(cx, JSUtils::NewString(cx, m_Input->name().c_str()));
    if (!str) {
        return false;
    }
    vp.setString(str);
    return true;
}

bool JSMIDIInput::JSGetter_id(JSContext *cx, JS::MutableHandleValue vp)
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

void JSMIDIInput::RegisterObject(JSContext *cx)
{
    JSMIDIInput::ExposeClass<0>(cx, "MIDIInput");
}
// }}}

} // namespace Binding
} // namespace Nidium
