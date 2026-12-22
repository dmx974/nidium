/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/AudioInput.h"

#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <map>
#include <thread>

#include "AV/MIDI.h"

#if !defined(_WIN32) && defined(NIDIUM_AUDIO_PORTAUDIO)
#include <portaudio.h>
#endif

namespace Nidium {
namespace AV {

#ifdef _WIN32
/*
    AudioInput_win.cpp : the thread as the one of a real device (the timers
    of the system at 1 ms, 15.6 ms otherwise, and the "Pro Audio" class of
    MMCSS) while |on|. Returns what to give back when it's off.
*/
void *AudioInputRealtimeThread(bool on, void *handle);
#endif

// {{{ The ring
int AudioInput::addReader()
{
    for (int i = 0; i < kMaxReaders; i++) {
        uint64_t expected = kFree;
        if (m_Readers[i].compare_exchange_strong(expected, m_Write.load(std::memory_order_acquire))) {
            return i;
        }
    }
    return -1;
}

void AudioInput::removeReader(int reader)
{
    if (reader >= 0 && reader < kMaxReaders) {
        m_Readers[reader].store(kFree, std::memory_order_release);
    }
}

uint32_t AudioInput::write(const float *samples, uint32_t frames, int channels, double time)
{
    uint64_t w = m_Write.load(std::memory_order_relaxed);
    /* The room the slowest reader leaves */
    uint64_t oldest = w;
    for (int i = 0; i < kMaxReaders; i++) {
        uint64_t r = m_Readers[i].load(std::memory_order_acquire);
        if (r != kFree && r < oldest) {
            oldest = r;
        }
    }
    uint32_t space = kRingFrames - static_cast<uint32_t>(w - oldest);
    uint32_t n     = std::min(frames, space);

    float *ring = m_Ring.data();
    for (uint32_t i = 0; i < n; i++) {
        float *dst = &ring[((w + i) & (kRingFrames - 1)) * 2];
        if (samples == nullptr) {
            dst[0] = dst[1] = 0.f;
        } else if (channels == 1) {
            dst[0] = dst[1] = samples[i];
        } else {
            dst[0] = samples[i * channels];
            dst[1] = samples[i * channels + 1];
        }
    }
    m_Write.store(w + n, std::memory_order_release);
    if (n < frames) {
        m_Overruns.fetch_add(frames - n, std::memory_order_relaxed);
    }

    /* When, for the readers that follow the clock of the device (a seqlock : one writer) */
    uint32_t seq = m_StampSeq.load(std::memory_order_relaxed);
    m_StampSeq.store(seq + 1, std::memory_order_relaxed);
    std::atomic_thread_fence(std::memory_order_release);
    m_StampFrames.store(w + n, std::memory_order_relaxed);
    m_StampTime.store(time > 0 ? time : MIDIClock::Now(), std::memory_order_relaxed);
    m_StampSeq.store(seq + 2, std::memory_order_release);

    return n;
}

AudioInput::~AudioInput()
{
}
// }}}

// {{{ The devices opened
static std::mutex s_Lock;
static std::map<std::string, AudioInput *> s_Opened;

std::vector<AudioInput::Device> AudioInput::List()
{
    std::vector<Device> list;
    ListSystem(list);
    list.push_back({ "virtual", "Virtual input (tests)", 2, 48000, false });
    return list;
}

AudioInput *AudioInput::Acquire(const std::string &id, std::string *error)
{
    std::lock_guard<std::mutex> guard(s_Lock);
    auto it = s_Opened.find(id);
    if (it != s_Opened.end()) {
        it->second->m_Users++;
        return it->second;
    }
    AudioInput *input = id.compare(0, 7, "virtual") == 0 ? CreateVirtual(id, error)
                                                         : CreateSystem(id, error);
    if (input == nullptr) {
        return nullptr;
    }
    if (!input->start(error)) {
        delete input;
        return nullptr;
    }
    input->m_Users = 1;
    s_Opened[id]   = input;

    return input;
}

void AudioInput::Release(AudioInput *input)
{
    if (input == nullptr) {
        return;
    }
    std::lock_guard<std::mutex> guard(s_Lock);
    if (--input->m_Users > 0) {
        return;
    }
    s_Opened.erase(input->m_Id);
    input->stop();
    delete input;
}
// }}}

// {{{ The virtual device
class AudioInputVirtual : public AudioInput
{
public:
    AudioInputVirtual(const std::string &id) : AudioInput(id)
    {
    }

    ~AudioInputVirtual()
    {
        this->stop();
    }

    const char *backend() const override
    {
        return "virtual";
    }

    double m_Ppm = 0;

