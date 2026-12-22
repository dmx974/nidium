/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Kernels.h"

#include <algorithm>
#include <stdlib.h>
#include <string.h>

namespace Nidium {
namespace AV {

static const float kLufsFloor = -70.f;

DSPAnalyser::DSPAnalyser(const DSP::Format &format)
    : Kernel("analyser", format)
{
    m_Channels = format.in;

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
}

DSPAnalyser::~DSPAnalyser()
{
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_History[ch]);
    }
}

static inline float Loudness(double meanSquare)
{
    return meanSquare > 0 ? static_cast<float>(-0.691 + 10 * log10(meanSquare)) : -200.f;
}

void DSPAnalyser::beginBlock(int n)
{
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
        const float *buf = m_Out[ch];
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
        const float *l = m_Out[0], *r = m_Out[1];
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
            float v = m_KState[ch][0].tick(m_KShelf, m_Out[ch][i]);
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

    /* The spectrum it keeps : 200 times a second at most, whatever the size of a block */
    if (m_Spectra.take()) {
        m_Since = m_StepLen;
    }
    DSP::KeptSpectrum *kept = m_Spectra.get();
    m_Since += n;
    if (kept && m_Since * 200 >= this->sampleRate()) {
        m_Since = 0;
        this->copyLast(kept->input(), kept->bins() * 2, kept->channel());
        kept->update();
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
        /* Before the first sample : zeros */
        int done = static_cast<int>(size - std::min<uint64_t>(w, size));

        std::fill_n(out, done, 0.f);
        while (done < size) {
            const int at = static_cast<int>((w - size + done) % kHistory);
            const int n  = std::min(size - done, kHistory - at);

            if (channel >= 0 || m_Channels == 1) {
                memcpy(out + done, m_History[std::clamp(channel, 0, m_Channels - 1)] + at, n * sizeof(float));
            } else {
                const float scale = 1.f / m_Channels;
                for (int ch = 0; ch < m_Channels; ch++) {
                    const float *from = m_History[ch] + at;
                    float *to         = out + done;
                    for (int i = 0; i < n; i++) {
                        to[i] = (ch ? to[i] : 0.f) + from[i] * scale;
                    }
                }
            }
            done += n;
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
    if ((bins != m_Spectrum.bins() && !m_Spectrum.init(bins))
        || !this->copyLast(m_Spectrum.input(), bins * 2, channel)) {
        return false;
    }
    m_Spectrum.compute(smoothing, out);

    return true;
}

bool DSPAnalyser::keepSpectrum(int bins, int channel, float smoothing)
{
    std::shared_ptr<DSP::KeptSpectrum> kept;

    if (bins != 0) {
        kept = std::make_shared<DSP::KeptSpectrum>(bins, channel, smoothing);
        if (kept->bins() != bins) {
            return false;
        }
    }
    m_Kept = kept;
    m_Spectra.give(std::move(kept));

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
    m_Scope.resize(std::max<size_t>(m_Scope.size(), size * 2));
    if (!this->copyLast(m_Scope.data(), size * 2, channel)) {
        return false;
    }
    int start = 0;
    for (int i = 1; i <= size; i++) {
        if (m_Scope[i - 1] < 0 && m_Scope[i] >= 0) {
            start = i;
            break;
        }
    }
    memcpy(out, m_Scope.data() + start, size * sizeof(float));

    return true;
}

} // namespace AV
} // namespace Nidium
