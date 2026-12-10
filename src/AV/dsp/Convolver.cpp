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
    Partitioned convolution, overlap save, in two levels.

    The head : the impulse is cut in partitions of a block (B samples), each
    one transformed with B zeros (FFT of 2B). At each block, the FFT of the
    last 2 blocks of input goes in a delay line of spectra (one per
    partition), and the output is the last half of the inverse FFT of the sum
    of the spectra of the line times the ones of the partitions. No latency.

    The tail (impulses longer than 2P) : the rest, after 2P samples, in
    partitions of P = kB samples, the same way with FFTs of 2P. A period of P
    samples of input is complete every k blocks; what it gives starts to be
    heard 2P samples later than the input, so the work has a whole period to
    be done : it's spread over the k blocks of the next period (the FFT, the
    products of a k-th of the partitions at each block, the inverse FFT), and
    its P samples are played during the period after. The head covers the
    first 2P samples (2k partitions).

    For a 3 s impulse at 48 kHz, the head and the tail cost 5 (blocks of 512)
    to 11 times (blocks of 128) less than the uniform partitions.
*/
struct DSPConvolver::Kernel
{
    /* The head */
    int parts    = 0;
    int bins     = 0;
    int irCount  = 0;
    int inputs   = 0;
    /* [ir][part][bin] */
    float *re = nullptr, *im = nullptr;
    /* [input][part][bin] */
    float *fdlRe = nullptr, *fdlIm = nullptr;
    int fdlPos = 0;

    /* The tail, when tailParts > 0 : partitions of P = k blocks */
    int k         = 0;
    int P         = 0;
    int tailParts = 0;
    int tailBins  = 0;
    DSP::RealFFT tailFFT;
    /* [ir][part][bin] */
    float *tRe = nullptr, *tIm = nullptr;
    /* [input][part][bin] */
    float *tFdlRe = nullptr, *tFdlIm = nullptr;
    int tFdlPos = 0;
    /* The block of the period (0 to k - 1) */
    int step = 0;
    /* [input][2P] : the last 2 periods of input */
    float *tIn = nullptr;
    /* [output][bin] : the sums of the products of the period */
    float *tAccRe = nullptr, *tAccIm = nullptr;
    /* [output][2][P] : the samples played during this period, the ones computed for the next */
    float *tOut = nullptr;
    int tPlay = 0;
    /* 2P */
    float *tWork = nullptr;

    Kernel *next = nullptr;

    ~Kernel()
    {
        free(re);
        free(im);
        free(fdlRe);
        free(fdlIm);
        free(tRe);
        free(tIm);
        free(tFdlRe);
        free(tFdlIm);
        free(tIn);
        free(tAccRe);
        free(tAccIm);
        free(tOut);
        free(tWork);
    }

