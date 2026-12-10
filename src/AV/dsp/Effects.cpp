/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Nodes.h"

#include <stdlib.h>
#include <string.h>
#include <cmath>
#include <algorithm>

namespace Nidium {
namespace AV {

static const double kTwoPi = 6.28318530717958647692;
static const double kPi    = 3.14159265358979323846;

/* Coefficients are computed again every kControl samples while their parameters glide */
static const int kControl = 16;

/* Cubic (Hermite) read, |delay| samples behind |pos| */
static inline float ReadHermite(const float *line, int mask, int pos, float delay)
{
    const float rp = static_cast<float>(pos) - delay;
    int i          = static_cast<int>(floorf(rp));
    const float f  = rp - i;
    const float y0 = line[(i - 1) & mask], y1 = line[i & mask], y2 = line[(i + 1) & mask],
                y3 = line[(i + 2) & mask];
    const float c1 = 0.5f * (y2 - y0);
    const float c2 = y0 - 2.5f * y1 + 2.f * y2 - 0.5f * y3;
    const float c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
}

/* One pole low pass coefficient for |freq| */
static inline float OnePole(double freq, double sr)
{
    freq = std::min(std::max(freq, 1.0), sr * 0.49);
    return static_cast<float>(1.0 - exp(-kTwoPi * freq / sr));
}

/* tanh, Pade 3/2, clamped at |x| = 3 (where it reaches 1) */
static inline float SoftSat(float x)
{
    x        = std::min(std::max(x, -3.f), 3.f);
    float x2 = x * x;
    return x * (27 + x2) / (27 + 9 * x2);
}

static inline uint32_t XorShift(uint32_t &s)
{
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    return s;
}

/* [0, 1) */
static inline float Random01(uint32_t &s)
{
    return static_cast<float>(XorShift(s) >> 8) * (1.f / 16777216.f);
}

static int LineSizeFor(double samples)
{
    int size = 1;
    while (size < samples) {
        size <<= 1;
    }
    return size;
}

// {{{ DSPDelay
DSPDelay::DSPDelay(int in, int out, Audio *audio)
    : AudioNodeDSP("stereo-delay", in, out, audio)
{
    if (in != out || in < 1 || in > 2) {
        throw new AudioNodeException("stereo-delay needs 1 or 2 inputs, as many outputs");
    }
    m_Channels  = in;
    m_PTime     = this->addParam("time", 375, 1, 4000, 50);
    m_PFeedback = this->addParam("feedback", 0.4f, 0, 0.98f);
    m_PPingPong = this->addParam("pingpong", 0, 0, 1);
    m_PTone     = this->addParam("tone", 9000, 200, 20000);
    m_PLowCut   = this->addParam("lowcut", 60, 10, 4000);
    m_PMix      = this->addParam("mix", 0.35f, 0, 1);

    m_LineSize = LineSizeFor(4.0 * this->sampleRate() + 8);
    for (int ch = 0; ch < 2; ch++) {
        m_Line[ch] = ch < m_Channels ? static_cast<float *>(calloc(m_LineSize, sizeof(float)))
                                     : nullptr;
    }
}

DSPDelay::~DSPDelay()
{
    free(m_Line[0]);
    free(m_Line[1]);
}

void DSPDelay::paramChanged(int idx)
{
    if (idx == m_PTone || idx == m_PLowCut) {
        m_Dirty = true;
    }
}

void DSPDelay::render(int offset, int count)
{
    const double sr   = this->sampleRate();
    const int mask    = m_LineSize - 1;
    const float msToS = static_cast<float>(sr * 0.001);
    const float maxD  = static_cast<float>(m_LineSize - 4);
    Param &time = m_Params[m_PTime], &fb = m_Params[m_PFeedback], &pp = m_Params[m_PPingPong],
          &tone = m_Params[m_PTone], &lowcut = m_Params[m_PLowCut], &mix = m_Params[m_PMix];
    float *l = this->frame(0, offset);
    float *r = m_Channels > 1 ? this->frame(1, offset) : nullptr;

    for (int done = 0; done < count;) {
        const int n = std::min(kControl, count - done);
        if (m_Dirty || tone.moving() || lowcut.moving()) {
            m_LpA   = OnePole(tone.cur, sr);
            m_HpA   = OnePole(lowcut.cur, sr);
            m_Dirty = false;
        }
        tone.skip(n);
        lowcut.skip(n);

        for (int i = done; i < done + n; i++) {
            const float d = std::min(std::max(time.next() * msToS, 1.f), maxD);
            const float g = fb.next();
            const float m = mix.next();
            const float p = m_Channels > 1 ? pp.next() : 0.f;

            const float xl = l[i];
            const float xr = r ? r[i] : 0.f;
            const float dl = ReadHermite(m_Line[0], mask, m_Pos, d);
            const float dr = r ? ReadHermite(m_Line[1], mask, m_Pos, d) : 0.f;

            /* What each line repeats : its own (p = 0) or the other one (p = 1) */
            float s[2] = { dl + (dr - dl) * p, dr + (dl - dr) * p };
            for (int ch = 0; ch < m_Channels; ch++) {
                m_Hp[ch] += m_HpA * (s[ch] - m_Hp[ch]);
                const float hp = s[ch] - m_Hp[ch];
                m_Lp[ch] += m_LpA * (hp - m_Lp[ch]);
                s[ch] = m_Lp[ch];
            }

            if (r) {
                /* Ping-pong : the input summed in the left line */
                const float il = xl + (0.5f * (xl + xr) - xl) * p;
                const float ir = xr * (1 - p);
                m_Line[0][m_Pos] = il + g * s[0];
                m_Line[1][m_Pos] = ir + g * s[1];
                l[i]             = xl + (dl - xl) * m;
                r[i]             = xr + (dr - xr) * m;
            } else {
                m_Line[0][m_Pos] = xl + g * s[0];
                l[i]             = xl + (dl - xl) * m;
            }
            m_Pos = (m_Pos + 1) & mask;
        }
        done += n;
    }
    for (int ch = 0; ch < m_Channels; ch++) {
        if (fabsf(m_Lp[ch]) < 1e-15f) m_Lp[ch] = 0;
        if (fabsf(m_Hp[ch]) < 1e-15f) m_Hp[ch] = 0;
    }
}
// }}}

// {{{ DSPTapeDelay
DSPTapeDelay::DSPTapeDelay(int in, int out, Audio *audio)
    : AudioNodeDSP("tape-delay", in, out, audio)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("this node needs as many inputs as outputs (1 to 8)");
    }
    m_Channels  = in;
    m_PTime     = this->addParam("time", 350, 20, 2000, 200);
    m_PFeedback = this->addParam("feedback", 0.45f, 0, 1.2f);
    m_PWow      = this->addParam("wow", 0.3f, 0, 1);
    m_PFlutter  = this->addParam("flutter", 0.2f, 0, 1);
    m_PDrive    = this->addParam("drive", 0.3f, 0, 1);
    m_PTone     = this->addParam("tone", 4500, 300, 16000);
    m_PLowCut   = this->addParam("lowcut", 90, 10, 2000);
    m_PSpread   = this->addParam("spread", 0.5f, 0, 1);
    m_PMix      = this->addParam("mix", 0.35f, 0, 1);

