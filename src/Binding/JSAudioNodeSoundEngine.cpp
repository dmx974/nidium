/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSAudioNodeSoundEngine.h"

#include <algorithm>
#include <cstring>

#include "Binding/JSEvents.h"
#include "Binding/JSUtils.h"

using Nidium::AV::AudioSourceCustom;
using Nidium::AV::SoundEngine;

namespace Nidium {
namespace Binding {

struct JSAudioNodeSoundEngine::Boot
{
    JSAudioNodeSoundEngine *node;
    std::unique_ptr<SoundEngine> engine;
    int meterPeriod;
};

struct JSAudioNodeSoundEngine::Batch
{
    JSAudioNodeSoundEngine *node;
    std::vector<SoundEngine::Command> commands;
};

JSAudioNodeSoundEngine::JSAudioNodeSoundEngine(v8::Isolate *cx, unsigned int out)
{
    NIDIUM_PTHREAD_VAR_INIT(&m_ShutdownWait);
    this->createNode(Audio::CUSTOM_SOURCE, 0, out);
    this->createObject<JSAudioNodeSoundEngine>(cx);
    this->getNode<AudioSourceCustom>()->setProcessor(JSAudioNodeSoundEngine::Process, this);
}

JSAudioNodeSoundEngine::~JSAudioNodeSoundEngine()
{
    if (!this->isReleased()) {
        /* What waits for the audio thread refers to this node : it's run first */
        m_Node->callback(JSAudioNodeSoundEngine::OnShutdown, this, true);
        NIDIUM_PTHREAD_WAIT(&m_ShutdownWait);
        this->releaseNode();
    }
    this->cleanupMessages();
}

// {{{ Audio thread
void JSAudioNodeSoundEngine::OnShutdown(AudioNode *node, void *custom)
{
    JSAudioNodeSoundEngine *thiz = static_cast<JSAudioNodeSoundEngine *>(custom);

    static_cast<AudioSourceCustom *>(node)->setProcessor(nullptr, nullptr);
    NIDIUM_PTHREAD_SIGNAL(&thiz->m_ShutdownWait);
}

void JSAudioNodeSoundEngine::OnStart(AudioNode *node, void *custom)
{
    std::unique_ptr<Boot> boot(static_cast<Boot *>(custom));
    JSAudioNodeSoundEngine *thiz = boot->node;

    thiz->m_Engine      = std::move(boot->engine);
    thiz->m_MeterPeriod = boot->meterPeriod;
    thiz->postMessage(static_cast<uint64_t>(thiz->m_Engine->getLatency()), kMessage_Ready);
}

void JSAudioNodeSoundEngine::OnSend(AudioNode *node, void *custom)
{
    std::unique_ptr<Batch> batch(static_cast<Batch *>(custom));

    if (SoundEngine *engine = batch->node->m_Engine.get()) {
        for (SoundEngine::Command &command : batch->commands) {
            engine->run(command);
        }
    }
}

void JSAudioNodeSoundEngine::Process(const struct NodeEvent *ev)
{
    JSAudioNodeSoundEngine *thiz = static_cast<JSAudioNodeSoundEngine *>(ev->custom);
    SoundEngine *engine          = thiz->m_Engine.get();
    const int frames             = static_cast<int>(ev->size);

    if (!engine) {
        memset(ev->data[0], 0, frames * sizeof(float));
        memset(ev->data[1], 0, frames * sizeof(float));
        return;
    }

    engine->process(ev->data[0], ev->data[1], frames);

    if (thiz->m_MeterPeriod <= 0) {
        return;
    }
    thiz->m_MeterCount += frames;
    if (thiz->m_MeterCount >= thiz->m_MeterPeriod) {
        thiz->m_MeterCount        = 0;
        SoundEngine::Meter *meter = new SoundEngine::Meter();
        engine->meter(meter);
        if (!thiz->postMessage(meter, kMessage_Meter)) {
            delete meter;
        }
    }
}
// }}}

// {{{ Messages
void JSAudioNodeSoundEngine::fireData(v8::Local<v8::Object> data)
{
    v8::Isolate *cx = this->getJSContext();
    JSObjectBuilder ev(cx, JSEvents::CreateEventObject(cx));

    ev.set("data", data);
    this->fireJSEvent("message", ev.jsval());
}

void JSAudioNodeSoundEngine::onMessage(const Core::SharedMessages::Message &msg)
{
    v8::Isolate *cx = this->getJSContext();
    JSObjectBuilder data(cx);

    if (msg.event() == kMessage_Ready) {
        data.set("ready", true);
        data.set("names", SoundJS::Names(cx));
        data.set("latency", static_cast<int32_t>(msg.dataUInt()));
    } else {
        std::unique_ptr<SoundEngine::Meter> meter(static_cast<SoundEngine::Meter *>(msg.dataPtr()));
        data.set("meter", SoundJS::Report(cx, *meter));
    }
    if (!this->isReleased()) {
        this->fireData(data.obj());
    }
}

void JSAudioNodeSoundEngine::onMessageLost(const Core::SharedMessages::Message &msg)
{
    if (msg.event() == kMessage_Meter) {
        delete static_cast<SoundEngine::Meter *>(msg.dataPtr());
    }
}
// }}}

// {{{ Natives
JSFunctionSpec *JSAudioNodeSoundEngine::ListMethods()
{
    static JSFunctionSpec funcs[]
        = { CLASSMAPPER_FN(JSAudioNodeSoundEngine, start, 0), CLASSMAPPER_FN(JSAudioNodeSoundEngine, send, 1),
            CLASSMAPPER_FN(JSAudioNodeSoundEngine, play, 0), CLASSMAPPER_FN(JSAudioNodeSoundEngine, pause, 0),
            JS_FS_END };
    return funcs;
}

/* start({ voices, modal, spatial, seed, meter }) : once */
bool JSAudioNodeSoundEngine::JS_start(v8::Isolate *cx, JSCallArgs &args)
{
    if (m_Started) {
        return JSUtils::ReportError(cx, "start() : the engine runs already");
    }

    SoundEngine::Options options;
    int32_t meterPeriod = 0;
    if (!SoundJS::ReadOptions(cx, args[0], &options)) {
        return false;
    }
    if (args[0]->IsObject()) {
        v8::Local<v8::Value> meter;
        if (!JSUtils::GetProperty(cx, args[0].As<v8::Object>(), "meter", &meter)
            || !JSUtils::ToInt32(cx, meter, &meterPeriod)) {
            return false;
        }
    }

    const double sampleRate = this->getAudioContext()->m_Audio->m_OutputParameters->m_SampleRate;
    m_Started               = true;
    m_Node->callback(
        JSAudioNodeSoundEngine::OnStart,
        new Boot{ this, std::unique_ptr<SoundEngine>(new SoundEngine(sampleRate, options)), meterPeriod });
    return true;
}

/* send(commands) : one, or a list. They are the ones of SoundCore.js */
bool JSAudioNodeSoundEngine::JS_send(v8::Isolate *cx, JSCallArgs &args)
{
    std::unique_ptr<Batch> batch(new Batch{ this, {} });

    if (!SoundJS::ReadCommands(cx, args[0], &batch->commands)) {
        return false;
    }
    if (!batch->commands.empty()) {
        m_Node->callback(JSAudioNodeSoundEngine::OnSend, batch.release());
    }
    return true;
}

bool JSAudioNodeSoundEngine::JS_play(v8::Isolate *cx, JSCallArgs &args)
{
    this->getNode<AudioSourceCustom>()->play();
    return true;
}

bool JSAudioNodeSoundEngine::JS_pause(v8::Isolate *cx, JSCallArgs &args)
{
    this->getNode<AudioSourceCustom>()->pause();
    return true;
}
// }}}

} // namespace Binding
} // namespace Nidium
