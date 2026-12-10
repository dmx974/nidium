/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/MIDI.h"

#include <string.h>
#include <algorithm>
#include <chrono>

namespace Nidium {
namespace AV {

double MIDIClock::Now()
{
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

int MIDIMessageSize(uint8_t status)
{
    if (status < 0x80) {
        return 0;
    }
    switch (status & 0xF0) {
        case 0xC0:
        case 0xD0:
            return 2;
        case 0xF0:
            switch (status) {
                case 0xF1:
                case 0xF3:
                    return 2;
                case 0xF2:
                    return 3;
                case 0xF0:
                case 0xF7:
                    /* SysEx isn't a short message */
                    return 0;
                default:
                    return 1;
            }
        default:
            return 3;
    }
}

// {{{ MIDIQueue
bool MIDIQueue::push(const MIDIMessage &msg)
{
    std::lock_guard<std::mutex> lock(m_PushLock);

    uint32_t w = m_Write.load(std::memory_order_relaxed);
    uint32_t r = m_Read.load(std::memory_order_acquire);
    if (w - r >= kSize) {
        m_Dropped++;
        return false;
    }
    m_Ring[w % kSize] = msg;
    m_Write.store(w + 1, std::memory_order_release);

    return true;
}

bool MIDIQueue::pop(MIDIMessage *msg)
{
    uint32_t r = m_Read.load(std::memory_order_relaxed);
    uint32_t w = m_Write.load(std::memory_order_acquire);
    if (r == w) {
        return false;
    }
    *msg = m_Ring[r % kSize];
    m_Read.store(r + 1, std::memory_order_release);

    return true;
}
// }}}

// {{{ MIDIInput
/* The input fed by inject() only */
class MIDIInputVirtual : public MIDIInput
{
public:
    MIDIInputVirtual(Listener *listener) : MIDIInput(listener)
    {
        m_Name = "virtual";
    }
};

#ifdef _WIN32
std::vector<MIDIInput::Device> MIDIPlatformList();
MIDIInput *MIDIPlatformOpen(int id, MIDIInput::Listener *listener);
#else
/* CoreMIDI (macOS) and ALSA (Linux) aren't written yet */
static std::vector<MIDIInput::Device> MIDIPlatformList()
{
    return {};
}
static MIDIInput *MIDIPlatformOpen(int id, MIDIInput::Listener *listener)
{
    return nullptr;
}
#endif

std::vector<MIDIInput::Device> MIDIInput::List()
{
    return MIDIPlatformList();
}

MIDIInput *MIDIInput::Open(int id, Listener *listener)
{
    if (id < 0) {
        return new MIDIInputVirtual(listener);
    }
    return MIDIPlatformOpen(id, listener);
}

MIDIInput::~MIDIInput()
{
}

void MIDIInput::connect(std::shared_ptr<MIDIQueue> queue)
{
    std::lock_guard<std::mutex> lock(m_QueuesLock);
    if (std::find(m_Queues.begin(), m_Queues.end(), queue) == m_Queues.end()) {
        m_Queues.push_back(queue);
    }
}

void MIDIInput::disconnect(std::shared_ptr<MIDIQueue> queue)
{
    std::lock_guard<std::mutex> lock(m_QueuesLock);
    m_Queues.erase(std::remove(m_Queues.begin(), m_Queues.end(), queue), m_Queues.end());
}

void MIDIInput::received(const MIDIMessage &msg)
{
    {
        std::lock_guard<std::mutex> lock(m_QueuesLock);
        for (size_t i = 0; i < m_Queues.size();) {
            if (m_Queues[i]->closed()) {
                m_Queues.erase(m_Queues.begin() + i);
                continue;
            }
            m_Queues[i]->push(msg);
            i++;
        }
    }
    if (m_Listener) {
        m_Listener->onMIDIMessage(msg);
    }
}

void MIDIInput::inject(const uint8_t *data, int size, double time)
{
    MIDIMessage msg;
    msg.time = time >= 0 ? time : MIDIClock::Now();
    msg.size = static_cast<uint8_t>(std::min(std::max(size, 0), 3));
    memset(msg.data, 0, sizeof(msg.data));
    memcpy(msg.data, data, msg.size);

    this->received(msg);
}
// }}}

} // namespace AV
} // namespace Nidium
