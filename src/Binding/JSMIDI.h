/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsmidi_h__
#define binding_jsmidi_h__

#include "AV/MIDI.h"
#include "Core/Messages.h"
#include "Binding/ClassMapperWithEvents.h"

namespace Nidium {
namespace Binding {

/*
    MIDI.inputs() : the inputs of the system. MIDI.open(id or name, or
    "virtual") : a MIDIInput, which fires "message" for each message, and
    gives them to the custom nodes connected to it.
*/
class JSMIDI : public ClassMapper<JSMIDI>
{
public:
    static JSFunctionSpec *ListMethods();
    static void RegisterObject(v8::Isolate *cx);

protected:
    NIDIUM_DECL_JSCALL(inputs);
    NIDIUM_DECL_JSCALL(open);
};

class JSMIDIInput : public ClassMapperWithEvents<JSMIDIInput>,
                    public Core::Messages,
                    public AV::MIDIInput::Listener
{
public:
    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();
    static void RegisterObject(v8::Isolate *cx);

    JSMIDIInput(int id) : m_Id(id)
    {
    }
    virtual ~JSMIDIInput();

    /* Takes |input| */
    void setInput(AV::MIDIInput *input)
    {
        m_Input = input;
    }

    void onMIDIMessage(const AV::MIDIMessage &msg) override;
    void onMessage(const Core::SharedMessages::Message &msg) override;
    void onMessageLost(const Core::SharedMessages::Message &msg) override;

protected:
    NIDIUM_DECL_JSCALL(close);
    NIDIUM_DECL_JSCALL(connect);
    NIDIUM_DECL_JSCALL(disconnect);
    NIDIUM_DECL_JSCALL(inject);

    NIDIUM_DECL_JSGETTER(name);
    NIDIUM_DECL_JSGETTER(id);

private:
    void closeInput();

    AV::MIDIInput *m_Input = nullptr;
    int m_Id;
};

} // namespace Binding
} // namespace Nidium

#endif
