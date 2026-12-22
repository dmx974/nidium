/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Kernel.h"
#include "AV/dsp/Kernels.h"

#include <string.h>
#include <algorithm>
#include <chrono>

namespace Nidium {
namespace AV {
namespace DSP {

Kernel::Kernel(const char *type, const Format &format)
    : m_InCount(format.in), m_OutCount(format.out), m_Type(type), m_Format(format)
{
    for (int i = 0; i < kMaxMeters; i++) {
        m_MeterNames[i] = nullptr;
        m_Meters[i].store(0.f, std::memory_order_relaxed);
    }
    m_Bypass = this->addParam("bypass", 0, 0, 1, 0);
    m_MCpu   = this->addMeter("cpu");
}

Kernel::~Kernel()
{
}

int Kernel::addParam(const char *name, float def, float min, float max, float smoothMs)
{
    return m_Params.add(name, def, min, max, static_cast<int>(smoothMs * 0.001 * this->sampleRate()));
}

int Kernel::addMeter(const char *name)
{
    if (m_MeterCount >= kMaxMeters) {
        return -1;
    }
    m_MeterNames[m_MeterCount] = name;

    return m_MeterCount++;
}

int Kernel::findMeter(const char *name) const
{
    for (int i = 0; i < m_MeterCount; i++) {
        if (strcmp(m_MeterNames[i], name) == 0) {
            return i;
        }
    }
    return -1;
}

int Kernel::valueFromName(int param, const char *name) const
{
    const char *pname = m_Params[param].name;
    size_t len        = strlen(pname);
    if (len >= 4 && strcmp(pname + len - 4, "type") == 0) {
        return FilterTypeFromName(name);
    }
    return -1;
}

bool Kernel::process(const float *const *in, float *const *out, int frames, int64_t time)
{
    if (frames <= 0 || frames > this->blockSize() || (this->needsWholeBlocks() && frames != this->blockSize())) {
        return false;
    }
    const auto start = std::chrono::steady_clock::now();

    for (int ch = 0; ch < std::min(m_InCount, m_OutCount); ch++) {
        if (out[ch] != in[ch]) {
            memcpy(out[ch], in[ch], frames * sizeof(float));
        }
    }
    m_In  = in;
    m_Out = out;

    m_Params.begin();
    this->beginBlock(frames);

    /* The block is split where an event falls */
    for (int pos = 0; pos < frames;) {
        m_Params.apply(time + pos, [this](int idx) { this->paramChanged(idx); });
        const int count = m_Params.until(time + pos, frames - pos);

        if (m_Params[m_Bypass].cur >= 0.5f) {
            m_Params.skip(count);
            for (int ch = m_InCount; ch < m_OutCount; ch++) {
                if (m_InCount > 0) {
                    memcpy(out[ch] + pos, out[0] + pos, count * sizeof(float));
                } else {
                    /* A source : its last block would be heard again and again */
                    memset(out[ch] + pos, 0, count * sizeof(float));
                }
            }
        } else {
            this->render(pos, count);
        }
        pos += count;
    }

    m_Params.end();

    /* Microseconds per block, averaged over about 20 blocks */
    const float us = static_cast<float>(
        std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - start).count());
    const float avg = this->getMeter(m_MCpu);
    this->setMeter(m_MCpu, avg + (us - avg) * 0.05f);

    return true;
}

// {{{ The types
/* Why a type can't have these channels, null if it can */
typedef const char *(*Refuse)(int in, int out);

static const char *AsManyChannels(int in, int out)
{
    return in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS ? "this node needs as many inputs as outputs (1 to 8)"
                                                               : nullptr;
}

static const char *ClipChannels(int in, int out)
{
    return in != 0 || out < 1 || out > NIDIUM_DSP_MAX_CHANNELS ? "a clip has no inputs and 1 to 8 outputs" : nullptr;
}

static const char *AnalyserChannels(int in, int out)
{
    return AsManyChannels(in, out) ? "the analyser needs as many inputs as outputs (1 to 8)" : nullptr;
}

static const char *DynamicsChannels(int in, int out)
{
    return out < 1 || out > NIDIUM_DSP_MAX_CHANNELS || (in != out && in != out * 2)
               ? "needs as many inputs as outputs, or twice (the second half is the sidechain)"
               : nullptr;
}

static const char *ReverbChannels(int in, int out)
{
    return (in != 1 && in != 2) || out != 2 ? "the reverb has 1 or 2 inputs and 2 outputs" : nullptr;
}

static const char *ConvolverChannels(int in, int out)
{
    return in < 1 || in > NIDIUM_DSP_MAX_CHANNELS || (out != in && !(in == 1 && out == 2))
               ? "the convolver needs as many inputs as outputs (1 to 8), or 1 input and 2 outputs"
               : nullptr;
}

static const char *DelayChannels(int in, int out)
{
    return in != out || in < 1 || in > 2 ? "stereo-delay needs 1 or 2 inputs, as many outputs" : nullptr;
}

template <typename T>
static Kernel *Make(const Format &format)
{
    return new T(format);
}

template <bool Limiter>
static Kernel *MakeDynamics(const Format &format)
{
    return new DSPDynamics(Limiter, format);
}

template <DSPChorus::Kind Kind>
static Kernel *MakeChorus(const Format &format)
{
    return new DSPChorus(Kind, format);
}

static const struct Type
{
    const char *name;
    Refuse refuse;
    Kernel *(*make)(const Format &format);
} kTypes[] = {
    { "eq", AsManyChannels, Make<DSPEqualizer> },
    { "filter", AsManyChannels, Make<DSPFilter> },
    { "svf", AsManyChannels, Make<DSPFilter> },
    { "biquad", AsManyChannels, Make<DSPFilter> },
    { "ladder", AsManyChannels, Make<DSPLadder> },
    { "compressor", DynamicsChannels, MakeDynamics<false> },
    { "limiter", DynamicsChannels, MakeDynamics<true> },
    { "chorus", AsManyChannels, MakeChorus<DSPChorus::kChorus> },
    { "flanger", AsManyChannels, MakeChorus<DSPChorus::kFlanger> },
    { "ensemble", AsManyChannels, MakeChorus<DSPChorus::kEnsemble> },
    { "phaser", AsManyChannels, Make<DSPPhaser> },
    { "fdn-reverb", ReverbChannels, Make<DSPReverb> },
    { "convolver", ConvolverChannels, Make<DSPConvolver> },
    { "analyser", AnalyserChannels, Make<DSPAnalyser> },
    { "stereo-delay", DelayChannels, Make<DSPDelay> },
    { "tape-delay", AsManyChannels, Make<DSPTapeDelay> },
    { "saturator", AsManyChannels, Make<DSPSaturator> },
    { "bitcrusher", AsManyChannels, Make<DSPBitcrusher> },
    { "clip", ClipChannels, Make<DSPClip> },
};

static const Type *FindType(const char *name)
{
    for (const Type &type : kTypes) {
        if (strcmp(type.name, name) == 0) {
            return &type;
        }
    }
    return nullptr;
}

bool HasType(const char *type)
{
    return FindType(type) != nullptr;
}

Kernel *Create(const char *name, const Format &format, const char **error)
{
    const Type *type   = FindType(name);
    const char *reason = type ? type->refuse(format.in, format.out) : "no such type";
    if (reason) {
        if (error) {
            *error = reason;
        }
        return nullptr;
    }
    return type->make(format);
}
// }}}

} // namespace DSP
} // namespace AV
} // namespace Nidium
