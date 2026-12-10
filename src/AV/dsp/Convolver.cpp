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

/*
    Uniformly partitioned convolution, overlap save : the impulse is cut in
    partitions of a block (B samples), each one transformed with B zeros
    (FFT of 2B). At each block, the FFT of the last 2 blocks of input goes in
    a delay line of spectra (one per partition), and the output is the last
    half of the inverse FFT of the sum of the spectra of the line times the
    ones of the partitions.
*/
struct DSPConvolver::Kernel
{
    int parts    = 0;
    int bins     = 0;
    int irCount  = 0;
    int inputs   = 0;
    /* [ir][part][bin] */
    float *re = nullptr, *im = nullptr;
    /* [input][part][bin] */
    float *fdlRe = nullptr, *fdlIm = nullptr;
    int fdlPos = 0;
    Kernel *next = nullptr;

    ~Kernel()
    {
        free(re);
        free(im);
        free(fdlRe);
        free(fdlIm);
    }
};

DSPConvolver::DSPConvolver(int in, int out, Audio *audio)
    : AudioNodeDSP("convolver", in, out, audio)
{
    if (in < 1 || in > NIDIUM_DSP_MAX_CHANNELS || (out != in && !(in == 1 && out == 2))) {
        throw new AudioNodeException(
            "the convolver needs as many inputs as outputs (1 to 8), or 1 input and 2 outputs");
    }
    m_PMix  = this->addParam("mix", 1, 0, 1);
    m_PGain = this->addParam("gain", 0, -60, 24);

    m_Block = this->blockSize();
    m_FFT.init(m_Block * 2);
    m_MainFFT.init(m_Block * 2);

    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_In[ch]  = ch < in ? static_cast<float *>(calloc(m_Block * 2, sizeof(float))) : nullptr;
        m_Wet[ch] = ch < out ? static_cast<float *>(calloc(m_Block, sizeof(float))) : nullptr;
        m_WetOld[ch] = ch < out ? static_cast<float *>(calloc(m_Block, sizeof(float))) : nullptr;
    }
    m_Work  = static_cast<float *>(calloc(m_Block * 2, sizeof(float)));
    m_AccRe = static_cast<float *>(calloc(m_Block + 1, sizeof(float)));
    m_AccIm = static_cast<float *>(calloc(m_Block + 1, sizeof(float)));
}

DSPConvolver::~DSPConvolver()
{
    delete m_Next.exchange(nullptr);
    delete m_Kernel;
    this->freeRetired();
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_In[ch]);
        free(m_Wet[ch]);
        free(m_WetOld[ch]);
    }
    free(m_Work);
    free(m_AccRe);
    free(m_AccIm);
}

void DSPConvolver::freeRetired()
{
    Kernel *k = m_Retired.exchange(nullptr);
    while (k) {
        Kernel *next = k->next;
        delete k;
        k = next;
    }
}

bool DSPConvolver::setImpulse(const float *const *channels, int count, size_t length)
{
    if (count < 1 || count > NIDIUM_DSP_MAX_CHANNELS || length == 0) {
        return false;
    }

    this->freeRetired();

    const int B   = m_Block;
    Kernel *k     = new Kernel();
    k->parts      = static_cast<int>((length + B - 1) / B);
    k->bins       = B + 1;
    k->irCount    = count;
    k->inputs     = m_InCount;
    size_t irSize = static_cast<size_t>(count) * k->parts * k->bins;
    size_t inSize = static_cast<size_t>(m_InCount) * k->parts * k->bins;
    k->re         = static_cast<float *>(malloc(irSize * sizeof(float)));
    k->im         = static_cast<float *>(malloc(irSize * sizeof(float)));
    k->fdlRe      = static_cast<float *>(calloc(inSize, sizeof(float)));
    k->fdlIm      = static_cast<float *>(calloc(inSize, sizeof(float)));
    if (!k->re || !k->im || !k->fdlRe || !k->fdlIm) {
        delete k;
        return false;
    }

    float *block = static_cast<float *>(calloc(B * 2, sizeof(float)));
    for (int c = 0; c < count; c++) {
        for (int p = 0; p < k->parts; p++) {
            size_t start = static_cast<size_t>(p) * B;
            size_t n     = std::min<size_t>(B, length - start);
            memset(block, 0, B * 2 * sizeof(float));
            memcpy(block, channels[c] + start, n * sizeof(float));
            size_t at = (static_cast<size_t>(c) * k->parts + p) * k->bins;
            m_MainFFT.forward(block, k->re + at, k->im + at);
        }
    }
    free(block);

    m_Length = length;
    delete m_Next.exchange(k);

    return true;
}

/* To the main thread, which frees it (freeRetired()) */
void DSPConvolver::retire(Kernel *k)
{
    k->next = m_Retired.load(std::memory_order_relaxed);
    while (!m_Retired.compare_exchange_weak(k->next, k)) {
    }
}

