/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_midi_h__
#define av_midi_h__

#include <stdint.h>
#include <atomic>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace Nidium {
namespace AV {

class Audio;

/*
    MIDI input. A device is read by a thread of the system (winmm on Windows ;
    CoreMIDI and ALSA can follow behind the same MIDIInput), which stamps each
    message with the time it arrived (MIDIClock::Now(), seconds) and gives it
    to the listener of the input (the main thread, through its messages) and
    to the queues connected to it (custom nodes : the audio thread reads them).
*/
struct MIDIMessage
{
    /* MIDIClock::Now() when it arrived */
    double time;
    uint8_t data[3];
    uint8_t size;
};

namespace MIDIClock {
/* Seconds, monotonic, the clock of the timestamps */
double Now();
} // namespace MIDIClock

/*
    The messages for one custom node : any number of inputs write (under a
    lock, on the threads of the devices), the audio thread reads without
    locking. A message that doesn't fit is dropped (and counted).
*/
class MIDIQueue
{
public:
    static const int kSize = 1024;

    bool push(const MIDIMessage &msg);
    bool pop(MIDIMessage *msg);
    /* The node is gone : the inputs forget the queue */
    void close()
    {
        m_Closed.store(true);
    }
    bool closed() const
    {
        return m_Closed.load();
    }
    uint32_t dropped() const
    {
        return m_Dropped.load();
    }

private:
    MIDIMessage m_Ring[kSize];
    std::atomic<uint32_t> m_Write{ 0 };
    std::atomic<uint32_t> m_Read{ 0 };
    std::atomic<uint32_t> m_Dropped{ 0 };
    std::atomic<bool> m_Closed{ false };
    std::mutex m_PushLock;
};

class MIDIInput
{
public:
    struct Device
    {
        int id;
        std::string name;
    };

    class Listener
    {
    public:
        virtual ~Listener()
        {
        }
        /* On the thread of the device */
        virtual void onMIDIMessage(const MIDIMessage &msg) = 0;
    };

    /* The inputs of the system */
    static std::vector<Device> List();

    /*
        Opens the device |id| (List()), or a virtual input with id -1 (fed by
        inject() : tests, or messages that come from elsewhere). nullptr if it
        can't be opened.
    */
    static MIDIInput *Open(int id, Listener *listener);

    virtual ~MIDIInput();

    const std::string &name() const
    {
        return m_Name;
    }

    void connect(std::shared_ptr<MIDIQueue> queue);
    void disconnect(std::shared_ptr<MIDIQueue> queue);

    /* As if the device sent it now (or at |time|, MIDIClock::Now() seconds) */
    void inject(const uint8_t *data, int size, double time = -1);

protected:
    MIDIInput(Listener *listener) : m_Listener(listener)
    {
    }
    /* From the thread of the device */
    void received(const MIDIMessage &msg);
    /* Stops the device : nothing calls received() after it returns */
    virtual void stop()
    {
    }

    std::string m_Name;

private:
    Listener *m_Listener;
    std::mutex m_QueuesLock;
    std::vector<std::shared_ptr<MIDIQueue>> m_Queues;
};

/* The number of bytes of a message that starts with |status| (0 : not a short message) */
int MIDIMessageSize(uint8_t status);

} // namespace AV
} // namespace Nidium

#endif
