/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/DSPNode.h"
#include "AV/dsp/Nodes.h"
#include "AV/AudioNodeInput.h"

#include <string.h>
#include <cmath>
#include <algorithm>
#include <chrono>

namespace Nidium {
namespace AV {

void AudioNodeDSP::Param::glide(float value, int samples)
{
    value  = std::min(max, std::max(min, value));
    target = value;
    if (samples <= 0 || value == cur) {
        cur    = value;
        remain = 0;
        step   = 0;
    } else {
        step   = (value - cur) / samples;
        remain = samples;
    }
}

AudioNodeDSP::AudioNodeDSP(const char *type, int inCount, int outCount, Audio *audio)
    : AudioNode(inCount, outCount, audio), m_Type(type)
{
    for (int i = 0; i < kMaxMeters; i++) {
        m_MeterNames[i] = nullptr;
        m_Meters[i].store(0.f, std::memory_order_relaxed);
    }
    m_Bypass = this->addParam("bypass", 0, 0, 1, 0);
    m_MCpu   = this->addMeter("cpu");
}

AudioNodeDSP::~AudioNodeDSP()
{
}

double AudioNodeDSP::sampleRate() const
{
    return m_Audio->m_OutputParameters->m_SampleRate;
}

int AudioNodeDSP::blockSize() const
{
    return m_Audio->m_OutputParameters->m_FramesPerBuffer;
}

int AudioNodeDSP::addParam(const char *name, float def, float min, float max, float smoothMs)
{
    if (m_ParamCount >= kMaxParams) {
        return -1;
    }
    Param &p    = m_Params[m_ParamCount];
    p.name      = name;
    p.min       = min;
    p.max       = max;
    p.def       = def;
    p.smoothing = static_cast<int>(smoothMs * 0.001 * this->sampleRate());
    p.cur = p.target = def;
    p.step           = 0;
    p.remain         = 0;

    return m_ParamCount++;
}

int AudioNodeDSP::addMeter(const char *name)
{
    if (m_MeterCount >= kMaxMeters) {
        return -1;
    }
    m_MeterNames[m_MeterCount] = name;

    return m_MeterCount++;
}

int AudioNodeDSP::findParam(const char *name) const
{
    for (int i = 0; i < m_ParamCount; i++) {
        if (strcmp(m_Params[i].name, name) == 0) {
            return i;
        }
    }
    return -1;
}

int AudioNodeDSP::findMeter(const char *name) const
{
    for (int i = 0; i < m_MeterCount; i++) {
        if (strcmp(m_MeterNames[i], name) == 0) {
            return i;
        }
    }
    return -1;
}

bool AudioNodeDSP::pushEvent(int param, EventType type, float value, int64_t time, int64_t end)
{
    if (param < 0 || param >= m_ParamCount || !std::isfinite(value)) {
        return false;
    }

    uint32_t w = m_RingWrite.load(std::memory_order_relaxed);
    uint32_t r = m_RingRead.load(std::memory_order_acquire);
    if (w - r >= kRingSize) {
        /* Full : the audio thread doesn't run (no source plays) */
        return false;
    }

    Event &ev = m_Ring[w % kRingSize];
    ev.time   = time;
    ev.end    = end;
    ev.value  = value;
    ev.param  = static_cast<int16_t>(param);
    ev.type   = static_cast<uint8_t>(type);

    m_RingWrite.store(w + 1, std::memory_order_release);

    return true;
}

/* From the ring to m_Pending, kept sorted by time (stable : same time, same order) */
void AudioNodeDSP::drainEvents()
{
    uint32_t r = m_RingRead.load(std::memory_order_relaxed);
    uint32_t w = m_RingWrite.load(std::memory_order_acquire);

    for (; r != w; r++) {
        const Event &ev = m_Ring[r % kRingSize];

        if (ev.type == kEvent_Cancel) {
            int n = 0;
            for (int i = 0; i < m_PendingCount; i++) {
                if (m_Pending[i].param != ev.param) {
                    m_Pending[n++] = m_Pending[i];
                }
            }
            m_PendingCount = n;
            Param &p       = m_Params[ev.param];
            p.glide(p.cur, 0);
            continue;
        }

        if (m_PendingCount >= kRingSize) {
            continue;
        }

        int i = m_PendingCount++;
        while (i > 0 && m_Pending[i - 1].time > ev.time) {
            m_Pending[i] = m_Pending[i - 1];
            i--;
        }
        m_Pending[i] = ev;
    }

    m_RingRead.store(r, std::memory_order_release);
}

void AudioNodeDSP::applyEvent(const Event &ev, int64_t now)
{
    Param &p = m_Params[ev.param];

    switch (ev.type) {
        case kEvent_Set:
            p.glide(ev.value, m_Started ? p.smoothing : 0);
            break;
        case kEvent_SetAt:
            p.glide(ev.value, 0);
            break;
        case kEvent_Ramp:
            p.glide(ev.value, static_cast<int>(std::max<int64_t>(0, ev.end - now)));
            break;
    }

    this->paramChanged(ev.param);
}

bool AudioNodeDSP::process()
{
    const int n     = this->blockSize();
    const int64_t t0 = m_Audio->getSampleTime();
    const auto start = std::chrono::steady_clock::now();

    this->drainEvents();
    this->beginBlock();

    int pos = 0;
    int consumed = 0;
    while (pos < n) {
        while (consumed < m_PendingCount && m_Pending[consumed].time <= t0 + pos) {
            this->applyEvent(m_Pending[consumed], t0 + pos);
            consumed++;
        }

        int next = n;
        if (consumed < m_PendingCount) {
            next = static_cast<int>(std::min<int64_t>(n, m_Pending[consumed].time - t0));
        }

        if (m_Params[m_Bypass].cur >= 0.5f) {
            for (int i = 0; i < m_ParamCount; i++) {
                m_Params[i].skip(next - pos);
            }
            for (int ch = m_InCount; ch < m_OutCount; ch++) {
                if (m_InCount > 0 && m_Frames[ch] && m_Frames[0]) {
                    memcpy(m_Frames[ch] + pos, m_Frames[0] + pos,
                           (next - pos) * sizeof(float));
                }
            }
        } else {
            this->render(pos, next - pos);
        }
        pos = next;
    }

    m_Started = true;

    /* Microseconds per block, averaged over about 20 blocks */
    const float us = static_cast<float>(
        std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - start).count());
    const float avg = this->getMeter(m_MCpu);
    this->setMeter(m_MCpu, avg + (us - avg) * 0.05f);