    bool sameTail(const Kernel *o) const
    {
        return tailParts > 0 && o->tailParts == tailParts && o->P == P && o->inputs == inputs
               && o->irCount == irCount;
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

    static std::atomic<unsigned> count{ 0 };
    m_Stagger = count.fetch_add(1, std::memory_order_relaxed);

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

/*
    The number of blocks of a tail partition : the one that makes the head
    (2k partitions per block) cost about as much as the tail (L / k bins per
    block), sqrt(L / 2B), a power of 2. 0 : no tail (the impulse fits in the
    head of 4 blocks).
*/
static int TailBlocks(size_t length, int B)
{
    int k = 1;
    while (k < 64 && static_cast<double>(k) * k * 2 < static_cast<double>(length) / (2.0 * B)) {
        k *= 2;
    }
    k = std::max(k, 4);
    /* Partitions of 64k samples at most */
    while (k > 4 && static_cast<size_t>(k) * B > 65536) {
        k /= 2;
    }
    return length > static_cast<size_t>(2 * k * B) ? k : 0;
}

bool DSPConvolver::setImpulse(const float *const *channels, int count, size_t length)
{
    if (count < 1 || count > NIDIUM_DSP_MAX_CHANNELS || length == 0) {
        return false;
    }

    this->freeRetired();

    const int B   = m_Block;
    Kernel *k     = new Kernel();
    k->k          = TailBlocks(length, B);
    k->P          = k->k * B;
    size_t head   = k->k ? static_cast<size_t>(2 * k->P) : length;
    k->parts      = static_cast<int>((head + B - 1) / B);
    k->bins       = B + 1;
    k->irCount    = count;
    k->inputs     = m_InCount;
    size_t irSize = static_cast<size_t>(count) * k->parts * k->bins;
    size_t inSize = static_cast<size_t>(m_InCount) * k->parts * k->bins;
    k->re         = static_cast<float *>(malloc(irSize * sizeof(float)));
    k->im         = static_cast<float *>(malloc(irSize * sizeof(float)));
    k->fdlRe      = static_cast<float *>(calloc(inSize, sizeof(float)));
    k->fdlIm      = static_cast<float *>(calloc(inSize, sizeof(float)));
    bool ok       = k->re && k->im && k->fdlRe && k->fdlIm;

    if (ok && k->k) {
        const int P   = k->P;
        k->tailParts  = static_cast<int>((length - head + P - 1) / P);
        k->tailBins   = P + 1;
        size_t tIr    = static_cast<size_t>(count) * k->tailParts * k->tailBins;
        size_t tFdl   = static_cast<size_t>(m_InCount) * k->tailParts * k->tailBins;
        k->tRe        = static_cast<float *>(malloc(tIr * sizeof(float)));
        k->tIm        = static_cast<float *>(malloc(tIr * sizeof(float)));
        k->tFdlRe     = static_cast<float *>(calloc(tFdl, sizeof(float)));
        k->tFdlIm     = static_cast<float *>(calloc(tFdl, sizeof(float)));
        k->tIn        = static_cast<float *>(calloc(static_cast<size_t>(m_InCount) * 2 * P, sizeof(float)));
        k->tAccRe     = static_cast<float *>(calloc(static_cast<size_t>(m_OutCount) * k->tailBins, sizeof(float)));
        k->tAccIm     = static_cast<float *>(calloc(static_cast<size_t>(m_OutCount) * k->tailBins, sizeof(float)));
        k->tOut       = static_cast<float *>(calloc(static_cast<size_t>(m_OutCount) * 2 * P, sizeof(float)));
        k->tWork      = static_cast<float *>(calloc(2 * P, sizeof(float)));
        /* The FFTs of the period (its first and last blocks) of several convolvers at different blocks */
        const unsigned at = m_Stagger * 2;
        k->step           = static_cast<int>((at + at / k->k) % k->k);
        ok = k->tRe && k->tIm && k->tFdlRe && k->tFdlIm && k->tIn && k->tAccRe && k->tAccIm && k->tOut
             && k->tWork && k->tailFFT.init(2 * P);
    }
    if (!ok) {
        delete k;
        return false;
    }

    float *block = static_cast<float *>(malloc(static_cast<size_t>(std::max(B, k->P)) * 2 * sizeof(float)));
    if (!block) {
        delete k;
        return false;
    }
    for (int c = 0; c < count; c++) {
        for (int p = 0; p < k->parts; p++) {
            size_t start = static_cast<size_t>(p) * B;
            size_t n     = std::min<size_t>(B, head - start);
            memset(block, 0, B * 2 * sizeof(float));
            memcpy(block, channels[c] + start, n * sizeof(float));
            size_t at = (static_cast<size_t>(c) * k->parts + p) * k->bins;
            m_MainFFT.forward(block, k->re + at, k->im + at);
        }
        for (int p = 0; p < k->tailParts; p++) {
            const int P  = k->P;
            size_t start = head + static_cast<size_t>(p) * P;
            size_t n     = std::min<size_t>(P, length - start);
            memset(block, 0, P * 2 * sizeof(float));
            memcpy(block, channels[c] + start, n * sizeof(float));
            size_t at = (static_cast<size_t>(c) * k->tailParts + p) * k->tailBins;
            k->tailFFT.forward(block, k->tRe + at, k->tIm + at);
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

/*
    A new kernel gets the input already heard : the spectra of the delay lines
    don't depend on the impulse. The tail is taken over when it has the same
    shape (its partitions, the work of the period : the period being computed
    mixes the two impulses), and starts empty otherwise (the tail of what was
    heard before is then lost).
*/
static void CarryOver(DSPConvolver::Kernel *old, DSPConvolver::Kernel *next)
{
    if (old->inputs != next->inputs) {
        return;
    }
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
    if (next->sameTail(old)) {
        /* The old kernel won't use them anymore : exchanged, not copied */
        std::swap(next->tFdlRe, old->tFdlRe);
        std::swap(next->tFdlIm, old->tFdlIm);
        std::swap(next->tIn, old->tIn);
        std::swap(next->tAccRe, old->tAccRe);
        std::swap(next->tAccIm, old->tAccIm);
        std::swap(next->tOut, old->tOut);
        next->tFdlPos = old->tFdlPos;
        next->step    = old->step;
        next->tPlay   = old->tPlay;
    }
}

void DSPConvolver::beginBlock()
{
    const int B  = m_Block;
    Kernel *old  = nullptr;
    Kernel *next = m_Next.exchange(nullptr);
    if (next) {
        old = m_Kernel;
        if (old) {
            CarryOver(old, next);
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
        /* The old kernel's head fades into the new one's (the tail is the new one's) */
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

    if (m_Kernel->tailParts) {
        this->tail(m_Kernel, m_Wet);
    }
}

/* The sums of the products of the spectra of |line| (|parts| slots, |pos| the newest) and of |ir|, from |from| to |to| */
static void MultiplyAdd(float *__restrict ar, float *__restrict ai, const float *lineRe, const float *lineIm,
                        const float *irRe, const float *irIm, int parts, int pos, int bins, int from, int to)
{
    for (int p = from; p < to; p++) {
        int slot = pos - p;
        if (slot < 0) slot += parts;
        const float *xr = lineRe + static_cast<size_t>(slot) * bins;
        const float *xi = lineIm + static_cast<size_t>(slot) * bins;
        const float *hr = irRe + static_cast<size_t>(p) * bins;
        const float *hi = irIm + static_cast<size_t>(p) * bins;
        for (int b = 0; b < bins; b++) {
            ar[b] += xr[b] * hr[b] - xi[b] * hi[b];
            ai[b] += xr[b] * hi[b] + xi[b] * hr[b];
        }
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
        MultiplyAdd(m_AccRe, m_AccIm, k->fdlRe + static_cast<size_t>(in) * parts * bins,
                    k->fdlIm + static_cast<size_t>(in) * parts * bins,
                    k->re + static_cast<size_t>(ir) * parts * bins, k->im + static_cast<size_t>(ir) * parts * bins,
                    parts, k->fdlPos, bins, 0, parts);

        m_FFT.inverse(m_AccRe, m_AccIm, m_Work);
        memcpy(wet[out], m_Work + B, B * sizeof(float));
    }

    k->fdlPos = (k->fdlPos + 1) % parts;
}

void DSPConvolver::tail(Kernel *k, float **wet)
{
    const int B     = m_Block;
    const int P     = k->P;
    const int parts = k->tailParts;
    const int bins  = k->tailBins;
    const int s     = k->step;

    if (s == 0) {
        /* A period of input is complete : into the delay line, the sums start again */
        k->tFdlPos = (k->tFdlPos + 1) % parts;
        for (int in = 0; in < m_InCount; in++) {
            float *win = k->tIn + static_cast<size_t>(in) * 2 * P;
            size_t at  = (static_cast<size_t>(in) * parts + k->tFdlPos) * bins;
            k->tailFFT.forward(win, k->tFdlRe + at, k->tFdlIm + at);
            memmove(win, win + P, P * sizeof(float));
        }
        memset(k->tAccRe, 0, static_cast<size_t>(m_OutCount) * bins * sizeof(float));
        memset(k->tAccIm, 0, static_cast<size_t>(m_OutCount) * bins * sizeof(float));
    }

    /* This block of input, for the next period */
    for (int in = 0; in < m_InCount; in++) {
        memcpy(k->tIn + static_cast<size_t>(in) * 2 * P + P + static_cast<size_t>(s) * B, m_In[in] + B,
               B * sizeof(float));
    }

    /* A k-th of the partitions */
    const int from = static_cast<int>(static_cast<int64_t>(parts) * s / k->k);
    const int to   = static_cast<int>(static_cast<int64_t>(parts) * (s + 1) / k->k);
    for (int out = 0; out < m_OutCount; out++) {
        const int in = std::min(out, m_InCount - 1);
        const int ir = out % k->irCount;
        MultiplyAdd(k->tAccRe + static_cast<size_t>(out) * bins, k->tAccIm + static_cast<size_t>(out) * bins,
                    k->tFdlRe + static_cast<size_t>(in) * parts * bins,
                    k->tFdlIm + static_cast<size_t>(in) * parts * bins,
                    k->tRe + static_cast<size_t>(ir) * parts * bins, k->tIm + static_cast<size_t>(ir) * parts * bins,
                    parts, k->tFdlPos, bins, from, to);
    }

    /* What this period plays */
    for (int out = 0; out < m_OutCount; out++) {
        const float *play = k->tOut + (static_cast<size_t>(out) * 2 + k->tPlay) * P + static_cast<size_t>(s) * B;
        float *w          = wet[out];
        for (int i = 0; i < B; i++) {
            w[i] += play[i];
        }
    }

    if (s == k->k - 1) {
        /* The samples of the next period */
        const int computed = 1 - k->tPlay;
        for (int out = 0; out < m_OutCount; out++) {
            k->tailFFT.inverse(k->tAccRe + static_cast<size_t>(out) * bins,
                               k->tAccIm + static_cast<size_t>(out) * bins, k->tWork);
            memcpy(k->tOut + (static_cast<size_t>(out) * 2 + computed) * P, k->tWork + P, P * sizeof(float));
        }
        k->tPlay = computed;
        k->step  = 0;
    } else {
        k->step = s + 1;
    }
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
