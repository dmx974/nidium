/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Nodes.h"

#include <stdlib.h>
#include <string.h>

namespace Nidium {
namespace AV {

/* Longest lookahead, in seconds */
static const double kMaxLookahead = 0.02;

DSPDynamics::DSPDynamics(bool limiter, int in, int out, Audio *audio)
    : AudioNodeDSP(limiter ? "limiter" : "compressor", in, out, audio), m_Limiter(limiter)
{
    if (out < 1 || out > NIDIUM_DSP_MAX_CHANNELS || (in != out && in != out * 2)) {
        throw new AudioNodeException(
            "needs as many inputs as outputs, or twice (the second half is the sidechain)");
    }
    m_Channels = out;

    m_PThreshold = this->addParam("threshold", limiter ? -1 : -18, -80, 0);
    m_PRatio     = this->addParam("ratio", 4, 1, 100);
    m_PAttack    = this->addParam("attack", limiter ? 0 : 10, 0, 500);
    m_PRelease   = this->addParam("release", limiter ? 60 : 120, 1, 5000);
    m_PKnee      = this->addParam("knee", limiter ? 0 : 6, 0, 36);
    m_PMakeup    = this->addParam("makeup", 0, -24, 48);
    m_PLookahead = this->addParam("lookahead", limiter ? 5 : 0, 0, kMaxLookahead * 1000, 0);
    m_PMix       = this->addParam("mix", 1, 0, 1);
    m_PSidechain = this->addParam("sidechain", in == out * 2 ? 1 : 0, 0, 1, 0);
    /* The limiter : its ceiling is the threshold */
    m_PCeiling = m_PThreshold;

    m_MReduction = this->addMeter("reduction");
    if (limiter) {
        m_PTruePeak = this->addParam("truePeak", 0, 0, 1, 0);
        m_MTruePeak = this->addMeter("truePeak");
        this->setMeter(m_MTruePeak, -200.f);
    }

    /* The lookahead, and the delay of the true peak detection */
    m_DelaySize = static_cast<int>(kMaxLookahead * this->sampleRate()) + 2 + DSP::TruePeak::kDelay;
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_Delay[ch] = ch < m_Channels
                          ? static_cast<float *>(calloc(m_DelaySize, sizeof(float)))
                          : nullptr;
    }
    m_Needed   = static_cast<float *>(calloc(m_DelaySize, sizeof(float)));
    m_Avg      = static_cast<float *>(calloc(m_DelaySize, sizeof(float)));
    m_MinQueue = static_cast<int *>(calloc(m_DelaySize, sizeof(int)));
    for (int i = 0; i < m_DelaySize; i++) {
        m_Needed[i] = 1;
        m_Avg[i]    = 1;
    }
    m_Env = limiter ? 1.f : 0.f;
}

DSPDynamics::~DSPDynamics()
{
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_Delay[ch]);
    }
    free(m_Needed);
    free(m_Avg);
    free(m_MinQueue);
}

int DSPDynamics::lookahead() const
{
    int n = static_cast<int>(m_Params[m_PLookahead].cur * 0.001 * this->sampleRate() + 0.5);
    return std::min(std::max(n, 0), m_DelaySize - 2 - DSP::TruePeak::kDelay);
}

void DSPDynamics::render(int offset, int count)
{
    m_MaxReduction = 0;
    m_MaxTruePeak  = 0;
    if (m_Limiter) {
        this->renderLimiter(offset, count);
    } else {
        this->renderCompressor(offset, count);
    }
    if (offset == 0) {
        this->setMeter(m_MReduction, m_MaxReduction);
    } else {
        this->setMeter(m_MReduction, std::max(this->getMeter(m_MReduction), m_MaxReduction));
    }
    if (m_MTruePeak >= 0) {
        const float tp = DSP::GainToDb(m_MaxTruePeak);
        this->setMeter(m_MTruePeak, offset == 0 ? tp : std::max(this->getMeter(m_MTruePeak), tp));
    }
}

