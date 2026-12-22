/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsaudionodesoundengine_h__
#define binding_jsaudionodesoundengine_h__

#include <memory>

#include "Binding/ClassMapperWithEvents.h"
#include "Binding/JSAudioNode.h"
#include "Binding/JSSoundEngine.h"
#include "Core/Messages.h"

namespace Nidium {
namespace Binding {

/*
    The "sound-engine" node : a source whose blocks are made by AV::SoundEngine, without any JS on the audio
    thread. It's what Sound.js plays with (src/Embed/lib/Sound.js).

        const node = dsp.createNode("sound-engine", 0, 2);
        node.start({ voices, seed, meter });    // meter : samples between two reports, 0 for none
        node.send([commands]);                  // run in order, before the next block
        node.play(); node.pause();
        node.addEventListener("message", (e) => e.data);    // { ready, names, latency }, then { meter }

    The commands are converted by send(), on the main thread. The engine belongs to the audio thread once
    start() gave it.
*/
class JSAudioNodeSoundEngine : public ClassMapperWithEvents<JSAudioNodeSoundEngine>,
                               public JSAudioNode,
                               public Core::Messages
{
public:
    JSAudioNodeSoundEngine(v8::Isolate *cx, unsigned int out);
    virtual ~JSAudioNodeSoundEngine();

    static void RegisterObject(v8::Isolate *cx)
    {
        JSAudioNodeSoundEngine::ExposeClass<0>(cx, "AudioNodeSoundEngine");
    }
    static JSFunctionSpec *ListMethods();

    void onMessage(const Core::SharedMessages::Message &msg) override;
    void onMessageLost(const Core::SharedMessages::Message &msg) override;

protected:
    NIDIUM_DECL_JSCALL(start);
    NIDIUM_DECL_JSCALL(send);
    NIDIUM_DECL_JSCALL(play);
    NIDIUM_DECL_JSCALL(pause);

private:
    enum
    {
        kMessage_Ready,
        kMessage_Meter
    };

    struct Boot;
    struct Batch;

    /* On the audio thread */
    static void OnStart(AudioNode *node, void *custom);
    static void OnSend(AudioNode *node, void *custom);
    static void OnShutdown(AudioNode *node, void *custom);
    static void Process(const struct NodeEvent *ev);

    void fireData(v8::Local<v8::Object> data);

    bool m_Started = false;
    /* These are the ones of the audio thread */
    std::unique_ptr<AV::SoundEngine> m_Engine;
    int m_MeterPeriod = 0;
    int m_MeterCount  = 0;

    NIDIUM_PTHREAD_VAR_DECL(m_ShutdownWait)
};

} // namespace Binding
} // namespace Nidium

#endif
