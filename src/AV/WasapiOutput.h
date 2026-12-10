/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_wasapioutput_h__
#define av_wasapioutput_h__

#include <atomic>
#include <string>
#include <stdint.h>

namespace Nidium {
namespace AV {

/*
    The audio output of Windows, without PortAudio : WASAPI, driven by the
    events of the device, on a thread with the "Pro Audio" priority of MMCSS.
    - Shared mode with the smallest period of the engine (IAudioClient3,
      Windows 10 : 128 samples at 48 kHz with the drivers of Microsoft) when
      the graph uses the rate and the channels of the mixer.
    - Else shared mode with the default period (10 ms), the conversion done
      by Windows.
    - Exclusive mode when asked (NIDIUM_AUDIO_EXCLUSIVE=1) : the device is
      for nidium alone, with its smallest period.
    PortAudio stays the output of the other systems, and the fallback.
*/
class WasapiOutput
{
public:
    /* Fills |out| (interleaved floats) with |frames| frames, on the thread of the output */
    typedef void (*RenderCallback)(void *user, float *out, int frames);

    enum Mode
    {
        kShared,
        kSharedLowLatency,
        kExclusive
    };

    struct Info
    {
        Mode mode;
        int sampleRate;
        /* What the device reads at each event */
        int periodFrames;
        /* The buffer of the device (its padding is at most this) */
        int bufferFrames;
        /* GetStreamLatency() : the latency of the driver and the device */
        double streamLatency;
    };

    /*
        |frames| : the size of the blocks of the graph, the smallest period
        that is worth it. nullptr (and |error|) if it can't be opened.
    */
    static WasapiOutput *Open(int sampleRate, int channels, int frames, bool exclusive,
                              RenderCallback render, void *user, std::string *error);

    /*
        What Open() would give, without opening : the period (frames) the
        device would read at once. 0 if there is no device.
    */
    static int ProbePeriod(int sampleRate, int channels, int frames, bool exclusive);

    /* The rate of the mixer of the default device (0 if none) */
    static int MixSampleRate();

    /*
        Gives the calling thread the "Pro Audio" priority of MMCSS (the thread
        that computes the graph). Returns what RevertThreadPriority() takes.
    */
    static void *BoostThreadPriority();
    static void RevertThreadPriority(void *handle);

    ~WasapiOutput();

    const Info &info() const
    {
        return m_Info;
    }

    /*
        Measured : what was written to the device and isn't played yet
        (written - position of the clock of the device), in seconds, averaged.
    */
    double measuredBufferLatency() const
    {
        return m_Measured.load(std::memory_order_relaxed);
    }

    /*
        The clock of the device : |frames| played (heard, as far as the
        driver knows) at |time|, seconds of the steady clock (MIDIClock::Now(),
        QPC on Windows). Updated at each period. False before the first one.
        The drift of the device against any other clock is measured with it.
    */
    bool playedFrames(int64_t *frames, double *time) const
    {
        for (;;) {
            uint32_t s0 = m_ClockSeq.load(std::memory_order_acquire);
            if (s0 & 1) continue;
            int64_t f = m_ClockFrames.load(std::memory_order_relaxed);
            double t  = m_ClockTime.load(std::memory_order_relaxed);
            std::atomic_thread_fence(std::memory_order_acquire);
            if (m_ClockSeq.load(std::memory_order_relaxed) == s0) {
                if (s0 == 0) return false;
                *frames = f;
                *time   = t;
                return true;
            }
        }
    }

    /* The device asked for data and the callback had to be called late (glitches seen by the device) */
    uint32_t deviceGlitches() const
    {
        return m_Glitches.load();
    }

    struct Impl;

private:
    WasapiOutput() = default;

    Info m_Info;
    Impl *m_Impl = nullptr;
    std::atomic<double> m_Measured{ 0 };
    std::atomic<uint32_t> m_Glitches{ 0 };
    /* playedFrames() : a seqlock, written by the thread of the device */
    std::atomic<uint32_t> m_ClockSeq{ 0 };
    std::atomic<int64_t> m_ClockFrames{ 0 };
    std::atomic<double> m_ClockTime{ 0 };
};

} // namespace AV
} // namespace Nidium

#endif
