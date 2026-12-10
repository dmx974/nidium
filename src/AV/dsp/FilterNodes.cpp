/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Nodes.h"

#include <stdio.h>
#include <string.h>

namespace Nidium {
namespace AV {

/*
    The coefficients of the filters follow their parameters every
    kControl samples while they glide (0.33 ms at 48 kHz), the gains every
    sample.
*/
static const int kControl = 16;

namespace DSP {
int FilterTypeFromName(const char *name)
{
    static const char *names[][2] = {
        { "lowpass", "lp" },   { "highpass", "hp" },   { "bandpass", "bp" },
        { "notch", "notch" },  { "peak", "resonant" }, { "allpass", "ap" },
        { "bell", "peaking" }, { "lowshelf", "ls" },   { "highshelf", "hs" },
    };
    for (int i = 0; i < kFilter_Count; i++) {
        if (strcmp(name, names[i][0]) == 0 || strcmp(name, names[i][1]) == 0) {
            return i;
        }
    }
    return -1;
}
} // namespace DSP

static void CheckChannels(int in, int out)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("this node needs as many inputs as outputs (1 to 8)");
    }
}

// {{{ DSPFilter
DSPFilter::DSPFilter(int in, int out, Audio *audio)
    : AudioNodeDSP("filter", in, out, audio)
{
    CheckChannels(in, out);
    m_PType  = this->addParam("type", DSP::kFilter_LowPass, 0, DSP::kFilter_Count - 1, 0);
    m_PFreq  = this->addParam("freq", 1000, 5, 24000);
    m_PQ     = this->addParam("q", 0.7071f, 0.025f, 40);
    m_PGain  = this->addParam("gain", 0, -48, 48);
    m_PSlope = this->addParam("slope", 1, 1, 2, 0);
    m_PMix   = this->addParam("mix", 1, 0, 1);
}

void DSPFilter::paramChanged(int idx)
{
    m_Dirty = true;
}

void DSPFilter::render(int offset, int count)
{
    const int stages = m_Params[m_PSlope].cur >= 1.5f ? 2 : 1;

    for (int pos = 0; pos < count; pos += kControl) {
        const int n = std::min(kControl, count - pos);

        Param &freq = m_Params[m_PFreq], &q = m_Params[m_PQ], &gain = m_Params[m_PGain];
        if (m_Dirty || freq.moving() || q.moving() || gain.moving()) {
            m_Coefs.set(static_cast<int>(m_Params[m_PType].cur + 0.5f), freq.cur,
                        q.cur, gain.cur, this->sampleRate());
            m_Dirty = false;
        }

        Param mix = m_Params[m_PMix];
        for (int ch = 0; ch < m_InCount; ch++) {
            float *buf = this->frame(ch, offset + pos);
            mix        = m_Params[m_PMix];
            for (int i = 0; i < n; i++) {
                const float x = buf[i];
                float y       = m_State[ch][0].tick(m_Coefs, x);
                if (stages == 2) {
                    y = m_State[ch][1].tick(m_Coefs, y);
                }
                const float m = mix.next();
                buf[i]        = x + (y - x) * m;
            }
        }
        m_Params[m_PMix] = mix;

        freq.skip(n);
        q.skip(n);
        gain.skip(n);
    }

    for (int ch = 0; ch < m_InCount; ch++) {
        m_State[ch][0].flush();
        m_State[ch][1].flush();
    }
}
// }}}

// {{{ DSPLadder
DSPLadder::DSPLadder(int in, int out, Audio *audio)
    : AudioNodeDSP("ladder", in, out, audio)
{
    CheckChannels(in, out);
    m_PFreq  = this->addParam("freq", 1000, 5, 24000);
    m_PRes   = this->addParam("resonance", 0, 0, 1);
    m_PDrive = this->addParam("drive", 1, 0.1f, 10);
    m_PMix   = this->addParam("mix", 1, 0, 1);
}

void DSPLadder::render(int offset, int count)
{
    for (int pos = 0; pos < count; pos += kControl) {
        const int n = std::min(kControl, count - pos);

        Param &freq = m_Params[m_PFreq], &res = m_Params[m_PRes];
        m_State[0].set(freq.cur, res.cur, this->sampleRate());

        Param drive0 = m_Params[m_PDrive], mix0 = m_Params[m_PMix];
        Param drive, mix;
        for (int ch = 0; ch < m_InCount; ch++) {
            DSP::Ladder &l = m_State[ch];
            l.G            = m_State[0].G;
            l.k            = m_State[0].k;
            l.comp         = m_State[0].comp;

            float *buf = this->frame(ch, offset + pos);
            drive      = drive0;
            mix        = mix0;
            for (int i = 0; i < n; i++) {
                const float x = buf[i];
                const float d = drive.next();
                const float y = l.tick(x * d) / d;
                const float m = mix.next();
                buf[i]        = x + (y - x) * m;
            }
        }
        m_Params[m_PDrive] = drive;
        m_Params[m_PMix]   = mix;

        freq.skip(n);
        res.skip(n);
    }

    for (int ch = 0; ch < m_InCount; ch++) {
        m_State[ch].flush();
    }
}
// }}}