void DSPConvolver::beginBlock()
{
    const int B  = m_Block;
    Kernel *old  = nullptr;
    Kernel *next = m_Next.exchange(nullptr);
    if (next) {
        old = m_Kernel;
        if (old && old->inputs == next->inputs) {
            /* The input heard so far : the last blocks of the old delay line */
            const int keep = std::min(old->parts, next->parts);
            for (int in = 0; in < next->inputs; in++) {
                for (int s = 1; s <= keep; s++) {
                    int from = old->fdlPos - s;
                    if (from < 0) from += old->parts;
                    int to = next->fdlPos - s;
                    if (to < 0) to += next->parts;
                    const size_t f = (static_cast<size_t>(in) * old->parts + from) * old->bins;
                    const size_t t = (static_cast<size_t>(in) * next->parts + to) * next->bins;
                    memcpy(next->fdlRe + t, old->fdlRe + f, next->bins * sizeof(float));
                    memcpy(next->fdlIm + t, old->fdlIm + f, next->bins * sizeof(float));
                }
            }
        }
        m_Kernel = next;
    }

    for (int in = 0; in < m_InCount; in++) {
        float *hist = m_In[in];
        memmove(hist, hist + B, B * sizeof(float));
        memcpy(hist + B, m_Frames[in], B * sizeof(float));
    }

    if (!m_Kernel) {
        for (int out = 0; out < m_OutCount; out++) {
            memset(m_Wet[out], 0, B * sizeof(float));
        }
        return;
    }

    this->convolve(m_Kernel, m_Wet);

    if (old) {
        /* The old kernel's block fades into the new one's */
        this->convolve(old, m_WetOld);
        const float step = 1.f / B;
        for (int out = 0; out < m_OutCount; out++) {
            float *w = m_Wet[out], *o = m_WetOld[out];
            for (int i = 0; i < B; i++) {
                const float t = (i + 1) * step;
                w[i]          = o[i] + (w[i] - o[i]) * t;
            }
        }
        this->retire(old);
    }
}

void DSPConvolver::convolve(Kernel *k, float **wet)
{
    const int B     = m_Block;
    const int bins  = k->bins;
    const int parts = k->parts;

    for (int in = 0; in < m_InCount; in++) {
        size_t at = (static_cast<size_t>(in) * parts + k->fdlPos) * bins;
        m_FFT.forward(m_In[in], k->fdlRe + at, k->fdlIm + at);
    }

    for (int out = 0; out < m_OutCount; out++) {
        const int in = std::min(out, m_InCount - 1);
        const int ir = out % k->irCount;

        memset(m_AccRe, 0, bins * sizeof(float));
        memset(m_AccIm, 0, bins * sizeof(float));

        for (int p = 0; p < parts; p++) {
            int slot = k->fdlPos - p;
            if (slot < 0) slot += parts;
            const float *xr = k->fdlRe + (static_cast<size_t>(in) * parts + slot) * bins;
            const float *xi = k->fdlIm + (static_cast<size_t>(in) * parts + slot) * bins;
            const float *hr = k->re + (static_cast<size_t>(ir) * parts + p) * bins;
            const float *hi = k->im + (static_cast<size_t>(ir) * parts + p) * bins;
            float *__restrict ar = m_AccRe;
            float *__restrict ai = m_AccIm;
            for (int b = 0; b < bins; b++) {
                ar[b] += xr[b] * hr[b] - xi[b] * hi[b];
                ai[b] += xr[b] * hi[b] + xi[b] * hr[b];
            }
        }

        m_FFT.inverse(m_AccRe, m_AccIm, m_Work);
        memcpy(wet[out], m_Work + B, B * sizeof(float));
    }

    k->fdlPos = (k->fdlPos + 1) % parts;
}

void DSPConvolver::render(int offset, int count)
{
    Param &mix = m_Params[m_PMix], &gain = m_Params[m_PGain];
    Param mx, gn;

    for (int out = 0; out < m_OutCount; out++) {
        const int in   = std::min(out, m_InCount - 1);
        const float *x = m_In[in] + m_Block + offset;
        float *buf     = this->frame(out, offset);
        const float *w = m_Wet[out] + offset;
        mx             = mix;
        gn             = gain;
        if (!gn.moving()) {
            const float g = DSP::DbToGain(gn.cur);
            for (int i = 0; i < count; i++) {
                const float m = mx.next();
                buf[i]        = x[i] + (w[i] * g - x[i]) * m;
            }
            gn.skip(count);
        } else {
            for (int i = 0; i < count; i++) {
                const float g = DSP::DbToGain(gn.next());
                const float m = mx.next();
                buf[i]        = x[i] + (w[i] * g - x[i]) * m;
            }
        }
    }
    mix  = mx;
    gain = gn;
}

} // namespace AV
} // namespace Nidium
