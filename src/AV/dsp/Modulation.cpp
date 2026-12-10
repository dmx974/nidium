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

static const double kTwoPi = 6.28318530717958647692;

/* Longest delay of a voice (base + depth), seconds */
static const double kMaxChorusDelay = 0.08;

static void CheckChannels(int in, int out)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("this node needs as many inputs as outputs (1 to 8)");
    }
}

// {{{ DSPChorus
DSPChorus::DSPChorus(Kind kind, int in, int out, Audio *audio)
    : AudioNodeDSP(kind == kFlanger ? "flanger" : (kind == kEnsemble ? "ensemble" : "chorus"),
                   in, out, audio),
      m_Kind(kind)
{
    CheckChannels(in, out);
    m_Channels = in;

    switch (kind) {
        case kChorus:
            m_PRate     = this->addParam("rate", 0.8f, 0.01f, 20);
            m_PDepth    = this->addParam("depth", 3, 0, 20);
            m_PDelay    = this->addParam("delay", 12, 0.1f, 50);
            m_PVoices   = this->addParam("voices", 2, 1, 4, 0);
            m_PFeedback = this->addParam("feedback", 0, -0.95f, 0.95f);
            m_PMix      = this->addParam("mix", 0.5f, 0, 1);
            break;
        case kFlanger:
            m_PRate     = this->addParam("rate", 0.25f, 0.01f, 20);
            m_PDepth    = this->addParam("depth", 2, 0, 10);
            m_PDelay    = this->addParam("delay", 1, 0.05f, 20);
            m_PVoices   = this->addParam("voices", 1, 1, 4, 0);
            m_PFeedback = this->addParam("feedback", 0.6f, -0.95f, 0.95f);
            m_PMix      = this->addParam("mix", 0.5f, 0, 1);
            break;
        case kEnsemble:
            m_PRate     = this->addParam("rate", 0.6f, 0.01f, 10);
            m_PDepth    = this->addParam("depth", 4, 0, 20);
            m_PDelay    = this->addParam("delay", 10, 1, 40);
            m_PVoices   = this->addParam("voices", 3, 3, 3, 0);
            m_PFeedback = this->addParam("feedback", 0, -0.95f, 0.95f);
            m_PMix      = this->addParam("mix", 0.6f, 0, 1);
            break;
    }
    m_PSpread = this->addParam("spread", 1, 0, 1);

    m_LineSize = 1;
    while (m_LineSize < kMaxChorusDelay * this->sampleRate() + 8) {
        m_LineSize <<= 1;
    }
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_Line[ch] = ch < m_Channels ? static_cast<float *>(calloc(m_LineSize, sizeof(float)))
                                     : nullptr;
        m_Fb[ch]   = 0;
    }
}

DSPChorus::~DSPChorus()
{
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_Line[ch]);
    }
}

/* Cubic (Hermite) read, |delay| samples behind |pos| */
static inline float ReadHermite(const float *line, int mask, int pos, float delay)
{
    const float rp = static_cast<float>(pos) - delay;
    int i          = static_cast<int>(floorf(rp));
    const float f  = rp - i;
    const float y0 = line[(i - 1) & mask], y1 = line[i & mask], y2 = line[(i + 1) & mask],
                y3 = line[(i + 2) & mask];
    const float c1 = 0.5f * (y2 - y0);
    const float c2 = y0 - 2.5f * y1 + 2.f * y2 - 0.5f * y3;
    const float c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
}