    if (consumed) {
        memmove(m_Pending, m_Pending + consumed,
                (m_PendingCount - consumed) * sizeof(Event));
        m_PendingCount -= consumed;
    }

    return true;
}

int AudioNodeDSP::valueFromName(int param, const char *name) const
{
    const char *pname = m_Params[param].name;
    size_t len        = strlen(pname);
    if (len >= 4 && strcmp(pname + len - 4, "type") == 0) {
        return DSP::FilterTypeFromName(name);
    }
    return -1;
}

AudioNodeDSP *AudioNodeDSP::Create(const char *type, int in, int out, Audio *audio)
{
    if (strcmp(type, "eq") == 0) {
        return new DSPEqualizer(in, out, audio);
    } else if (strcmp(type, "filter") == 0 || strcmp(type, "svf") == 0
               || strcmp(type, "biquad") == 0) {
        return new DSPFilter(in, out, audio);
    } else if (strcmp(type, "ladder") == 0) {
        return new DSPLadder(in, out, audio);
    } else if (strcmp(type, "compressor") == 0) {
        return new DSPDynamics(false, in, out, audio);
    } else if (strcmp(type, "limiter") == 0) {
        return new DSPDynamics(true, in, out, audio);
    } else if (strcmp(type, "chorus") == 0) {
        return new DSPChorus(DSPChorus::kChorus, in, out, audio);
    } else if (strcmp(type, "flanger") == 0) {
        return new DSPChorus(DSPChorus::kFlanger, in, out, audio);
    } else if (strcmp(type, "ensemble") == 0) {
        return new DSPChorus(DSPChorus::kEnsemble, in, out, audio);
    } else if (strcmp(type, "phaser") == 0) {
        return new DSPPhaser(in, out, audio);
    } else if (strcmp(type, "fdn-reverb") == 0) {
        return new DSPReverb(in, out, audio);
    } else if (strcmp(type, "convolver") == 0) {
        return new DSPConvolver(in, out, audio);
    } else if (strcmp(type, "analyser") == 0) {
        return new DSPAnalyser(in, out, audio);
    } else if (strcmp(type, "stereo-delay") == 0) {
        return new DSPDelay(in, out, audio);
    } else if (strcmp(type, "tape-delay") == 0) {
        return new DSPTapeDelay(in, out, audio);
    } else if (strcmp(type, "saturator") == 0) {
        return new DSPSaturator(in, out, audio);
    } else if (strcmp(type, "bitcrusher") == 0) {
        return new DSPBitcrusher(in, out, audio);
    } else if (strcmp(type, "input") == 0) {
        return new AudioNodeInput(in, out, audio);
    }
    return nullptr;
}

} // namespace AV
} // namespace Nidium
