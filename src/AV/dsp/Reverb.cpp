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

/* Lengths of the lines at size 0.5, in ms (no common factor) */
static const float kLineMs[DSPReverb::kLines]
    = { 31.7f, 37.3f, 41.9f, 47.1f, 53.3f, 59.7f, 67.3f, 73.1f };
static const float kDiffMs[4] = { 4.77f, 3.59f, 12.73f, 9.30f };
static const double kMaxPredelay = 0.25;
/* size 0..1 : the lengths times 0.3 to 2 */
static inline float SizeScale(float size)
{
    return 0.3f + 1.7f * size;
}
static const int kModDepth = 16;

DSPReverb::DSPReverb(int in, int out, Audio *audio)
    : AudioNodeDSP("fdn-reverb", in, out, audio)
{
    if ((in != 1 && in != 2) || out != 2) {
        throw new AudioNodeException("the reverb has 1 or 2 inputs and 2 outputs");
    }

    m_PDecay      = this->addParam("decay", 2.5f, 0.1f, 60);
    m_PSize       = this->addParam("size", 0.5f, 0, 1, 50);
    m_PDamping    = this->addParam("damping", 6000, 200, 20000);
    m_PPredelay   = this->addParam("predelay", 10, 0, kMaxPredelay * 1000, 50);
    m_PDiffusion  = this->addParam("diffusion", 0.6f, 0, 0.8f);
    m_PModulation = this->addParam("modulation", 0.5f, 0, 1);
    m_PWidth      = this->addParam("width", 1, 0, 1.5f);
    m_PMix        = this->addParam("mix", 0.3f, 0, 1);

    const double sr = this->sampleRate();
    m_LineSize      = 1;
    while (m_LineSize < kLineMs[kLines - 1] * 0.001 * SizeScale(1) * sr + kModDepth + 8) {
        m_LineSize <<= 1;
    }
    for (int i = 0; i < kLines; i++) {
        m_Lines[i] = static_cast<float *>(calloc(m_LineSize, sizeof(float)));
        m_LP[i]    = 0;
    }
    for (int d = 0; d < kDiffusers; d++) {
        m_DiffLen[d] = static_cast<int>(kDiffMs[d] * 0.001 * sr);
        for (int c = 0; c < 2; c++) {
            m_Diff[c][d]    = static_cast<float *>(calloc(m_DiffLen[d] + 1, sizeof(float)));
            m_DiffPos[c][d] = 0;
        }
    }
    m_PreSize = static_cast<int>(kMaxPredelay * sr) + 2;
    for (int c = 0; c < 2; c++) {
        m_Pre[c] = static_cast<float *>(calloc(m_PreSize, sizeof(float)));
    }
}

DSPReverb::~DSPReverb()
{
    for (int i = 0; i < kLines; i++) {
        free(m_Lines[i]);
    }
    for (int c = 0; c < 2; c++) {
        free(m_Pre[c]);
        for (int d = 0; d < kDiffusers; d++) {
            free(m_Diff[c][d]);
        }
    }
}

void DSPReverb::paramChanged(int idx)
{
    m_Dirty = true;
}

/* Lengths, gains of the lines for the decay (RT60), damping */
void DSPReverb::update()
{
    const double sr    = this->sampleRate();
    const float scale  = SizeScale(m_Params[m_PSize].cur);
    const double decay = m_Params[m_PDecay].cur;

    for (int i = 0; i < kLines; i++) {
        m_Length[i] = static_cast<float>(kLineMs[i] * 0.001 * scale * sr);
        m_Gain[i]   = static_cast<float>(pow(10.0, -3.0 * m_Length[i] / (decay * sr)));
    }
    m_Damp = static_cast<float>(exp(-kTwoPi * m_Params[m_PDamping].cur / sr));
}

