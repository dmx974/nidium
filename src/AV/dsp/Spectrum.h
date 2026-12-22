/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_spectrum_h__
#define av_dsp_spectrum_h__

#include <atomic>
#include <vector>

#include "AV/dsp/FFT.h"

namespace Nidium {
namespace AV {
namespace DSP {

/*
    The spectrum of a piece of sound : a Blackman-Harris window, an FFT, and
    magnitudes in dB, a sine of amplitude 1 being 0. init() allocates,
    compute() doesn't.
*/
class Spectrum
{
public:
    static const int kMaxBins = 8192;

    /* |bins|, from 0 to the Nyquist frequency : a power of 2, 2 to kMaxBins */
    bool init(int bins);
    int bins() const
    {
        return m_Bins;
    }

    /* The 2 * bins() samples it's made of, to write before compute(), which changes them */
    float *input()
    {
        return m_Input.data();
    }
    /* |smoothing| (0 to 1) : the part of the magnitudes of the time before that stays */
    void compute(float smoothing, float *out);

private:
    int m_Bins   = 0;
    float m_Norm = 0;
    RealFFT m_FFT;
    std::vector<float> m_Input, m_Window, m_Re, m_Im, m_Smoothed;
};

/*
    A spectrum one thread makes again and again, and another one reads : the
    last one that is whole, without waiting on either side.
*/
class KeptSpectrum
{
public:
    /* The thread that reads makes it. |channel| is for who writes the samples (-1 : their mean) */
    KeptSpectrum(int bins, int channel, float smoothing);

    int bins() const
    {
        return m_Spectrum.bins();
    }
    int channel() const
    {
        return m_Channel;
    }

    /* The thread that writes */
    float *input()
    {
        return m_Spectrum.input();
    }
    void update();

    /* The thread that reads : false before the first one */
    bool read(float *out);

private:
    static const int kNew = 4;

    Spectrum m_Spectrum;
    const int m_Channel;
    const float m_Smoothing;
    /* One is written, one is read, and the last one that is whole waits between them (kNew : it wasn't read) */
    std::vector<float> m_Out[3];
    int m_Writing = 0, m_Reading = 1;
    std::atomic<int> m_Ready{ 2 };
    bool m_HasOne = false;
};

/* 20 * log10(x) of |count| gains, in place : -200 for nothing. Within 1e-4 dB, and several at once */
void GainsToDb(float *x, int count);

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