/* Coefficient of a one pole reaching 1 - 1/e in |ms| */
static inline float PoleCoef(float ms, double sr)
{
    if (ms <= 0) {
        return 0;
    }
    return expf(static_cast<float>(-1.0 / (ms * 0.001 * sr)));
}

void DSPDynamics::renderCompressor(int offset, int count)
{
    const double sr     = this->sampleRate();
    const int la        = this->lookahead();
    const bool sidechain = m_InCount == m_Channels * 2 && m_Params[m_PSidechain].cur >= 0.5f;
    const int detect    = sidechain ? m_Channels : 0;

    Param &threshold = m_Params[m_PThreshold], &ratio = m_Params[m_PRatio],
          &knee = m_Params[m_PKnee], &makeup = m_Params[m_PMakeup], &mix = m_Params[m_PMix];
    float att = PoleCoef(m_Params[m_PAttack].cur, sr);
    float rel = PoleCoef(m_Params[m_PRelease].cur, sr);

    for (int i = 0; i < count; i++) {
        /* The level : the loudest channel of the detector */
        float level = 0;
        for (int ch = 0; ch < m_Channels; ch++) {
            level = std::max(level, fabsf(m_Frames[detect + ch][offset + i]));
        }
        const float db = DSP::GainToDb(level);

        /* The gain computer, soft knee */
        const float t = threshold.next(), r = ratio.next(), w = knee.next();
        const float over = db - t;
        float red;
        if (2 * over < -w) {
            red = 0;
        } else if (2 * fabsf(over) <= w && w > 0) {
            const float x = over + w * 0.5f;
            red           = (1 - 1 / r) * x * x / (2 * w);
        } else {
            red = (1 - 1 / r) * over;
        }

        /* Attack when the reduction grows, release when it falls */
        const float c = red > m_Env ? att : rel;
        m_Env         = red + c * (m_Env - red);
        if (m_Env < 1e-6f) {
            m_Env = 0;
        }
        m_MaxReduction = std::max(m_MaxReduction, m_Env);

        const float gain = DSP::DbToGain(makeup.next() - m_Env);
        const float m    = mix.next();

        for (int ch = 0; ch < m_Channels; ch++) {
            float &s = m_Frames[ch][offset + i];
            float x  = s;
            if (la > 0) {
                float *d          = m_Delay[ch];
                d[m_DelayPos]     = s;
                int rpos          = m_DelayPos - la;
                if (rpos < 0) rpos += m_DelaySize;
                x = d[rpos];
            }
            s = x + (x * gain - x) * m;
        }
        if (la > 0) {
            if (++m_DelayPos >= m_DelaySize) {
                m_DelayPos = 0;
            }
        }
    }

    m_Params[m_PAttack].skip(count);
    m_Params[m_PRelease].skip(count);
}