    m_LineSize = LineSizeFor(2.02 * this->sampleRate() + 8);
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_Line[ch] = ch < m_Channels ? static_cast<float *>(calloc(m_LineSize, sizeof(float)))
                                     : nullptr;
        m_Lp[ch] = m_Hp[ch] = m_Fb[ch] = 0;
    }
}

DSPTapeDelay::~DSPTapeDelay()
{
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        free(m_Line[ch]);
    }
}

void DSPTapeDelay::paramChanged(int idx)
{
    if (idx == m_PTone || idx == m_PLowCut) {
        m_Dirty = true;
    }
}

void DSPTapeDelay::render(int offset, int count)
{
    const double sr   = this->sampleRate();
    const int mask    = m_LineSize - 1;
    const float msToS = static_cast<float>(sr * 0.001);
    const float maxD  = static_cast<float>(m_LineSize - 4);
    const float wowS  = static_cast<float>(0.0025 * sr);
    const float flutS = static_cast<float>(0.0002 * sr);
    /* The drift reaches its target in about 0.4 s, a new one every ~0.3 s */
    const float driftA = static_cast<float>(1.0 - exp(-1.0 / (0.4 * sr)));
    const int driftEvery = static_cast<int>(0.3 * sr);

    Param &time = m_Params[m_PTime], &fb = m_Params[m_PFeedback], &wow = m_Params[m_PWow],
          &flutter = m_Params[m_PFlutter], &drive = m_Params[m_PDrive],
          &tone = m_Params[m_PTone], &lowcut = m_Params[m_PLowCut],
          &spread = m_Params[m_PSpread], &mix = m_Params[m_PMix];

    for (int done = 0; done < count;) {
        const int n = std::min(kControl, count - done);
        if (m_Dirty || tone.moving() || lowcut.moving()) {
            m_LpA   = OnePole(tone.cur, sr);
            m_HpA   = OnePole(lowcut.cur, sr);
            m_Dirty = false;
        }
        tone.skip(n);
        lowcut.skip(n);

        for (int i = done; i < done + n; i++) {
            const float base = time.next() * msToS;
            const float g    = fb.next();
            const float w    = wow.next() * wowS;
            const float fl   = flutter.next() * flutS;
            const float dr   = drive.next();
            const float sp   = spread.next();
            const float m    = mix.next();
            /* The saturation : linear for small signals, bounded */
            const float pre  = 1 + 3 * dr;
            const float post = 1 / pre;

            if ((m_Pos % driftEvery) == 0) {
                m_DriftTarget = Random01(m_Seed) * 2 - 1;
            }
            m_Drift += driftA * (m_DriftTarget - m_Drift);

            for (int ch = 0; ch < m_Channels; ch++) {
                float *buf = this->frame(ch, offset);
                /* The channels move apart with spread */
                const double chOff = (ch & 1) ? 0.25 * sp : 0.0;
                const float mod
                    = w * (0.6f * static_cast<float>(sin(kTwoPi * (m_WowPhase + chOff)))
                           + 0.4f * m_Drift * (1 - 2 * static_cast<float>(chOff)))
                      + fl * static_cast<float>(sin(kTwoPi * (m_FlutterPhase + chOff * 1.7)));
                const float d = std::min(std::max(base + mod, 2.f), maxD);

                float s = ReadHermite(m_Line[ch], mask, m_Pos, d);
                m_Hp[ch] += m_HpA * (s - m_Hp[ch]);
                s = s - m_Hp[ch];
                m_Lp[ch] += m_LpA * (s - m_Lp[ch]);
                s = SoftSat(m_Lp[ch] * pre) * post;

                const float x       = buf[i];
                m_Line[ch][m_Pos & mask] = x + g * s;
                buf[i]              = x + (s - x) * m;
            }

            m_WowPhase += 0.55 / sr;
            m_FlutterPhase += 6.5 / sr;
            if (m_WowPhase >= 1) m_WowPhase -= 1;
            if (m_FlutterPhase >= 1) m_FlutterPhase -= 1;
            m_Pos = (m_Pos + 1) & mask;
        }
        done += n;
    }
    for (int ch = 0; ch < m_Channels; ch++) {
        if (fabsf(m_Lp[ch]) < 1e-15f) m_Lp[ch] = 0;
        if (fabsf(m_Hp[ch]) < 1e-15f) m_Hp[ch] = 0;
    }
}
// }}}

