/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    MIDI input on Windows, with winmm (midiIn) : it works from Windows XP to
    11, with any driver. Windows MIDI Services (MIDI 2.0) needs Windows 11
    24H2. SysEx isn't read (no buffers given to midiInAddBuffer()).
*/
#include "AV/MIDI.h"

#include <windows.h>
#include <mmsystem.h>

namespace Nidium {
namespace AV {

static std::string WideToUTF8(const wchar_t *w)
{
    int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
    if (n <= 1) {
        return std::string();
    }
    std::string s(n - 1, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
    return s;
}

class MIDIInputWin : public MIDIInput
{
public:
    MIDIInputWin(Listener *listener) : MIDIInput(listener)
    {
    }

    ~MIDIInputWin()
    {
        this->stop();
    }

    bool open(int id)
    {
        MIDIINCAPSW caps;
        if (midiInGetDevCapsW(id, &caps, sizeof(caps)) != MMSYSERR_NOERROR) {
            return false;
        }
        m_Name = WideToUTF8(caps.szPname);

        if (midiInOpen(&m_Handle, id, reinterpret_cast<DWORD_PTR>(&MIDIInputWin::Callback),
                       reinterpret_cast<DWORD_PTR>(this), CALLBACK_FUNCTION)
            != MMSYSERR_NOERROR) {
            m_Handle = nullptr;
            return false;
        }
        if (midiInStart(m_Handle) != MMSYSERR_NOERROR) {
            midiInClose(m_Handle);
            m_Handle = nullptr;
            return false;
        }
        return true;
    }

protected:
    void stop() override
    {
        if (m_Handle) {
            midiInStop(m_Handle);
            midiInReset(m_Handle);
            /* The callback isn't called after midiInClose() returns */
            midiInClose(m_Handle);
            m_Handle = nullptr;
        }
    }

private:
    /* On a thread of the driver : nothing but taking the message */
    static void CALLBACK Callback(HMIDIIN handle, UINT msg, DWORD_PTR instance, DWORD_PTR param1,
                                  DWORD_PTR param2)
    {
        if (msg != MIM_DATA) {
            return;
        }
        MIDIInputWin *thiz = reinterpret_cast<MIDIInputWin *>(instance);

        MIDIMessage m;
        m.time    = MIDIClock::Now();
        m.data[0] = static_cast<uint8_t>(param1 & 0xFF);
        m.data[1] = static_cast<uint8_t>((param1 >> 8) & 0xFF);
        m.data[2] = static_cast<uint8_t>((param1 >> 16) & 0xFF);
        int size  = MIDIMessageSize(m.data[0]);
        if (size == 0) {
            return;
        }
        m.size = static_cast<uint8_t>(size);
        thiz->received(m);
    }

    HMIDIIN m_Handle = nullptr;
};

std::vector<MIDIInput::Device> MIDIPlatformList()
{
    std::vector<MIDIInput::Device> list;
    UINT count = midiInGetNumDevs();
    for (UINT i = 0; i < count; i++) {
        MIDIINCAPSW caps;
        if (midiInGetDevCapsW(i, &caps, sizeof(caps)) == MMSYSERR_NOERROR) {
            list.push_back({ static_cast<int>(i), WideToUTF8(caps.szPname) });
        }
    }
    return list;
}

MIDIInput *MIDIPlatformOpen(int id, MIDIInput::Listener *listener)
{
    MIDIInputWin *input = new MIDIInputWin(listener);
    if (!input->open(id)) {
        delete input;
        return nullptr;
    }
    return input;
}

} // namespace AV
} // namespace Nidium