/*
    Brickwall : g[n] = min(1, ceiling / |x[n]|) is the gain each sample needs.
    The gain applied to the sample delayed by L (the lookahead) is the minimum
    of the gains needed over the L + 1 samples to come, averaged over L + 1
    samples : it never goes over the minimum at the sample that needs it, and
    it changes smoothly. Then it recovers with the release.
*/
void DSPDynamics::renderLimiter(int offset, int count)
{
    const double sr = this->sampleRate();
    const int la    = std::max(1, this->lookahead());
    const int win   = la + 1;
    const int size  = m_DelaySize;
    const bool sidechain = m_InCount == m_Channels * 2 && m_Params[m_PSidechain].cur >= 0.5f;
    const int detect     = sidechain ? m_Channels : 0;
    /* True peak : the detection is late by the FIR, the audio is delayed as much more */
    const bool tp    = m_Params[m_PTruePeak].cur >= 0.5f;
    const int delay  = la + (tp ? DSP::TruePeak::kDelay : 0);

    Param &ceiling = m_Params[m_PCeiling], &makeup = m_Params[m_PMakeup], &mix = m_Params[m_PMix];
    const float rel = PoleCoef(m_Params[m_PRelease].cur, sr);

    if (win != m_LastWin) {
        /* Another lookahead : the average starts again from the gains kept */
        m_LastWin = win;
        m_AvgSum  = 0;
        int64_t n = std::min<int64_t>(m_Count, win);
        for (int64_t k = 0; k < n; k++) {
            m_AvgSum += m_Avg[static_cast<int>((m_Count - 1 - k) % size)];
        }
        m_MinHead = m_MinTail = 0;
    }

    for (int i = 0; i < count; i++) {
        const float mk  = DSP::DbToGain(makeup.next());
        const float ceil = DSP::DbToGain(ceiling.next());

        float level = 0;
        if (tp) {
            for (int ch = 0; ch < m_Channels; ch++) {
                level = std::max(level, m_TPIn[ch].push(m_Frames[detect + ch][offset + i] * mk));
            }
        } else {
            for (int ch = 0; ch < m_Channels; ch++) {
                level = std::max(level, fabsf(m_Frames[detect + ch][offset + i]) * mk);
            }
        }
        const float need = level > ceil ? ceil / level : 1.f;

        /* The ring of the gains needed, and the monotonic queue of its minimum */
        const int pos = static_cast<int>(m_Count % size);
        m_Needed[pos] = need;
        while (m_MinTail != m_MinHead) {
            int last = m_MinQueue[(m_MinTail - 1 + size) % size];
            if (m_Needed[last] >= need) {
                m_MinTail = (m_MinTail - 1 + size) % size;
            } else {
                break;
            }
        }
        m_MinQueue[m_MinTail] = pos;
        m_MinTail             = (m_MinTail + 1) % size;
        /* Out of the window : older than |win| samples */
        while (true) {
            int first   = m_MinQueue[m_MinHead];
            int64_t age = (pos - first + size) % size;
            if (age >= win) {
                m_MinHead = (m_MinHead + 1) % size;
            } else {
                break;
            }
        }
        float minimum = m_Needed[m_MinQueue[m_MinHead]];

        /* Release : the minimum may rise only slowly */
        if (minimum > m_Env) {
            minimum = minimum + rel * (m_Env - minimum);
        }
        m_Env = minimum;

        /* Average over the window */
        m_Avg[pos] = minimum;
        m_AvgSum += minimum;
        if (m_Count >= win) {
            m_AvgSum -= m_Avg[(pos - win + size) % size];
        }
        const double filled = std::min<int64_t>(m_Count + 1, win);
        float gain = static_cast<float>(m_AvgSum / filled);
        if (m_Count + 1 < win) {
            /* The first samples : what isn't in the average yet is 1 */
            gain = static_cast<float>((m_AvgSum + (win - filled)) / win);
        }
        gain = std::min(gain, 1.f);

        m_MaxReduction = std::max(m_MaxReduction, -DSP::GainToDb(gain));
        const float m  = mix.next();

        for (int ch = 0; ch < m_Channels; ch++) {
            float *d      = m_Delay[ch];
            d[m_DelayPos] = m_Frames[ch][offset + i];
            int rpos      = m_DelayPos - delay;
            if (rpos < 0) rpos += size;
            const float x = d[rpos] * mk;
            float y       = x * gain;
            /* Rounding of the average : never over the ceiling */
            y                         = std::min(std::max(y, -ceil), ceil);
            const float o             = x + (y - x) * m;
            m_Frames[ch][offset + i] = o;
            /* The meter : the true peak of the output, in both modes */
            m_MaxTruePeak = std::max(m_MaxTruePeak, m_TPOut[ch].push(o));
        }
        if (++m_DelayPos >= size) {
            m_DelayPos = 0;
        }
        m_Count++;
    }

    /* Drift of the running sum */
    if ((m_Count & 0xFFFF) < static_cast<unsigned>(count) && m_Count >= win) {
        double s = 0;
        for (int k = 0; k < win; k++) {
            s += m_Avg[(static_cast<int>((m_Count - 1 - k) % size) + size) % size];
        }
        m_AvgSum = s;
    }

    m_Params[m_PRelease].skip(count);
    m_Params[m_PAttack].skip(count);
    m_Params[m_PRatio].skip(count);
    m_Params[m_PKnee].skip(count);
}

} // namespace AV
} // namespace Nidium