// {{{ DSPSaturator
/*
    Half-band FIR stages : |taps| = 4k + 3, the center tap is 0.5 and every
    other tap is 0, so only the odd taps (k + 1 of them, symmetric) are
    stored. A Kaiser window (beta 8 : about 80 dB of rejection).
*/
static const int kSatTaps[3] = { 63, 23, 23 };

static double BesselI0(double x)
{
    double sum = 1, term = 1;
    for (int k = 1; k < 50; k++) {
        term *= (x / (2 * k)) * (x / (2 * k));
        sum += term;
        if (term < 1e-12 * sum) break;
    }
    return sum;
}

static void HalfBandCoefs(int taps, std::vector<float> &out)
{
    const int c     = (taps - 1) / 2;
    const int half  = (c + 1) / 2;
    const double beta = 8.0;
    std::vector<double> h(half);
    double sum = 0;
    for (int i = 0; i < half; i++) {
        const int d     = 2 * i + 1;
        const double x  = 0.5 * d;
        const double s  = sin(kPi * x) / (kPi * x);
        const double r  = static_cast<double>(d) / c;
        const double w  = BesselI0(beta * sqrt(std::max(0.0, 1 - r * r))) / BesselI0(beta);
        h[i]            = 0.5 * s * w;
        sum += 2 * h[i];
    }
    /* The gain at DC is exactly 1 : the side taps add up to 0.5 */
    out.resize(half);
    for (int i = 0; i < half; i++) {
        out[i] = static_cast<float>(h[i] * 0.5 / sum);
    }
}

