/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Spectrum.h"

#include <algorithm>
#include <cmath>
#include <stdint.h>
#include <string.h>

namespace Nidium {
namespace AV {
namespace DSP {

void GainsToDb(float *x, int count)
{
    for (int i = 0; i < count; i++) {
        /* x is m * 2^e, m from sqrt(1/2) to sqrt(2), and log(m) the series of atanh((m - 1) / (m + 1)) */
        int32_t bits;
        memcpy(&bits, &x[i], sizeof(bits));
        const int32_t e = (bits - 0x3f3504f3) >> 23;
        const int32_t n = bits - static_cast<int32_t>(static_cast<uint32_t>(e) << 23);
        float m;
        memcpy(&m, &n, sizeof(m));

        const float s  = (m - 1) / (m + 1);
        const float s2 = s * s;
        const float ln = 2 * s * (1 + s2 * (1.f / 3 + s2 * (1.f / 5 + s2 * (1.f / 7))));
        const float db = 6.0205999f * static_cast<float>(e) + 8.6858896f * ln;

        x[i] = x[i] > 1e-10f ? db : -200.f;
    }
}

bool Spectrum::init(int bins)
{
    if (bins < 2 || (bins & (bins - 1)) != 0 || bins > kMaxBins || !m_FFT.init(bins * 2)) {
        return false;
    }

    m_Bins = bins;
    m_Input.assign(bins * 2, 0.f);
    m_Window.resize(bins * 2);
    m_Re.assign(bins + 1, 0.f);
    m_Im.assign(bins + 1, 0.f);
    m_Smoothed.assign(bins, 0.f);

    /* Blackman-Harris, 4 terms */
    double sum = 0;
    for (int i = 0; i < bins * 2; i++) {
        const double x = 3.14159265358979323846 * i / bins;
        m_Window[i]    = static_cast<float>(0.35875 - 0.48829 * cos(x) + 0.14128 * cos(2 * x) - 0.01168 * cos(3 * x));
        sum += m_Window[i];
    }
    m_Norm = static_cast<float>(2.0 / sum);

    return true;
}

void Spectrum::compute(float smoothing, float *out)
{
    float *const input = m_Input.data(), *const smoothed = m_Smoothed.data();
    const float *const window = m_Window.data(), *const re = m_Re.data(), *const im = m_Im.data();
    const float norm = m_Norm, keep = std::min(std::max(smoothing, 0.f), 0.999f);

    for (int i = 0; i < m_Bins * 2; i++) {
        input[i] *= window[i];
    }
    m_FFT.forward(input, m_Re.data(), m_Im.data());

    for (int k = 0; k < m_Bins; k++) {
        const float magnitude = sqrtf(re[k] * re[k] + im[k] * im[k]) * norm;
        smoothed[k]           = smoothed[k] * keep + magnitude * (1 - keep);
    }
    memcpy(out, smoothed, m_Bins * sizeof(float));
    GainsToDb(out, m_Bins);
}

KeptSpectrum::KeptSpectrum(int bins, int channel, float smoothing) : m_Channel(channel), m_Smoothing(smoothing)
{
    m_Spectrum.init(bins);
    for (auto &out : m_Out) {
        out.assign(m_Spectrum.bins(), 0.f);
    }
}

void KeptSpectrum::update()
{
    m_Spectrum.compute(m_Smoothing, m_Out[m_Writing].data());
    m_Writing = m_Ready.exchange(m_Writing | kNew, std::memory_order_acq_rel) & ~kNew;
}

bool KeptSpectrum::read(float *out)
{
    if (m_Ready.load(std::memory_order_relaxed) & kNew) {
        m_Reading = m_Ready.exchange(m_Reading, std::memory_order_acq_rel) & ~kNew;
        m_HasOne  = true;
    }
    if (m_HasOne) {
        memcpy(out, m_Out[m_Reading].data(), m_Out[m_Reading].size() * sizeof(float));
    }

    return m_HasOne;
}

} // namespace DSP
} // namespace AV
} // namespace Nidium
