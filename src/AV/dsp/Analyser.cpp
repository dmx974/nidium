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
static const float kLufsFloor = -70.f;

DSPAnalyser::DSPAnalyser(int in, int out, Audio *audio)
    : AudioNodeDSP("analyser", in, out, audio)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("the analyser needs as many inputs as outputs (1 to 8)");
    }
    m_Channels = in;

    m_MPeak        = this->addMeter("peak");
    m_MRms         = this->addMeter("rms");
    m_MPeakL       = this->addMeter("peakL");
    m_MPeakR       = this->addMeter("peakR");
    m_MLufsM       = this->addMeter("lufsM");
    m_MLufsS       = this->addMeter("lufsS");
    m_MLufsI       = this->addMeter("lufsI");
    m_MCorrelation = this->addMeter("correlation");
    m_MTruePeak    = this->addMeter("truePeak");
    for (int i = m_MPeak; i <= m_MLufsI; i++) {
        this->setMeter(i, -200.f);
    }
    this->setMeter(m_MTruePeak, -200.f);

    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_History[ch] = ch < m_Channels ? static_cast<float *>(calloc(kHistory, sizeof(float)))
                                        : nullptr;
    }

    /* K weighting of ITU-R BS.1770 : a high shelf, then a high pass */
    const double sr = this->sampleRate();
    m_KShelf.set(DSP::kFilter_HighShelf, 1681.974450955533, 0.7071752369554196, 3.999843853973347, sr);
    m_KHigh.set(DSP::kFilter_HighPass, 38.13547087602444, 0.5003270373238773, 0, sr);
    m_StepLen = static_cast<int>(sr * 0.1);
    memset(m_Steps, 0, sizeof(m_Steps));
    memset(m_Hist, 0, sizeof(m_Hist));

    m_FFTIn    = static_cast<float *>(calloc(kMaxFFT, sizeof(float)));
    m_FFTRe    = static_cast<float *>(calloc(kMaxFFT / 2 + 1, sizeof(float)));
    m_FFTIm    = static_cast<float *>(calloc(kMaxFFT / 2 + 1, sizeof(float)));
    m_Window   = static_cast<float *>(calloc(kMaxFFT, sizeof(float)));
    m_Smoothed = static_cast<float *>(calloc(kMaxFFT / 2 + 1, sizeof(float)));
}

DSPAnalyser::~DSPAnalyser()
{
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_History[ch]);
    }
    free(m_FFTIn);
    free(m_FFTRe);
    free(m_FFTIm);
    free(m_Window);
    free(m_Smoothed);
}

static inline float Loudness(double meanSquare)
{
    return meanSquare > 0 ? static_cast<float>(-0.691 + 10 * log10(meanSquare)) : -200.f;
}