static void HalfBandInit(DSPSaturator::HalfBand &hb, const std::vector<float> &coefs, int histSize)
{
    hb.coefs    = coefs.data();
    hb.half     = static_cast<int>(coefs.size());
    hb.center   = 2 * hb.half - 1;
    hb.histSize = histSize;
    hb.hist     = static_cast<float *>(calloc(2 * histSize, sizeof(float)));
    hb.pos      = 0;
}

static inline void HalfBandPush(DSPSaturator::HalfBand &hb, float x)
{
    hb.hist[hb.pos]               = x;
    hb.hist[hb.pos + hb.histSize] = x;
    if (++hb.pos == hb.histSize) hb.pos = 0;
}

/* The sample |j| steps before the newest one */
static inline float HalfBandAt(const DSPSaturator::HalfBand &hb, int j)
{
    return hb.hist[hb.pos + hb.histSize - 1 - j];
}

/* 2x up : |n| samples of |in| give 2n samples in |out| */
static void HalfBandUp(DSPSaturator::HalfBand &hb, const float *in, float *out, int n)
{
    const int k = hb.half - 1;
    for (int m = 0; m < n; m++) {
        HalfBandPush(hb, in[m]);
        const float *x = hb.hist + hb.pos + hb.histSize - 1; /* x[-j] : j samples ago */
        float acc      = 0;
        for (int i = 0; i <= k; i++) {
            acc += hb.coefs[i] * (x[-(k - i)] + x[-(k + i + 1)]);
        }
        out[2 * m]     = 2 * acc;
        out[2 * m + 1] = x[-k];
    }
}

/* 2x down : 2n samples of |in| give n samples in |out| */
static void HalfBandDown(DSPSaturator::HalfBand &hb, const float *in, float *out, int n)
{
    const int k = hb.half - 1;
    const int c = 2 * k + 1;
    for (int m = 0; m < n; m++) {
        /*
            Centered on z[2m - c] (the newest is z[2m]) : up and down then
            delay by c samples of the input rate, an integer.
        */
        HalfBandPush(hb, in[2 * m]);
        const float *z = hb.hist + hb.pos + hb.histSize - 1;
        float acc      = 0.5f * z[-c];
        for (int i = 0; i <= k; i++) {
            const int d = 2 * i + 1;
            acc += hb.coefs[i] * (z[-(c - d)] + z[-(c + d)]);
        }
        out[m] = acc;
        HalfBandPush(hb, in[2 * m + 1]);
    }
}

enum SatShape
{
    kSat_Soft,
    kSat_Tube,
    kSat_Tape,
    kSat_Hard,
    kSat_Fold,
    kSat_Count
};

static const char *kSatShapeNames[kSat_Count] = { "soft", "tube", "tape", "hard", "fold" };

static inline float Shape(int shape, float x)
{
    switch (shape) {
        case kSat_Tube:
            /* The negative half has a longer linear part : even harmonics */
            return x >= 0 ? SoftSat(x) : SoftSat(0.6f * x) * (1 / 0.6f);
        case kSat_Tape:
            return atanf(x);
        case kSat_Hard:
            return std::min(std::max(x, -1.f), 1.f);
        case kSat_Fold:
            return sinf(x);
        default:
            return SoftSat(x);
    }
}

