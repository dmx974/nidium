/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_filters_h__
#define av_dsp_filters_h__

#include <math.h>
#include <algorithm>

/*
    Filters of the DSP nodes, made to be modulated : the state variable filter
    is the trapezoidal (zero delay feedback) one of Andrew Simper, stable
    whatever its coefficients do from one sample to the next, which a direct
    form biquad isn't.
*/
namespace Nidium {
namespace AV {
namespace DSP {

static const double kPi = 3.14159265358979323846;

enum FilterType
{
    kFilter_LowPass,
    kFilter_HighPass,
    kFilter_BandPass,
    kFilter_Notch,
    kFilter_Peak,
    kFilter_AllPass,
    kFilter_Bell,
    kFilter_LowShelf,
    kFilter_HighShelf,
    kFilter_Count
};

/* "lowpass", "hp"... or a number */
int FilterTypeFromName(const char *name);

struct SVFCoefs
{
    float a1 = 1, a2 = 0, a3 = 0;
    float m0 = 1, m1 = 0, m2 = 0;

    /* |freq| in Hz, |gain| in dB (bell and shelves) */
    void set(int type, double freq, double q, double gain, double sampleRate)
    {
        freq = std::min(std::max(freq, 5.0), sampleRate * 0.49);
        q    = std::max(q, 0.025);

        double g = tan(kPi * freq / sampleRate);
        double k = 1.0 / q;
        double A = pow(10.0, gain / 40.0);

        double M0 = 0, M1 = 0, M2 = 0;
        switch (type) {
            case kFilter_LowPass:
                M2 = 1;
                break;
            case kFilter_HighPass:
                M0 = 1, M1 = -k, M2 = -1;
                break;
            case kFilter_BandPass:
                M1 = 1;
                break;
            case kFilter_Notch:
                M0 = 1, M1 = -k;
                break;
            case kFilter_Peak:
                M0 = 1, M1 = -k, M2 = -2;
                break;
            case kFilter_AllPass:
                M0 = 1, M1 = -2 * k;
                break;
            case kFilter_Bell:
                k  = 1.0 / (q * A);
                M0 = 1, M1 = k * (A * A - 1);
                break;
            case kFilter_LowShelf:
                g  = g / sqrt(A);
                M0 = 1, M1 = k * (A - 1), M2 = A * A - 1;
                break;
            case kFilter_HighShelf:
                g  = g * sqrt(A);
                M0 = A * A, M1 = k * (1 - A) * A, M2 = 1 - A * A;
                break;
            default:
                M0 = 1;
                break;
        }

        double d = 1.0 / (1.0 + g * (g + k));
        a1       = static_cast<float>(d);
        a2       = static_cast<float>(g * d);
        a3       = static_cast<float>(g * g * d);
        m0       = static_cast<float>(M0);
        m1       = static_cast<float>(M1);
        m2       = static_cast<float>(M2);
    }
};

struct SVFState
{
    float ic1 = 0, ic2 = 0;

    inline float tick(const SVFCoefs &c, float v0)
    {
        float v3 = v0 - ic2;
        float v1 = c.a1 * ic1 + c.a2 * v3;
        float v2 = ic2 + c.a2 * ic1 + c.a3 * v3;
        ic1      = 2 * v1 - ic1;
        ic2      = 2 * v2 - ic2;
        return c.m0 * v0 + c.m1 * v1 + c.m2 * v2;
    }

    void reset()
    {
        ic1 = ic2 = 0;
    }

    /* Denormals, after a block of silence */
    void flush()
    {
        if (fabsf(ic1) < 1e-15f) ic1 = 0;
        if (fabsf(ic2) < 1e-15f) ic2 = 0;
    }
};

/*
    The 4 poles ladder, trapezoidal : the feedback is solved for the linear
    filter, then the input is saturated (tanh), which keeps the resonance
    up to self oscillation (k = 4) bounded.
*/
struct Ladder
{
    float s[4] = { 0, 0, 0, 0 };
    float G = 0, k = 0, comp = 1;
    bool drive = true;