void DSPAnalyser::beginBlock()
{
    const int n        = this->blockSize();
    const uint64_t w   = m_Written.load(std::memory_order_relaxed);
    const int at       = static_cast<int>(w % kHistory);

    if (m_ResetLoudness.exchange(false)) {
        memset(m_Hist, 0, sizeof(m_Hist));
        m_StepsFilled = 0;
        m_StepIndex   = 0;
        m_StepSum     = 0;
        m_StepCount   = 0;
        this->setMeter(m_MLufsI, -200.f);
    }

    float peak = 0, peaks[2] = { 0, 0 }, truePeak = 0;
    double sumSq = 0, lr = 0, ll = 0, rr = 0;

    for (int ch = 0; ch < m_Channels; ch++) {
        const float *buf = m_Frames[ch];
        float *hist      = m_History[ch];
        if (at + n <= kHistory) {
            memcpy(hist + at, buf, n * sizeof(float));
        } else {
            int first = kHistory - at;
            memcpy(hist + at, buf, first * sizeof(float));
            memcpy(hist, buf + first, (n - first) * sizeof(float));
        }

        float p   = 0, tp = 0;
        double sq = 0;
        DSP::TruePeak &tpd = m_TP[ch];
        for (int i = 0; i < n; i++) {
            p = std::max(p, fabsf(buf[i]));
            sq += buf[i] * buf[i];
            tp = std::max(tp, tpd.push(buf[i]));
        }
        truePeak = std::max(truePeak, tp);
        peak = std::max(peak, p);
        if (ch < 2) {
            peaks[ch] = p;
        }
        sumSq = std::max(sumSq, sq / n);
    }
    m_Written.store(w + n, std::memory_order_release);

    if (m_Channels >= 2) {
        const float *l = m_Frames[0], *r = m_Frames[1];
        for (int i = 0; i < n; i++) {
            lr += l[i] * r[i];
            ll += l[i] * l[i];
            rr += r[i] * r[i];
        }
        this->setMeter(m_MCorrelation,
                       ll > 1e-12 && rr > 1e-12 ? static_cast<float>(lr / sqrt(ll * rr)) : 0.f);
    } else {
        peaks[1] = peaks[0];
        this->setMeter(m_MCorrelation, 1.f);
    }

    this->setMeter(m_MPeak, DSP::GainToDb(peak));
    this->setMeter(m_MTruePeak, DSP::GainToDb(truePeak));
    this->setMeter(m_MRms, sumSq > 0 ? static_cast<float>(10 * log10(sumSq)) : -200.f);
    this->setMeter(m_MPeakL, DSP::GainToDb(peaks[0]));
    this->setMeter(m_MPeakR, DSP::GainToDb(peaks[1]));

    /* Loudness : the K weighted mean square, by steps of 100 ms */
    for (int i = 0; i < n; i++) {
        double z = 0;
        for (int ch = 0; ch < std::min(m_Channels, 2); ch++) {
            float v = m_KState[ch][0].tick(m_KShelf, m_Frames[ch][i]);
            v       = m_KState[ch][1].tick(m_KHigh, v);
            z += v * v;
        }
        m_StepSum += z;
        if (++m_StepCount < m_StepLen) {
            continue;
        }

        m_Steps[m_StepIndex] = m_StepSum / m_StepLen;
        m_StepIndex          = (m_StepIndex + 1) % 30;
        m_StepsFilled        = std::min(m_StepsFilled + 1, 30);
        m_StepSum            = 0;
        m_StepCount          = 0;

        double m4 = 0, m30 = 0;
        for (int k = 0; k < m_StepsFilled; k++) {
            double v = m_Steps[(m_StepIndex - 1 - k + 60) % 30];
            if (k < 4) m4 += v;
            m30 += v;
        }
        const float lufsM = m_StepsFilled >= 4 ? Loudness(m4 / 4) : -200.f;
        this->setMeter(m_MLufsM, lufsM);
        this->setMeter(m_MLufsS, m_StepsFilled >= 30 ? Loudness(m30 / 30) : -200.f);

        /* Integrated : the blocks of 400 ms (one each 100 ms) over -70, then over the mean - 10 */
        if (lufsM > kLufsFloor) {
            int bin = static_cast<int>((lufsM - kLufsFloor) * 10);
            if (bin >= 0 && bin < kHistBins) {
                m_Hist[bin]++;
            }
        }
        double e = 0;
        uint64_t c = 0;
        for (int b = 0; b < kHistBins; b++) {
            if (m_Hist[b]) {
                e += m_Hist[b] * pow(10.0, (kLufsFloor + (b + 0.5) * 0.1 + 0.691) / 10);
                c += m_Hist[b];
            }
        }
        if (c) {
            const float rel = Loudness(e / c) - 10;
            e = 0;
            c = 0;
            for (int b = 0; b < kHistBins; b++) {
                const float l = kLufsFloor + (b + 0.5f) * 0.1f;
                if (m_Hist[b] && l > rel) {
                    e += m_Hist[b] * pow(10.0, (l + 0.691) / 10);
                    c += m_Hist[b];
                }
            }
            this->setMeter(m_MLufsI, c ? Loudness(e / c) : -200.f);
        }
    }
    for (int ch = 0; ch < std::min(m_Channels, 2); ch++) {
        m_KState[ch][0].flush();
        m_KState[ch][1].flush();
    }
}