void DSPChorus::render(int offset, int count)
{
    const double sr   = this->sampleRate();
    const int mask    = m_LineSize - 1;
    const int voices  = std::max(1, std::min(4, static_cast<int>(m_Params[m_PVoices].cur + 0.5f)));
    const float maxD  = static_cast<float>(kMaxChorusDelay * sr) - 4;
    const float msToS = static_cast<float>(sr * 0.001);

    Param rate0 = m_Params[m_PRate], depth0 = m_Params[m_PDepth], delay0 = m_Params[m_PDelay],
          fb0 = m_Params[m_PFeedback], mix0 = m_Params[m_PMix], spread0 = m_Params[m_PSpread];
    const double phase0 = m_Phase, phase20 = m_Phase2;
    const int pos0      = m_Pos;

    for (int ch = 0; ch < m_Channels; ch++) {
        Param rate = rate0, depth = depth0, delay = delay0, fb = fb0, mix = mix0, spread = spread0;
        double phase = phase0, phase2 = phase20;
        int pos      = pos0;
        float *line  = m_Line[ch];
        float *buf   = this->frame(ch, offset);
        /* The right channel a quarter of a period later (with spread = 1) */
        const float chOffset = (ch & 1) ? 0.25f : 0.f;

        for (int i = 0; i < count; i++) {
            const float x = buf[i];
            line[pos & mask] = x + m_Fb[ch] * fb.next();

            const float d  = delay.next() * msToS;
            const float dp = depth.next() * msToS;
            const float off = chOffset * spread.next();
            float wet       = 0;

            for (int v = 0; v < voices; v++) {
                const double ph = phase + static_cast<double>(v) / voices + off;
                float lfo       = 0.5f + 0.5f * sinf(static_cast<float>(kTwoPi * ph));
                if (m_Kind == kEnsemble) {
                    const double ph2 = phase2 + static_cast<double>(v) / voices + off;
                    lfo = 0.85f * lfo + 0.15f * (0.5f + 0.5f * sinf(static_cast<float>(kTwoPi * ph2)));
                }
                float del = std::min(std::max(d + dp * lfo, 1.f), maxD);
                wet += ReadHermite(line, mask, pos, del);
            }
            wet /= voices;
            m_Fb[ch] = wet;

            const float m = mix.next();
            buf[i]        = x + (wet - x) * m;

            const float r = rate.next();
            phase += r / sr;
            phase2 += r * 11.3 / sr;
            if (phase >= 1) phase -= 1;
            if (phase2 >= 1) phase2 -= 1;
            pos++;
        }

        if (ch == m_Channels - 1) {
            m_Params[m_PRate]     = rate;
            m_Params[m_PDepth]    = depth;
            m_Params[m_PDelay]    = delay;
            m_Params[m_PFeedback] = fb;
            m_Params[m_PMix]      = mix;
            m_Params[m_PSpread]   = spread;
            m_Phase               = phase;
            m_Phase2              = phase2;
            m_Pos                 = pos & mask;
        }
    }
}
// }}}

// {{{ DSPPhaser
DSPPhaser::DSPPhaser(int in, int out, Audio *audio)
    : AudioNodeDSP("phaser", in, out, audio)
{
    CheckChannels(in, out);
    m_Channels  = in;
    m_PRate     = this->addParam("rate", 0.3f, 0.01f, 20);
    m_PDepth    = this->addParam("depth", 0.7f, 0, 1);
    m_PFreq     = this->addParam("freq", 800, 20, 16000);
    m_PStages   = this->addParam("stages", 6, 2, kMaxStages, 0);
    m_PFeedback = this->addParam("feedback", 0.5f, -0.95f, 0.95f);
    m_PSpread   = this->addParam("spread", 1, 0, 1);
    m_PMix      = this->addParam("mix", 0.5f, 0, 1);
    memset(m_State, 0, sizeof(m_State));
    memset(m_Fb, 0, sizeof(m_Fb));
}

void DSPPhaser::render(int offset, int count)
{
    static const int kControl = 16;
    const double sr  = this->sampleRate();
    const int stages = std::max(2, std::min(kMaxStages, static_cast<int>(m_Params[m_PStages].cur + 0.5f)));

    for (int pos = 0; pos < count; pos += kControl) {
        const int n = std::min(kControl, count - pos);

        Param &rate = m_Params[m_PRate], &depth = m_Params[m_PDepth], &freq = m_Params[m_PFreq],
              &spread = m_Params[m_PSpread];
        Param fb0 = m_Params[m_PFeedback], mix0 = m_Params[m_PMix];
        Param fb, mix;

        for (int ch = 0; ch < m_Channels; ch++) {
            /* ±2 octaves around freq at depth 1 */
            const double ph  = m_Phase + ((ch & 1) ? 0.25 * spread.cur : 0);
            const double lfo = sin(kTwoPi * ph) * 0.5;
            const double f   = std::min(freq.cur * pow(2.0, depth.cur * 4 * lfo), sr * 0.45);
            const double t   = tan(DSP::kPi * f / sr);
            const float a    = static_cast<float>((t - 1) / (t + 1));

            float *buf = this->frame(ch, offset + pos);
            float *st  = m_State[ch];
            fb         = fb0;
            mix        = mix0;
            for (int i = 0; i < n; i++) {
                const float x = buf[i];
                float y       = x + m_Fb[ch] * fb.next();
                for (int s = 0; s < stages; s++) {
                    const float o = a * y + st[s];
                    st[s]         = y - a * o;
                    y             = o;
                }
                m_Fb[ch]      = y;
                const float m = mix.next();
                buf[i]        = x + (y - x) * m;
            }
            for (int s = 0; s < stages; s++) {
                if (fabsf(st[s]) < 1e-15f) st[s] = 0;
            }
        }
        m_Params[m_PFeedback] = fb;
        m_Params[m_PMix]      = mix;

        m_Phase += rate.cur * n / sr;
        if (m_Phase >= 1) m_Phase -= 1;

        rate.skip(n);
        depth.skip(n);
        freq.skip(n);
        spread.skip(n);
    }
}
// }}}

} // namespace AV
} // namespace Nidium
