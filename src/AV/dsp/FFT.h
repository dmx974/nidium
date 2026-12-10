/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_fft_h__
#define av_dsp_fft_h__

namespace Nidium {
namespace AV {
namespace DSP {

/*
    FFT of real signals, of a power of two size : a complex FFT of half the
    size (radix 2, split real and imaginary arrays, which the compiler
    vectorizes) and the step that separates the two halves.
    init() allocates (not on the audio thread), forward() and inverse() don't.
*/
class RealFFT
{
public:
    RealFFT() = default;
    ~RealFFT();
    RealFFT(const RealFFT &) = delete;
    RealFFT &operator=(const RealFFT &) = delete;

    bool init(int size);
    int size() const
    {
        return m_Size;
    }

    /* |in| : size samples. |re|, |im| : size / 2 + 1 bins */
    void forward(const float *in, float *re, float *im);
    /* The inverse, scaled by 1 / size : forward() then inverse() gives |in| */
    void inverse(const float *re, const float *im, float *out);

private:
    void complexFFT(float *re, float *im, bool inverse);

    int m_Size = 0;
    int m_Half = 0;
    int *m_Rev = nullptr;
    /* Twiddles of the complex FFT (m_Half / 2), of the real step (m_Half) */
    float *m_Cos = nullptr, *m_Sin = nullptr;
    float *m_RCos = nullptr, *m_RSin = nullptr;
    float *m_Re = nullptr, *m_Im = nullptr;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