void DSPAnalyser::render(int offset, int count)
{
    /* Passes through */
}

/* The last |size| samples of |channel| (-1 : the mean of the channels) */
bool DSPAnalyser::copyLast(float *out, int size, int channel)
{
    if (size <= 0 || size > kHistory / 2) {
        return false;
    }
    for (int attempt = 0; attempt < 4; attempt++) {
        const uint64_t w = m_Written.load(std::memory_order_acquire);
        if (w < static_cast<uint64_t>(size)) {
            memset(out, 0, size * sizeof(float));
        }
        for (int i = 0; i < size; i++) {
            const int64_t t = static_cast<int64_t>(w) - size + i;
            if (t < 0) {
                out[i] = 0;
                continue;
            }
            const int idx = static_cast<int>(t % kHistory);
            if (channel >= 0) {
                out[i] = m_History[std::min(channel, m_Channels - 1)][idx];
            } else {
                float s = 0;
                for (int ch = 0; ch < m_Channels; ch++) {
                    s += m_History[ch][idx];
                }
                out[i] = s / m_Channels;
            }
        }
        const uint64_t w2 = m_Written.load(std::memory_order_acquire);
        /* Overwritten while copied ? */
        if (w2 + size - w <= static_cast<uint64_t>(kHistory)) {
            return true;
        }
    }
    return false;
}

bool DSPAnalyser::getSpectrum(float *out, int bins, int channel, float smoothing)
{
    const int size = bins * 2;
    if (bins < 2 || (bins & (bins - 1)) != 0 || size > kMaxFFT) {
        return false;
    }

    if (size != m_FFTSize) {
        m_FFT.init(size);
        m_FFTSize = size;
        /* Blackman-Harris, 4 terms */
        for (int i = 0; i < size; i++) {
            const double x = kTwoPi * i / size;
            m_Window[i]    = static_cast<float>(0.35875 - 0.48829 * cos(x) + 0.14128 * cos(2 * x)
                                             - 0.01168 * cos(3 * x));
        }
        for (int k = 0; k <= bins; k++) {
            m_Smoothed[k] = 0;
        }
    }

    if (!this->copyLast(m_FFTIn, size, channel)) {
        return false;
    }
    double wsum = 0;
    for (int i = 0; i < size; i++) {
        m_FFTIn[i] *= m_Window[i];
        wsum += m_Window[i];
    }
    m_FFT.forward(m_FFTIn, m_FFTRe, m_FFTIm);

    /* A sine of amplitude 1 reads 0 dB */
    const float norm = static_cast<float>(2.0 / wsum);
    smoothing        = std::min(std::max(smoothing, 0.f), 0.999f);
    for (int k = 0; k < bins; k++) {
        const float mag = sqrtf(m_FFTRe[k] * m_FFTRe[k] + m_FFTIm[k] * m_FFTIm[k]) * norm;
        m_Smoothed[k]   = m_Smoothed[k] * smoothing + mag * (1 - smoothing);
        out[k]          = DSP::GainToDb(m_Smoothed[k]);
    }

    return true;
}

bool DSPAnalyser::getScope(float *out, int size, int channel, bool trigger)
{
    if (!trigger) {
        return this->copyLast(out, size, channel);
    }
    if (size * 2 > kMaxFFT) {
        return false;
    }
    /* From the first rising zero crossing of the older half */
    if (!this->copyLast(m_FFTIn, size * 2, channel)) {
        return false;
    }
    int start = 0;
    for (int i = 1; i <= size; i++) {
        if (m_FFTIn[i - 1] < 0 && m_FFTIn[i] >= 0) {
            start = i;
            break;
        }
    }
    memcpy(out, m_FFTIn + start, size * sizeof(float));

    return true;
}

} // namespace AV
} // namespace Nidium
