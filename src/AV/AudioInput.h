/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_audioinput_h__
#define av_audioinput_h__

#include <atomic>
#include <mutex>
#include <string>
#include <vector>
#include <stdint.h>

namespace Nidium {
namespace AV {

/*
    A capture device (a microphone, a line in), seen by the graph through a
    ring of stereo frames at the rate of the device : one writer (the thread
    of the device), one reader (the audio thread, see AudioNodeInput), no
    lock between them.

    - On Windows : WASAPI, shared mode, driven by the events of the device,
      on a thread with the "Pro Audio" priority of MMCSS. "loopback" is what
      the default output plays (WASAPI loopback).
    - Elsewhere : a PortAudio input stream.
    - "virtual" : a device without hardware, for the tests : a thread that
      delivers what inject() gave (or silence) at the pace of its own clock,
      which can run fast or slow ("virtual:ppm=300"), by bursts of a period
      ("virtual:period=480"), at a rate ("virtual:rate=44100") and with a
      number of channels ("virtual:channels=1").

    A device is opened once and shared by the nodes that read it
    (Acquire()/Release(), main thread).
*/
class AudioInput
{
public:
    struct Device
    {
        std::string id;
        std::string name;
        int channels;
        int sampleRate;
        bool isDefault;
    };

    /* The devices, the default one first, then "loopback" (Windows) and "virtual" */
    static std::vector<Device> List();

    /*
        The device |id| ("default", an id of List(), "virtual[:options]"),
        opened and started if it isn't yet : the same object for the same id.
        nullptr (and |error|) if it can't be opened. Main thread.
    */
    static AudioInput *Acquire(const std::string &id, std::string *error);
    /* Stops and closes it once the last user released it. Main thread. */
    static void Release(AudioInput *input);

    virtual ~AudioInput();

    const std::string &id() const
    {
        return m_Id;
    }
    const std::string &name() const
    {
        return m_Name;
    }
    virtual const char *backend() const = 0;
    int sampleRate() const
    {
        return m_SampleRate;
    }
    /* Of the device (the ring is always stereo) */
    int channels() const
    {
        return m_Channels;
    }
    /* What the device writes at once (frames), the bursts the ring gets */
    int periodFrames() const
    {
        return m_PeriodFrames;
    }
    /* From the sound to the ring : the latency of the device and its buffer, in seconds */
    double deviceLatency() const
    {
        return m_DeviceLatency;
    }

    /*
        {{{ The ring : stereo frames, interleaved. Each node that reads it is
        a reader with its own position (frames since the device started, 64
        bits) : the device writes for the slowest one.
    */
    static const uint32_t kRingFrames = 1 << 15;
    static const int kMaxReaders      = 8;

    /* A reader that starts at what the device writes next, -1 if there are too many. Main thread. */
    int addReader();
    void removeReader(int reader);

    /* Frames written and not read yet by |reader| */
    uint32_t readable(int reader) const
    {
        return static_cast<uint32_t>(m_Write.load(std::memory_order_acquire)
                                     - m_Readers[reader].load(std::memory_order_relaxed));
    }
    /* The frame |index| after the position of |reader| (index < readable()) */
    inline const float *frameAt(int reader, uint32_t index) const
    {
        uint64_t at = m_Readers[reader].load(std::memory_order_relaxed) + index;
        return &m_Ring[(at & (kRingFrames - 1)) * 2];
    }
    /* The position of |reader| : frames since the device started */
    uint64_t position(int reader) const
    {
        return m_Readers[reader].load(std::memory_order_relaxed);
    }
    /* |reader| releases |count| frames */
    void consume(int reader, uint32_t count)
    {
        m_Readers[reader].store(m_Readers[reader].load(std::memory_order_relaxed) + count,
                                std::memory_order_release);
    }
    /*
        The last write of the device : the frames written since it started,
        and when (MIDIClock::Now(), seconds). The position of the device at
        any time is extrapolated from it, without the steps of its periods.
    */
    void lastWrite(uint64_t *frames, double *time) const
    {
        uint32_t seq;
        do {
            seq     = m_StampSeq.load(std::memory_order_acquire);
            *frames = m_StampFrames.load(std::memory_order_relaxed);
            *time   = m_StampTime.load(std::memory_order_relaxed);
        } while ((seq & 1) || seq != m_StampSeq.load(std::memory_order_acquire));
    }
    /* Frames the ring had no room for (the reader didn't read) */
    uint32_t overruns() const
    {
        return m_Overruns.load(std::memory_order_relaxed);
    }
    /* Discontinuities reported by the device (WASAPI glitches) */
    uint32_t glitches() const
    {
        return m_Glitches.load(std::memory_order_relaxed);
    }
    /* }}} */

    /*
        The virtual device : |frames| frames of |channels| interleaved
        channels, played once after what's queued, or in a loop (replaces
        the loop, nullptr stops it). False for a real device.
    */
    virtual bool inject(const float *samples, size_t frames, int channels, bool loop)
    {
        return false;
    }

    /* Used by the backends : opens, starts and stops the device */
    virtual bool start(std::string *error) = 0;
    virtual void stop() = 0;

protected:
    AudioInput(const std::string &id) : m_Id(id), m_Ring(kRingFrames * 2, 0.f)
    {
        for (int i = 0; i < kMaxReaders; i++) {
            m_Readers[i].store(kFree);
        }
    }

    /*
        Writes |frames| frames of |channels| interleaved channels (writer) :
        mono is given to both sides, more than 2 channels give the first two.
        |samples| null : silence. Returns the frames written.
        |time| : when the device had them (MIDIClock::Now()), 0 for now. The
        thread that writes wakes up late, by a millisecond or two on Windows
        when it waits for a timer, and the readers would follow that : who
        knows the time of the device gives it.
    */
    uint32_t write(const float *samples, uint32_t frames, int channels, double time = 0);

    std::string m_Id;
    std::string m_Name;
    int m_SampleRate      = 0;
    int m_Channels        = 0;
    int m_PeriodFrames    = 0;
    double m_DeviceLatency = 0;
    std::atomic<uint32_t> m_Glitches{ 0 };

private:
    std::vector<float> m_Ring;
    std::atomic<uint64_t> m_Write{ 0 };
    /* The positions of the readers, kFree if the slot is free */
    static const uint64_t kFree = ~0ULL;
    std::atomic<uint64_t> m_Readers[kMaxReaders];
    std::atomic<uint32_t> m_StampSeq{ 0 };
    std::atomic<uint64_t> m_StampFrames{ 0 };
    std::atomic<double> m_StampTime{ 0 };
    std::atomic<uint32_t> m_Overruns{ 0 };
    int m_Users = 0;

    static AudioInput *CreateVirtual(const std::string &id, std::string *error);
    /* The device of the system (WASAPI, PortAudio), nullptr if none */
    static AudioInput *CreateSystem(const std::string &id, std::string *error);
    static void ListSystem(std::vector<Device> &list);
};

} // namespace AV
} // namespace Nidium

#endif