DSPSaturator::DSPSaturator(int in, int out, Audio *audio)
    : AudioNodeDSP("saturator", in, out, audio)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("this node needs as many inputs as outputs (1 to 8)");
    }
    m_Channels    = in;
    m_PDrive      = this->addParam("drive", 6, 0, 48);
    m_PShape      = this->addParam("shape", kSat_Soft, 0, kSat_Count - 1, 0);
    m_PBias       = this->addParam("bias", 0, -1, 1);
    m_POutput     = this->addParam("output", 0, -48, 24);
    m_PMix        = this->addParam("mix", 1, 0, 1);
    m_POversample = this->addParam("oversample", 4, 1, 8, 0);
    m_MLatency    = this->addMeter("latency");

    for (int s = 0; s < kMaxStages; s++) {
        HalfBandCoefs(kSatTaps[s], m_Coefs[s]);
    }
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        for (int s = 0; s < kMaxStages; s++) {
            if (ch < m_Channels) {
                const int half = static_cast<int>(m_Coefs[s].size());
                HalfBandInit(m_Up[ch][s], m_Coefs[s], 2 * half);
                HalfBandInit(m_Down[ch][s], m_Coefs[s], 4 * half - 1);
            }
        }
        m_Dc[ch][0] = m_Dc[ch][1] = 0;
    }
    const int n = this->blockSize();
    m_Work      = static_cast<float *>(calloc(n * 8, sizeof(float)));
    m_Work2     = static_cast<float *>(calloc(n * 8, sizeof(float)));
    this->setFactor(4);
}

DSPSaturator::~DSPSaturator()
{
    for (int ch = 0; ch < m_Channels; ch++) {
        for (int s = 0; s < kMaxStages; s++) {
            free(m_Up[ch][s].hist);
            free(m_Down[ch][s].hist);
        }
    }
    free(m_Work);
    free(m_Work2);
}

int DSPSaturator::valueFromName(int param, const char *name) const
{
    if (param == m_PShape) {
        for (int i = 0; i < kSat_Count; i++) {
            if (strcmp(kSatShapeNames[i], name) == 0) {
                return i;
            }
        }
        return -1;
    }
    return AudioNodeDSP::valueFromName(param, name);
}

void DSPSaturator::setFactor(int factor)
{
    m_Factor = factor;
    /* A new start : the histories are cleared (a click, as any change of the oversampling) */
    double latency = 0;
    int rate       = 1;
    for (int s = 0; s < kMaxStages; s++) {
        for (int ch = 0; ch < m_Channels; ch++) {
            memset(m_Up[ch][s].hist, 0, 2 * m_Up[ch][s].histSize * sizeof(float));
            memset(m_Down[ch][s].hist, 0, 2 * m_Down[ch][s].histSize * sizeof(float));
            m_Up[ch][s].pos = m_Down[ch][s].pos = 0;
        }
        if ((1 << s) < factor) {
            rate *= 2;
            /* Up and down, |center| samples each at the rate of the stage */
            latency += 2.0 * m_Up[0][s].center / rate;
        }
    }
    this->setMeter(m_MLatency, static_cast<float>(latency));
}

