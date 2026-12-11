/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AudioOutput.h"
#include "WasapiOutput.h"

#include <stdlib.h>
#include <string.h>

#include <string>

#include "Core/Utils.h"

namespace Nidium {
namespace AV {

static bool WasapiExclusive()
{
    const char *ex = getenv("NIDIUM_AUDIO_EXCLUSIVE");
    return ex && *ex && strcmp(ex, "0") != 0;
}

class AudioOutputWasapi : public AudioOutput
{
public:
    AudioOutputWasapi() = default;

    ~AudioOutputWasapi() override
    {
        this->close();
    }

    int deviceSampleRate() override
    {
        return WasapiOutput::MixSampleRate();
    }

    bool open(int channels,
              int sampleRate,
              int latencyFrames,
              Callback callback,
              void *user) override
    {
        if (m_Wasapi) {
            return true;
        }

        std::string error;
        m_Wasapi = WasapiOutput::Open(sampleRate, channels, latencyFrames,
                                      WasapiExclusive(), callback, user, &error);
        if (!m_Wasapi) {
            ndm_logf(NDM_LOG_ERROR, "Audio", "WASAPI output : %s",
                     error.c_str());
            return false;
        }

        return true;
    }

    void close() override
    {
        delete m_Wasapi;
        m_Wasapi = nullptr;
    }

    double latency() override
    {
        if (!m_Wasapi) {
            return 0;
        }

        double measured = m_Wasapi->measuredBufferLatency();
        if (measured > 0) {
            return measured;
        }

        const WasapiOutput::Info &w = m_Wasapi->info();
        if (w.sampleRate > 0 && w.bufferFrames > 0) {
            return static_cast<double>(w.bufferFrames) / w.sampleRate;
        }

        return w.streamLatency;
    }

    Info info() override
    {
        if (!m_Wasapi) {
            return { "wasapi", "shared", 0, 0, 0, 0, 0 };
        }

        const WasapiOutput::Info &w = m_Wasapi->info();
        const char *mode            = w.mode == WasapiOutput::kExclusive
                                          ? "exclusive"
                                          : (w.mode == WasapiOutput::kSharedLowLatency
                                                 ? "shared-low-latency"
                                                 : "shared");
        return { "wasapi",
                 mode,
                 w.periodFrames,
                 w.bufferFrames,
                 w.streamLatency,
                 m_Wasapi->measuredBufferLatency(),
                 m_Wasapi->deviceGlitches() };
    }

    bool playedFrames(int64_t *frames, double *time) override
    {
        return m_Wasapi ? m_Wasapi->playedFrames(frames, time) : false;
    }

private:
    WasapiOutput *m_Wasapi = nullptr;
};

AudioOutput *AudioOutput::Create()
{
    return new AudioOutputWasapi();
}

const char *AudioOutput::Backend()
{
    return "wasapi";
}

} // namespace AV
} // namespace Nidium