    bool start(std::string *error) override
    {
        m_Name          = "Virtual input";
        m_DeviceLatency = static_cast<double>(m_PeriodFrames) / m_SampleRate;
        m_Stop          = false;
        m_Thread        = std::thread([this]() { this->run(); });
        return true;
    }

    void stop() override
    {
        if (m_Thread.joinable()) {
            {
                std::lock_guard<std::mutex> guard(m_Lock);
                m_Stop = true;
            }
            m_Cond.notify_all();
            m_Thread.join();
        }
    }

    bool inject(const float *samples, size_t frames, int channels, bool loop) override
    {
        std::vector<float> stereo(frames * 2);
        for (size_t i = 0; i < frames; i++) {
            stereo[i * 2]     = samples[i * channels];
            stereo[i * 2 + 1] = samples[i * channels + (channels > 1 ? 1 : 0)];
        }
        std::lock_guard<std::mutex> guard(m_Lock);
        if (loop) {
            m_Loop.swap(stereo);
            m_LoopPos = 0;
        } else {
            m_Queue.insert(m_Queue.end(), stereo.begin(), stereo.end());
        }
        return true;
    }

    friend class AudioInput;

private:
    std::thread m_Thread;
    std::mutex m_Lock;
    std::condition_variable m_Cond;
    bool m_Stop = false;
    /* Played once, then the loop, then silence */
    std::vector<float> m_Queue;
    size_t m_QueuePos = 0;
    std::vector<float> m_Loop;
    size_t m_LoopPos = 0;

    /* A period : what is due, from the queue, the loop or silence */
    void fill(float *out, int frames)
    {
        for (int i = 0; i < frames; i++) {
            if (m_QueuePos + 2 <= m_Queue.size()) {
                out[i * 2]     = m_Queue[m_QueuePos];
                out[i * 2 + 1] = m_Queue[m_QueuePos + 1];
                m_QueuePos += 2;
            } else if (!m_Loop.empty()) {
                out[i * 2]     = m_Loop[m_LoopPos];
                out[i * 2 + 1] = m_Loop[m_LoopPos + 1];
                m_LoopPos      = (m_LoopPos + 2) % m_Loop.size();
            } else {
                out[i * 2] = out[i * 2 + 1] = 0.f;
            }
        }
        if (m_QueuePos >= m_Queue.size() && m_QueuePos > 0) {
            m_Queue.clear();
            m_QueuePos = 0;
        }
    }

    /*
        The clock of the device : at |rate| * (1 + ppm), by whole periods,
        whatever the sleeps of the system give (late periods come together,
        as the ones of a real device after a hiccup).
    */
    void run()
    {
        const double rate = m_SampleRate * (1.0 + m_Ppm * 1e-6);
        std::vector<float> period(m_PeriodFrames * 2);
#ifdef _WIN32
        /* A real device gives its periods on time : the waits of this thread have to be as precise */
        void *realtime = AudioInputRealtimeThread(true, nullptr);
#endif
        auto t0            = std::chrono::steady_clock::now();
        const double start = MIDIClock::Now();
        uint64_t written   = 0;

        std::unique_lock<std::mutex> lock(m_Lock);
        while (!m_Stop) {
            double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
            uint64_t due   = static_cast<uint64_t>(elapsed * rate);
            while (written + m_PeriodFrames <= due) {
                this->fill(period.data(), m_PeriodFrames);
                written += m_PeriodFrames;
                this->write(period.data(), m_PeriodFrames, 2, start + static_cast<double>(written) / rate);
            }
            double next = static_cast<double>(written + m_PeriodFrames) / rate;
            m_Cond.wait_until(lock, t0 + std::chrono::duration_cast<std::chrono::steady_clock::duration>(
                                            std::chrono::duration<double>(next)));
        }
#ifdef _WIN32
        AudioInputRealtimeThread(false, realtime);
#endif
    }
};

/* "virtual:rate=44100,ppm=300,period=480,channels=1" */
AudioInput *AudioInput::CreateVirtual(const std::string &id, std::string *error)
{
    AudioInputVirtual *input = new AudioInputVirtual(id);
    input->m_SampleRate   = 48000;
    input->m_Channels     = 2;
    input->m_PeriodFrames = 480;

    size_t colon = id.find(':');
    if (colon != std::string::npos) {
        std::string opts = id.substr(colon + 1);
        size_t start     = 0;
        while (start < opts.size()) {
            size_t end = opts.find(',', start);
            if (end == std::string::npos) {
                end = opts.size();
            }
            std::string kv = opts.substr(start, end - start);
            size_t eq      = kv.find('=');
            if (eq != std::string::npos) {
                std::string k = kv.substr(0, eq);
                double v      = atof(kv.c_str() + eq + 1);
                if (k == "rate" && v >= 8000 && v <= 384000) {
                    input->m_SampleRate = static_cast<int>(v);
                } else if (k == "ppm" && v > -20000 && v < 20000) {
                    input->m_Ppm = v;
                } else if (k == "period" && v >= 16 && v <= 16384) {
                    input->m_PeriodFrames = static_cast<int>(v);
                } else if (k == "channels" && v >= 1 && v <= 2) {
                    input->m_Channels = static_cast<int>(v);
                }
            }
            start = end + 1;
        }
    }
    return input;
}
// }}}

#if !defined(_WIN32) && defined(NIDIUM_AUDIO_PORTAUDIO)
// {{{ PortAudio (the systems without WASAPI)
class AudioInputPortAudio : public AudioInput
{
public:
    AudioInputPortAudio(const std::string &id, int device) : AudioInput(id), m_Device(device)
    {
    }
    ~AudioInputPortAudio()
    {
        this->stop();
    }
    const char *backend() const override
    {
        return "portaudio";
    }