void DSPSaturator::render(int offset, int count)
{
    int want = static_cast<int>(m_Params[m_POversample].cur + 0.5f);
    want     = want >= 8 ? 8 : (want >= 4 ? 4 : (want >= 2 ? 2 : 1));
    if (want != m_Factor) {
        this->setFactor(want);
    }
    const int factor = m_Factor;
    const int stages = factor == 8 ? 3 : (factor == 4 ? 2 : (factor == 2 ? 1 : 0));
    const int shape  = std::max(0, std::min(kSat_Count - 1, static_cast<int>(m_Params[m_PShape].cur + 0.5f)));
    const float dcA  = OnePole(5.0, this->sampleRate() * factor);

    Param drive0 = m_Params[m_PDrive], bias0 = m_Params[m_PBias], out0 = m_Params[m_POutput],
          mix0 = m_Params[m_PMix];

    for (int ch = 0; ch < m_Channels; ch++) {
        Param drive = drive0, bias = bias0, outg = out0, mix = mix0;
        float *buf  = this->frame(ch, offset);

        /* Up to the rate of the shaper */
        const float *src = buf;
        float *hi        = buf;
        float *bufs[2]   = { m_Work, m_Work2 };
        int len          = count;
        for (int s = 0; s < stages; s++) {
            float *dst = bufs[s & 1];
            HalfBandUp(m_Up[ch][s], src, dst, len);
            src = dst;
            hi  = dst;
            len *= 2;
        }

        /* The shaper, the parameters held for the |factor| samples of a sample */
        float *dc = m_Dc[ch];
        /* The gains are computed again only while they glide */
        float g = DSP::DbToGain(drive.cur), o = DSP::DbToGain(outg.cur);
        float b = bias.cur, off = Shape(shape, b);
        for (int i = 0; i < count; i++) {
            if (drive.moving()) g = DSP::DbToGain(drive.next());
            if (outg.moving()) o = DSP::DbToGain(outg.next());
            if (bias.moving()) {
                b   = bias.next();
                off = Shape(shape, b);
            }
            const float m = mix.next();
            float *x        = hi + i * factor;
            for (int j = 0; j < factor; j++) {
                const float dry = x[j];
                float wet       = (Shape(shape, dry * g + b) - off);
                /* DC blocker : what the bias leaves */
                dc[0] += dcA * (wet - dc[0]);
                wet = (wet - dc[0]) * o;
                x[j] = dry + (wet - dry) * m;
            }
        }
        if (fabsf(dc[0]) < 1e-15f) dc[0] = 0;

        /* Back down */
        for (int s = stages - 1; s >= 0; s--) {
            len /= 2;
            float *dst = s == 0 ? buf : bufs[(s + 1) & 1];
            HalfBandDown(m_Down[ch][s], src, dst, len);
            src = dst;
        }

        if (ch == m_Channels - 1) {
            m_Params[m_PDrive]  = drive;
            m_Params[m_PBias]   = bias;
            m_Params[m_POutput] = outg;
            m_Params[m_PMix]    = mix;
        }
    }
}
// }}}

// {{{ DSPBitcrusher
DSPBitcrusher::DSPBitcrusher(int in, int out, Audio *audio)
    : AudioNodeDSP("bitcrusher", in, out, audio)
{
    if (in != out || in < 1 || in > NIDIUM_DSP_MAX_CHANNELS) {
        throw new AudioNodeException("this node needs as many inputs as outputs (1 to 8)");
    }
    m_Channels = in;
    m_PBits    = this->addParam("bits", 8, 1, 24);
    m_PRate    = this->addParam("rate", 11025, 50, 192000);
    m_PDither  = this->addParam("dither", 0, 0, 1);
    m_PMix     = this->addParam("mix", 1, 0, 1);
    for (int ch = 0; ch < NIDIUM_DSP_MAX_CHANNELS; ch++) {
        m_Held[ch] = 0;
    }
}

void DSPBitcrusher::render(int offset, int count)
{
    const double sr = this->sampleRate();
    Param &bits = m_Params[m_PBits], &rate = m_Params[m_PRate], &dither = m_Params[m_PDither],
          &mix = m_Params[m_PMix];

    float *bufs[NIDIUM_DSP_MAX_CHANNELS];
    for (int ch = 0; ch < m_Channels; ch++) {
        bufs[ch] = this->frame(ch, offset);
    }

    for (int i = 0; i < count; i++) {
        const float b  = bits.next();
        const double r = std::min(static_cast<double>(rate.next()), sr);
        const float dt = dither.next();
        const float m  = mix.next();

        m_Phase += r / sr;
        if (m_Phase >= 1) {
            m_Phase -= 1;
            /* The step : 2 / 2^bits */
            const float step = exp2f(1 - b);
            const float inv  = 1 / step;
            for (int ch = 0; ch < m_Channels; ch++) {
                float x = bufs[ch][i];
                if (dt > 0) {
                    x += (Random01(m_Seed) + Random01(m_Seed) - 1) * step * dt;
                }
                m_Held[ch] = floorf(x * inv + 0.5f) * step;
            }
        }
        for (int ch = 0; ch < m_Channels; ch++) {
            const float x = bufs[ch][i];
            /* Exact at 0 and at 1 */
            bufs[ch][i] = m_Held[ch] * m + x * (1 - m);
        }
    }
}
// }}}

} // namespace AV
} // namespace Nidium