// {{{ DSPEqualizer
DSPEqualizer::DSPEqualizer(int in, int out, Audio *audio)
    : AudioNodeDSP("eq", in, out, audio)
{
    CheckChannels(in, out);

    static const float freqs[kBands] = { 40, 100, 250, 600, 1500, 3500, 8000, 14000 };
    static const char *suffix[5]     = { "type", "freq", "q", "gain", "on" };

    for (int b = 0; b < kBands; b++) {
        for (int s = 0; s < 5; s++) {
            snprintf(m_Names[b][s], sizeof(m_Names[b][s]), "b%d.%s", b, suffix[s]);
        }
        int type = b == 0 ? DSP::kFilter_LowShelf
                          : (b == kBands - 1 ? DSP::kFilter_HighShelf : DSP::kFilter_Bell);
        Band &band = m_Bands[b];
        band.type  = this->addParam(m_Names[b][0], type, 0, DSP::kFilter_Count - 1, 0);
        band.freq  = this->addParam(m_Names[b][1], freqs[b], 5, 24000);
        band.q     = this->addParam(m_Names[b][2], 0.7071f, 0.025f, 40);
        band.gain  = this->addParam(m_Names[b][3], 0, -48, 48);
        band.on    = this->addParam(m_Names[b][4], 0, 0, 1, 0);
    }
    m_POutput = this->addParam("output", 0, -48, 48);
}

void DSPEqualizer::paramChanged(int idx)
{
    for (int b = 0; b < kBands; b++) {
        Band &band = m_Bands[b];
        if (idx == band.type || idx == band.freq || idx == band.q || idx == band.gain
            || idx == band.on) {
            band.dirty = true;
            if (idx == band.on) {
                for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
                    band.state[ch].reset();
                }
            }
        }
    }
}

void DSPEqualizer::render(int offset, int count)
{
    for (int pos = 0; pos < count; pos += kControl) {
        const int n = std::min(kControl, count - pos);

        for (int b = 0; b < kBands; b++) {
            Band &band = m_Bands[b];
            if (m_Params[band.on].cur < 0.5f) {
                continue;
            }
            Param &freq = m_Params[band.freq], &q = m_Params[band.q],
                  &gain = m_Params[band.gain];
            if (band.dirty || freq.moving() || q.moving() || gain.moving()) {
                band.coefs.set(static_cast<int>(m_Params[band.type].cur + 0.5f), freq.cur,
                               q.cur, gain.cur, this->sampleRate());
                band.dirty = false;
            }
            for (int ch = 0; ch < m_InCount; ch++) {
                float *buf          = this->frame(ch, offset + pos);
                DSP::SVFState &st   = band.state[ch];
                const DSP::SVFCoefs c = band.coefs;
                for (int i = 0; i < n; i++) {
                    buf[i] = st.tick(c, buf[i]);
                }
            }
        }

        Param &output = m_Params[m_POutput];
        if (!output.moving() && output.cur != 0) {
            const float g = DSP::DbToGain(output.cur);
            for (int ch = 0; ch < m_InCount; ch++) {
                float *buf = this->frame(ch, offset + pos);
                for (int i = 0; i < n; i++) {
                    buf[i] *= g;
                }
            }
        } else if (output.moving()) {
            Param o = output;
            for (int ch = 0; ch < m_InCount; ch++) {
                float *buf = this->frame(ch, offset + pos);
                o          = output;
                for (int i = 0; i < n; i++) {
                    buf[i] *= DSP::DbToGain(o.next());
                }
            }
            output = o;
        }

        for (int i = 0; i < m_ParamCount; i++) {
            if (i != m_POutput) {
                m_Params[i].skip(n);
            }
        }
    }

    for (int b = 0; b < kBands; b++) {
        for (int ch = 0; ch < m_InCount; ch++) {
            m_Bands[b].state[ch].flush();
        }
    }
}
// }}}

} // namespace AV
} // namespace Nidium
