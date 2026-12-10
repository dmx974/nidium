/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/FFT.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

namespace Nidium {
namespace AV {
namespace DSP {

static const double kTwoPi = 6.28318530717958647692;

RealFFT::~RealFFT()
{
    free(m_Rev);
    free(m_Cos);
    free(m_Sin);
    free(m_RCos);
    free(m_RSin);
    free(m_Re);
    free(m_Im);
}

bool RealFFT::init(int size)
{
    if (size < 4 || (size & (size - 1)) != 0) {
        return false;
    }
    if (size == m_Size) {
        return true;
    }

    this->~RealFFT();

    m_Size = size;
    m_Half = size / 2;

    m_Rev  = static_cast<int *>(malloc(m_Half * sizeof(int)));
    m_Cos  = static_cast<float *>(malloc(m_Half * sizeof(float)));
    m_Sin  = static_cast<float *>(malloc(m_Half * sizeof(float)));
    m_RCos = static_cast<float *>(malloc((m_Half + 1) * sizeof(float)));
    m_RSin = static_cast<float *>(malloc((m_Half + 1) * sizeof(float)));
    m_Re   = static_cast<float *>(malloc(m_Half * sizeof(float)));
    m_Im   = static_cast<float *>(malloc(m_Half * sizeof(float)));

    int bits = 0;
    while ((1 << bits) < m_Half) {
        bits++;
    }
    for (int i = 0; i < m_Half; i++) {
        int r = 0;
        for (int b = 0; b < bits; b++) {
            if (i & (1 << b)) {
                r |= 1 << (bits - 1 - b);
            }
        }
        m_Rev[i] = r;
    }
    for (int i = 0; i < m_Half; i++) {
        m_Cos[i] = static_cast<float>(cos(kTwoPi * i / m_Half));
        m_Sin[i] = static_cast<float>(-sin(kTwoPi * i / m_Half));
    }
    for (int i = 0; i <= m_Half; i++) {
        m_RCos[i] = static_cast<float>(cos(kTwoPi * i / m_Size));
        m_RSin[i] = static_cast<float>(-sin(kTwoPi * i / m_Size));
    }

    return true;
}

/* In place, radix 2, decimation in time. |inverse| : conjugated twiddles */
void RealFFT::complexFFT(float *re, float *im, bool inverse)
{
    const int n = m_Half;

    for (int i = 0; i < n; i++) {
        int j = m_Rev[i];
        if (j > i) {
            float t = re[i];
            re[i]   = re[j];
            re[j]   = t;
            t       = im[i];
            im[i]   = im[j];
            im[j]   = t;
        }
    }

    const float sign = inverse ? -1.f : 1.f;

    for (int len = 2; len <= n; len <<= 1) {
        const int half   = len >> 1;
        const int stride = n / len;
        for (int start = 0; start < n; start += len) {
            float *ar = re + start, *ai = im + start;
            float *br = ar + half, *bi = ai + half;
            for (int k = 0; k < half; k++) {
                const float wr = m_Cos[k * stride];
                const float wi = sign * m_Sin[k * stride];
                const float tr = br[k] * wr - bi[k] * wi;
                const float ti = br[k] * wi + bi[k] * wr;
                br[k]          = ar[k] - tr;
                bi[k]          = ai[k] - ti;
                ar[k] += tr;
                ai[k] += ti;
            }
        }
    }
}

void RealFFT::forward(const float *in, float *re, float *im)
{
    const int m = m_Half;

    for (int i = 0; i < m; i++) {
        m_Re[i] = in[2 * i];
        m_Im[i] = in[2 * i + 1];
    }

    this->complexFFT(m_Re, m_Im, false);

    /* X[k] = E[k] + W^k O[k], E and O the spectra of the even and odd samples */
    for (int k = 0; k <= m; k++) {
        const int a  = k % m;
        const int b  = (m - k) % m;
        const float zr = m_Re[a], zi = m_Im[a];
        const float cr = m_Re[b], ci = -m_Im[b];

        const float er = 0.5f * (zr + cr), ei = 0.5f * (zi + ci);
        /* (z - conj) / 2i */
        const float dr = 0.5f * (zr - cr), di = 0.5f * (zi - ci);
        const float or_ = di, oi = -dr;

        const float wr = m_RCos[k], wi = m_RSin[k];
        re[k]          = er + (or_ * wr - oi * wi);
        im[k]          = ei + (or_ * wi + oi * wr);
    }
}

void RealFFT::inverse(const float *re, const float *im, float *out)
{
    const int m = m_Half;

    /* E[k] = (X[k] + conj X[m - k]) / 2, O[k] = (X[k] - conj X[m - k]) W^-k / 2, Z = E + i O */
    for (int k = 0; k < m; k++) {
        const float xr = re[k], xi = im[k];
        const float cr = re[m - k], ci = -im[m - k];

        const float er = 0.5f * (xr + cr), ei = 0.5f * (xi + ci);
        const float dr = 0.5f * (xr - cr), di = 0.5f * (xi - ci);
        const float wr = m_RCos[k], wi = -m_RSin[k];
        const float or_ = dr * wr - di * wi;
        const float oi  = dr * wi + di * wr;

        m_Re[k] = er - oi;
        m_Im[k] = ei + or_;
    }

    this->complexFFT(m_Re, m_Im, true);

    const float scale = 1.f / m;
    for (int i = 0; i < m; i++) {
        out[2 * i]     = m_Re[i] * scale;
        out[2 * i + 1] = m_Im[i] * scale;
    }
}

} // namespace DSP
} // namespace AV
} // namespace Nidium