void DSPReverb::render(int offset, int count)
{
    static const int kControl = 16;
    const int mask  = m_LineSize - 1;
    const double sr = this->sampleRate();

    for (int pos = 0; pos < count; pos += kControl) {
        const int n = std::min(kControl, count - pos);

        Param &decay = m_Params[m_PDecay], &size = m_Params[m_PSize],
              &damping = m_Params[m_PDamping];
        if (m_Dirty || decay.moving() || size.moving() || damping.moving()) {
            this->update();
            m_Dirty = false;
        }

        float *inL  = this->frame(0, offset + pos);
        float *inR  = m_InCount > 1 ? this->frame(1, offset + pos) : inL;
        float *outL = this->frame(0, offset + pos);
        float *outR = this->frame(1, offset + pos);

        Param &predelay = m_Params[m_PPredelay], &diffusion = m_Params[m_PDiffusion],
              &modulation = m_Params[m_PModulation], &width = m_Params[m_PWidth],
              &mix = m_Params[m_PMix];

        const int pre    = std::min(m_PreSize - 1, static_cast<int>(predelay.cur * 0.001 * sr));
        const float diff = diffusion.cur;
        const float modA = modulation.cur * kModDepth;

        for (int i = 0; i < n; i++) {
            const float xl = inL[i], xr = inR[i];

            /* Predelay */
            m_Pre[0][m_PrePos] = xl;
            m_Pre[1][m_PrePos] = xr;
            int rp             = m_PrePos - pre;
            if (rp < 0) rp += m_PreSize;
            float in[2] = { m_Pre[0][rp], m_Pre[1][rp] };
            if (++m_PrePos >= m_PreSize) m_PrePos = 0;

            /* Diffusion : Schroeder all-passes */
            for (int c = 0; c < 2; c++) {
                float v = in[c];
                for (int d = 0; d < kDiffusers; d++) {
                    float *buf  = m_Diff[c][d];
                    int &p      = m_DiffPos[c][d];
                    float delayed = buf[p];
                    float w       = v + diff * delayed;
                    float o       = delayed - diff * w;
                    buf[p]        = w;
                    if (++p >= m_DiffLen[d]) p = 0;
                    v = o;
                }
                in[c] = v;
            }

            /* The lines : two of them modulated */
            const float m0 = modA * static_cast<float>(sin(kTwoPi * m_ModPhase));
            const float m1 = modA * static_cast<float>(cos(kTwoPi * m_ModPhase * 0.73));
            float y[kLines];
            float sum = 0;
            for (int l = 0; l < kLines; l++) {
                float len = m_Length[l];
                if (l == 0) len += m0 + kModDepth;
                if (l == 4) len += m1 + kModDepth;
                const float rpos = static_cast<float>(m_Pos) - len;
                const int ip     = static_cast<int>(floorf(rpos));
                const float f    = rpos - ip;
                const float a    = m_Lines[l][ip & mask];
                const float b    = m_Lines[l][(ip + 1) & mask];
                float v          = a + (b - a) * f;
                /* Damping : a low pass in the loop */
                m_LP[l] = v + m_Damp * (m_LP[l] - v);
                v       = m_LP[l] * m_Gain[l];
                y[l]    = v;
                sum += v;
            }

            /* Householder : y - 2/N sum, then the input */
            const float h = sum * (2.f / kLines);
            for (int l = 0; l < kLines; l++) {
                m_Lines[l][m_Pos & mask] = y[l] - h + in[l & 1] * 0.5f;
            }

            /* Two orthogonal mixes of the lines */
            float wl = (y[0] - y[1] + y[2] - y[3] + y[4] - y[5] + y[6] - y[7]) * 0.35f;
            float wr = (y[0] + y[1] - y[2] - y[3] + y[4] + y[5] - y[6] - y[7]) * 0.35f;
            const float wd  = width.next();
            const float mid = 0.5f * (wl + wr), side = 0.5f * (wl - wr) * wd;
            wl              = mid + side;
            wr              = mid - side;

            const float mx = mix.next();
            outL[i]        = xl + (wl - xl) * mx;
            outR[i]        = xr + (wr - xr) * mx;

            m_Pos = (m_Pos + 1) & mask;
            m_ModPhase += 0.5 / sr;
            if (m_ModPhase >= 100) m_ModPhase -= 100;
        }

        for (int l = 0; l < kLines; l++) {
            if (fabsf(m_LP[l]) < 1e-15f) m_LP[l] = 0;
        }

        decay.skip(n);
        size.skip(n);
        damping.skip(n);
        predelay.skip(n);
        diffusion.skip(n);
        modulation.skip(n);
    }
}

} // namespace AV
} // namespace Nidium