    void set(double freq, double resonance, double sampleRate)
    {
        freq     = std::min(std::max(freq, 5.0), sampleRate * 0.45);
        double g = tan(kPi * freq / sampleRate);
        G        = static_cast<float>(g / (1 + g));
        k        = static_cast<float>(std::min(std::max(resonance, 0.0), 1.0) * 4.0);
        /* Some of the gain lost to the resonance */
        comp = 1 + k * 0.5f;
    }

    static inline float sat(float x)
    {
        /* tanh, Pade 3/2, exact enough up to |x| = 3 and clamped after */
        x = std::min(std::max(x, -3.f), 3.f);
        float x2 = x * x;
        return x * (27 + x2) / (27 + 9 * x2);
    }

    inline float tick(float x)
    {
        float G2 = G * G;
        float G4 = G2 * G2;
        float ig = 1 - G;
        float S  = G * G2 * s[0] * ig + G2 * s[1] * ig + G * s[2] * ig + s[3] * ig;
        float y4 = (G4 * x + S) / (1 + k * G4);
        float u  = x - k * y4;
        if (drive) {
            u = sat(u);
        }
        float y = u;
        for (int i = 0; i < 4; i++) {
            float v = (y - s[i]) * G;
            float o = v + s[i];
            s[i]    = o + v;
            y       = o;
        }
        return y * comp;
    }

    void flush()
    {
        for (int i = 0; i < 4; i++) {
            if (fabsf(s[i]) < 1e-15f) s[i] = 0;
        }
    }
};

/*
    True peak (ITU-R BS.1770-4, annex 2) : the signal oversampled 4 times by a
    polyphase FIR of 12 taps per phase, the largest magnitude of the 4 phases.
    push() gives the one of the sample 6 samples ago (the delay of the FIR).
*/
struct TruePeak
{
    static const int kTaps   = 12;
    static const int kPhases = 4;
    static const int kDelay  = 6;

    float hist[2 * kTaps] = { 0 };
    int pos               = 0;

    static const float (*Coefs())[kTaps]
    {
        struct Table
        {
            float c[kPhases][kTaps];
            Table()
            {
                const double pi = 3.14159265358979323846;
                for (int p = 0; p < kPhases; p++) {
                    double sum = 0;
                    for (int j = 0; j < kTaps; j++) {
                        /* x[n - j] weighs at the position n - kDelay + p / 4 */
                        const double t = j - kDelay + p / static_cast<double>(kPhases);
                        const double s = t == 0 ? 1 : sin(pi * t) / (pi * t);
                        const double u = t / (kDelay + 0.5);
                        /* Kaiser window, beta 5 */
                        double a = 5 * sqrt(std::max(0.0, 1 - u * u)), i0a = 1, i05 = 1, ta = 1,
                               t5 = 1;
                        for (int k = 1; k < 30; k++) {
                            ta *= (a / (2 * k)) * (a / (2 * k));
                            t5 *= (5.0 / (2 * k)) * (5.0 / (2 * k));
                            i0a += ta;
                            i05 += t5;
                        }
                        c[p][j] = static_cast<float>(s * i0a / i05);
                        sum += c[p][j];
                    }
                    for (int j = 0; j < kTaps; j++) {
                        c[p][j] = static_cast<float>(c[p][j] / sum);
                    }
                }
            }
        };
        static const Table table;
        return table.c;
    }

    inline float push(float x)
    {
        hist[pos]         = x;
        hist[pos + kTaps] = x;
        if (++pos == kTaps) pos = 0;
        /* hist[pos + kTaps - 1 - j] is x[n - j] */
        const float *h = hist + pos + kTaps - 1;
        const float(*c)[kTaps] = Coefs();
        float m = 0;
        for (int p = 0; p < kPhases; p++) {
            float acc = 0;
            for (int j = 0; j < kTaps; j++) {
                acc += c[p][j] * h[-j];
            }
            m = std::max(m, fabsf(acc));
        }
        return m;
    }

    void reset()
    {
        for (int i = 0; i < 2 * kTaps; i++) hist[i] = 0;
        pos = 0;
    }
};

/* Decibels <-> gain */
static inline float DbToGain(float db)
{
    return powf(10.f, db * 0.05f);
}
static inline float GainToDb(float g)
{
    return g > 1e-10f ? 20.f * log10f(g) : -200.f;
}

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