    bool start(std::string *error) override
    {
        const PaDeviceInfo *info = Pa_GetDeviceInfo(m_Device);
        if (info == nullptr) {
            *error = "No such input";
            return false;
        }
        m_Name       = info->name;
        m_SampleRate = static_cast<int>(info->defaultSampleRate);
        m_Channels   = std::min(2, info->maxInputChannels);

        PaStreamParameters params;
        memset(&params, 0, sizeof(params));
        params.device           = m_Device;
        params.channelCount     = m_Channels;
        params.sampleFormat     = paFloat32;
        params.suggestedLatency = info->defaultLowInputLatency;

        PaError err = Pa_OpenStream(&m_Stream, &params, nullptr, m_SampleRate,
                                    paFramesPerBufferUnspecified, paNoFlag, Callback, this);
        if (err != paNoError) {
            *error   = Pa_GetErrorText(err);
            m_Stream = nullptr;
            return false;
        }
        const PaStreamInfo *si = Pa_GetStreamInfo(m_Stream);
        m_DeviceLatency        = si ? si->inputLatency : params.suggestedLatency;
        m_PeriodFrames         = static_cast<int>(m_DeviceLatency * m_SampleRate / 2);
        Pa_StartStream(m_Stream);
        return true;
    }

    void stop() override
    {
        if (m_Stream) {
            Pa_StopStream(m_Stream);
            Pa_CloseStream(m_Stream);
            m_Stream = nullptr;
        }
    }

private:
    int m_Device;
    PaStream *m_Stream = nullptr;

    static int Callback(const void *in, void *out, unsigned long frames,
                        const PaStreamCallbackTimeInfo *time, PaStreamCallbackFlags flags, void *user)
    {
        AudioInputPortAudio *self = static_cast<AudioInputPortAudio *>(user);
        if (flags & paInputOverflow) {
            self->m_Glitches.fetch_add(1, std::memory_order_relaxed);
        }
        self->write(static_cast<const float *>(in), frames, self->m_Channels);
        return paContinue;
    }
};

void AudioInput::ListSystem(std::vector<Device> &list)
{
    int def = Pa_GetDefaultInputDevice();
    int n   = Pa_GetDeviceCount();
    for (int i = 0; i < n; i++) {
        const PaDeviceInfo *info = Pa_GetDeviceInfo(i);
        if (info == nullptr || info->maxInputChannels < 1) {
            continue;
        }
        Device d{ std::to_string(i), info->name, std::min(2, info->maxInputChannels),
                  static_cast<int>(info->defaultSampleRate), i == def };
        if (i == def) {
            list.insert(list.begin(), d);
        } else {
            list.push_back(d);
        }
    }
}

AudioInput *AudioInput::CreateSystem(const std::string &id, std::string *error)
{
    int device = id == "default" || id.empty() ? Pa_GetDefaultInputDevice() : atoi(id.c_str());
    if (device < 0 || device >= Pa_GetDeviceCount()) {
        *error = "No input device";
        return nullptr;
    }
    return new AudioInputPortAudio(id, device);
}
// }}}
#elif !defined(_WIN32) && !defined(NIDIUM_AUDIO_AUDIOUNIT)
/* (With the AudioUnit of iOS, AudioUnit.mm has them) */
void AudioInput::ListSystem(std::vector<Device> &list)
{
    (void)list;
}

AudioInput *AudioInput::CreateSystem(const std::string &id, std::string *error)
{
    (void)id;
    *error = "Audio input requires PortAudio on this platform";
    return nullptr;
}
#endif

} // namespace AV
} // namespace Nidium
