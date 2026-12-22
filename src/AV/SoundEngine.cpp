/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/SoundEngine.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

#include <algorithm>
#include <chrono>

/*
    The samples are the ones SoundCore.js gives because the operations are the same, in the same order. What
    keeps it so :
    - A number of JS is a double, an element of a Float32Array is a |f32|, which is a double as soon as it's
      read : without it "table[i + 1] - table[i]" would be computed as floats.
    - No multiplication is merged with an addition (the option of this file in CMakeLists.txt, and the
      pragma) : the result isn't rounded twice then.
    - The random numbers are drawn in the order JS evaluates the arguments of a call, the first one first.
      C++ leaves that order to the compiler, but between braces : what draws one is a variable, or an item
      of a list.
    The functions of <math.h> can differ from the ones of V8 by the last bit of a double.
*/
#if defined(__clang__)
#pragma clang fp contract(off)
#endif

namespace Nidium {
namespace AV {

namespace {

// {{{ Numbers

const double TAU         = 6.283185307179586;
const double PI          = 3.141592653589793;
const int CTL            = 32;
const double SOUND_SPEED = 343;
/* What a random integer of 32 bits is multiplied by, to be from -1 to 1 */
const double NOISE = 4.656612873e-10;

struct f32
{
    float v;

    f32() : v(0)
    {
    }
    f32(double x) : v(static_cast<float>(x))
    {
    }
    operator double() const
    {
        return v;
    }
    f32 &operator+=(double x)
    {
        v = static_cast<float>(static_cast<double>(v) + x);
        return *this;
    }
    f32 &operator-=(double x)
    {
        v = static_cast<float>(static_cast<double>(v) - x);
        return *this;
    }
    f32 &operator*=(double x)
    {
        v = static_cast<float>(static_cast<double>(v) * x);
        return *this;
    }
    f32 &operator/=(double x)
    {
        v = static_cast<float>(static_cast<double>(v) / x);
        return *this;
    }
};

/* x | 0. What is out of the range of an int never indexes a table without a mask */
inline int32_t Int(double x)
{
    return static_cast<int32_t>(static_cast<int64_t>(x));
}

inline double Clamp(double x, double a, double b)
{
    return x < a ? a : (x > b ? b : x);
}

/* Math.max() and Math.min() : NaN when one of the two is */
inline double Max(double a, double b)
{
    return a != a ? a : (a > b ? a : b);
}

inline double Min(double a, double b)
{
    return a != a ? a : (a < b ? a : b);
}

inline double Round(double x)
{
    return floor(x + 0.5);
}

/* A filter that dies : what is left is too small for a double to be fast */
inline double Flush(double x)
{
    return fabs(x) < 1e-20 ? 0 : x;
}

inline double Mtof(double m)
{
    return 440 * pow(2, (m - 69) / 12);
}

inline int Pow2(double n)
{
    int p = 1;
    while (p < n) {
        p <<= 1;
    }
    return p;
}

/* xorshift32 */
inline uint32_t NextNoise(uint32_t s)
{
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    return s;
}

inline double NoiseOf(uint32_t s)
{
    return static_cast<int32_t>(s) * NOISE;
}

struct Rng
{
    uint32_t s;

    explicit Rng(int32_t n)
    {
        this->seed(n);
    }
    void seed(int32_t n)
    {
        s = n ? static_cast<uint32_t>(n) : 0x9E3779B9u;
    }
    /* [0, 1) */
    double operator()()
    {
        s = NextNoise(s);
        return s * 2.3283064365386963e-10;
    }
    double range(double a, double b)
    {
        return a + (b - a) * (*this)();
    }
    int integer(double n)
    {
        return Int((*this)() * n);
    }
    template <int N>
    double pick(const double (&list)[N])
    {
        return list[Int((*this)() * N)];
    }
    double bi()
    {
        return (*this)() * 2 - 1;
    }
    uint32_t next()
    {
        s = NextNoise(s);
        return s;
    }
};

/* FNV-1a, of 64 bits : what a name is known by */
constexpr uint64_t Hash(const char *name)
{
    uint64_t h = 0xcbf29ce484222325u;
    for (; *name; name++) {
        h = (h ^ static_cast<unsigned char>(*name)) * 0x100000001b3u;
    }
    return h;
}

// }}}

// {{{ Tables

const int SIN_N = 4096, SIN_M = SIN_N - 1;
const int WT_N = 1024, WT_LEVELS = 9;

enum { kW_Sin, kW_Tri, kW_Saw, kW_Sq, kW_Sh };
enum { kK_VA, kK_FM, kK_WT };
enum { kF_None, kF_LP, kF_BP, kF_HP, kF_Notch };
enum { kN_White, kN_Pink, kN_Brown };
enum { kT_Analog, kT_Vox, kT_Digital, kT_Glass, kT_Organ, kT_Count };
enum { kMod_Lfo1, kMod_Lfo2, kMod_Env2, kMod_Vel, kMod_Key, kMod_Rnd, kMod_Env1 };
enum { kDst_Pitch, kDst_Cut, kDst_Amp, kDst_Pan, kDst_Pw, kDst_Index, kDst_Pos };
enum { kBus_Sfx, kBus_Ui, kBus_Music, kBus_Amb, kBus_Count };

/* One cycle, at 9 levels of detail (256 harmonics, then half as many at each level) */
struct WaveFrame
{
    f32 mips[WT_LEVELS][WT_N + 1];
};

struct WaveSet
{
    std::vector<WaveFrame> frames;
};

struct MotorTable
{
    f32 soft[2049], hard[2049];
    double f1, f2;
};

struct MotorDef
{
    int cylinders;
    double amps[8];
    double soft, hard, f1, f2;
};

// The amplitude of each firing, a cut off (in harmonics of the cycle) when coasting and under load, the two
// resonances of the exhaust (Hz)
const MotorDef MOTORS[] = {
    { 8, { 1, 0.5, 1, 1, 0.5, 1, 0.5, 0.5 }, 9, 40, 95, 380 },
    { 4, { 1, 0.9, 1, 0.88 }, 6, 26, 150, 640 },
    { 6, { 1, 0.65, 0.95, 0.7, 1, 0.65 }, 8, 32, 120, 520 },
    { 6, { 1, 0.8, 0.95, 0.8, 1, 0.85 }, 5, 16, 70, 260 },
    { 8, { 1, 0, 0, 0.85, 0, 0, 0, 0 }, 7, 30, 110, 450 },
};
const char *const MOTOR_NAMES[] = { "v8", "i4", "v6", "truck", "twin", nullptr };
const int kMotor_Count = 5, kMotor_I4 = 1;
const int MOTOR_N = 2048;

const char *const GRAIN_NAMES[] = { "metal", "glass", "water", "paper", "voice", "strings", nullptr };
enum { kGrain_Metal, kGrain_Glass, kGrain_Water, kGrain_Paper, kGrain_Voice, kGrain_Strings, kGrain_Count };
const int GRAIN_N = 65536, GRAIN_M = GRAIN_N - 1, MAX_GRAINS = 40;

/* What doesn't depend on the sample rate : one for the process */
struct Tables
{
    /* One more, for a phase that is one : it's rounded so once in a while */
    f32 sine[SIN_N + 2];
    WaveSet waves[kT_Count];
    MotorTable motors[kMotor_Count];

    Tables();

    static const Tables &Get()
    {
        static const Tables *tables = new Tables();
        return *tables;
    }

    /* A phase in turns, from 0 to 1 */
    double at(double p) const
    {
        const double x = p * SIN_N;
        const int i    = Int(x);
        const double a = sine[i & SIN_M];
        return a + (sine[(i & SIN_M) + 1] - a) * (x - i);
    }
    /* Any phase */
    double sin(double p) const
    {
        p -= Int(p);
        if (p < 0) {
            p += 1;
        }
        return this->at(p);
    }

private:
    template <typename A, typename P>
    void frame(int set, A &&amp, P &&phase);
    template <typename A>
    void frame(int set, A &&amp)
    {
        this->frame(set, amp, [](int) { return 0.; });
    }
    void motor(const MotorDef &def, MotorTable *table);

    f32 m_Cycle[WT_N];
};

template <typename A, typename P>
void Tables::frame(int set, A &&amp, P &&phase)
{
    waves[set].frames.emplace_back();
    WaveFrame &f = waves[set].frames.back();
    double scale = 0;

    for (int l = 0; l < WT_LEVELS; l++) {
        f32 *t         = f.mips[l];
        const int hmax = std::max(1, 256 >> l);
        for (int h = 1; h <= hmax; h++) {
            const double a = amp(h);
            if (a == 0) {
                continue;
            }
            const int ph = Int(phase(h) * WT_N);
            for (int i = 0; i < WT_N; i++) {
                t[i] += a * m_Cycle[(i * h + ph) & (WT_N - 1)];
            }
        }
        if (l == 0) {
            double pk = 0;
            for (int i = 0; i < WT_N; i++) {
                pk = Max(pk, fabs(t[i]));
            }
            scale = pk > 0 ? 1 / pk : 1;
        }
        for (int i = 0; i < WT_N; i++) {
            t[i] *= scale;
        }
        t[WT_N] = t[0];
    }
}

double Formant(double h, double f0, const double (&list)[9])
{
    double a       = 0;
    const double f = h * f0;
    for (int i = 0; i < 9; i += 3) {
        const double d = (f - list[i]) / list[i + 1];
        a += list[i + 2] * exp(-d * d);
    }
    return a / (1 + h * 0.05);
}

Tables::Tables()
{
    for (int i = 0; i <= SIN_N; i++) {
        sine[i] = ::sin(static_cast<double>(i) / SIN_N * TAU);
    }
    sine[SIN_N + 1] = sine[1];
    for (int i = 0; i < WT_N; i++) {
        m_Cycle[i] = ::sin(static_cast<double>(i) / WT_N * TAU);
    }

    Rng r(77);

    this->frame(kT_Analog, [](int h) { return h == 1 ? 1. : 0.; });
    this->frame(kT_Analog, [](int h) { return (h & 1) ? 1. / (h * h) : 0.; },
                [](int h) { return (h & 2) ? 0.5 : 0.; });
    this->frame(kT_Analog, [](int h) { return 1. / h; });
    this->frame(kT_Analog, [](int h) { return (h & 1) ? 1. / h : 0.; });
    this->frame(kT_Analog, [](int h) { return ::sin(h * PI * 0.2) / h; });

    static const double VOWELS[5][9] = {
        { 730, 90, 1, 1090, 110, 0.5, 2440, 160, 0.25 },  // a
        { 530, 80, 1, 1840, 120, 0.45, 2480, 160, 0.25 }, // e
        { 270, 60, 1, 2290, 130, 0.35, 3010, 180, 0.2 },  // i
        { 570, 80, 1, 840, 100, 0.6, 2410, 160, 0.15 },   // o
        { 300, 60, 1, 870, 90, 0.45, 2240, 160, 0.1 }     // u
    };
    for (const auto &vowel : VOWELS) {
        this->frame(kT_Vox, [&vowel](int h) { return Formant(h, 110, vowel); });
    }

    for (int k = 0; k < 6; k++) {
        f32 hs[257];
        for (int j = 0; j < 4 + k * 3; j++) {
            const int at = 1 + r.integer(8 + k * 12);
            hs[at]       = r.range(0.2, 1);
        }
        hs[1] = 1;
        this->frame(kT_Digital, [&hs](int h) { return static_cast<double>(hs[h]); });
    }

    static const double GLASS1[] = { 0, 1, 0, 0.3, 0, 0, 0.5, 0, 0, 0.2, 0, 0.35, 0, 0, 0, 0, 0.15 };
    static const double GLASS2[]
        = { 0, 1, 0.1, 0, 0.5, 0, 0, 0.4, 0, 0, 0, 0.3, 0, 0, 0.25, 0, 0, 0, 0, 0.2 };
    this->frame(kT_Glass, [](int h) { return h < 17 ? GLASS1[h] : 0.; });
    this->frame(kT_Glass, [](int h) { return h < 20 ? GLASS2[h] : 0.; });
    this->frame(kT_Glass, [](int h) {
        return (h == 1 || h == 5 || h == 9 || h == 14 || h == 22 || h == 31) ? 1 / sqrt(h) : 0.;
    });
    this->frame(kT_Glass, [](int h) { return (h % 7 == 1 || h % 11 == 3) ? 1 / sqrt(h) : 0.; });

    static const double BARS[4][8] = { { 1, 8, 0, 0, 0, 0, 0, 0 },
                                       { 8, 8, 8, 0, 0, 0, 0, 0 },
                                       { 8, 6, 8, 4, 0, 2, 0, 3 },
                                       { 8, 8, 8, 8, 8, 8, 8, 8 } };
    for (const auto &bars : BARS) {
        this->frame(kT_Organ, [&bars](int h) {
            static const int BAR_H[8] = { 1, 2, 3, 4, 6, 8, 10, 16 };
            for (int i = 0; i < 8; i++) {
                if (BAR_H[i] == h) {
                    return bars[i] / 8;
                }
            }
            return 0.;
        });
    }

    for (int i = 0; i < kMotor_Count; i++) {
        this->motor(MOTORS[i], &motors[i]);
    }
}

/* One cycle of two revolutions */
void Tables::motor(const MotorDef &m, MotorTable *table)
{
    const int cyl = m.cylinders;
    Rng r(cyl * 7919);
    double offs[8];
    for (int k = 0; k < cyl; k++) {
        offs[k] = static_cast<double>(k) / cyl + r.bi() * 0.004;
    }

    auto build = [&](double nc, f32 *t) {
        for (int h = 1; h <= 96; h++) {
            double re = 0, im = 0;
            for (int k = 0; k < cyl; k++) {
                re += m.amps[k] * cos(TAU * h * offs[k]);
                im -= m.amps[k] * ::sin(TAU * h * offs[k]);
            }
            const double hd = h;
            const double a  = sqrt(re * re + im * im) / (1 + (hd / nc) * (hd / nc)) * (hd / (hd + 1));
            if (a < 1e-4) {
                continue;
            }
            const int po = Int(Round((atan2(re, -im) / TAU + 1) * SIN_N));
            for (int i = 0; i < MOTOR_N; i++) {
                t[i] += a * sine[(i * h * 2 + po) & SIN_M];
            }
        }
        double sum = 0;
        for (int i = 0; i < MOTOR_N; i++) {
            sum += t[i] * t[i];
        }
        const double g = 0.3 / sqrt(sum / MOTOR_N);
        for (int i = 0; i < MOTOR_N; i++) {
            t[i] *= g;
        }
        t[MOTOR_N] = t[0];
    };

    build(m.soft, table->soft);
    build(m.hard, table->hard);
    table->f1 = m.f1;
    table->f2 = m.f2;
}

/* tanh, by a rational approximation */
inline double Sat(double x)
{
    if (x > 3) {
        return 1;
    }
    if (x < -3) {
        return -1;
    }
    const double x2 = x * x;
    return x * (27 + x2) / (27 + 9 * x2);
}

/* Band limited step, for the saw and the square */
inline double Blep(double t, double dt)
{
    if (t < dt) {
        t /= dt;
        return t + t - t * t - 1;
    }
    if (t > 1 - dt) {
        t = (t - 1) / dt;
        return t * t + t + t + 1;
    }
    return 0;
}

inline double Osc(const Tables &tables, int w, double p, double dp, double pw)
{
    if (w == kW_Saw) {
        return 2 * p - 1 - Blep(p, dp);
    }
    if (w == kW_Sq) {
        double v = (p < pw ? 1 : -1) + Blep(p, dp), p2 = p - pw;
        if (p2 < 0) {
            p2 += 1;
        }
        return v - Blep(p2, dp) - (2 * pw - 1);
    }
    if (w == kW_Tri) {
        return 4 * fabs(p - 0.5) - 1;
    }
    return tables.at(p);
}

// }}}

// {{{ Envelope

struct Env
{
    double v = 0, a = 0.01, d = 0.1, s = 1, r = 0.1, kd = 0, kr = 0;
    int st = 0;

    /* |ctl| : the duration of a whole chunk, which is what almost every tick is */
    void on(double na, double nd, double ns, double nr, double ctl)
    {
        a  = na > 1e-4 ? na : 1e-4;
        d  = nd > 1e-3 ? nd : 1e-3;
        s  = ns;
        st = 1;
        kd = exp(-ctl * 5 / d);
        this->setRelease(nr, ctl);
    }

    void setRelease(double nr, double ctl)
    {
        r  = nr > 1e-3 ? nr : 1e-3;
        kr = exp(-ctl * 5 / r);
    }

    void off()
    {
        if (st) {
            st = 4;
        }
    }

    double tick(double dt, double ctl)
    {
        switch (st) {
            case 1:
                v += dt / a;
                if (v >= 1) {
                    v  = 1;
                    st = 2;
                }
                break;
            case 2:
                v = s + (v - s) * (dt == ctl ? kd : exp(-dt * 5 / d));
                if (v - s < 1e-4) {
                    v  = s;
                    st = s > 0 ? 3 : 0;
                }
                break;
            case 4:
                v *= dt == ctl ? kr : exp(-dt * 5 / r);
                if (v < 1e-4) {
                    v  = 0;
                    st = 0;
                }
                break;
        }
        return v;
    }
};

// }}}

// {{{ What every source has

typedef SoundEngine::Overrides Ov;
typedef SoundEngine::Params Params;
typedef SoundEngine::Id Id;
typedef SoundEngine::Note Note;
typedef SoundEngine::Patch Patch;
typedef SoundEngine::Command Command;
typedef SoundEngine::Timeline Timeline;

#define P(name) SoundEngine::kPatch_##name
#define Q(name) SoundEngine::kParam_##name

struct Ambience;

/* What fades together : an ambience, a score */
struct Group
{
    double g = 0, to = 0, time = 0.01;
    /* The one that ends with it */
    Ambience *ambience = nullptr;
    bool used          = false;
};

const int DL_N = 32768, DL_M = DL_N - 1;

struct Spatial
{
    double x = 0, y = 0, z = 0;
    /* A delay line, for the Doppler effect */
    f32 *buf   = nullptr;
    int w      = 0;
    double d1 = 0, d2 = 0, lpz = 0;
    bool init  = false;
    double max = 0, size = 0;
};

struct Source
{
    bool alive = false;
    int bus    = 0;
    double gain = 1, pan = 0, rev = 0, del = 0, cho = 0, gL = 0, gR = 0;
    bool fresh  = true;
    double fade = 1, fadeTo = 1, fadeTime = 0.1;
    bool spatial = false;
    Spatial sp;
    Group *grp        = nullptr;
    double panMod     = 0;
    bool dying        = false;
    bool wantsDoppler = false;

    void mixReset()
    {
        bus  = 0;
        gain = 1;
        pan = rev = del = cho = 0;
        fresh = true;
        fade = fadeTo = 1;
        fadeTime      = 0.1;
        grp           = nullptr;
    }
};

// }}}

// {{{ Voices

struct Voice : public Source
{
    /* The patch, with what the note changes of it */
    double v[SoundEngine::kPatch_Count];
    int modCount = 0;
    SoundEngine::Mod mods[SoundEngine::kMaxMods];
    int kind = 0, wave = 0, wave2 = 0, ft = 0, color = 0, l1w = 0, l2w = 0, uni = 1;
    Env e1, e2;
    f32 ph[8], det[8], srcv[8];
    double phB = 0, phS = 0, ph1 = 0, ph2 = 0, fbz = 0;
    double freq = 440, midi = 69, vel = 1, age = 0, gate = 0;
    double pe = 0, l1p = 0, l2p = 0, l1v = 0, l2v = 0;
    double ic1 = 0, ic2 = 0, amp = 0;
    double fOct = -1e9, fCut = 0, fa1 = 0, fa2 = 0, fa3 = 0, fkq = 0;
    uint32_t ns = 1;
    double b0 = 0, b1 = 0, b2 = 0, br = 0;

    void release()
    {
        e1.off();
        e2.off();
        gate = -1;
    }
};

const int MODES = 10;

struct Modal : public Source
{
    int n = 0;
    f32 y1[MODES], y2[MODES], c1[MODES], c2[MODES], g[MODES];
    double ex = 0, exK = 0, lp = 0, lpz = 0, life = 0;
    uint32_t ns = 1;

    void release()
    {
        life = Min(life, 0.05);
    }
};

struct Material
{
    int count;
    double f;
    double r[7], d[7], g[7];
    double amp, body;
};

const char *const MATERIAL_NAMES[]
    = { "metal", "wood", "glass", "stone", "rubber", "plastic", "bell", nullptr };
enum { kMaterial_Glass = 2, kMaterial_Stone = 3, kMaterial_Bell = 6 };

// ratios, decays (s) and gains of the modes of a few materials, and the pitch of a middle sized object
const Material MATERIALS[] = {
    { 6, 420, { 1, 2.76, 5.4, 8.93, 13.34, 18.64 }, { 1.4, 1.1, 0.8, 0.6, 0.4, 0.3 }, { 1, 0.7, 0.55, 0.45, 0.3, 0.2 }, 0.17, 0.09 }, // metal
    { 4, 240, { 1, 2.57, 4.9, 7.8 }, { 0.14, 0.09, 0.06, 0.04 }, { 1, 0.6, 0.35, 0.2 }, 0.39, 0.24 }, // wood
    { 5, 1300, { 1, 2.32, 4.25, 6.63, 9.38 }, { 0.6, 0.45, 0.3, 0.2, 0.12 }, { 1, 0.7, 0.5, 0.4, 0.3 }, 0.17, 0.03 }, // glass
    { 5, 620, { 1, 1.73, 2.91, 4.2, 5.87 }, { 0.07, 0.055, 0.04, 0.03, 0.02 }, { 1, 0.8, 0.6, 0.5, 0.4 }, 0.39, 0.18 }, // stone
    { 3, 150, { 1, 1.9, 3.1 }, { 0.1, 0.05, 0.03 }, { 1, 0.4, 0.2 }, 0.33, 0.42 }, // rubber
    { 4, 480, { 1, 2.1, 3.9, 6.2 }, { 0.08, 0.05, 0.03, 0.02 }, { 1, 0.6, 0.4, 0.25 }, 0.39, 0.15 }, // plastic
    { 7, 520, { 1, 2, 2.4, 3, 4.5, 5.33, 6.6 }, { 4, 3, 2.4, 2, 1.4, 1, 0.8 }, { 1, 0.6, 0.8, 0.5, 0.4, 0.3, 0.2 }, 0.14, 0.048 }, // bell
};

// }}}

// {{{ Loops

const int MAX_LAYERS = 5, MAX_TEX_PARAMS = 3;

enum { kLayer_White, kLayer_Pink, kLayer_Brown, kLayer_Sin, kLayer_Saw, kLayer_Dust };

struct TexLayer
{
    int src, mode;
    bool wide;
    double pan;
    /* The random modulation of its level : rate, depth, power */
    double amR, amD, amP;
};

struct TexDef
{
    int paramCount;
    struct
    {
        int key;
        double value;
    } params[MAX_TEX_PARAMS];
    double tau;
    int layerCount;
    TexLayer layers[MAX_LAYERS];
};

const char *const LOOP_NAMES[]
    = { "wind",  "tires", "rumble", "rain", "fire",    "ocean", "hum",    "room",   "traffic", "cloth",
        "fluid", "alarm", "siren",  "horn", "emotor", "radar", "static", "engine", "grains",  nullptr };
enum {
    kLoop_Wind, kLoop_Tires, kLoop_Rumble, kLoop_Rain, kLoop_Fire, kLoop_Ocean, kLoop_Hum, kLoop_Room,
    kLoop_Traffic, kLoop_Cloth, kLoop_Fluid, kLoop_Alarm, kLoop_Siren, kLoop_Horn, kLoop_Emotor, kLoop_Radar,
    kLoop_Static, kLoop_Engine, kLoop_Grains
};

// Layers of filtered noise, tones and dust, driven by a few parameters : see updateTex()
const TexDef TEX[] = {
    /* wind */
    { 1, { { Q(speed), 0.3 } }, 0.4, 4,
      { { kLayer_Pink, kF_BP, true, 0, 0.35, 0.6, 1 },
        { kLayer_Pink, kF_BP, true, 0, 0.2, 0.4, 1 },
        { kLayer_White, kF_BP, false, -0.35, 0.5, 0.9, 2 },
        { kLayer_White, kF_BP, false, 0.4, 0.4, 0.9, 2 } } },
    /* tires */
    { 2, { { Q(speed), 0 }, { Q(slip), 0 } }, 0.06, 4,
      { { kLayer_Pink, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_White, kF_HP, false, 0, 0, 0, 0 },
        { kLayer_Saw, kF_BP, false, 0, 14, 0.35, 1 },
        { kLayer_White, kF_BP, false, 0, 20, 0.4, 1 } } },
    /* rumble */
    { 1, { { Q(level), 0 } }, 0.15, 4,
      { { kLayer_Brown, kF_LP, true, 0, 0, 0, 0 },
        { kLayer_Pink, kF_LP, true, 0, 70, 0.8, 4 },
        { kLayer_White, kF_BP, true, 0, 140, 0.9, 6 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 } } },
    /* rain */
    { 1, { { Q(level), 0.5 } }, 0.5, 4,
      { { kLayer_White, kF_HP, true, 0, 0, 0, 0 },
        { kLayer_Pink, kF_BP, true, 0, 0, 0, 0 },
        { kLayer_Dust, kF_BP, true, 0, 0, 0, 0 },
        { kLayer_Dust, kF_BP, true, 0, 0, 0, 0 } } },
    /* fire */
    { 1, { { Q(level), 0.5 } }, 0.3, 4,
      { { kLayer_Brown, kF_BP, true, 0, 3, 0.5, 1 },
        { kLayer_Pink, kF_BP, true, 0, 8, 0.6, 2 },
        { kLayer_Dust, kF_HP, true, 0, 0, 0, 0 },
        { kLayer_Dust, kF_BP, false, 0, 0, 0, 0 } } },
    /* ocean */
    { 1, { { Q(level), 0.5 } }, 0.5, 3,
      { { kLayer_Pink, kF_LP, true, 0, 0, 0, 0 },
        { kLayer_White, kF_HP, true, 0, 0, 0, 0 },
        { kLayer_Brown, kF_BP, true, 0, 0, 0, 0 } } },
    /* hum */
    { 3, { { Q(freq), 50 }, { Q(level), 0.5 }, { Q(buzz), 0.3 } }, 0.1, 5,
      { { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_Pink, kF_LP, true, 0, 0, 0, 0 } } },
    /* room */
    { 1, { { Q(level), 0.5 } }, 0.5, 4,
      { { kLayer_Brown, kF_BP, true, 0, 0, 0, 0 },
        { kLayer_Pink, kF_BP, true, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_White, kF_HP, true, 0, 0, 0, 0 } } },
    /* traffic */
    { 1, { { Q(level), 0.5 } }, 0.5, 2,
      { { kLayer_Brown, kF_BP, true, 0, 0.15, 0.5, 1 },
        { kLayer_Pink, kF_BP, true, 0, 0.1, 0.6, 1 } } },
    /* cloth */
    { 1, { { Q(motion), 0 } }, 0.05, 3,
      { { kLayer_Pink, kF_BP, true, 0, 22, 0.7, 2 },
        { kLayer_White, kF_HP, true, 0, 35, 0.8, 2 },
        { kLayer_Brown, kF_LP, true, 0, 4, 0.8, 1 } } },
    /* fluid */
    { 2, { { Q(flow), 0 }, { Q(splash), 0 } }, 0.08, 3,
      { { kLayer_Pink, kF_BP, true, 0, 6, 0.4, 1 },
        { kLayer_White, kF_HP, true, 0, 0, 0, 0 },
        { kLayer_Brown, kF_LP, true, 0, 0, 0, 0 } } },
    /* alarm */
    { 3, { { Q(kind), 0 }, { Q(level), 0.6 }, { Q(pitch), 1 } }, 0.02, 2,
      { { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 } } },
    /* siren */
    { 2, { { Q(mode), 0 }, { Q(level), 0.6 } }, 0.05, 2,
      { { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 } } },
    /* horn */
    { 2, { { Q(pitch), 1 }, { Q(level), 0.6 } }, 0.01, 3,
      { { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 } } },
    /* emotor */
    { 2, { { Q(rpm), 0 }, { Q(load), 0 } }, 0.08, 4,
      { { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_Sin, kF_None, false, 0, 0, 0, 0 },
        { kLayer_Saw, kF_BP, false, 0, 0, 0, 0 },
        { kLayer_Pink, kF_BP, false, 0, 0, 0, 0 } } },
    /* radar */
    { 2, { { Q(period), 4 }, { Q(level), 0.5 } }, 0.1, 1,
      { { kLayer_White, kF_BP, false, 0, 0, 0, 0 } } },
    /* static */
    { 2, { { Q(level), 0.3 }, { Q(tone), 2500 } }, 0.1, 2,
      { { kLayer_White, kF_BP, true, 0, 30, 0.7, 2 },
        { kLayer_Dust, kF_HP, true, 0, 0, 0, 0 } } },
};

struct Tex
{
    const TexDef *def = nullptr;
    int kind          = 0;
    Rng rng{ 1 };
    double tgt[MAX_TEX_PARAMS], c[MAX_TEX_PARAMS];
    double time = 0;
    f32 lpan[MAX_LAYERS], f[MAX_LAYERS], q[MAX_LAYERS], a[MAX_LAYERS], of[MAX_LAYERS], ac[MAX_LAYERS];
    f32 amR[MAX_LAYERS], amD[MAX_LAYERS], amP[MAX_LAYERS], amPh[MAX_LAYERS], amV[MAX_LAYERS],
        amT[MAX_LAYERS], ph[MAX_LAYERS];
    /* The states of the filters and of the noises, left then right */
    double st[MAX_LAYERS * 12];
    uint32_t ns[MAX_LAYERS * 2];
    /* What a loop keeps of its own : a phase, a drift, the time of the next bubble */
    double state = 0;
    bool first   = true;

    void set(const Params &p)
    {
        for (int i = 0; i < def->paramCount; i++) {
            if (p.has(def->params[i].key)) {
                tgt[i] = p.v[def->params[i].key];
            }
        }
    }
};

struct Motor
{
    const MotorTable *t = nullptr;
    double rpm = 900, load = 0, rpmS = 900, loadS = 0, whine = 0;
    double ph = 0, phW = 0, b0 = 0, b1 = 0, b2 = 0;
    double s1 = 0, s2 = 0, s3 = 0, s4 = 0, lp = 0;
    double pop = 0, amp = 0, wob = 0;
    uint32_t ns = 1;
    Rng rng{ 1 };

    void set(const Params &p)
    {
        if (p.has(Q(rpm))) {
            rpm = Clamp(p.v[Q(rpm)], 300, 12000);
        }
        if (p.has(Q(load))) {
            load = Clamp(p.v[Q(load)], 0, 1);
        }
        if (p.has(Q(whine))) {
            whine = p.v[Q(whine)];
        }
    }
};

/* Grains read from a generated sample */
struct Cloud
{
    const f32 *t = nullptr;
    Rng rng{ 1 };
    double density = 20, size = 0.08, pitch = 1, jitter = 0, pos = 0.5, posJitter = 1, spread = 1,
           level = 0.5;
    double lvl = 0, acc = 0;
    double gp[MAX_GRAINS];
    f32 gi[MAX_GRAINS], ga[MAX_GRAINS], gd[MAX_GRAINS], gl[MAX_GRAINS], gr[MAX_GRAINS];
    bool on[MAX_GRAINS] = {};

    void set(const Params &p)
    {
        density   = p.get(Q(density), density);
        size      = p.get(Q(size), size);
        pitch     = p.get(Q(pitch), pitch);
        jitter    = p.get(Q(jitter), jitter);
        pos       = p.get(Q(pos), pos);
        posJitter = p.get(Q(posJitter), posJitter);
        spread    = p.get(Q(spread), spread);
        level     = p.get(Q(level), level);
    }
};

struct Loop : public Source
{
    enum Type { kType_Tex, kType_Motor, kType_Cloud };

    Id id;
    Type type = kType_Tex;
    /* A slot of the pool that is taken, and the loop its id names */
    bool used = false, named = false;
    Tex tex;
    Motor motor;
    Cloud cloud;

    void set(const Params &p)
    {
        switch (type) {
            case kType_Tex: tex.set(p); break;
            case kType_Motor: motor.set(p); break;
            case kType_Cloud: cloud.set(p); break;
        }
    }
};

// }}}

// {{{ Names

const char *const HIT_NAMES[]
    = { "impact", "ring",   "boom",  "explosion", "whoosh", "riser", "fall",   "subdrop", "zap",    "glass",
        "splash", "pop",    "thunder", "horn",    "click",  "tick",  "hover",  "blip",    "toggle", "select",
        "confirm", "deny",  "error", "notify",    "type",   "beep",  "ping",   "alarm",   "static", "data",
        "note",   "chord",  nullptr };
enum {
    kHit_Impact, kHit_Ring, kHit_Boom, kHit_Explosion, kHit_Whoosh, kHit_Riser, kHit_Fall, kHit_Subdrop,
    kHit_Zap, kHit_Glass, kHit_Splash, kHit_Pop, kHit_Thunder, kHit_Horn, kHit_Click, kHit_Tick, kHit_Hover,
    kHit_Blip, kHit_Toggle, kHit_Select, kHit_Confirm, kHit_Deny, kHit_Error, kHit_Notify, kHit_Type,
    kHit_Beep, kHit_Ping, kHit_Alarm, kHit_Static, kHit_Data, kHit_Note, kHit_Chord
};

const char *const AMBIENCE_NAMES[]
    = { "city-night", "city-day", "control-room", "data-center", "lab",  "space", "wind",
        "rain",       "ocean",    "forest",       "fire",        "room", nullptr };
enum {
    kAmb_CityNight, kAmb_CityDay, kAmb_ControlRoom, kAmb_DataCenter, kAmb_Lab, kAmb_Space, kAmb_Wind,
    kAmb_Rain, kAmb_Ocean, kAmb_Forest, kAmb_Fire, kAmb_Room
};

const char *const SCORE_NAMES[] = { "tension", "calm", "drive", "wonder", "action", "space", nullptr };
enum { kScore_Tension, kScore_Calm, kScore_Drive, kScore_Wonder, kScore_Action, kScore_Space };
const double SCORE_BPM[] = { 100, 66, 112, 84, 138, 50 };

const char *const BUS_NAMES[]    = { "sfx", "ui", "music", "amb", nullptr };
const char *const EFFECT_NAMES[] = { "reverb", "delay", "chorus", "master", nullptr };

const char *const PATCH_NAMES[]
    = { "thump",  "boom", "burst", "click", "whoosh", "riser", "fall",  "blip",  "tick",   "beep",  "tone",
        "chirp",  "zap",  "bubble", "horn", "wail",   "pass",  "static", "pad",  "choir",  "strings", "bass",
        "sub",    "pluck", "arp",  "bell",  "epiano", "glass", "lead",  "stab",  "kick",   "snare", "hat",
        "clap",   "tom",  nullptr };

#define X(name, value) #name,
const char *const PATCH_KEY_NAMES[] = { NIDIUM_SOUND_PATCH_KEYS(X) nullptr };
#undef X
#define X(name, value) value,
const double PATCH_DEFAULTS[] = { NIDIUM_SOUND_PATCH_KEYS(X) };
#undef X
#define X(name) #name,
const char *const PARAM_KEY_NAMES[]    = { NIDIUM_SOUND_PARAM_KEYS(X) nullptr };
const char *const LISTENER_KEY_NAMES[] = { NIDIUM_SOUND_LISTENER_KEYS(X) nullptr };
#undef X

/* What the "fx" command changes of each effect. The fields are at the same place in State::field() */
const char *const EFFECT_KEYS[SoundEngine::kEffect_Count][SoundEngine::kMaxEffectKeys + 1] = {
    { "time", "size", "damp", "pre", "mix", "lowcut" },
    { "time", "fb", "tone", "mix", "toReverb" },
    { "rate", "depth", "base", "mix" },
    { "gain", "threshold", "ratio", "knee", "makeup", "attack", "release", "soft", "ceiling", "level" },
};

const char *const TABLE_NAMES[]    = { "analog", "vox", "digital", "glass", "organ", nullptr };
const char *const MOD_SRC_NAMES[]  = { "lfo1", "lfo2", "env2", "vel", "key", "rnd", "env1", nullptr };
const char *const MOD_DST_NAMES[]  = { "pitch", "cut", "amp", "pan", "pw", "index", "pos", nullptr };

int IndexOf(const char *const *list, const char *name)
{
    for (int i = 0; list[i]; i++) {
        if (strcmp(list[i], name) == 0) {
            return i;
        }
    }
    return SoundEngine::kNone;
}

// }}}

// {{{ Events and ambiences

/* What happens later */
struct Event
{
    enum Type {
        /* A hit : |name|, |p| */
        kType_Hit,
        /* A note : |patch|, |note|, |vel|, |ov|, |p| */
        kType_Fire,
        /* A step of the score |serial| */
        kType_Step,
        /* A note of a phrase of |ambience| : |note| (its base), |step| and |x| */
        kType_Console, kType_Bird
    };

    Type type;
    int name, x;
    uint32_t serial;
    uint64_t patch;
    Note note;
    double vel, step;
    Ambience *ambience;
    Ov ov;
    Params p;
};

/* The random events of an ambience */
enum {
    kEmit_NightPass, kEmit_NightWail, kEmit_NightHorn, kEmit_DayPass, kEmit_DayHorn, kEmit_Console,
    kEmit_Relay, kEmit_Radio, kEmit_Chirp, kEmit_Tick, kEmit_SpaceStatic, kEmit_SpaceTone, kEmit_Thunder,
    kEmit_Birds, kEmit_Insects
};

const int MAX_EMITTERS = 4, MAX_AMB_LOOPS = 4, MAX_AMBIENCES = 32, MAX_GROUPS = 64;

struct Ambience
{
    int name     = SoundEngine::kNone;
    double level = 1;
    Group *grp   = nullptr;
    struct
    {
        double t, min, max;
        int kind;
    } emit[MAX_EMITTERS];
    int emitCount = 0;
    Id ids[MAX_AMB_LOOPS];
    int idCount = 0;
    bool dying  = false;
    /* It plays, or something later refers to it */
    bool used   = false;
    int pending = 0;
};

const int NOTE_MAJOR = 7;

struct Scale
{
    int n;
    double notes[NOTE_MAJOR];
};

const Scale MAJOR  = { 7, { 0, 2, 4, 5, 7, 9, 11 } };
const Scale MINOR  = { 7, { 0, 2, 3, 5, 7, 8, 10 } };
const Scale LYDIAN = { 7, { 0, 2, 4, 6, 7, 9, 11 } };
const Scale PMAJOR = { 5, { 0, 2, 4, 7, 9 } };
const Scale PMINOR = { 5, { 0, 3, 5, 7, 10 } };

double Deg(double root, const Scale &scale, int d)
{
    const int n = scale.n, o = d >= 0 ? d / n : -((n - 1 - d) / n);
    return root + scale.notes[d - o * n] + 12 * o;
}

/* A bit of |mask| for each step of a bar */
inline bool In(int mask, int b)
{
    return (mask >> b) & 1;
}

// }}}

// {{{ Effects : what the "fx" command sets

struct ReverbFx
{
    double time = 2.2, size = 1, damp = 0.35, pre = 0.012, mix = 0.9, lowcut = 140;
};
struct DelayFx
{
    double time = 0.375, fb = 0.38, tone = 3500, mix = 1, toReverb = 0.25;
};
struct ChorusFx
{
    double rate = 0.6, depth = 0.0035, base = 0.012, mix = 1;
};
struct MasterFx
{
    double gain = 1;
    double threshold = -16, ratio = 3, knee = 8, makeup = 3, attack = 0.008, release = 0.16;
    /* The level where the saturation starts */
    double soft = 0.6;
    /* Of the limiter : -1 dBFS before the level below */
    double ceiling = 0.89;
    /* What the volume 1 gives : the output never goes over -7 dBFS */
    double level = 0.5;
};

// }}}

} // namespace

// {{{ Commands

SoundEngine::Patch::Patch()
{
    for (int i = 0; i < kPatch_Count; i++) {
        v[i] = PATCH_DEFAULTS[i];
    }
}

SoundEngine::Id::Id(const char *name) : hash(Hash(name))
{
    /* What an object of JS lists first : "0", "12", not "012" */
    if (name[0] < '0' || name[0] > '9' || (name[0] == '0' && name[1])) {
        return;
    }

    uint64_t n = 0;
    for (const char *c = name; *c; c++) {
        if (*c < '0' || *c > '9') {
            return;
        }
        n = n * 10 + (*c - '0');
        if (n >= UINT32_MAX) {
            return;
        }
    }
    index = static_cast<uint32_t>(n);
}

/* Object.assign() */
void SoundEngine::Params::assign(const Params &other)
{
    this->merge(other);
    material = other.material != kNone ? other.material : material;
    motor    = other.motor != kNone ? other.motor : motor;
    grains   = other.grains != kNone ? other.grains : grains;
    patch    = other.patch ? other.patch : patch;
    bus      = other.bus != kNone ? other.bus : bus;
    placed |= other.placed;
    off |= other.off;
    noDoppler |= other.noDoppler;
}

SoundEngine::Command::Command()
    : vel(NAN), dur(NAN), level(NAN), fade(NAN), gain(NAN), amount(NAN), time(NAN), tolerance(NAN)
{
}

SoundEngine::Command::Command(Command &&other) noexcept                    = default;
SoundEngine::Command &SoundEngine::Command::operator=(Command &&) noexcept = default;
SoundEngine::Command::~Command()                                           = default;

void SoundEngine::Timeline::prepare()
{
    std::stable_sort(cues.begin(), cues.end(), [](const Cue &a, const Cue &b) { return a.time < b.time; });

    size_t loopCount = 0, noteCount = 0;
    for (const Cue &cue : cues) {
        loopCount += cue.command.op == kOp_Loop;
        noteCount += cue.command.op == kOp_Note;
    }
    states.reserve(3 + kEffect_Count + kBus_Count);
    loops.reserve(loopCount);
    held.reserve(noteCount);
}

// }}}

// {{{ State

struct SoundEngine::State
{
    const double SR, ISR, NYQ, DT_CTL;
    const Tables &T;
    Rng rng;

    State(double sampleRate, const Options &options);

    /* What a mono source renders, what a stereo one does, the exciter of the modal voices */
    f32 M[CTL], SL[CTL], SR_[CTL], X[CTL];
    f32 BUSL[kBus_Count][CTL], BUSR[kBus_Count][CTL];
    /* What goes to the reverb, to the delay, to the chorus, and out */
    f32 RVL[CTL], RVR[CTL], DLL[CTL], DLR[CTL], CHL[CTL], CHR[CTL], OL[CTL], OR[CTL];

    std::vector<Patch> patches;
    std::vector<Voice> voices;
    std::vector<Modal> modals;
    std::vector<Loop> loopPool;
    std::vector<Loop *> loopList;

    /* A seed for a noise : two states that follow each other would give the same noise, one sample apart */
    uint32_t newSeed()
    {
        const uint32_t s = (rng.next() * 0x9E3779B1u) ^ 0x5bd1e995u;
        return s ? s : 1;
    }

    const Patch *findPatch(uint64_t id) const;
    void definePatch(const Patch &def);
    void define(const char *name, const Values<kPatch_Count> &values, std::initializer_list<Mod> mods = {});
    void definePatches();

    // {{{ Voices
    void start(Voice &s, const Patch &patch, double freq, double vel, double dur, const Ov *ov);
    double lfo(int w, double p, double held) const;
    int render(Voice &s, int n);
    void start(Modal &s, double freq, const Material &mat, double hard, double amp, double decayScale);
    int render(Modal &s, int n);
    Voice *allocVoice();
    Modal *allocModal();
    void applyMix(Source &s, const Params &p);
    Voice *fire(uint64_t patch, const Note &note, double vel, double dur, const Ov *ov, const Params *p);
    Voice *fire(uint64_t patch, double note, double vel, double dur, const Ov &ov, const Params &p)
    {
        return this->fire(patch, Note{ note, false }, vel, dur, &ov, &p);
    }
    Voice *fire(uint64_t patch, double note, double vel, double dur, const Ov *ov, const Params &p)
    {
        return this->fire(patch, Note{ note, false }, vel, dur, ov, &p);
    }
    void strike(double freq, const Material &mat, double hard, double amp, double decayScale, const Params &p);
    // }}}

    // {{{ Space
    struct
    {
        double x = 0, y = 0, z = 0, fx = 0, fy = 0, fz = -1, rx = 1, ry = 0, rz = 0;
        /* Meters per unit of the application */
        double unit = 1;
        /* The distance (m) under which a source isn't attenuated */
        double ref     = 2;
        double rolloff = 1;
        /* How fast the distance removes the high frequencies */
        double air     = 0.012;
        double doppler = 1;
    } LIS;
    std::vector<f32> delayLines;
    std::vector<f32 *> delayPool;
    double SP_GAIN = 1, SP_PAN = 0, SP_WET = 0;

    void setDoppler(Spatial &sp, bool on);
    void spatialize(Spatial &sp, int n);
    void setListener(const Values<kListener_Count> &p);
    void place(Source &s, const Params &p);
    void freeSource(Source &s);
    // }}}

    // {{{ Loops
    std::vector<f32> grains[kGrain_Count];

    void makeGrains(int kind);
    void init(Tex &t, int kind, uint32_t seed);
    void init(Motor &m, int kind, uint32_t seed);
    void init(Cloud &c, int kind, uint32_t seed);
    void update(Loop &s, Tex &t, double dt);
    int render(Loop &s, Tex &t, int n);
    int render(Motor &m, int n);
    int render(Cloud &c, int n);
    Loop *findLoop(const Id &id);
    Loop *makeLoop(int name, const Params &p);
    Loop *loop(const Id &id, int name, const Params &p);
    Loop *loopSet(const Id &id, const Params &p);
    void loopStop(const Id &id, double fade);
    void loopStop(Loop &s, double fade);
    // }}}

    // {{{ Effects
    ReverbFx reverb;
    DelayFx delay;
    ChorusFx chorus;
    MasterFx master;

    struct
    {
        int N, MSK;
        std::vector<f32> bl, br;
        int cw     = 0;
        double cph = 0, idle = 1e9;
    } cho;
    struct
    {
        int N, MSK;
        std::vector<f32> bl, br;
        int dw      = 0;
        double zlpl = 0, zlpr = 0, zhpl = 0, zhpr = 0, dcur = 0, idle = 1e9;
    } del;
    struct
    {
        int N, MSK, PN, PM;
        std::vector<f32> bufs[8], pl, pr, ap[4];
        f32 len[8], gain[8];
        double lp[8] = {};
        int rw = 0, rpw = 0, i0 = 0, i1 = 0, i2 = 0, i3 = 0;
        double rph = 0, zhl = 0, zhr = 0, idle = 1e9, confTime = -1, confSize = -1;
    } rev;
    struct
    {
        int LOOK, LM;
        std::vector<f32> dl, dr;
        int mw = 0, zhold = 0;
        double zx1l = 0, zy1l = 0, zx1r = 0, zy1r = 0, zenv = 0, zcg = 1, zheld = 1, zlg = 1, zgcur = 1;
        double reduction = 0, limiting = 0;
    } mas;

    void runChorus(int n);
    void resetChorus();
    void runDelay(int n);
    void resetDelay();
    void configureReverb();
    void runReverb(int n);
    void resetReverb();
    void runMaster(int n);
    void resetMaster();
    double *field(int effect, int key);
    // }}}

    // {{{ Mixer
    f32 busGain[kBus_Count], busCur[kBus_Count];
    double duck = 0.5, duckEnv = 0, duckCur = 1;
    struct
    {
        double peak = 0, sum = 0, count = 0;
        int voices = 0, loops = 0, panics = 0;
        double tSum = 0, tMax = 0, blocks = 0, frames = 0;
    } stat;
    static const int RING_N = 1024;
    f32 ring[RING_N];
    int ringW = 0;

    void mix(Source &s, int kind, int n);
    void renderChunk(int n);
    void panic();
    // }}}

    // {{{ Clock
    /* Samples since the engine started */
    double now = 0;
    struct Slot
    {
        double t;
        int event;
    };
    std::vector<Event> events;
    std::vector<int> freeEvents;
    std::vector<Slot> heap;
    std::unique_ptr<Timeline> cues;
    struct
    {
        size_t idx   = 0;
        double pos   = 0;
        bool playing = false;
    } tl;

    Event *at(double t);
    Event *after(double seconds)
    {
        return this->at(now + seconds * SR);
    }
    void afterHit(double seconds, int name, const Params &p);
    void afterFire(double seconds, uint64_t patch, const Note &note, double vel, const Ov &ov, const Params &p);
    void afterFire(double seconds, uint64_t patch, double note, double vel, const Ov &ov, const Params &p)
    {
        this->afterFire(seconds, patch, Note{ note, false }, vel, ov, p);
    }
    int popEvent();
    void runEvent(Event &e);
    void timelineSeek(double t);
    void process(float *outL, float *outR, int frames);
    // }}}

    // {{{ Hits, ambiences, scores
    std::vector<Group> groups;
    std::vector<Group *> groupList;
    std::vector<Ambience> ambiences;
    std::vector<Ambience *> ambs;
    uint32_t ambSeq = 1;
    struct
    {
        int name   = kNone;
        double bpm = 100, level = 0, levelTo = 0, next = 0;
        int step   = 0;
        Group *grp = nullptr;
        Rng rng{ 99 };
        uint32_t id = 0;
    } seq;

    void hit(int name, Params p, const Ov *ov = nullptr, const std::vector<Note> *notes = nullptr);

    Group *makeGroup(double fadeIn);
    void tickGroups(double dt);
    void releaseGroup(Group *grp);
    Voice *afire(Ambience &a, uint64_t patch, double note, double vel, double dur, const Ov *ov, const Params *p);
    Voice *afire(Ambience &a, uint64_t patch, double note, double vel, double dur, const Ov &ov, const Params &p)
    {
        return this->afire(a, patch, note, vel, dur, &ov, &p);
    }
    void ambLoop(Ambience &a, int name, Params p);
    void every(Ambience &a, double min, double max, int kind);
    void emit(Ambience &a, int kind);
    void ambTick(Ambience &a, double dt);
    void ambience(int name, double level, double fade);

    void sp(uint64_t patch, double note, double vel, double steps, const Ov *ov = nullptr, double pan = NAN);
    void sp(uint64_t patch, double note, double vel, double steps, const Ov &ov, double pan = NAN)
    {
        this->sp(patch, note, vel, steps, &ov, pan);
    }
    void step(int i, double lvl);
    void seqStep(uint32_t id);
    void score(int name, double level, double fade, double seed);
    // }}}

    f32 fftRe[RING_N], fftIm[RING_N], bands[16];
    void fft(f32 *re, f32 *im);
    void meter(Meter *m);

    void stopAll(double fade);
    void run(Command &c);
};

SoundEngine::State::State(double sampleRate, const Options &o)
    : SR(sampleRate > 0 ? sampleRate : 44100), ISR(1 / SR), NYQ(SR * 0.45), DT_CTL(CTL * ISR), T(Tables::Get()),
      rng(o.seed ? o.seed : 0x1234567)
{
    const int maxVoices  = o.voices > 0 ? o.voices : 40;
    const int maxModal   = o.modal > 0 ? o.modal : 16;
    const int maxSpatial = o.spatial > 0 ? o.spatial : 16;

    delayLines.resize(static_cast<size_t>(maxSpatial) * DL_N);
    for (int i = 0; i < maxSpatial; i++) {
        delayPool.push_back(delayLines.data() + static_cast<size_t>(i) * DL_N);
    }

    cho.N   = Pow2(SR * 0.06);
    cho.MSK = cho.N - 1;
    cho.bl.resize(cho.N);
    cho.br.resize(cho.N);

    del.N    = Pow2(SR * 2);
    del.MSK  = del.N - 1;
    del.dcur = 0.375 * SR;
    del.bl.resize(del.N);
    del.br.resize(del.N);

    rev.N   = Pow2(2600 * SR / 44100 * 1.6 + 64);
    rev.MSK = rev.N - 1;
    for (auto &buf : rev.bufs) {
        buf.resize(rev.N);
    }
    rev.PN = Pow2(SR * 0.12);
    rev.PM = rev.PN - 1;
    rev.pl.resize(rev.PN);
    rev.pr.resize(rev.PN);
    static const double AP[] = { 347, 113, 389, 127 };
    for (int i = 0; i < 4; i++) {
        rev.ap[i].resize(static_cast<size_t>(Round(AP[i] * SR / 44100)));
    }

    mas.LOOK     = Int(Max(8, Round(SR * 0.005)));
    const int LN = Pow2(mas.LOOK + 1);
    mas.LM       = LN - 1;
    mas.dl.resize(LN);
    mas.dr.resize(LN);

    voices.resize(maxVoices);
    for (Voice &v : voices) {
        v.ns = this->newSeed();
        std::copy(std::begin(PATCH_DEFAULTS), std::end(PATCH_DEFAULTS), v.v);
    }
    modals.resize(maxModal);
    for (Modal &v : modals) {
        v.ns = this->newSeed();
    }
    loopPool.resize(kMaxLoops);
    loopList.reserve(kMaxLoops);

    static const double GAINS[] = { 1, 0.8, 0.7, 0.35 };
    for (int i = 0; i < kBus_Count; i++) {
        busGain[i] = GAINS[i];
        busCur[i]  = busGain[i];
    }

    events.resize(kMaxEvents);
    freeEvents.reserve(kMaxEvents);
    heap.reserve(kMaxEvents);
    for (int i = kMaxEvents - 1; i >= 0; i--) {
        freeEvents.push_back(i);
    }

    groups.resize(MAX_GROUPS);
    groupList.reserve(MAX_GROUPS);
    ambiences.resize(MAX_AMBIENCES);
    ambs.reserve(MAX_AMBIENCES);

    patches.reserve(kMaxPatches);
    this->definePatches();

    for (int i = 0; i < kGrain_Count; i++) {
        this->makeGrains(i);
    }
}

// }}}

// {{{ Patches

const Patch *SoundEngine::State::findPatch(uint64_t id) const
{
    for (const Patch &patch : patches) {
        if (patch.id == id) {
            return &patch;
        }
    }
    return nullptr;
}

void SoundEngine::State::definePatch(const Patch &def)
{
    for (Patch &patch : patches) {
        if (patch.id == def.id) {
            patch = def;
            return;
        }
    }
    if (patches.size() < static_cast<size_t>(kMaxPatches)) {
        patches.push_back(def);
    }
}

void SoundEngine::State::define(const char *name, const Values<kPatch_Count> &values,
                                std::initializer_list<Mod> mods)
{
    Patch patch;
    patch.id = Hash(name);
    for (int i = 0; i < kPatch_Count; i++) {
        patch.v[i] = values.get(i, patch.v[i]);
    }
    for (const Mod &mod : mods) {
        patch.mods[patch.modCount++] = mod;
    }
    this->definePatch(patch);
}

void SoundEngine::State::definePatches()
{
    define("thump", { { P(wave), kW_Sin }, { P(pEnv), 24 }, { P(pDec), 0.03 }, { P(a), 0.001 },
           { P(d), 0.22 }, { P(s), 0 }, { P(cut), 900 }, { P(gain), 0.9 } });
    define("boom", { { P(wave), kW_Sin }, { P(sub), 0.6 }, { P(noise), 0.5 }, { P(color), kN_Brown },
           { P(pEnv), 30 }, { P(pDec), 0.09 }, { P(a), 0.002 }, { P(d), 1.6 }, { P(s), 0 }, { P(cut), 420 },
           { P(envAmt), 2.5 }, { P(fd), 0.5 }, { P(drive), 0.5 }, { P(gain), 0.9 }, { P(rev), 0.35 } });
    define("burst", { { P(level), 0 }, { P(noise), 1 }, { P(a), 0.001 }, { P(d), 0.08 }, { P(s), 0 },
           { P(ft), kF_BP }, { P(cut), 2500 }, { P(res), 0.9 }, { P(gain), 0.6 } });
    define("click", { { P(level), 0 }, { P(noise), 1 }, { P(a), 0.0005 }, { P(d), 0.006 }, { P(s), 0 },
           { P(ft), kF_HP }, { P(cut), 2500 }, { P(gain), 0.28 } });
    define("whoosh", { { P(level), 0 }, { P(noise), 1 }, { P(color), kN_Pink }, { P(a), 0.35 },
           { P(d), 0.5 }, { P(s), 0 }, { P(ft), kF_BP }, { P(cut), 500 }, { P(res), 2.2 }, { P(envAmt), 3 },
           { P(fa), 0.4 }, { P(fd), 0.5 }, { P(gain), 2.2 }, { P(rev), 0.25 }, { P(l2w), kW_Saw },
           { P(l2r), 1 } }, { { kMod_Lfo2, kDst_Pan, 0.9f } });
    define("riser", { { P(wave), kW_Saw }, { P(uni), 5 }, { P(spread), 30 }, { P(noise), 0.5 },
           { P(color), kN_Pink }, { P(a), 1 }, { P(d), 0.05 }, { P(s), 1 }, { P(r), 0.08 },
           { P(ft), kF_LP }, { P(cut), 300 }, { P(envAmt), 5 }, { P(fa), 1 }, { P(fd), 0.1 }, { P(fs), 1 },
           { P(res), 2 }, { P(gain), 0.4 }, { P(rev), 0.4 }, { P(l1r), 9 }, { P(l1w), kW_Sq } },
           { { kMod_Env2, kDst_Pitch, 12.f }, { kMod_Lfo1, kDst_Amp, 0.25f } });
    define("fall", { { P(wave), kW_Saw }, { P(uni), 3 }, { P(spread), 20 }, { P(a), 0.005 }, { P(d), 0.9 },
           { P(s), 0 }, { P(cut), 6000 }, { P(envAmt), -4 }, { P(fa), 0.001 }, { P(fd), 0.9 }, { P(fs), 1 },
           { P(gain), 0.4 }, { P(rev), 0.4 } }, { { kMod_Env1, kDst_Pitch, 24.f } });
    define("blip", { { P(wave), kW_Sin }, { P(a), 0.002 }, { P(d), 0.07 }, { P(s), 0 },
           { P(gain), 0.35 } });
    define("tick", { { P(wave), kW_Tri }, { P(a), 0.0005 }, { P(d), 0.018 }, { P(s), 0 }, { P(pEnv), 12 },
           { P(pDec), 0.004 }, { P(gain), 0.4 } });
    define("beep", { { P(wave), kW_Sq }, { P(pw), 0.5 }, { P(a), 0.004 }, { P(d), 0.05 }, { P(s), 0.8 },
           { P(r), 0.03 }, { P(ft), kF_LP }, { P(cut), 3500 }, { P(gain), 0.25 } });
    define("tone", { { P(wave), kW_Sin }, { P(a), 0.01 }, { P(d), 0.1 }, { P(s), 1 }, { P(r), 0.08 },
           { P(gain), 0.3 } });
    define("chirp", { { P(kind), kK_FM }, { P(ratio1), 2 }, { P(index1), 3 }, { P(idxEnv), 1 },
           { P(fd), 0.05 }, { P(a), 0.002 }, { P(d), 0.09 }, { P(s), 0 }, { P(pEnv), -12 },
           { P(pDec), 0.05 }, { P(gain), 0.3 } });
    define("zap", { { P(wave), kW_Saw }, { P(pEnv), 36 }, { P(pDec), 0.06 }, { P(a), 0.001 },
           { P(d), 0.18 }, { P(s), 0 }, { P(cut), 5000 }, { P(res), 3 }, { P(envAmt), -3 }, { P(fd), 0.15 },
           { P(fs), 1 }, { P(gain), 0.35 } });
    define("bubble", { { P(wave), kW_Sin }, { P(pEnv), -10 }, { P(pDec), 0.05 }, { P(a), 0.004 },
           { P(d), 0.06 }, { P(s), 0 }, { P(gain), 0.35 } });
    define("horn", { { P(wave), kW_Sq }, { P(pw), 0.38 }, { P(wave2), kW_Saw }, { P(mix2), 0.4 },
           { P(det2), 6 }, { P(a), 0.02 }, { P(d), 0.1 }, { P(s), 0.9 }, { P(r), 0.12 }, { P(cut), 1700 },
           { P(res), 1.5 }, { P(gain), 0.3 }, { P(rev), 0.4 } });
    define("wail", { { P(wave), kW_Saw }, { P(a), 0.4 }, { P(d), 0.2 }, { P(s), 1 }, { P(r), 1.5 },
           { P(ft), kF_BP }, { P(cut), 1100 }, { P(res), 1.2 }, { P(gain), 0.25 }, { P(rev), 0.6 },
           { P(l1r), 0.22 }, { P(l1w), kW_Tri } }, { { kMod_Lfo1, kDst_Pitch, 3.5f } });
    define("pass", { { P(level), 0 }, { P(noise), 1 }, { P(color), kN_Pink }, { P(a), 0.45 }, { P(d), 0.6 },
           { P(s), 0 }, { P(ft), kF_BP }, { P(cut), 420 }, { P(res), 0.8 }, { P(envAmt), 1.2 },
           { P(fa), 0.45 }, { P(fd), 0.6 }, { P(gain), 0.5 }, { P(rev), 0.2 }, { P(l2w), kW_Saw },
           { P(l2r), 0.8 } }, { { kMod_Lfo2, kDst_Pan, 1.f } });
    define("static", { { P(level), 0 }, { P(noise), 1 }, { P(a), 0.002 }, { P(d), 0.05 }, { P(s), 0.7 },
           { P(r), 0.03 }, { P(ft), kF_BP }, { P(cut), 3200 }, { P(res), 1.5 }, { P(gain), 0.25 },
           { P(l1w), kW_Sh }, { P(l1r), 60 } }, { { kMod_Lfo1, kDst_Amp, 0.8f } });
    define("pad", { { P(kind), kK_WT }, { P(table), kT_Analog }, { P(pos), 0.45 }, { P(uni), 5 },
           { P(spread), 22 }, { P(a), 0.9 }, { P(d), 1.5 }, { P(s), 0.8 }, { P(r), 1.8 }, { P(cut), 900 },
           { P(envAmt), 1.2 }, { P(fa), 1.2 }, { P(fd), 2 }, { P(fs), 0.5 }, { P(res), 0.8 },
           { P(gain), 0.22 }, { P(rev), 0.45 }, { P(cho), 0.4 }, { P(l1r), 0.13 }, { P(l2r), 0.08 } },
           { { kMod_Lfo1, kDst_Pos, 0.12f }, { kMod_Lfo2, kDst_Cut, 0.3f } });
    define("choir", { { P(kind), kK_WT }, { P(table), kT_Vox }, { P(pos), 0.1 }, { P(uni), 5 },
           { P(spread), 16 }, { P(a), 0.7 }, { P(d), 1 }, { P(s), 0.85 }, { P(r), 1.6 }, { P(cut), 3200 },
           { P(gain), 0.2 }, { P(rev), 0.6 }, { P(cho), 0.3 }, { P(l1r), 0.09 }, { P(l2r), 4.6 },
           { P(l2d), 0.6 } }, { { kMod_Lfo1, kDst_Pos, 0.3f }, { kMod_Lfo2, kDst_Pitch, 0.08f } });
    define("strings", { { P(wave), kW_Saw }, { P(uni), 7 }, { P(spread), 26 }, { P(a), 0.5 }, { P(d), 1 },
           { P(s), 0.85 }, { P(r), 1.2 }, { P(cut), 2400 }, { P(envAmt), 0.6 }, { P(fa), 0.8 },
           { P(fd), 1.5 }, { P(fs), 0.6 }, { P(gain), 0.2 }, { P(rev), 0.5 }, { P(cho), 0.25 } });
    define("bass", { { P(wave), kW_Saw }, { P(wave2), kW_Sq }, { P(mix2), 0.35 }, { P(sub), 0.6 },
           { P(a), 0.004 }, { P(d), 0.22 }, { P(s), 0.55 }, { P(r), 0.08 }, { P(cut), 260 },
           { P(envAmt), 2.6 }, { P(fa), 0.002 }, { P(fd), 0.16 }, { P(fs), 0.15 }, { P(res), 1.6 },
           { P(drive), 0.25 }, { P(gain), 0.5 } });
    define("sub", { { P(wave), kW_Sin }, { P(a), 0.03 }, { P(d), 0.3 }, { P(s), 1 }, { P(r), 0.4 },
           { P(gain), 0.5 } });
    define("pluck", { { P(wave), kW_Saw }, { P(wave2), kW_Sq }, { P(mix2), 0.3 }, { P(det2), 7 },
           { P(a), 0.002 }, { P(d), 0.28 }, { P(s), 0 }, { P(r), 0.2 }, { P(cut), 600 }, { P(envAmt), 3.2 },
           { P(fa), 0.001 }, { P(fd), 0.14 }, { P(fs), 0 }, { P(res), 1.4 }, { P(key), 0.4 },
           { P(gain), 0.3 }, { P(del), 0.3 }, { P(rev), 0.2 } });
    define("arp", { { P(kind), kK_WT }, { P(table), kT_Digital }, { P(pos), 0.3 }, { P(a), 0.002 },
           { P(d), 0.16 }, { P(s), 0.1 }, { P(r), 0.15 }, { P(cut), 1800 }, { P(envAmt), 2.4 },
           { P(fd), 0.12 }, { P(res), 1.2 }, { P(gain), 0.26 }, { P(del), 0.35 }, { P(rev), 0.2 } },
           { { kMod_Rnd, kDst_Pos, 0.3f }, { kMod_Rnd, kDst_Pan, 0.5f } });
    define("bell", { { P(kind), kK_FM }, { P(ratio1), 3.5 }, { P(index1), 3.2 }, { P(idxEnv), 0.85 },
           { P(ratio2), 7.1 }, { P(index2), 0.6 }, { P(fa), 0.001 }, { P(fd), 1.1 }, { P(fs), 0 },
           { P(a), 0.001 }, { P(d), 2.4 }, { P(s), 0 }, { P(r), 1.2 }, { P(gain), 0.26 }, { P(rev), 0.5 },
           { P(del), 0.25 } });
    define("epiano", { { P(kind), kK_FM }, { P(ratio1), 1 }, { P(index1), 1.6 }, { P(idxEnv), 0.8 },
           { P(ratio2), 14 }, { P(index2), 0.25 }, { P(fa), 0.001 }, { P(fd), 0.5 }, { P(fs), 0.1 },
           { P(a), 0.002 }, { P(d), 1.6 }, { P(s), 0.2 }, { P(r), 0.4 }, { P(gain), 0.3 }, { P(rev), 0.3 },
           { P(cho), 0.35 } }, { { kMod_Vel, kDst_Index, 1.2f } });
    define("glass", { { P(kind), kK_WT }, { P(table), kT_Glass }, { P(pos), 0.3 }, { P(a), 0.003 },
           { P(d), 1.4 }, { P(s), 0 }, { P(r), 0.8 }, { P(cut), 9000 }, { P(gain), 0.22 }, { P(rev), 0.6 },
           { P(del), 0.3 } }, { { kMod_Rnd, kDst_Pos, 0.4f } });
    define("lead", { { P(wave), kW_Sq }, { P(pw), 0.35 }, { P(wave2), kW_Saw }, { P(mix2), 0.4 },
           { P(det2), 9 }, { P(a), 0.01 }, { P(d), 0.2 }, { P(s), 0.7 }, { P(r), 0.25 }, { P(cut), 2200 },
           { P(envAmt), 1.5 }, { P(fd), 0.3 }, { P(fs), 0.4 }, { P(res), 1.8 }, { P(gain), 0.24 },
           { P(del), 0.35 }, { P(rev), 0.25 }, { P(l1r), 5.4 }, { P(l1d), 0.25 }, { P(l2r), 0.4 } },
           { { kMod_Lfo1, kDst_Pitch, 0.18f }, { kMod_Lfo2, kDst_Pw, 0.2f } });
    define("stab", { { P(wave), kW_Saw }, { P(uni), 5 }, { P(spread), 18 }, { P(a), 0.003 }, { P(d), 0.25 },
           { P(s), 0 }, { P(r), 0.15 }, { P(cut), 1400 }, { P(envAmt), 2.5 }, { P(fd), 0.2 },
           { P(res), 1.2 }, { P(gain), 0.26 }, { P(rev), 0.3 }, { P(del), 0.2 } });
    define("kick", { { P(wave), kW_Sin }, { P(pEnv), 30 }, { P(pDec), 0.035 }, { P(a), 0.0008 },
           { P(d), 0.3 }, { P(s), 0 }, { P(drive), 0.4 }, { P(cut), 3000 }, { P(gain), 0.85 } });
    define("snare", { { P(wave), kW_Tri }, { P(noise), 0.9 }, { P(pEnv), 12 }, { P(pDec), 0.02 },
           { P(a), 0.0008 }, { P(d), 0.16 }, { P(s), 0 }, { P(ft), kF_BP }, { P(cut), 1900 },
           { P(res), 0.7 }, { P(gain), 0.5 }, { P(rev), 0.15 } });
    define("hat", { { P(level), 0 }, { P(noise), 1 }, { P(a), 0.0008 }, { P(d), 0.04 }, { P(s), 0 },
           { P(ft), kF_HP }, { P(cut), 7500 }, { P(gain), 0.22 } });
    define("clap", { { P(level), 0 }, { P(noise), 1 }, { P(a), 0.001 }, { P(d), 0.14 }, { P(s), 0 },
           { P(ft), kF_BP }, { P(cut), 1300 }, { P(res), 1.3 }, { P(gain), 0.45 }, { P(rev), 0.25 },
           { P(l1w), kW_Saw }, { P(l1r), 85 } }, { { kMod_Lfo1, kDst_Amp, 0.9f } });
    define("tom", { { P(wave), kW_Sin }, { P(pEnv), 14 }, { P(pDec), 0.06 }, { P(a), 0.001 }, { P(d), 0.3 },
           { P(s), 0 }, { P(gain), 0.6 }, { P(rev), 0.2 } });
}

// }}}

// {{{ Voice : subtractive, FM or wavetable

void SoundEngine::State::start(Voice &s, const Patch &patch, double freq, double vel, double dur, const Ov *ov)
{
    s.mixReset();
    std::copy(std::begin(patch.v), std::end(patch.v), s.v);
    s.modCount = patch.modCount;
    std::copy(patch.mods, patch.mods + patch.modCount, s.mods);
    if (ov) {
        for (int key = 0; key < kPatch_Count; key++) {
            s.v[key] = ov->get(key, s.v[key]);
        }
    }

    const int bus = Int(s.v[P(bus)]);
    s.bus         = bus >= 0 && bus < kBus_Count ? bus : 0;
    s.gain        = s.v[P(gain)];
    s.pan         = s.v[P(pan)];
    s.rev         = s.v[P(rev)];
    s.del         = s.v[P(del)];
    s.cho         = s.v[P(cho)];
    s.kind        = Int(s.v[P(kind)]);
    s.wave        = Int(s.v[P(wave)]);
    s.wave2       = Int(s.v[P(wave2)]);
    s.ft          = Int(s.v[P(ft)]);
    s.color       = Int(s.v[P(color)]);
    s.l1w         = Int(s.v[P(l1w)]);
    s.l2w         = Int(s.v[P(l2w)]);

    s.freq = freq;
    s.midi = 69 + 12 * log2(freq / 440);
    s.vel  = vel;
    s.age  = 0;
    // without a duration, a patch that sustains is held for its attack and decay : nobody can release it
    s.gate = dur > 0 ? dur : (s.v[P(dur)] > 0 ? s.v[P(dur)] : (s.v[P(s)] > 0 ? s.v[P(a)] + s.v[P(d)] : -1));
    s.pe  = 1;
    s.l1p = s.l2p = 0;
    s.l1v         = rng.bi();
    s.l2v         = rng.bi();
    s.srcv[5]     = rng.bi();
    s.ic1 = s.ic2 = s.amp = s.fbz = 0;
    s.fOct                        = -1e9;
    s.panMod                      = 0;
    s.uni                         = Int(Clamp(Int(s.v[P(uni)]), 1, 7));
    for (int u = 0; u < s.uni; u++) {
        // unison : phases spread at random, detune spread evenly around the note
        s.ph[u]        = s.uni > 1 ? rng() : 0;
        const double d = s.uni > 1 ? (static_cast<double>(u) / (s.uni - 1) * 2 - 1) : 0;
        s.det[u]       = pow(2, d * s.v[P(spread)] / 1200);
    }
    s.phB = s.v[P(mix2)] > 0 ? rng() : 0;
    s.phS = s.ph1 = s.ph2 = 0;
    s.e1.v = s.e2.v = 0;
    s.e1.on(s.v[P(a)], s.v[P(d)], s.v[P(s)], s.v[P(r)], DT_CTL);
    s.e2.on(s.v[P(fa)], s.v[P(fd)], s.v[P(fs)], s.v[P(fr)], DT_CTL);
    s.alive = true;
}

double SoundEngine::State::lfo(int w, double p, double held) const
{
    switch (w) {
        case kW_Sin: return T.sin(p);
        case kW_Tri: return 4 * fabs(p - 0.5) - 1;
        case kW_Saw: return 1 - 2 * p;
        case kW_Sq: return p < 0.5 ? 1 : -1;
    }
    return held;
}

int SoundEngine::State::render(Voice &s, int n)
{
    const double dt = n * ISR;
    const double *v = s.v;

    s.age += dt;
    if (s.gate > 0) {
        s.gate -= dt;
        if (s.gate <= 0) {
            s.release();
        }
    }
    const double e1 = s.e1.tick(dt, DT_CTL), e2 = s.e2.tick(dt, DT_CTL);
    if (s.e1.st == 0) {
        s.alive = false;
        if (s.amp < 1e-5) {
            return 0;
        }
    }

    // modulation sources, and what the matrix makes of them
    double mPitch = 0, mCut = 0, mAmp = 1, mPan = 0, mPw = 0, mIdx = 0, mPos = 0;
    if (s.modCount) {
        f32 *sv = s.srcv;
        s.l1p += v[P(l1r)] * dt;
        if (s.l1p >= 1) {
            s.l1p -= floor(s.l1p);
            s.l1v = rng.bi();
        }
        s.l2p += v[P(l2r)] * dt;
        if (s.l2p >= 1) {
            s.l2p -= floor(s.l2p);
            s.l2v = rng.bi();
        }
        sv[0] = this->lfo(s.l1w, s.l1p, s.l1v) * (v[P(l1d)] > 0 ? Min(1, s.age / v[P(l1d)]) : 1);
        sv[1] = this->lfo(s.l2w, s.l2p, s.l2v) * (v[P(l2d)] > 0 ? Min(1, s.age / v[P(l2d)]) : 1);
        sv[2] = e2;
        sv[3] = s.vel;
        sv[4] = (s.midi - 60) / 60;
        sv[6] = e1;
    }
    for (int k = 0; k < s.modCount; k++) {
        const double m = s.srcv[s.mods[k].source] * static_cast<double>(s.mods[k].amount);
        switch (s.mods[k].destination) {
            case kDst_Pitch: mPitch += m; break;
            case kDst_Cut: mCut += m; break;
            case kDst_Amp: mAmp *= Max(0, 1 + m); break;
            case kDst_Pan: mPan += m; break;
            case kDst_Pw: mPw += m; break;
            case kDst_Index: mIdx += m; break;
            case kDst_Pos: mPos += m; break;
        }
    }
    s.panMod = mPan;

    if (v[P(pEnv)] != 0 && s.pe > 0) {
        s.pe *= exp(-dt * 5 / v[P(pDec)]);
        if (s.pe < 1e-5) {
            s.pe = 0;
        }
        mPitch += v[P(pEnv)] * s.pe;
    }
    const double freq = mPitch != 0 ? s.freq * pow(2, mPitch / 12) : s.freq;
    const double inc  = Min(freq * ISR, 0.45);

    // filter
    const int ft = s.ft;
    double a1 = 0, a2 = 0, a3 = 0, kq = 0;
    if (ft != kF_None) {
        const double oct = v[P(envAmt)] * e2 + mCut + v[P(key)] * (s.midi - 60) / 12, cut = v[P(cut)];
        if (oct != s.fOct || cut != s.fCut) {
            s.fOct         = oct;
            s.fCut         = cut;
            const double g = tan(PI * Clamp(oct != 0 ? cut * pow(2, oct) : cut, 20, NYQ) * ISR);
            kq             = 1 / Max(0.3, v[P(res)]);
            s.fa1          = 1 / (1 + g * (g + kq));
            s.fa2          = g * s.fa1;
            s.fa3          = g * s.fa2;
            s.fkq          = kq;
        }
        a1 = s.fa1;
        a2 = s.fa2;
        a3 = s.fa3;
        kq = s.fkq;
    }
    double ic1 = s.ic1, ic2 = s.ic2;

    /* The gain of the patch is applied by mix() */
    const double amp1    = e1 * s.vel * mAmp;
    double amp           = s.amp;
    const double ampStep = (amp1 - amp) / n;

    const double level = v[P(level)], nz = v[P(noise)], drive = v[P(drive)];
    const double dg = 1 + drive * 5, dn = drive > 0 ? 1 / Sat(dg * 0.7) * 0.7 : 1;
    const int color = s.color, kind = s.kind;
    uint32_t ns = s.ns;
    double b0 = s.b0, b1 = s.b1, b2 = s.b2, br = s.br;

    // what differs between the kinds, before the loop
    const int uni   = s.uni;
    f32 *ph         = s.ph;
    const f32 *det  = s.det;
    const double un = 1 / sqrt(uni);
    const int wave = s.wave, wave2 = s.wave2;
    const double pw = Clamp(v[P(pw)] + mPw, 0.05, 0.95), mix2 = v[P(mix2)], sub = v[P(sub)];
    const double incB = mix2 > 0 ? Min(inc * pow(2, (v[P(semi2)] + v[P(det2)] / 100) / 12), 0.45) : 0;
    double phB = s.phB, phS = s.phS, ph1 = s.ph1, ph2 = s.ph2, fbz = s.fbz;
    const double i1   = (v[P(index1)] * (1 - v[P(idxEnv)] + v[P(idxEnv)] * e2) + mIdx) / TAU;
    const double i2   = v[P(index2)] / TAU;
    const double inc1 = inc * v[P(ratio1)], inc2 = inc * v[P(ratio2)], incC = inc * v[P(cratio)];
    const double fb = v[P(fb)] / TAU;
    const f32 *tA = nullptr, *tB = nullptr;
    double posF = 0;
    if (kind != kK_VA && kind != kK_FM) {
        const int table                      = Int(v[P(table)]);
        const std::vector<WaveFrame> &frames = T.waves[table >= 0 && table < kT_Count ? table : 0].frames;
        const int last                       = static_cast<int>(frames.size()) - 1;
        const double pos                     = Clamp(v[P(pos)] + mPos, 0, 1) * last;
        const int f0                         = std::min(Int(pos), last);
        const int lvl = Int(Clamp(ceil(log2(inc * 512 * det[uni - 1])), 0, WT_LEVELS - 1));
        tA            = frames[f0].mips[lvl];
        tB            = frames[std::min(f0 + 1, last)].mips[lvl];
        posF          = pos - f0;
    }

    for (int i = 0; i < n; i++) {
        double o = 0;
        if (kind == kK_VA) {
            if (level > 0) {
                if (uni == 1) {
                    double p = ph[0] + inc;
                    if (p >= 1) {
                        p -= 1;
                    }
                    ph[0] = p;
                    o     = Osc(T, wave, p, inc, pw);
                } else {
                    for (int u = 0; u < uni; u++) {
                        const double di = inc * det[u];
                        double p        = ph[u] + di;
                        if (p >= 1) {
                            p -= 1;
                        }
                        ph[u] = p;
                        o += Osc(T, wave, p, di, pw);
                    }
                    o *= un;
                }
                if (mix2 > 0) {
                    phB += incB;
                    if (phB >= 1) {
                        phB -= 1;
                    }
                    o += (Osc(T, wave2, phB, incB, 0.5) - o) * mix2;
                }
            }
        } else if (kind == kK_FM) {
            ph2 += inc2;
            if (ph2 >= 1) {
                ph2 -= 1;
            }
            ph1 += inc1;
            if (ph1 >= 1) {
                ph1 -= 1;
            }
            const double o1 = T.sin(ph1 + T.sin(ph2) * i2 + fbz * fb);
            fbz             = (fbz + o1) * 0.5;
            double p        = ph[0] + incC;
            if (p >= 1) {
                p -= 1;
            }
            ph[0] = p;
            o     = T.sin(p + o1 * i1);
        } else {
            for (int u = 0; u < uni; u++) {
                double p = ph[u] + inc * det[u];
                if (p >= 1) {
                    p -= 1;
                }
                ph[u]           = p;
                const double x  = p * WT_N;
                const int j     = Int(x) & (WT_N - 1);
                const double fr = x - j;
                const double a  = tA[j] + (tA[j + 1] - tA[j]) * fr;
                o += a + (tB[j] + (tB[j + 1] - tB[j]) * fr - a) * posF;
            }
            o *= un;
        }
        if (sub > 0 && kind != kK_FM) {
            phS += inc * 0.5;
            if (phS >= 1) {
                phS -= 1;
            }
            o += T.at(phS) * sub;
        }
        o *= level;

        if (nz > 0) {
            ns       = NextNoise(ns);
            double w = NoiseOf(ns);
            if (color == kN_Pink) {
                b0 = 0.99765 * b0 + w * 0.0990460;
                b1 = 0.96300 * b1 + w * 0.2965164;
                b2 = 0.57000 * b2 + w * 1.0526913;
                w  = (b0 + b1 + b2 + w * 0.1848) * 0.22;
            } else if (color == kN_Brown) {
                br = (br + 0.02 * w) * 0.990099;
                w  = br * 3.5;
            }
            o += w * nz;
        }

        if (drive > 0) {
            o = Sat(o * dg) * dn;
        }

        if (ft != kF_None) {
            const double v3 = o - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
            ic1 = 2 * v1 - ic1;
            ic2 = 2 * v2 - ic2;
            if (ft == kF_LP) {
                o = v2;
            } else if (ft == kF_BP) {
                o = v1 * kq;
            } else if (ft == kF_HP) {
                o = o - kq * v1 - v2;
            } else {
                o = o - kq * v1;
            }
        }

        amp += ampStep;
        M[i] = o * amp;
    }

    s.amp = amp1;
    s.ic1 = Flush(ic1);
    s.ic2 = Flush(ic2);
    s.phB = phB;
    s.phS = phS;
    s.ph1 = ph1;
    s.ph2 = ph2;
    s.fbz = fbz;
    s.ns  = ns;
    s.b0  = b0;
    s.b1  = b1;
    s.b2  = b2;
    s.br  = br;
    return 1;
}

// }}}

// {{{ Modal voice : a noise burst hits a bank of resonators (impacts, bells, glass, metal)

/*
    freq : the lowest mode. The material has the ratios, the decays (seconds to -60 dB) and the gains of the
    others. hard (0 to 1) : how short and bright the hit is.
*/
void SoundEngine::State::start(Modal &s, double freq, const Material &mat, double hard, double amp,
                               double decayScale)
{
    s.mixReset();
    int n          = 0;
    double longest = 0;
    for (int m = 0; m < mat.count && n < MODES; m++) {
        const double f = freq * mat.r[m];
        if (f > NYQ) {
            continue;
        }
        const double t60 = Max(0.01, mat.d[m] * decayScale), r = exp(-6.908 / (t60 * SR)), w = TAU * f * ISR;
        s.c1[n] = 2 * r * cos(w);
        s.c2[n] = -r * r;
        s.g[n]  = mat.g[m] * sin(w);
        s.y1[n] = 0;
        s.y2[n] = 0;
        if (t60 > longest) {
            longest = t60;
        }
        n++;
    }
    s.n = n;
    // the burst : 0.3 ms (hard) to 6 ms (soft), low passed when soft
    const double len = 0.006 - 0.0057 * Clamp(hard, 0, 1);
    s.ex             = amp * 2.45 / sqrt(len * SR);
    s.exK            = exp(-1 / (len * SR));
    s.lp             = Clamp(0.03 + hard * hard * 0.97, 0.03, 1);
    s.lpz            = 0;
    s.life           = longest * 1.1 + 0.02;
    s.alive          = true;
}

int SoundEngine::State::render(Modal &s, int n)
{
    s.life -= n * ISR;
    if (s.life <= 0) {
        s.alive = false;
        return 0;
    }
    // fade the last 20 ms, the resonators never reach zero
    const double tail = s.life < 0.02 ? s.life / 0.02 : 1;
    double ex = s.ex, lpz = s.lpz;
    uint32_t ns      = s.ns;
    const double exK = s.exK, lp = s.lp;
    if (ex > 1e-6) {
        for (int i = 0; i < n; i++) {
            ns = NextNoise(ns);
            lpz += (NoiseOf(ns) * ex - lpz) * lp;
            X[i] = lpz;
            ex *= exK;
        }
    } else {
        ex = 0;
        for (int i = 0; i < n; i++) {
            X[i] = 0;
        }
    }
    s.ex  = ex;
    s.ns  = ns;
    s.lpz = lpz;
    for (int i = 0; i < n; i++) {
        M[i] = 0;
    }
    for (int m = 0; m < s.n; m++) {
        const double c1 = s.c1[m], c2 = s.c2[m], g = s.g[m] * tail;
        double y1 = s.y1[m], y2 = s.y2[m];
        for (int i = 0; i < n; i++) {
            const double y = c1 * y1 + c2 * y2 + X[i];
            y2             = y1;
            y1             = y;
            M[i] += y * g;
        }
        s.y1[m] = y1;
        s.y2[m] = y2;
    }
    return 1;
}

// }}}

// {{{ Listener and spatial sources

/* Doppler needs a delay line : there are few of them, the sources after that have none */
void SoundEngine::State::setDoppler(Spatial &sp, bool on)
{
    if (on && !sp.buf && !delayPool.empty()) {
        sp.buf = delayPool.back();
        delayPool.pop_back();
        std::fill(sp.buf, sp.buf + DL_N, f32());
        sp.w = 0;
    } else if (!on && sp.buf) {
        delayPool.push_back(sp.buf);
        sp.buf = nullptr;
    }
}

/*
    M, in place : the delay of the distance (which is what makes the Doppler effect when it changes), the loss
    of high frequencies with the distance and behind the listener. Gives the gain and the pan.
*/
void SoundEngine::State::spatialize(Spatial &sp, int n)
{
    const double dx = (sp.x - LIS.x) * LIS.unit, dy = (sp.y - LIS.y) * LIS.unit, dz = (sp.z - LIS.z) * LIS.unit;
    const double d = sqrt(dx * dx + dy * dy + dz * dz), inv = d > 1e-6 ? 1 / d : 0;
    const double ref   = LIS.ref + sp.size;
    const double front = (dx * LIS.fx + dy * LIS.fy + dz * LIS.fz) * inv;
    SP_PAN      = Clamp((dx * LIS.rx + dy * LIS.ry + dz * LIS.rz) * inv * Min(1, d / ref), -1, 1);
    double gain = ref / (ref + LIS.rolloff * (Max(d, ref) - ref));
    if (sp.max > 0) {
        gain *= Clamp((sp.max - d) / (sp.max * 0.2), 0, 1);
    }
    SP_GAIN = gain;
    SP_WET  = (1 - gain) * 0.35;

    const double cutoff = 21000 / (1 + d * LIS.air) * (0.4 + 0.6 * Clamp(1 + front * 1.5, 0, 1));
    const double k      = cutoff >= NYQ ? 1 : 1 - exp(-TAU * cutoff * ISR);
    double lpz          = sp.lpz;

    if (!sp.init || fabs(d - sp.d1) > 40) {
        sp.d1 = sp.d2 = d;
        sp.init       = true;
    }
    f32 *buf = sp.buf;
    if (buf) {
        const double ka = 1 - exp(-ISR / 0.03), perM = SR / SOUND_SPEED * LIS.doppler;
        double d1 = sp.d1, d2 = sp.d2;
        int w = sp.w;
        for (int i = 0; i < n; i++) {
            buf[w] = M[i];
            d1 += (d - d1) * ka;
            d2 += (d1 - d2) * ka;
            double back = d2 * perM;
            if (back > DL_N - 4) {
                back = DL_N - 4;
            }
            const double rp = w - back + DL_N;
            const int ri    = Int(rp);
            const double fr = rp - ri;
            const double a = buf[ri & DL_M], s = a + (buf[(ri + 1) & DL_M] - a) * fr;
            lpz += (s - lpz) * k;
            M[i] = lpz;
            w    = (w + 1) & DL_M;
        }
        sp.d1 = d1;
        sp.d2 = d2;
        sp.w  = w;
    } else if (k < 1) {
        for (int i = 0; i < n; i++) {
            lpz += (M[i] - lpz) * k;
            M[i] = lpz;
        }
        sp.d1 = sp.d2 = d;
    }
    sp.lpz = Flush(lpz);
}

void SoundEngine::State::setListener(const Values<kListener_Count> &p)
{
#define L(name) kListener_##name
    LIS.x       = p.get(L(x), LIS.x);
    LIS.y       = p.get(L(y), LIS.y);
    LIS.z       = p.get(L(z), LIS.z);
    LIS.fx      = p.get(L(fx), LIS.fx);
    LIS.fy      = p.get(L(fy), LIS.fy);
    LIS.fz      = p.get(L(fz), LIS.fz);
    LIS.rx      = p.get(L(rx), LIS.rx);
    LIS.ry      = p.get(L(ry), LIS.ry);
    LIS.rz      = p.get(L(rz), LIS.rz);
    LIS.unit    = p.get(L(unit), LIS.unit);
    LIS.ref     = p.get(L(ref), LIS.ref);
    LIS.rolloff = p.get(L(rolloff), LIS.rolloff);
    LIS.air     = p.get(L(air), LIS.air);
    LIS.doppler = p.get(L(doppler), LIS.doppler);

    // right = forward x up
    const double ux = p.get(L(ux), 0), uy = p.get(L(uy), !p.has(L(ux)) && !p.has(L(uz)) ? 1 : 0),
                 uz = p.get(L(uz), 0);
    double fl = sqrt(LIS.fx * LIS.fx + LIS.fy * LIS.fy + LIS.fz * LIS.fz);
    if (!(fl > 0)) {
        fl = 1;
    }
    LIS.fx /= fl;
    LIS.fy /= fl;
    LIS.fz /= fl;
    if (p.has(L(fx)) || p.has(L(fy)) || p.has(L(fz)) || p.has(L(ux)) || p.has(L(uy)) || p.has(L(uz))) {
        const double rx = LIS.fy * uz - LIS.fz * uy, ry = LIS.fz * ux - LIS.fx * uz,
                     rz = LIS.fx * uy - LIS.fy * ux;
        const double rl = sqrt(rx * rx + ry * ry + rz * rz);
        if (rl > 1e-6) {
            LIS.rx = rx / rl;
            LIS.ry = ry / rl;
            LIS.rz = rz / rl;
        }
    }
#undef L
}

/* x, y, z of the parameters of a source : makes it spatial, or moves it */
void SoundEngine::State::place(Source &s, const Params &p)
{
    if (p.noDoppler) {
        s.wantsDoppler = false;
    }
    if (!p.placed) {
        return;
    }
    if (!s.spatial) {
        s.spatial = true;
        s.sp      = Spatial();
        if (s.wantsDoppler) {
            this->setDoppler(s.sp, true);
        }
    }
    s.sp.x    = p.get(Q(x), s.sp.x);
    s.sp.y    = p.get(Q(y), s.sp.y);
    s.sp.z    = p.get(Q(z), s.sp.z);
    s.sp.max  = p.get(Q(maxDistance), s.sp.max);
    s.sp.size = p.get(Q(size), s.sp.size);
}

void SoundEngine::State::freeSource(Source &s)
{
    if (s.spatial) {
        this->setDoppler(s.sp, false);
        s.spatial = false;
    }
    s.alive = false;
}

// }}}

// {{{ Tex : layers of filtered noise, tones and dust, driven by a few parameters (wind, rain, hum...)

void SoundEngine::State::init(Tex &t, int kind, uint32_t seed)
{
    t      = Tex();
    t.def  = &TEX[kind];
    t.kind = kind;
    t.rng.seed(static_cast<int32_t>(seed));
    for (int i = 0; i < t.def->paramCount; i++) {
        t.tgt[i] = t.c[i] = t.def->params[i].value;
    }
    std::fill(std::begin(t.st), std::end(t.st), 0.);
    for (int i = 0; i < t.def->layerCount; i++) {
        const TexLayer &l = t.def->layers[i];
        t.lpan[i]         = l.pan;
        t.f[i]            = 1000;
        t.q[i]            = 0.707;
        t.of[i]           = 100;
        t.amR[i]          = l.amR;
        t.amD[i]          = l.amD;
        t.amP[i]          = l.amP;
        t.amV[i]          = 0.5;
        t.amT[i]          = 0.5;
        const uint32_t a  = t.rng.next() * 0x9E3779B1u;
        const uint32_t b  = t.rng.next() * 0x85EBCA6Bu;
        t.ns[i * 2]       = a ? a : 1;
        t.ns[i * 2 + 1]   = b ? b : 1;
    }
}

/*
    Once per chunk : the filters (Hz), their resonance, the levels, and the frequency of a tone or the density
    of the dust, from the parameters.
*/
void SoundEngine::State::update(Loop &s, Tex &t, double dt)
{
    const double *c = t.c;
    /* A layer : its filter, its resonance, its level */
    auto set = [&t](int i, double f, double q, double a) {
        t.f[i] = f;
        t.q[i] = q;
        t.a[i] = a;
    };

    switch (t.kind) {
        case kLoop_Wind: {
            /* speed : 0 (still air) to 1 (storm) */
            const double v = Clamp(c[0], 0, 1.5), v2 = v * v;
            set(0, 250 + 1100 * v + 150 * sin(t.time * 0.31), 0.9, 0.55 * pow(v, 1.3));
            set(1, 160 + 240 * v, 0.5, 0.45 * v);
            set(2, 700 + 900 * v + 200 * sin(t.time * 0.83), 14, 0.12 * v2);
            set(3, 1300 + 1200 * v + 300 * sin(t.time * 0.57 + 1), 18, 0.08 * v2);
            break;
        }
        case kLoop_Tires: {
            /* speed in m/s, slip : 0 (grip) to 1 (sliding) */
            const double v = Clamp(c[0] / 45, 0, 1.4), sl = Clamp(c[1], 0, 1), k = pow(sl, 1.5);
            t.state += (t.rng.bi() - t.state) * 0.08;
            set(0, 180 + 14 * Min(c[0], 90), 0.8, 0.5 * pow(v, 1.2));
            set(1, 2500, 0.7, 0.12 * v * v);
            t.of[2] = (620 + 480 * sl) * (1 + 0.05 * t.state);
            set(2, t.of[2] * 2, 6, 0.22 * k);
            set(3, (1150 + 400 * sl) * (1 + 0.08 * t.state), 20, 0.3 * k);
            break;
        }
        case kLoop_Rumble: {
            /* a rocket, a furnace : level 0 to 1 */
            const double l = Clamp(c[0], 0, 1.2);
            set(0, 60 + 300 * l, 0.8, 1.3 * l);
            set(1, 300 + 2500 * l * l, 0.7, 0.7 * pow(l, 1.5));
            set(2, 1800 + 2500 * l, 0.6, 0.25 * l * l);
            t.of[3] = 31 + 9 * l;
            t.a[3]  = 0.45 * l;
            break;
        }
        case kLoop_Rain: {
            const double l = Clamp(c[0], 0, 1);
            set(0, 5000 - 2500 * l, 0.7, 0.16 * l);
            set(1, 1800, 0.5, 0.32 * l);
            t.of[2] = 40 + 900 * l;
            set(2, 4200, 3, 0.45 * pow(l, 0.7));
            t.of[3] = 6 + 30 * l;
            set(3, 900, 6, 0.35 * l);
            break;
        }
        case kLoop_Fire: {
            const double l = Clamp(c[0], 0, 1);
            set(0, 200, 0.5, 1.1 * l);
            set(1, 1500, 0.6, 0.25 * l);
            t.of[2] = 8 + 50 * l;
            set(2, 1500, 0.7, 0.35 * l);
            t.of[3] = 1.5 + 4 * l;
            set(3, 420, 2, 0.45 * l);
            break;
        }
        case kLoop_Ocean: {
            const double l = Clamp(c[0], 0, 1);
            double w       = 0.5 + 0.5 * sin(TAU * t.time / 9 + sin(TAU * t.time / 23));
            w *= w;
            set(0, 300 + 1400 * w, 0.7, l * (0.25 + 0.6 * w));
            set(1, 3000, 0.7, l * 0.2 * w * w);
            set(2, 110, 0.5, l * 0.6);
            break;
        }
        case kLoop_Hum: {
            /* mains and transformers : freq (50 or 60 Hz, a deviation is heard), level, buzz 0 to 1 */
            const double f = c[0], l = Clamp(c[1], 0, 1), buzz = c[2];
            t.of[0] = f;
            t.a[0]  = 0.22 * l;
            t.of[1] = f * 2;
            t.a[1]  = 0.2 * l;
            t.of[2] = f * 2;
            set(2, f * 7, 2, 0.14 * l * buzz);
            t.of[3] = f * 3;
            t.a[3]  = 0.1 * l;
            set(4, 400, 0.7, 0.04 * l);
            break;
        }
        case kLoop_Room: {
            /* the air of a room with machines in it */
            const double l = Clamp(c[0], 0, 1);
            set(0, 140, 0.5, 0.5 * l);
            set(1, 600, 0.5, 0.14 * l);
            t.of[2] = 120;
            t.a[2]  = 0.02 * l;
            set(3, 6000, 0.7, 0.015 * l);
            break;
        }
        case kLoop_Traffic: {
            /* a city heard from far */
            const double l = Clamp(c[0], 0, 1);
            set(0, 160, 0.5, 0.7 * l);
            set(1, 500, 0.6, 0.4 * l);
            break;
        }
        case kLoop_Cloth: {
            /* motion : how much the cloth moves, 0 to 1 */
            const double m = Clamp(c[0], 0, 1.2);
            set(0, 1800 + 2500 * m, 0.7, 0.5 * pow(m, 1.2));
            set(1, 5000, 0.7, 0.15 * m * m);
            set(2, 200, 0.7, 0.3 * m);
            break;
        }
        case kLoop_Fluid: {
            /* flow : 0 to 1, splash : 0 to 1 */
            const double f = Clamp(c[0], 0, 1.2), sp = Clamp(c[1], 0, 1);
            set(0, 500 + 1500 * f, 0.8, 0.4 * f);
            set(1, 4000, 0.7, 0.25 * sp + 0.08 * f * f);
            set(2, 150, 0.7, 0.4 * f);
            // bubbles
            t.state -= dt * (2 + 40 * f + 30 * sp);
            if (t.state <= 0 && f + sp > 0.02) {
                t.state           = -log(1 - t.rng() * 0.999);
                const double freq = t.rng.range(400, 2600);
                const double vel  = t.rng.range(0.1, 0.4) * Min(1, f + sp);
                const Ov ov{ { P(d), t.rng.range(0.015, 0.06) } };
                Voice *v = this->fire(Hash("bubble"), Note{ freq, true }, vel, 0, &ov, nullptr);
                if (v) {
                    v->pan = t.rng.bi() * 0.7;
                    v->bus = s.bus;
                    v->grp = s.grp;
                    v->gain *= s.gain * s.fade;
                }
            }
            break;
        }
        case kLoop_Alarm: {
            /* kind : 0 two tones, 1 sweep, 2 pulses, 3 fast pulses */
            const double k = Round(c[0]), level = c[1], pitch = c[2], x = t.time;
            double f = 660, gate = 1;
            if (k == 0) {
                f = (Int(floor(x * 2)) & 1) ? 587 : 784;
            } else if (k == 1) {
                const double r = fmod(x * 0.9, 1);
                f              = 520 + 760 * (r < 0.6 ? r / 0.6 : 1 - (r - 0.6) / 0.4);
            } else if (k == 2) {
                f    = 932;
                gate = fmod(x * 2.5, 1) < 0.5 ? 1 : 0;
            } else {
                f    = 1568;
                gate = fmod(x * 8, 1) < 0.5 && fmod(x * 1.1, 1) < 0.7 ? 1 : 0;
            }
            t.of[0] = f * pitch;
            set(0, f * pitch * 2, 1.5, 0.25 * level * gate);
            t.of[1] = f * pitch;
            t.a[1]  = 0.2 * level * gate;
            break;
        }
        case kLoop_Siren: {
            /* the siren of a vehicle : mode 0 wail, 1 yelp, 2 two tones */
            const double m = Round(c[0]), level = c[1], x = t.time;
            double f;
            if (m == 0) {
                const double r = fmod(x / 4.2, 1);
                f              = 600 + 750 * (r < 0.5 ? r * 2 : 2 - r * 2);
            } else if (m == 1) {
                const double r = fmod(x * 3.3, 1);
                f              = 650 + 700 * (r < 0.5 ? r * 2 : 2 - r * 2);
            } else {
                f = (Int(floor(x * 1.7)) & 1) ? 440 : 587;
            }
            t.of[0] = f;
            set(0, 1250, 1.2, 0.5 * level);
            t.of[1] = f * 1.006;
            set(1, 2700, 2, 0.25 * level);
            break;
        }
        case kLoop_Horn: {
            /* the horn of a vehicle, held : two tones a third apart. pitch : 1 a car, 0.6 a truck */
            const double f = 410 * Clamp(c[0], 0.3, 3), level = c[1];
            t.of[0] = f;
            set(0, f * 4, 1.3, 0.4 * level);
            t.of[1] = f * 1.26;
            set(1, f * 4.6, 1.3, 0.34 * level);
            t.of[2] = f;
            t.a[2]  = 0.12 * level;
            break;
        }
        case kLoop_Emotor: {
            /* an electric motor : rpm, load */
            const double r = Clamp(c[0] / 12000, 0, 1.2), l = Clamp(c[1], 0, 1), f = 40 + c[0] * 0.11;
            t.of[0] = f;
            t.a[0]  = 0.12 * r * (0.4 + l);
            t.of[1] = f * 4.02;
            t.a[1]  = 0.07 * r * (0.3 + l);
            t.of[2] = f * 8;
            set(2, f * 16, 4, 0.05 * r * l);
            set(3, 900 + 2500 * r, 0.8, 0.2 * r * r);
            break;
        }
        case kLoop_Radar: {
            /* a turning radar : period in seconds, a ping each turn and a faint noise that goes around */
            const double period = c[0], level = c[1];
            t.state += dt / Max(0.2, period);
            if (t.state >= 1) {
                t.state -= 1;
                Params p{ { Q(intensity), 0.35 * level }, { Q(note), 91 } };
                p.bus = s.bus;
                this->hit(kHit_Ping, p);
            }
            t.lpan[0] = sin(TAU * t.state);
            set(0, 2400, 5, 0.03 * level * (0.6 + 0.4 * cos(TAU * t.state)));
            break;
        }
        case kLoop_Static: {
            /* the noise of a radio, of a data link : level, tone (Hz) */
            const double level = c[0];
            set(0, c[1], 1.2, 0.25 * level);
            t.of[1] = 60;
            set(1, 3000, 0.7, 0.2 * level);
            break;
        }
    }
}

int SoundEngine::State::render(Loop &s, Tex &t, int n)
{
    const double dt = n * ISR;
    const double ks = t.first ? 1 : 1 - exp(-dt / t.def->tau);
    for (int i = 0; i < t.def->paramCount; i++) {
        t.c[i] += (t.tgt[i] - t.c[i]) * ks;
    }
    t.time += dt;
    this->update(s, t, dt);

    for (int i = 0; i < n; i++) {
        SL[i]  = 0;
        SR_[i] = 0;
    }
    for (int l = 0; l < t.def->layerCount; l++) {
        const TexLayer &layer = t.def->layers[l];
        // amplitude, with its random modulation
        double level = t.a[l];
        if (t.amD[l] > 0) {
            t.amPh[l] += t.amR[l] * dt;
            if (t.amPh[l] >= 1) {
                t.amPh[l] -= floor(t.amPh[l]);
                t.amT[l] = pow(t.rng(), t.amP[l]);
            }
            t.amV[l] += (t.amT[l] - t.amV[l]) * Min(1, t.amR[l] * dt * 3);
            level *= 1 - t.amD[l] + t.amD[l] * t.amV[l] * (1 + t.amP[l]);
        }
        const double ac = t.first ? level : static_cast<double>(t.ac[l]);
        if (ac < 1e-6 && level < 1e-6) {
            t.ac[l] = level;
            continue;
        }
        const double aStep = (level - ac) / n;

        const int mode = layer.mode, src = layer.src;
        double a1 = 0, a2 = 0, a3 = 0, kq = 1, dustG = 1;
        if (mode != kF_None) {
            const double g = tan(PI * Clamp(t.f[l], 20, NYQ) * ISR);
            kq             = 1 / Max(0.3, t.q[l]);
            a1             = 1 / (1 + g * (g + kq));
            a2             = g * a1;
            a3             = g * a2;
            // what makes a click of level 1 out of an impulse, for each filter
            dustG = mode == kF_BP ? Min(40, 1 / (2 * g * kq)) : (mode == kF_LP ? Min(40, 1 / (2 * g)) : 1);
        }
        const double pan = t.lpan[l], pl = pan <= 0 ? 1 : 1 - pan, pr = pan >= 0 ? 1 : 1 + pan;
        const bool noise = src <= kLayer_Brown || src == kLayer_Dust;
        const int chans  = layer.wide && noise ? 2 : 1;
        for (int ch = 0; ch < chans; ch++) {
            double *st = t.st + l * 12 + ch * 6;
            f32 *out   = ch == 0 ? SL : SR_;
            double ic1 = st[0], ic2 = st[1], b0 = st[2], b1 = st[3], b2 = st[4], br = st[5];
            uint32_t ns = t.ns[l * 2 + ch];
            double amp = ac, ph = t.ph[l];
            const double inc = Min(0.45, t.of[l] * ISR), dens = t.of[l] * ISR, gch = chans == 2 ? 1 : pl;
            for (int i = 0; i < n; i++) {
                double w;
                if (noise) {
                    ns = NextNoise(ns);
                    w  = NoiseOf(ns);
                    if (src == kLayer_Pink) {
                        b0 = 0.99765 * b0 + w * 0.0990460;
                        b1 = 0.96300 * b1 + w * 0.2965164;
                        b2 = 0.57000 * b2 + w * 1.0526913;
                        w  = (b0 + b1 + b2 + w * 0.1848) * 0.22;
                    } else if (src == kLayer_Brown) {
                        br = (br + 0.02 * w) * 0.990099;
                        w  = br * 3.5;
                    } else if (src == kLayer_Dust) {
                        // one sample out of 1/dens, of a random level
                        if (w * 0.5 + 0.5 < dens) {
                            ns = NextNoise(ns);
                            w  = NoiseOf(ns) * dustG;
                        } else {
                            w = 0;
                        }
                    }
                } else {
                    ph += inc;
                    if (ph >= 1) {
                        ph -= 1;
                    }
                    w = src == kLayer_Sin ? static_cast<double>(T.sine[Int(ph * SIN_N) & SIN_M])
                                          : 2 * ph - 1 - Blep(ph, inc);
                }
                if (mode != kF_None) {
                    const double v3 = w - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
                    ic1 = 2 * v1 - ic1;
                    ic2 = 2 * v2 - ic2;
                    if (mode == kF_LP) {
                        w = v2;
                    } else if (mode == kF_BP) {
                        w = v1 * kq;
                    } else if (mode == kF_HP) {
                        w = w - kq * v1 - v2;
                    } else {
                        w = w - kq * v1;
                    }
                }
                amp += aStep;
                out[i] += w * amp * gch;
                if (chans == 1) {
                    SR_[i] += w * amp * pr;
                }
            }
            st[0]            = Flush(ic1);
            st[1]            = Flush(ic2);
            st[2]            = b0;
            st[3]            = b1;
            st[4]            = b2;
            st[5]            = br;
            t.ns[l * 2 + ch] = ns;
            t.ph[l]          = ph;
        }
        t.ac[l] = level;
    }
    t.first = false;
    return 2;
}

// }}}

// {{{ Motor : a combustion engine, one table per cycle of two revolutions

void SoundEngine::State::init(Motor &m, int kind, uint32_t seed)
{
    m    = Motor();
    m.t  = &T.motors[kind >= 0 ? kind : kMotor_I4];
    m.ns = seed;
    m.rng.seed(static_cast<int32_t>(seed ^ 0x5bd1e995u));
}

int SoundEngine::State::render(Motor &m, int n)
{
    const double dt = n * ISR, k = 1 - exp(-dt / 0.06);
    const double prev = m.rpmS;
    m.rpmS += (m.rpm - m.rpmS) * k;
    m.loadS += (m.load - m.loadS) * k;
    const double rpm = m.rpmS, load = m.loadS, rn = Clamp(rpm / 7000, 0, 1);
    // an idling engine isn't steady
    m.wob += (m.rng.bi() - m.wob) * 0.02;
    const double inc    = rpm / 120 * ISR * (1 + m.wob * 0.03 * (1 - rn));
    const double bright = Clamp(0.1 + load * 0.75 + rn * 0.25, 0, 1);
    const double amp1   = 0.45 + 0.4 * load + 0.25 * rn;
    double amp          = m.amp != 0 ? m.amp : amp1;
    const double aStep  = (amp1 - amp) / n;
    const double nz     = 0.05 + 0.25 * load + 0.1 * rn;

    // pops when the throttle is released at high rpm
    if (load < 0.08 && rpm > 2800 && rpm < prev && m.rng() < dt * 5) {
        m.pop = 0.5 + m.rng() * 0.5;
    }
    double pop        = m.pop;
    const double popK = exp(-ISR / 0.012);

    const f32 *soft = m.t->soft, *hard = m.t->hard;
    const double g1 = tan(PI * m.t->f1 * (0.9 + 0.3 * rn) * ISR), k1 = 1 / 2.5, a11 = 1 / (1 + g1 * (g1 + k1)),
                 a12 = g1 * a11, a13 = g1 * a12;
    const double g2 = tan(PI * m.t->f2 * (0.9 + 0.4 * rn) * ISR), k2 = 1. / 2, a21 = 1 / (1 + g2 * (g2 + k2)),
                 a22 = g2 * a21, a23 = g2 * a22;
    const double lpk = 1 - exp(-TAU * (500 + load * 4500 + rpm * 0.5) * ISR);
    double ph = m.ph, b0 = m.b0, b1 = m.b1, b2 = m.b2;
    uint32_t ns = m.ns;
    double s1 = m.s1, s2 = m.s2, s3 = m.s3, s4 = m.s4, lp = m.lp, phW = m.phW;
    const double wInc = Min(0.4, inc * 23.7), wAmp = m.whine * (0.2 + 0.8 * load) * rn * 0.12;

    for (int i = 0; i < n; i++) {
        ph += inc;
        if (ph >= 1) {
            ph -= 1;
        }
        const double x  = ph * MOTOR_N;
        const int j     = Int(x) & (MOTOR_N - 1);
        const double fr = x - j;
        const double a  = soft[j] + (soft[j + 1] - soft[j]) * fr;
        double s        = a + (hard[j] + (hard[j + 1] - hard[j]) * fr - a) * bright;

        ns              = NextNoise(ns);
        const double w  = NoiseOf(ns);
        b0              = 0.99765 * b0 + w * 0.0990460;
        b1              = 0.96300 * b1 + w * 0.2965164;
        b2              = 0.57000 * b2 + w * 1.0526913;
        const double pk = (b0 + b1 + b2 + w * 0.1848) * 0.22;
        // the noise of the gases follows the firings
        s += pk * nz * (0.4 + fabs(s) * 3);
        if (pop > 1e-4) {
            s += w * pop;
            pop *= popK;
        }

        double v3 = s - s2, v1 = a11 * s1 + a12 * v3, v2 = s2 + a12 * s1 + a13 * v3;
        s1              = 2 * v1 - s1;
        s2              = 2 * v2 - s2;
        const double r1 = v1 * k1;
        v3              = s - s4;
        v1              = a21 * s3 + a22 * v3;
        v2              = s4 + a22 * s3 + a23 * v3;
        s3              = 2 * v1 - s3;
        s4              = 2 * v2 - s4;
        double o        = s * 0.55 + r1 * 1.1 + v1 * k2 * 0.6;
        lp += (o - lp) * lpk;
        o = Sat(lp * (1.2 + load * 1.5));
        if (wAmp > 0) {
            phW += wInc;
            if (phW >= 1) {
                phW -= 1;
            }
            o += T.sine[Int(phW * SIN_N) & SIN_M] * wAmp;
        }
        amp += aStep;
        M[i] = o * amp;
    }
    m.ph  = ph;
    m.ns  = ns;
    m.b0  = b0;
    m.b1  = b1;
    m.b2  = b2;
    m.s1  = s1;
    m.s2  = s2;
    m.s3  = s3;
    m.s4  = s4;
    m.lp  = lp;
    m.phW = phW;
    m.pop = pop;
    m.amp = amp1;
    return 1;
}

// }}}

// {{{ Cloud : grains read from a generated sample

void SoundEngine::State::makeGrains(int kind)
{
    const char *name    = GRAIN_NAMES[kind];
    std::vector<f32> &t = grains[kind];
    t.resize(GRAIN_N);
    Rng r(static_cast<int32_t>(strlen(name) * 131 + name[0]));

    auto ping = [&](int at, double f, double dec, double a) {
        const int len  = std::min(GRAIN_N, Int(dec * 4 * SR));
        const double w = TAU * f * ISR, k = exp(-1 / (dec * SR));
        double e = a;
        for (int i = 0; i < len; i++) {
            t[(at + i) & GRAIN_M] += sin(w * i) * e;
            e *= k;
        }
    };

    switch (kind) {
        case kGrain_Metal:
            for (int i = 0; i < 40; i++) {
                const int at     = r.integer(GRAIN_N);
                const double low = 300 * pow(1.31, r.integer(14)), f = low * r.range(0.98, 1.02);
                const double dec = r.range(0.03, 0.25), a = r.range(0.2, 1);
                ping(at, f, dec, a);
            }
            break;
        case kGrain_Glass:
            for (int i = 0; i < 90; i++) {
                const int at     = r.integer(GRAIN_N);
                const double f   = r.range(2200, 9000);
                const double dec = r.range(0.004, 0.05), a = r.range(0.2, 1);
                ping(at, f, dec, a);
            }
            break;
        case kGrain_Water:
            // bubbles : short sines that rise
            for (int b = 0; b < 160; b++) {
                const int at    = r.integer(GRAIN_N);
                const double f0 = r.range(350, 2400);
                const int len   = Int(r.range(0.008, 0.045) * SR);
                const double a  = r.range(0.2, 1);
                double p        = 0;
                for (int i = 0; i < len; i++) {
                    const double x = static_cast<double>(i) / len;
                    p += f0 * (1 + x * 0.9) * ISR;
                    t[(at + i) & GRAIN_M] += sin(TAU * p) * a * sin(PI * x) * (1 - x);
                }
            }
            break;
        case kGrain_Paper: {
            // crumpling : clicks of every size through a band pass
            double z1 = 0, z2 = 0;
            for (int i = 0; i < GRAIN_N; i++) {
                double x;
                if (r() < 0.02) {
                    x = r.bi();
                    x = x * r() * 6;
                } else {
                    x = r.bi() * 0.02;
                }
                z1 += (x - z1) * 0.5;
                z2 += (z1 - z2) * 0.05;
                t[i] = z1 - z2;
            }
            break;
        }
        case kGrain_Voice: {
            // a slow vowel sweep, with some vibrato
            const std::vector<WaveFrame> &set = T.waves[kT_Vox].frames;
            double p                          = 0;
            for (int i = 0; i < GRAIN_N; i++) {
                const double x   = static_cast<double>(i) / GRAIN_N;
                const double pos = (0.5 - 0.5 * cos(TAU * x)) * (static_cast<double>(set.size()) - 1.001);
                const int f0     = Int(pos);
                p += 110 * (1 + 0.006 * sin(TAU * 5.3 * i * ISR)) * ISR;
                p -= floor(p);
                const int j    = Int(p * WT_N);
                const double a = set[f0].mips[1][j];
                t[i]           = a + (set[f0 + 1].mips[1][j] - a) * (pos - f0);
            }
            break;
        }
        default: {
            // a detuned saw chord, already filtered
            static const double FS[] = { 110, 110.7, 164.8, 165.5, 220.4, 277.2, 329.1 };
            double z                 = 0;
            for (int i = 0; i < GRAIN_N; i++) {
                double s = 0;
                for (const double f : FS) {
                    const double q = f * i * ISR;
                    s += 2 * (q - floor(q)) - 1;
                }
                z += (s / 7 - z) * 0.25;
                t[i] = z;
            }
        }
    }

    double pk = 0;
    for (const f32 &x : t) {
        pk = Max(pk, fabs(x));
    }
    if (pk > 0) {
        for (f32 &x : t) {
            x /= pk;
        }
    }
}

void SoundEngine::State::init(Cloud &c, int kind, uint32_t seed)
{
    c   = Cloud();
    c.t = grains[kind >= 0 ? kind : kGrain_Strings].data();
    c.rng.seed(static_cast<int32_t>(seed));
}

int SoundEngine::State::render(Cloud &c, int n)
{
    Rng &r       = c.rng;
    const f32 *t = c.t;
    c.lvl += (c.level - c.lvl) * Min(1, n * ISR / 0.05);
    c.acc += c.density * n * ISR;
    /* A density without sense doesn't stop the sound : there are MAX_GRAINS of them anyway */
    if (c.acc > 1e4) {
        c.acc = 1e4;
    }
    while (c.acc >= 1) {
        c.acc -= 1;
        for (int g = 0; g < MAX_GRAINS; g++) {
            if (c.on[g]) {
                continue;
            }
            c.on[g]          = true;
            c.gp[g]          = Int(Clamp(c.pos + r.bi() * c.posJitter * 0.5, 0, 1) * GRAIN_N);
            c.gi[g]          = c.pitch * pow(2, r.bi() * c.jitter / 12);
            c.ga[g]          = 0;
            c.gd[g]          = 1 / (Max(0.004, c.size * r.range(0.7, 1.3)) * SR);
            const double pan = r.bi() * c.spread, a = (pan + 1) * 0.25 * PI, lv = c.lvl * r.range(0.5, 1);
            c.gl[g]          = cos(a) * lv;
            c.gr[g]          = sin(a) * lv;
            break;
        }
    }
    for (int i = 0; i < n; i++) {
        SL[i]  = 0;
        SR_[i] = 0;
    }
    for (int g = 0; g < MAX_GRAINS; g++) {
        if (!c.on[g]) {
            continue;
        }
        double pos = c.gp[g], age = c.ga[g];
        const double inc = c.gi[g], da = c.gd[g], gl = c.gl[g], gr = c.gr[g];
        for (int i = 0; i < n; i++) {
            if (age >= 1) {
                c.on[g] = false;
                break;
            }
            const int j     = Int(pos);
            const double fr = pos - j, a = t[j & GRAIN_M];
            const double w = T.sine[Int(age * (SIN_N >> 1)) & SIN_M];
            const double s = (a + (t[(j + 1) & GRAIN_M] - a) * fr) * w * w;
            SL[i] += s * gl;
            SR_[i] += s * gr;
            pos += inc;
            age += da;
        }
        c.gp[g] = pos;
        c.ga[g] = age;
    }
    return 2;
}

// }}}

// {{{ Effects : chorus, delay, reverb

namespace {

/* Nothing came in */
bool Silent(const f32 *l, const f32 *r, int n)
{
    for (int i = 0; i < n; i++) {
        if (l[i] != 0 || r[i] != 0) {
            return false;
        }
    }
    return true;
}

/* A buffer of 2^x samples, read between two of them */
inline double ReadAt(const f32 *buf, double rp, int mask)
{
    const int j    = Int(rp);
    const double f = rp - j, a = buf[j & mask];
    return a + (buf[(j + 1) & mask] - a) * f;
}

void Clear(std::vector<f32> &buf)
{
    std::fill(buf.begin(), buf.end(), f32());
}

} // namespace

/* Adds the wet signal to OL, OR */
void SoundEngine::State::runChorus(int n)
{
    // nothing came in for longer than the delay : nothing comes out
    cho.idle = Silent(CHL, CHR, n) ? cho.idle + n : 0;
    if (cho.idle > cho.N) {
        return;
    }
    const int N = cho.N, MSK = cho.MSK;
    f32 *bl = cho.bl.data(), *br = cho.br.data();
    const double inc = chorus.rate * ISR, base = chorus.base * SR, dep = chorus.depth * SR, mix = chorus.mix;
    int w = cho.cw;
    // the three delays move in straight lines during a chunk
    const double ph = cho.cph, pe = ph + inc * n;
    double d1 = base + dep * T.sin(ph), d2 = base + dep * T.sin(ph + 0.25), d3 = base * 1.4 + dep * T.sin(ph + 0.5);
    const double s1 = (base + dep * T.sin(pe) - d1) / n, s2 = (base + dep * T.sin(pe + 0.25) - d2) / n,
                 s3 = (base * 1.4 + dep * T.sin(pe + 0.5) - d3) / n;
    for (int i = 0; i < n; i++) {
        bl[w] = CHL[i];
        br[w] = CHR[i];
        d1 += s1;
        d2 += s2;
        d3 += s3;
        const double l1 = ReadAt(bl, w - d1 + N, MSK), r1 = ReadAt(br, w - d2 + N, MSK);
        const double rp = w - d3 + N, l2 = ReadAt(br, rp, MSK), r2 = ReadAt(bl, rp, MSK);
        OL[i] += (l1 + l2 * 0.6) * mix;
        OR[i] += (r1 + r2 * 0.6) * mix;
        w = (w + 1) & MSK;
    }
    cho.cw  = w;
    cho.cph = pe - floor(pe);
}

void SoundEngine::State::resetChorus()
{
    Clear(cho.bl);
    Clear(cho.br);
    cho.idle = 1e9;
}

/* Ping-pong : what comes out of one side goes back in the other, darker each time */
void SoundEngine::State::runDelay(int n)
{
    const int N = del.N, MSK = del.MSK;
    const double fb = Min(0.9, delay.fb), tr = delay.toReverb, mix = delay.mix;
    // silent once the echoes are 100 dB down
    del.idle = Silent(DLL, DLR, n) ? del.idle + n : 0;
    if (del.idle > del.dcur * (1 + 11.5 / -log(Max(0.05, fb))) + N * 0.01) {
        if (del.idle < 1e8) {
            this->resetDelay();
        }
        return;
    }
    f32 *bl = del.bl.data(), *br = del.br.data();
    const double tgt = Clamp(delay.time, 0.01, 1.9) * SR, k = 1 - exp(-TAU * delay.tone * ISR),
                 hk = 1 - exp(-TAU * 180 * ISR);
    int w      = del.dw;
    double lpl = del.zlpl, lpr = del.zlpr, hpl = del.zhpl, hpr = del.zhpr, cur = del.dcur;
    for (int i = 0; i < n; i++) {
        cur += (tgt - cur) * 0.0005;
        const double rp = w - cur + N;
        double l = ReadAt(bl, rp, MSK), r = ReadAt(br, rp, MSK);
        lpl += (l - lpl) * k;
        lpr += (r - lpr) * k;
        hpl += (lpl - hpl) * hk;
        hpr += (lpr - hpr) * hk;
        l     = lpl - hpl;
        r     = lpr - hpr;
        bl[w] = DLL[i] + DLR[i] * 0.5 + r * fb;
        br[w] = DLR[i] * 0.5 + l * fb;
        w     = (w + 1) & MSK;
        OL[i] += l * mix;
        OR[i] += r * mix;
        RVL[i] += l * tr;
        RVR[i] += r * tr;
    }
    del.dw   = w;
    del.dcur = cur;
    del.zlpl = Flush(lpl);
    del.zlpr = Flush(lpr);
    del.zhpl = Flush(hpl);
    del.zhpr = Flush(hpr);
}

void SoundEngine::State::resetDelay()
{
    Clear(del.bl);
    Clear(del.br);
    del.zlpl = del.zlpr = del.zhpl = del.zhpr = 0;
    del.idle                                  = 1e9;
}

/*
    Feedback delay network : 8 delay lines mixed by a Hadamard matrix, each with a low pass (the high
    frequencies die first) and a gain computed from the decay time. Two allpass filters per input diffuse the
    attacks, and two lines are read at a position that moves slowly, which hides the resonances.
*/
void SoundEngine::State::configureReverb()
{
    static const double LEN[] = { 1123, 1291, 1499, 1657, 1867, 2063, 2239, 2423 };

    rev.confTime = reverb.time;
    rev.confSize = reverb.size;
    for (int i = 0; i < 8; i++) {
        rev.len[i]  = Min(rev.N - 40, LEN[i] * SR / 44100 * Clamp(reverb.size, 0.3, 1.6));
        rev.gain[i] = pow(10, -3 * rev.len[i] / (Max(0.1, reverb.time) * SR));
    }
}

void SoundEngine::State::runReverb(int n)
{
    if (rev.confTime != reverb.time || rev.confSize != reverb.size) {
        this->configureReverb();
    }
    // silent once the tail is 100 dB down
    rev.idle = Silent(RVL, RVR, n) ? rev.idle + n : 0;
    if (rev.idle > (reverb.time * 1.7 + 0.3) * SR) {
        if (rev.idle < 1e8) {
            this->resetReverb();
        }
        return;
    }
    const int N = rev.N, MSK = rev.MSK, PM = rev.PM;
    f32 *b0 = rev.bufs[0].data(), *b1 = rev.bufs[1].data(), *b2 = rev.bufs[2].data(), *b3 = rev.bufs[3].data(),
        *b4 = rev.bufs[4].data(), *b5 = rev.bufs[5].data(), *b6 = rev.bufs[6].data(), *b7 = rev.bufs[7].data();
    f32 *pl = rev.pl.data(), *pr = rev.pr.data();

    /* An allpass filter : a line of |size| samples, and where it's read */
    auto allpass = [](f32 *line, int size, int *at, double x) {
        const double d = line[*at], y = d - x * 0.6;
        line[*at]      = x + y * 0.6;
        *at            = *at + 1 == size ? 0 : *at + 1;
        return y;
    };
    f32 *ap0 = rev.ap[0].data(), *ap1 = rev.ap[1].data(), *ap2 = rev.ap[2].data(), *ap3 = rev.ap[3].data();
    const int n0 = static_cast<int>(rev.ap[0].size()), n1 = static_cast<int>(rev.ap[1].size()),
              n2 = static_cast<int>(rev.ap[2].size()), n3 = static_cast<int>(rev.ap[3].size());

    int w = rev.rw, pw = rev.rpw, a0i = rev.i0, a1i = rev.i1, a2i = rev.i2, a3i = rev.i3;
    double hpl = rev.zhl, hpr = rev.zhr;
    const int pre   = Int(Clamp(reverb.pre, 0, 0.1) * SR);
    const double hk = 1 - exp(-TAU * reverb.lowcut * ISR), mix = reverb.mix;
    const double l0 = rev.len[0], l4 = rev.len[4];
    const int l1 = Int(rev.len[1]), l2 = Int(rev.len[2]), l3 = Int(rev.len[3]), l5 = Int(rev.len[5]),
              l6 = Int(rev.len[6]), l7 = Int(rev.len[7]);
    const double g0 = rev.gain[0], g1 = rev.gain[1], g2 = rev.gain[2], g3 = rev.gain[3], g4 = rev.gain[4],
                 g5 = rev.gain[5], g6 = rev.gain[6], g7 = rev.gain[7];
    const double dk = 1 - Clamp(reverb.damp, 0, 0.95);
    double f0 = rev.lp[0], f1 = rev.lp[1], f2 = rev.lp[2], f3 = rev.lp[3], f4 = rev.lp[4], f5 = rev.lp[5],
           f6 = rev.lp[6], f7 = rev.lp[7];
    // lines 0 and 4 are read at a position that moves, in a straight line during a chunk
    const double ph = rev.rph, pe = ph + 0.7 * ISR * n;
    double m0 = 9 * T.sin(ph), m4 = 9 * T.sin(ph + 0.37);
    const double ms0 = (9 * T.sin(pe) - m0) / n, ms4 = (9 * T.sin(pe + 0.37) - m4) / n;

    for (int i = 0; i < n; i++) {
        pl[pw] = RVL[i];
        pr[pw] = RVR[i];
        // two allpass filters per side
        const double il = allpass(ap1, n1, &a1i, allpass(ap0, n0, &a0i, pl[(pw - pre) & PM]));
        const double ir = allpass(ap3, n3, &a3i, allpass(ap2, n2, &a2i, pr[(pw - pre) & PM]));
        pw              = (pw + 1) & PM;

        m0 += ms0;
        m4 += ms4;
        double x0 = ReadAt(b0, w - l0 + m0 + N, MSK), x4 = ReadAt(b4, w - l4 + m4 + N, MSK);
        double x1 = b1[(w - l1) & MSK], x2 = b2[(w - l2) & MSK], x3 = b3[(w - l3) & MSK];
        double x5 = b5[(w - l5) & MSK], x6 = b6[(w - l6) & MSK], x7 = b7[(w - l7) & MSK];

        // damping and decay
        f0 += (x0 - f0) * dk;
        x0 = f0 * g0;
        f1 += (x1 - f1) * dk;
        x1 = f1 * g1;
        f2 += (x2 - f2) * dk;
        x2 = f2 * g2;
        f3 += (x3 - f3) * dk;
        x3 = f3 * g3;
        f4 += (x4 - f4) * dk;
        x4 = f4 * g4;
        f5 += (x5 - f5) * dk;
        x5 = f5 * g5;
        f6 += (x6 - f6) * dk;
        x6 = f6 * g6;
        f7 += (x7 - f7) * dk;
        x7 = f7 * g7;

        const double outL = x0 - x1 + x2 - x3 + x4 - x5 + x6 - x7;
        const double outR = x0 + x1 - x2 - x3 + x4 + x5 - x6 - x7;

        // Hadamard, in three passes of sums and differences
        const double a0 = x0 + x1, a1 = x0 - x1, a2 = x2 + x3, a3 = x2 - x3, a4 = x4 + x5, a5 = x4 - x5,
                     a6 = x6 + x7, a7 = x6 - x7;
        x0             = a0 + a2;
        x1             = a1 + a3;
        x2             = a0 - a2;
        x3             = a1 - a3;
        x4             = a4 + a6;
        x5             = a5 + a7;
        x6             = a4 - a6;
        x7             = a5 - a7;
        const double s = 0.35355339059;
        b0[w]          = (x0 + x4) * s + il;
        b1[w]          = (x1 + x5) * s + ir;
        b2[w]          = (x2 + x6) * s + il;
        b3[w]          = (x3 + x7) * s + ir;
        b4[w]          = (x0 - x4) * s + il;
        b5[w]          = (x1 - x5) * s + ir;
        b6[w]          = (x2 - x6) * s + il;
        b7[w]          = (x3 - x7) * s + ir;
        w              = (w + 1) & MSK;

        hpl += (outL - hpl) * hk;
        hpr += (outR - hpr) * hk;
        OL[i] += (outL - hpl) * 0.3 * mix;
        OR[i] += (outR - hpr) * 0.3 * mix;
    }
    const double lows[] = { f0, f1, f2, f3, f4, f5, f6, f7 };
    for (int i = 0; i < 8; i++) {
        rev.lp[i] = Flush(lows[i]);
    }
    rev.rw  = w;
    rev.rpw = pw;
    rev.rph = pe - floor(pe);
    rev.i0  = a0i;
    rev.i1  = a1i;
    rev.i2  = a2i;
    rev.i3  = a3i;
    rev.zhl = Flush(hpl);
    rev.zhr = Flush(hpr);
}

void SoundEngine::State::resetReverb()
{
    for (int i = 0; i < 8; i++) {
        Clear(rev.bufs[i]);
        rev.lp[i] = 0;
    }
    Clear(rev.pl);
    Clear(rev.pr);
    for (auto &buf : rev.ap) {
        Clear(buf);
    }
    rev.zhl = rev.zhr = 0;
    rev.idle          = 1e9;
}

/* At the places of EFFECT_KEYS */
double *SoundEngine::State::field(int effect, int key)
{
    double *const FIELDS[kEffect_Count][kMaxEffectKeys] = {
        { &reverb.time, &reverb.size, &reverb.damp, &reverb.pre, &reverb.mix, &reverb.lowcut },
        { &delay.time, &delay.fb, &delay.tone, &delay.mix, &delay.toReverb },
        { &chorus.rate, &chorus.depth, &chorus.base, &chorus.mix },
        { &master.gain, &master.threshold, &master.ratio, &master.knee, &master.makeup, &master.attack,
          &master.release, &master.soft, &master.ceiling, &master.level },
    };
    return FIELDS[effect][key];
}

// }}}

// {{{ Master : DC filter, compressor, saturation, limiter

/* OL, OR in place */
void SoundEngine::State::runMaster(int n)
{
    const int LOOK = mas.LOOK, LM = mas.LM;
    f32 *dl = mas.dl.data(), *dr = mas.dr.data();
    const double R = 1 - TAU * 18 * ISR;
    int w = mas.mw, hold = mas.zhold;
    double x1l = mas.zx1l, y1l = mas.zy1l, x1r = mas.zx1r, y1r = mas.zy1r, env = mas.zenv, cg = mas.zcg,
           held = mas.zheld, lg = mas.zlg, gcur = mas.zgcur;
    const double ka = 1 - exp(-ISR / master.attack), kr = 1 - exp(-ISR / master.release);
    // the gain of the compressor is computed once per chunk, from the level at its start
    const double lv = 20 * log10(env + 1e-9), over = lv - master.threshold, kn = master.knee;
    double red = 0;
    if (over > kn / 2) {
        red = over * (1 - 1 / master.ratio);
    } else if (over > -kn / 2) {
        red = (over + kn / 2) * (over + kn / 2) / (2 * kn) * (1 - 1 / master.ratio);
    }
    mas.reduction    = red;
    const double cg1 = pow(10, (master.makeup - red) / 20), cgStep = (cg1 - cg) / n;
    const double knee = Clamp(master.soft, 0.1, 0.99), kr1 = 1 - knee, ceiling = master.ceiling;
    const double relK = 1 - exp(-ISR / 0.12), smK = 1 - exp(-ISR / (LOOK * ISR * 0.22));
    const double g1 = master.gain * Clamp(master.level, 0, 1), gStep = (g1 - gcur) / n;
    double minG = 1;
    for (int i = 0; i < n; i++) {
        // DC
        double l = OL[i] - x1l + R * y1l;
        x1l      = OL[i];
        y1l      = l;
        double r = OR[i] - x1r + R * y1r;
        x1r      = OR[i];
        y1r      = r;
        // compressor
        double pk       = l < 0 ? -l : l;
        const double ar = r < 0 ? -r : r;
        if (ar > pk) {
            pk = ar;
        }
        env += (pk - env) * (pk > env ? ka : kr);
        cg += cgStep;
        l *= cg;
        r *= cg;
        // saturation : nothing under the knee, then softer and softer, never above 1
        if (l > knee) {
            l = knee + kr1 * Sat((l - knee) / kr1);
        } else if (l < -knee) {
            l = -knee - kr1 * Sat((-l - knee) / kr1);
        }
        if (r > knee) {
            r = knee + kr1 * Sat((r - knee) / kr1);
        } else if (r < -knee) {
            r = -knee - kr1 * Sat((-r - knee) / kr1);
        }
        // limiter : the gain a sample needs is applied LOOK samples before it comes out
        pk              = l < 0 ? -l : l;
        const double pr = r < 0 ? -r : r;
        if (pr > pk) {
            pk = pr;
        }
        const double need = pk > ceiling ? ceiling / pk : 1;
        if (need <= held) {
            held = need;
            hold = LOOK;
        } else if (hold > 0) {
            hold--;
        } else {
            held += (1 - held) * relK;
        }
        lg += (held - lg) * smK;
        if (lg < minG) {
            minG = lg;
        }
        dl[w]        = l;
        dr[w]        = r;
        const int rd = (w - LOOK) & LM;
        l            = dl[rd] * lg;
        r            = dr[rd] * lg;
        w            = (w + 1) & LM;
        // what the smoothing of the gain let through, then the volume : the mix is the same at any volume
        gcur += gStep;
        OL[i] = (l > ceiling ? ceiling : (l < -ceiling ? -ceiling : l)) * gcur;
        OR[i] = (r > ceiling ? ceiling : (r < -ceiling ? -ceiling : r)) * gcur;
    }
    mas.limiting = -20 * log10(minG);
    mas.mw       = w;
    mas.zx1l     = x1l;
    mas.zx1r     = x1r;
    mas.zheld    = held;
    mas.zhold    = hold;
    mas.zlg      = lg;
    mas.zcg      = cg1;
    mas.zgcur    = g1;
    mas.zy1l     = Flush(y1l);
    mas.zy1r     = Flush(y1r);
    mas.zenv     = env < 1e-20 ? 0 : env;
}

void SoundEngine::State::resetMaster()
{
    Clear(mas.dl);
    Clear(mas.dr);
    mas.zx1l = mas.zy1l = mas.zx1r = mas.zy1r = mas.zenv = 0;
    mas.zcg = mas.zheld = mas.zlg = 1;
}

// }}}

// {{{ Mixer

/* Adds what a source rendered (M, or SL and SR_) to its bus and to the sends */
void SoundEngine::State::mix(Source &s, int kind, int n)
{
    double f = s.fade;
    if (f != s.fadeTo) {
        const double step = n * ISR / Max(0.003, s.fadeTime);
        f                 = s.fadeTo > f ? Min(s.fadeTo, f + step) : Max(s.fadeTo, f - step);
        s.fade            = f;
    }
    // also a loop stopped at the sample it started : its fade never moved
    if (f <= 0 && s.dying) {
        s.alive = false;
    }
    double g = s.gain * f * (s.grp ? s.grp->g : 1), pan = s.pan + s.panMod, wet = s.rev;
    if (s.spatial) {
        if (kind == 2) {
            for (int i = 0; i < n; i++) {
                M[i] = (SL[i] + SR_[i]) * 0.6;
            }
        }
        this->spatialize(s.sp, n);
        g *= SP_GAIN;
        pan = SP_PAN;
        wet += SP_WET;
        kind = 1;
    }
    double left, right;
    if (kind == 1) {
        const double a = (Clamp(pan, -1, 1) + 1) * 0.25 * PI;
        left           = cos(a) * g;
        right          = sin(a) * g;
    } else {
        left  = g * (pan <= 0 ? 1 : 1 - pan);
        right = g * (pan >= 0 ? 1 : 1 + pan);
    }
    if (s.fresh) {
        s.gL    = left;
        s.gR    = right;
        s.fresh = false;
    }
    double gl = s.gL, gr = s.gR;
    const double sl = (left - gl) / n, sr = (right - gr) / n;
    f32 *bl = BUSL[s.bus], *br = BUSR[s.bus];
    const f32 *inL = kind == 1 ? M : SL, *inR = kind == 1 ? M : SR_;
    const double toDelay = s.del, toChorus = s.cho;
    if (wet > 0 || toDelay > 0 || toChorus > 0) {
        for (int i = 0; i < n; i++) {
            gl += sl;
            gr += sr;
            const double l = inL[i] * gl, r = inR[i] * gr;
            bl[i] += l;
            br[i] += r;
            RVL[i] += l * wet;
            RVR[i] += r * wet;
            DLL[i] += l * toDelay;
            DLR[i] += r * toDelay;
            CHL[i] += l * toChorus;
            CHR[i] += r * toChorus;
        }
    } else {
        for (int i = 0; i < n; i++) {
            gl += sl;
            gr += sr;
            bl[i] += inL[i] * gl;
            br[i] += inR[i] * gr;
        }
    }
    s.gL = left;
    s.gR = right;
}

void SoundEngine::State::renderChunk(int n)
{
    for (int b = 0; b < kBus_Count; b++) {
        std::fill(BUSL[b], BUSL[b] + n, f32());
        std::fill(BUSR[b], BUSR[b] + n, f32());
    }
    for (f32 *send : { RVL, RVR, DLL, DLR, CHL, CHR }) {
        std::fill(send, send + n, f32());
    }

    const double dt = n * ISR;
    this->tickGroups(dt);
    for (size_t i = 0; i < ambs.size(); i++) {
        this->ambTick(*ambs[i], dt);
    }

    int nv = 0;
    for (Voice &v : voices) {
        if (!v.alive) {
            continue;
        }
        const int k = this->render(v, n);
        if (k) {
            this->mix(v, k, n);
        }
        if (!v.alive) {
            this->freeSource(v);
        }
        nv++;
    }
    for (Modal &v : modals) {
        if (!v.alive) {
            continue;
        }
        const int k = this->render(v, n);
        if (k) {
            this->mix(v, k, n);
        }
        if (!v.alive) {
            this->freeSource(v);
        }
        nv++;
    }
    for (int i = static_cast<int>(loopList.size()) - 1; i >= 0; i--) {
        Loop &s = *loopList[i];
        int k   = 0;
        switch (s.type) {
            case Loop::kType_Tex: k = this->render(s, s.tex, n); break;
            case Loop::kType_Motor: k = this->render(s.motor, n); break;
            case Loop::kType_Cloud: k = this->render(s.cloud, n); break;
        }
        this->mix(s, k, n);
        if (!s.alive) {
            this->freeSource(s);
            s.named = s.used = false;
            loopList[i]      = loopList.back();
            loopList.pop_back();
        }
    }
    stat.voices = nv;
    stat.loops  = static_cast<int>(loopList.size());

    // the effects make room for the music and the ambience
    double pk = 0;
    for (int i = 0; i < n; i += 4) {
        const double a = fabs(BUSL[kBus_Sfx][i]) + fabs(BUSR[kBus_Sfx][i]);
        if (a > pk) {
            pk = a;
        }
    }
    duckEnv += (pk - duckEnv) * (pk > duckEnv ? Min(1, dt / 0.01) : Min(1, dt / 0.35));
    const double duck1 = 1 / (1 + duck * duckEnv * 3);

    std::fill(OL, OL + n, f32());
    std::fill(OR, OR + n, f32());
    for (int b = 0; b < kBus_Count; b++) {
        const f32 *l = BUSL[b], *r = BUSR[b];
        const double d0 = b >= kBus_Music ? duckCur : 1, d1 = b >= kBus_Music ? duck1 : 1;
        double g        = busCur[b] * d0;
        const double g1 = busGain[b] * d1, gs = (g1 - g) / n;
        if (g < 1e-6 && g1 < 1e-6) {
            continue;
        }
        for (int i = 0; i < n; i++) {
            g += gs;
            OL[i] += l[i] * g;
            OR[i] += r[i] * g;
        }
        busCur[b] = busGain[b];
    }
    duckCur = duck1;

    this->runChorus(n);
    this->runDelay(n);
    this->runReverb(n);
    this->runMaster(n);

    // nothing invalid ever leaves : silence instead, and the states that could keep it are cleared
    double acc = 0, peak = stat.peak, sum = 0;
    int rw = ringW;
    for (int i = 0; i < n; i++) {
        const double l = OL[i], r = OR[i], a = l < 0 ? -l : l, c = r < 0 ? -r : r;
        acc += a + c;
        if (a > peak) {
            peak = a;
        }
        if (c > peak) {
            peak = c;
        }
        sum += l * l + r * r;
        ring[rw] = (l + r) * 0.5;
        rw       = (rw + 1) & (RING_N - 1);
    }
    ringW = rw;
    if (!(acc <= 1e6)) {
        this->panic();
        std::fill(OL, OL + n, f32());
        std::fill(OR, OR + n, f32());
        stat.panics++;
    } else {
        stat.peak = peak;
        stat.sum += sum;
        stat.count += n * 2;
    }
}

void SoundEngine::State::panic()
{
    for (Voice &v : voices) {
        this->freeSource(v);
    }
    for (Modal &v : modals) {
        this->freeSource(v);
    }
    for (Loop *s : loopList) {
        s->dying  = true;
        s->fadeTo = s->fade = 0;
        s->alive            = false;
    }
    this->resetChorus();
    this->resetDelay();
    this->resetReverb();
    this->resetMaster();
    duckEnv = 0;
}

// }}}

// {{{ Clock : events, sequencer, timeline

/*
    An event at |t| (samples), to fill : null when too many wait. They are in a heap ordered by time, with the
    same moves as the one of SoundCore.js : two events of the same time run in the same order.
*/
Event *SoundEngine::State::at(double t)
{
    if (freeEvents.empty()) {
        return nullptr;
    }
    const Slot e{ t, freeEvents.back() };
    freeEvents.pop_back();

    int i = static_cast<int>(heap.size());
    heap.push_back(e);
    while (i > 0) {
        const int p = (i - 1) >> 1;
        if (heap[p].t <= t) {
            break;
        }
        heap[i] = heap[p];
        i       = p;
    }
    heap[i] = e;

    Event *event    = &events[e.event];
    event->ambience = nullptr;
    return event;
}

int SoundEngine::State::popEvent()
{
    const int top   = heap[0].event;
    const Slot last = heap.back();
    heap.pop_back();
    const int n = static_cast<int>(heap.size());
    if (n) {
        int i = 0;
        for (;;) {
            int c = i * 2 + 1;
            if (c >= n) {
                break;
            }
            if (c + 1 < n && heap[c + 1].t < heap[c].t) {
                c++;
            }
            if (heap[c].t >= last.t) {
                break;
            }
            heap[i] = heap[c];
            i       = c;
        }
        heap[i] = last;
    }
    return top;
}

void SoundEngine::State::afterHit(double seconds, int name, const Params &p)
{
    if (Event *e = this->after(seconds)) {
        e->type = Event::kType_Hit;
        e->name = name;
        e->p    = p;
    }
}

void SoundEngine::State::afterFire(double seconds, uint64_t patch, const Note &note, double vel, const Ov &ov,
                                   const Params &p)
{
    if (Event *e = this->after(seconds)) {
        e->type  = Event::kType_Fire;
        e->patch = patch;
        e->note  = note;
        e->vel   = vel;
        e->ov    = ov;
        e->p     = p;
    }
}

void SoundEngine::State::runEvent(Event &e)
{
    switch (e.type) {
        case Event::kType_Hit:
            this->hit(e.name, e.p);
            break;
        case Event::kType_Fire:
            this->fire(e.patch, e.note, e.vel, e.ov.get(P(dur), 0), &e.ov, &e.p);
            break;
        case Event::kType_Step:
            this->seqStep(e.serial);
            break;
        case Event::kType_Console: {
            const double note = e.note.value + e.x * rng.pick({ 0, 2, 5 });
            this->afire(*e.ambience, Hash("blip"), note, 0.16, 0, Ov{ { P(d), 0.05 }, { P(rev), 0.3 } }, e.p);
            break;
        }
        case Event::kType_Bird: {
            const Ov ov{ { P(ratio1), 1.5 }, { P(index1), 2 }, { P(pEnv), rng.pick({ -8, 6, 10 }) },
                         { P(pDec), 0.04 }, { P(d), 0.07 }, { P(rev), 0.45 } };
            this->afire(*e.ambience, Hash("chirp"), e.note.value + e.x * e.step, 0.2, 0, ov, e.p);
            break;
        }
    }
    if (e.ambience) {
        e.ambience->pending--;
    }
}

/*
    The timeline starts from t, as if it had played until there : what was set before and still holds is set
    again (the ambience, the score, the effects, the loops with their last parameters), and the notes that were
    held at t start again for what is left of them. Short sounds of the past are not played.
*/
void SoundEngine::State::timelineSeek(double t)
{
    tl.pos = t;
    tl.idx = 0;
    if (!cues) {
        return;
    }
    Timeline &line = *cues;
    while (tl.idx < line.cues.size() && line.cues[tl.idx].time < t - 1e-9) {
        tl.idx++;
    }

    line.states.clear();
    line.loops.clear();
    line.held.clear();
    for (size_t k = 0; k < tl.idx; k++) {
        const Command &c = line.cues[k].command;
        int state        = kNone;
        switch (c.op) {
            case kOp_Ambience: state = 0; break;
            case kOp_Score: state = 1; break;
            case kOp_Duck: state = 2; break;
            case kOp_Effect: state = c.name != kNone ? 8 + c.name : kNone; break;
            case kOp_Bus: state = c.name != kNone ? 16 + c.name : kNone; break;
            case kOp_Loop:
            case kOp_Set:
            case kOp_Stop: {
                auto loop = std::find_if(line.loops.begin(), line.loops.end(),
                                         [&c](const Timeline::Loop &l) { return l.id == c.id; });
                if (c.op == kOp_Loop) {
                    if (loop == line.loops.end()) {
                        loop = line.loops.emplace(loop);
                    }
                    loop->id   = c.id;
                    loop->name = c.name;
                    loop->p    = c.p ? *c.p : Params();
                } else if (loop != line.loops.end()) {
                    if (c.op == kOp_Stop) {
                        line.loops.erase(loop);
                    } else if (c.p) {
                        loop->p.assign(*c.p);
                    }
                }
                break;
            }
            case kOp_Note:
                if (c.dur > 0 && line.cues[k].time + c.dur > t + 0.3) {
                    line.held.push_back(&line.cues[k]);
                }
                break;
            default: break;
        }
        if (state != kNone) {
            auto same = std::find_if(line.states.begin(), line.states.end(),
                                     [state](const auto &s) { return s.first == state; });
            if (same != line.states.end()) {
                same->second = &c;
            } else {
                line.states.emplace_back(state, &c);
            }
        }
    }

    for (auto &state : line.states) {
        this->run(const_cast<Command &>(*state.second));
    }
    // the ids that are integers first, in order, then the others as they came : as an object of JS lists them
    for (size_t done = 0; done < line.loops.size(); done++) {
        auto from = line.loops.begin() + done, next = from;
        for (auto l = from; l != line.loops.end(); ++l) {
            if (l->id.index < next->id.index) {
                next = l;
            }
        }
        std::rotate(from, next, next + 1);
        this->loop(line.loops[done].id, line.loops[done].name, line.loops[done].p);
    }
    Params music;
    music.bus = kBus_Music;
    for (const Cue *cue : line.held) {
        const Command &c = cue->command;
        this->fire(c.patch, c.note, c.vel == c.vel ? c.vel : 0.7, cue->time + c.dur - t, c.ov.get(),
                   c.p ? c.p.get() : &music);
    }
}

void SoundEngine::State::process(float *outL, float *outR, int frames)
{
    const auto t0 = std::chrono::steady_clock::now();
    int pos       = 0;
    while (pos < frames) {
        while (!heap.empty() && heap[0].t <= now) {
            const int event = this->popEvent();
            this->runEvent(events[event]);
            freeEvents.push_back(event);
        }
        int n = std::min(frames - pos, CTL);
        if (tl.playing && cues) {
            const std::vector<Cue> &list = cues->cues;
            while (tl.idx < list.size() && list[tl.idx].time <= tl.pos + 0.5 * ISR) {
                this->run(const_cast<Command &>(list[tl.idx++].command));
            }
            if (tl.idx < list.size()) {
                const double d = ceil((list[tl.idx].time - tl.pos) * SR);
                if (d < n) {
                    n = d < 1 ? 1 : Int(d);
                }
            }
        }
        if (!heap.empty()) {
            const double d = ceil(heap[0].t - now);
            if (d < n) {
                n = d < 1 ? 1 : Int(d);
            }
        }
        this->renderChunk(n);
        for (int i = 0; i < n; i++) {
            outL[pos + i] = OL[i].v;
            outR[pos + i] = OR[i].v;
        }
        pos += n;
        now += n;
        if (tl.playing) {
            tl.pos += n * ISR;
        }
    }
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    stat.tSum += ms;
    stat.tMax = std::max(stat.tMax, ms);
    stat.blocks++;
    stat.frames += frames;
}

// }}}

// {{{ Notes

Voice *SoundEngine::State::allocVoice()
{
    Voice *best = &voices[0];
    double low  = INFINITY;
    for (Voice &v : voices) {
        if (!v.alive) {
            return &v;
        }
        // steal the quietest, a releasing one first; one that just started is quiet too, and is the last choice
        const double s = v.amp + (v.e1.st == 4 ? 0 : 10) + (v.age < 0.25 ? 100 : 0);
        if (s < low) {
            low  = s;
            best = &v;
        }
    }
    this->freeSource(*best);
    return best;
}

Modal *SoundEngine::State::allocModal()
{
    Modal *best = &modals[0];
    double low  = INFINITY;
    for (Modal &v : modals) {
        if (!v.alive) {
            return &v;
        }
        if (v.life < low) {
            low  = v.life;
            best = &v;
        }
    }
    this->freeSource(*best);
    return best;
}

/* What every sound accepts : gain, pan, rev, del, cho, bus, and a position */
void SoundEngine::State::applyMix(Source &s, const Params &p)
{
    if (p.has(Q(gain))) {
        s.gain *= p.v[Q(gain)];
    }
    if (p.has(Q(pan))) {
        s.pan = Clamp(p.v[Q(pan)], -1, 1);
    }
    s.rev = p.get(Q(rev), s.rev);
    s.del = p.get(Q(del), s.del);
    s.cho = p.get(Q(cho), s.cho);
    if (p.bus != kNone) {
        s.bus = p.bus;
    }
    this->place(s, p);
}

/* |ov| changes numbers of the patch for this note, |p| places it */
Voice *SoundEngine::State::fire(uint64_t patch, const Note &note, double vel, double dur, const Ov *ov,
                                const Params *p)
{
    const Patch *pt = this->findPatch(patch);
    if (!pt) {
        return nullptr;
    }
    Voice *v = this->allocVoice();
    this->start(*v, *pt, Clamp(note.isFrequency ? note.value : Mtof(note.value), 8, NYQ), vel, dur, ov);
    if (p) {
        this->applyMix(*v, *p);
    }
    return v;
}

void SoundEngine::State::strike(double freq, const Material &mat, double hard, double amp, double decayScale,
                                const Params &p)
{
    Modal *v = this->allocModal();
    this->start(*v, freq, mat, hard, amp, decayScale);
    this->applyMix(*v, p);
}

// }}}

// {{{ Hits : one shot sounds, by name

/* |ov| and |notes| are for the notes and the chords */
void SoundEngine::State::hit(int name, Params p, const Ov *ov, const std::vector<Note> *notes)
{
    if (name >= kHit_Click && name <= kHit_Data && p.bus == kNone) {
        p.bus = kBus_Ui;
    }

    switch (name) {
        case kHit_Impact: {
            const double k = Clamp(p.get(Q(intensity), 0.6), 0.02, 1.5), size = Clamp(p.get(Q(size), 0.5), 0, 1);
            const Material *mat = p.material != kNone ? &MATERIALS[p.material] : nullptr;
            const double tune   = pow(2, (0.5 - size) * 2.4) * (1 + rng.bi() * 0.06);
            if (mat) {
                this->strike(mat->f * tune, *mat, 0.25 + 0.75 * Min(1, k), mat->amp * pow(k, 1.3),
                             0.6 + size * 0.8, p);
            }
            // the body of the hit : a low thump, and the noise of the contact
            const double body = (mat ? mat->body : 1) * pow(Min(1, k), 1.3) * 0.6;
            const Ov thump{ { P(d), 0.08 + 0.22 * size }, { P(pEnv), 12 + 20 * k }, { P(cut), 300 + 1500 * k } };
            this->fire(Hash("thump"), Note{ (55 + 90 * (1 - size)) * (1 + rng.bi() * 0.08), true }, body, 0,
                       &thump, &p);
            this->fire(Hash("burst"), 60, Min(1, k * k) * (mat ? 0.25 : 0.5), 0,
                       Ov{ { P(ft), kF_LP }, { P(cut), 500 + 7000 * k * k }, { P(d), 0.02 + 0.05 * size } }, p);
            break;
        }
        case kHit_Ring: {
            const Material &mat = MATERIALS[p.material != kNone ? p.material : kMaterial_Bell];
            const double k      = Clamp(p.get(Q(intensity), 0.6), 0.02, 1);
            this->strike(p.get(Q(pitch), mat.f), mat, 0.3 + 0.6 * k, mat.amp * k, p.get(Q(decay), 1), p);
            break;
        }
        case kHit_Boom:
        case kHit_Explosion: {
            double k = Clamp(p.get(Q(intensity), 0.8), 0.05, 1.5);
            const Ov boom{ { P(d), 0.8 + 1.4 * k } };
            this->fire(Hash("boom"), Note{ 48 - 10 * Min(1, k), true }, Min(1, k), 0, &boom, &p);
            this->fire(Hash("burst"), 60, Min(1, k) * 0.9, 0,
                       Ov{ { P(color), kN_Brown }, { P(ft), kF_LP }, { P(cut), 900 + 2500 * k },
                           { P(d), 0.5 + k }, { P(rev), 0.5 } },
                       p);
            this->fire(Hash("burst"), 60, Min(1, k) * 0.5, 0,
                       Ov{ { P(ft), kF_BP }, { P(cut), 2800 }, { P(res), 0.6 }, { P(d), 0.12 },
                           { P(rev), 0.4 } },
                       p);
            if (name == kHit_Boom) {
                break;
            }
            k = Clamp(p.get(Q(intensity), 0.8), 0.05, 1);
            // debris
            for (int i = 0; i < 5; i++) {
                const double when = 0.08 + rng() * 0.5;
                Params q{ { Q(intensity), k * rng.range(0.15, 0.4) }, { Q(size), rng() },
                          { Q(pan), rng.bi() * 0.8 }, { Q(rev), 0.4 } };
                q.material = kMaterial_Stone;
                q.bus      = p.bus;
                this->afterHit(when, kHit_Impact, q);
            }
            break;
        }
        case kHit_Whoosh: {
            const double k = Clamp(p.get(Q(intensity), 0.6), 0.05, 1), dur = p.get(Q(dur), 0.5);
            this->fire(Hash("whoosh"), 60, k, 0,
                       Ov{ { P(a), dur * 0.55 }, { P(d), dur * 0.6 }, { P(fa), dur * 0.55 }, { P(fd), dur * 0.6 },
                           { P(cut), 350 + 500 * k }, { P(l2r), 0.9 / dur } },
                       p);
            break;
        }
        case kHit_Riser: {
            const double dur = p.get(Q(dur), 2), k = Clamp(p.get(Q(intensity), 0.7), 0.05, 1);
            this->fire(Hash("riser"), p.get(Q(note), 45), k, dur, Ov{ { P(a), dur }, { P(fa), dur } }, p);
            break;
        }
        case kHit_Fall: {
            const double dur = p.get(Q(dur), 1);
            this->fire(Hash("fall"), p.get(Q(note), 81), Clamp(p.get(Q(intensity), 0.6), 0.05, 1), 0,
                       Ov{ { P(d), dur }, { P(fd), dur } }, p);
            break;
        }
        case kHit_Subdrop: {
            const Ov drop{ { P(d), 1.6 }, { P(pEnv), -18 }, { P(pDec), 0.6 }, { P(cut), 300 }, { P(rev), 0.2 } };
            this->fire(Hash("thump"), Note{ 90, true }, Clamp(p.get(Q(intensity), 0.9), 0, 1), 0, &drop, &p);
            break;
        }
        case kHit_Zap:
            this->fire(Hash("zap"), p.get(Q(note), 72) + rng.bi() * 2, Clamp(p.get(Q(intensity), 0.6), 0.05, 1),
                       0, nullptr, p);
            break;
        case kHit_Glass: {
            const double k = Clamp(p.get(Q(intensity), 0.7), 0.05, 1);
            for (int i = 0; i < 6; i++) {
                const double when = i * 0.012 + rng() * 0.05;
                Params q{ { Q(pitch), rng.range(1400, 5200) }, { Q(intensity), k * rng.range(0.3, 0.8) },
                          { Q(decay), 0.5 }, { Q(pan), p.get(Q(pan), 0) + rng.bi() * 0.3 } };
                for (const int axis : { Q(x), Q(y), Q(z) }) {
                    if (p.has(axis)) {
                        q.set(axis, p.v[axis]);
                    }
                }
                q.placed   = p.placed;
                q.material = kMaterial_Glass;
                q.bus      = p.bus;
                this->afterHit(when, kHit_Ring, q);
            }
            this->fire(Hash("burst"), 60, k * 0.6, 0, Ov{ { P(ft), kF_HP }, { P(cut), 3500 }, { P(d), 0.09 } }, p);
            break;
        }
        case kHit_Splash: {
            const double k = Clamp(p.get(Q(intensity), 0.6), 0.05, 1);
            this->fire(Hash("burst"), 60, k, 0,
                       Ov{ { P(gain), 1.4 }, { P(color), kN_Pink }, { P(a), 0.01 }, { P(d), 0.25 + 0.3 * k },
                           { P(cut), 1800 }, { P(res), 0.6 }, { P(envAmt), -1.5 }, { P(fd), 0.3 }, { P(fs), 1 } },
                       p);
            for (int i = 0; i < 4 + k * 6; i++) {
                const double when = 0.02 + rng() * 0.3, f = rng.range(500, 2200), vel = k * rng.range(0.2, 0.6);
                this->afterFire(when, Hash("bubble"), Note{ f, true }, vel, Ov{ { P(d), rng.range(0.02, 0.07) } },
                                p);
            }
            break;
        }
        case kHit_Pop: {
            const Note note{ p.get(Q(pitch), 900) * (1 + rng.bi() * 0.2), true };
            this->fire(Hash("bubble"), note, Clamp(p.get(Q(intensity), 0.6), 0.05, 1), 0, nullptr, &p);
            break;
        }
        case kHit_Thunder: {
            const double k = Clamp(p.get(Q(intensity), 0.8), 0.1, 1);
            this->fire(Hash("burst"), 60, k, 0,
                       Ov{ { P(color), kN_Brown }, { P(a), 0.02 }, { P(d), 3.5 }, { P(ft), kF_LP }, { P(cut), 260 },
                           { P(envAmt), 2.5 }, { P(fa), 0.005 }, { P(fd), 0.8 }, { P(rev), 0.7 }, { P(gain), 1.1 } },
                       p);
            this->fire(Hash("burst"), 60, k * 0.6, 0,
                       Ov{ { P(ft), kF_BP }, { P(cut), 1500 }, { P(res), 0.5 }, { P(d), 0.25 }, { P(rev), 0.6 } },
                       p);
            break;
        }
        case kHit_Horn: {
            const double n = p.get(Q(note), 57), d = p.get(Q(dur), 0.35);
            this->fire(Hash("horn"), n, 0.7, d, nullptr, p);
            this->fire(Hash("horn"), n + 4, 0.6, d, nullptr, p);
            break;
        }
        // --- interface
        case kHit_Click:
            this->fire(Hash("click"), 60, 0.7, 0, nullptr, p);
            this->fire(Hash("tick"), 92, 0.35, 0, nullptr, p);
            break;
        case kHit_Tick:
            this->fire(Hash("tick"), p.get(Q(note), 96), p.get(Q(intensity), 0.5), 0, nullptr, p);
            break;
        case kHit_Hover:
            this->fire(Hash("blip"), 96, 0.18, 0, Ov{ { P(d), 0.025 } }, p);
            break;
        case kHit_Blip:
            this->fire(Hash("blip"), p.get(Q(note), 84), p.get(Q(intensity), 0.6), 0, nullptr, p);
            break;
        case kHit_Toggle:
            this->fire(Hash("tick"), p.off ? 76 : 88, 0.6, 0, Ov{ { P(d), 0.03 } }, p);
            break;
        case kHit_Select:
            this->fire(Hash("blip"), 79, 0.5, 0, Ov{ { P(d), 0.05 } }, p);
            this->afterFire(0.05, Hash("blip"), 86, 0.5, Ov{ { P(d), 0.08 } }, p);
            break;
        case kHit_Confirm:
            this->fire(Hash("blip"), 76, 0.55, 0, Ov{ { P(d), 0.09 } }, p);
            this->afterFire(0.07, Hash("blip"), 83, 0.55, Ov{ { P(d), 0.09 } }, p);
            this->afterFire(0.14, Hash("blip"), 88, 0.6, Ov{ { P(d), 0.22 }, { P(rev), 0.25 } }, p);
            break;
        case kHit_Deny:
        case kHit_Error:
            this->fire(Hash("beep"), 52, 0.6, 0.09, Ov{ { P(cut), 900 } }, p);
            this->afterFire(0.12, Hash("beep"), 49, 0.6, Ov{ { P(cut), 900 }, { P(dur), 0.16 } }, p);
            break;
        case kHit_Notify:
            this->fire(Hash("bell"), 84, 0.5, 0, Ov{ { P(d), 0.9 }, { P(gain), 0.2 } }, p);
            this->afterFire(0.11, Hash("bell"), 91, 0.45, Ov{ { P(d), 1.2 }, { P(gain), 0.2 } }, p);
            break;
        case kHit_Type: {
            const double vel = rng.range(0.3, 0.55);
            this->fire(Hash("click"), 60, vel, 0, Ov{ { P(cut), rng.range(1800, 3200) } }, p);
            break;
        }
        case kHit_Beep:
            this->fire(Hash("beep"), p.get(Q(note), 81), p.get(Q(intensity), 0.6), p.get(Q(dur), 0.08), nullptr, p);
            break;
        case kHit_Ping: {
            // a sonar or radar contact
            const double k = p.get(Q(intensity), 0.6), n = p.get(Q(note), 88);
            this->fire(Hash("tone"), n, k, 0,
                       Ov{ { P(a), 0.002 }, { P(d), 0.5 }, { P(s), 0 }, { P(rev), 0.55 }, { P(del), 0.25 },
                           { P(pEnv), 0.6 }, { P(pDec), 0.03 } },
                       p);
            this->fire(Hash("tone"), n + 12.1, k * 0.25, 0,
                       Ov{ { P(a), 0.002 }, { P(d), 0.2 }, { P(s), 0 }, { P(rev), 0.5 } }, p);
            break;
        }
        case kHit_Alarm: {
            // one cycle of an alarm : severity 0 (advisory) to 1 (critical)
            const double sv = Clamp(p.get(Q(severity), 0.6), 0, 1);
            if (sv < 0.34) {
                this->fire(Hash("tone"), 81, 0.5, 0.12, nullptr, p);
                this->afterFire(0.2, Hash("tone"), 81, 0.5, Ov{ { P(dur), 0.12 } }, p);
            } else if (sv < 0.67) {
                this->fire(Hash("beep"), 77, 0.6, 0.16, Ov{ { P(cut), 2600 } }, p);
                this->afterFire(0.22, Hash("beep"), 72, 0.6, Ov{ { P(dur), 0.22 }, { P(cut), 2600 } }, p);
            } else {
                for (int i = 0; i < 3; i++) {
                    this->afterFire(i * 0.16, Hash("beep"), 86, 0.7,
                                    Ov{ { P(dur), 0.09 }, { P(cut), 5000 }, { P(pw), 0.3 }, { P(rev), 0.15 } }, p);
                }
            }
            break;
        }
        case kHit_Static:
            this->fire(Hash("static"), 60, p.get(Q(intensity), 0.5), p.get(Q(dur), 0.25), nullptr, p);
            break;
        case kHit_Data: {
            // a burst of digital chatter
            const int cnt = std::min(Int(p.get(Q(count), 6)), kMaxEvents + 0);
            for (int i = 0; i < cnt; i++) {
                const int note   = 84 + rng.integer(24);
                const double vel = rng.range(0.2, 0.45);
                this->afterFire(i * 0.035, Hash("chirp"), note, vel, Ov{ { P(d), 0.03 } }, p);
            }
            break;
        }
        // --- music, one shots
        case kHit_Note:
            this->fire(p.patch ? p.patch : Hash("bell"), p.get(Q(note), 72), p.get(Q(vel), 0.7), p.get(Q(dur), 0),
                       ov, p);
            break;
        case kHit_Chord: {
            static const Note TRIAD[] = { { 60 }, { 64 }, { 67 } };
            const Note *list          = notes ? notes->data() : TRIAD;
            const int count           = notes ? static_cast<int>(notes->size()) : 3;
            Ov held{ { P(dur), p.get(Q(dur), 2) } };
            if (ov) {
                held.merge(*ov);
            }
            for (int i = 0; i < count; i++) {
                this->afterFire(i * p.get(Q(strum), 0), p.patch ? p.patch : Hash("pad"), list[i],
                                p.get(Q(vel), 0.6), held, p);
            }
            break;
        }
    }
}

// }}}

// {{{ Loops : sounds that last, driven by parameters

Loop *SoundEngine::State::findLoop(const Id &id)
{
    for (Loop *s : loopList) {
        if (s->named && s->id == id) {
            return s;
        }
    }
    return nullptr;
}

Loop *SoundEngine::State::makeLoop(int name, const Params &p)
{
    const uint32_t seed = this->newSeed();
    if (name == kNone) {
        return nullptr;
    }
    auto slot = std::find_if(loopPool.begin(), loopPool.end(), [](const Loop &l) { return !l.used; });
    if (slot == loopPool.end()) {
        return nullptr;
    }
    Loop *s                   = &*slot;
    static_cast<Source &>(*s) = Source();
    s->used = s->alive = true;
    if (name == kLoop_Engine) {
        s->type         = Loop::kType_Motor;
        s->wantsDoppler = true;
        this->init(s->motor, p.motor, seed);
    } else if (name == kLoop_Grains) {
        s->type = Loop::kType_Cloud;
        this->init(s->cloud, p.grains, seed);
    } else {
        s->type         = Loop::kType_Tex;
        s->wantsDoppler = name == kLoop_Siren || name == kLoop_Emotor || name == kLoop_Horn;
        this->init(s->tex, name, seed);
    }
    return s;
}

/* Starts the loop of this id, or changes the one that plays */
Loop *SoundEngine::State::loop(const Id &id, int name, const Params &p)
{
    Loop *old = this->findLoop(id);
    if (old && !old->dying) {
        return this->loopSet(id, p);
    }
    Loop *s = this->makeLoop(name, p);
    if (!s) {
        return nullptr;
    }
    if (old) {
        old->named = false;
    }
    s->id       = id;
    s->named    = true;
    s->bus      = p.bus != kNone ? p.bus : 0;
    s->fade     = 0;
    s->fadeTo   = 1;
    s->fadeTime = p.get(Q(fade), 0.15);
    loopList.push_back(s);
    return this->loopSet(id, p);
}

Loop *SoundEngine::State::loopSet(const Id &id, const Params &p)
{
    Loop *s = this->findLoop(id);
    if (!s) {
        return nullptr;
    }
    s->set(p);
    s->gain = p.get(Q(gain), s->gain);
    if (p.has(Q(pan))) {
        s->pan = Clamp(p.v[Q(pan)], -1, 1);
    }
    s->rev = p.get(Q(rev), s->rev);
    s->del = p.get(Q(del), s->del);
    this->place(*s, p);
    return s;
}

void SoundEngine::State::loopStop(const Id &id, double fade)
{
    if (Loop *s = this->findLoop(id)) {
        this->loopStop(*s, fade);
    }
}

void SoundEngine::State::loopStop(Loop &s, double fade)
{
    s.dying    = true;
    s.fadeTo   = 0;
    s.fadeTime = fade == fade ? fade : 0.3;
    s.named    = false;
}

// }}}

// {{{ Groups : what fades together (an ambience, a score)

Group *SoundEngine::State::makeGroup(double fadeIn)
{
    for (Group &g : groups) {
        /* A sound that is ending can still follow it */
        bool followed = g.used;
        for (const Voice &v : voices) {
            followed |= v.alive && v.grp == &g;
        }
        for (const Loop *s : loopList) {
            followed |= s->grp == &g;
        }
        for (const Ambience &a : ambiences) {
            followed |= (a.used || a.pending) && a.grp == &g;
        }
        if (followed) {
            continue;
        }
        g      = Group();
        g.g    = fadeIn > 0 ? 0 : 1;
        g.to   = 1;
        g.time = fadeIn != 0 ? fadeIn : 0.01;
        g.used = true;
        groupList.push_back(&g);
        return &g;
    }
    return nullptr;
}

void SoundEngine::State::tickGroups(double dt)
{
    for (int i = static_cast<int>(groupList.size()) - 1; i >= 0; i--) {
        Group &g = *groupList[i];
        if (g.g != g.to) {
            const double step = dt / Max(0.005, g.time);
            g.g               = g.to > g.g ? Min(g.to, g.g + step) : Max(g.to, g.g - step);
        } else if (g.to == 0) {
            if (Ambience *a = g.ambience) {
                for (int k = 0; k < a->idCount; k++) {
                    this->loopStop(a->ids[k], 0.01);
                }
                ambs.erase(std::remove(ambs.begin(), ambs.end(), a), ambs.end());
                a->used = false;
            }
            g.used       = false;
            groupList[i] = groupList.back();
            groupList.pop_back();
        }
    }
}

void SoundEngine::State::releaseGroup(Group *grp)
{
    for (Voice &v : voices) {
        if (v.alive && v.grp == grp) {
            v.release();
        }
    }
}

// }}}

// {{{ Ambiences : loops and random events that make a place

Voice *SoundEngine::State::afire(Ambience &a, uint64_t patch, double note, double vel, double dur, const Ov *ov,
                                 const Params *p)
{
    Voice *v = this->fire(patch, Note{ note, false }, vel * a.level, dur, ov, p);
    if (v) {
        v->bus = kBus_Amb;
        v->grp = a.grp;
    }
    return v;
}

void SoundEngine::State::emit(Ambience &a, int kind)
{
    switch (kind) {
        case kEmit_NightPass: {
            const double vel = rng.range(0.25, 0.6);
            const Ov ov{ { P(cut), rng.range(300, 600) }, { P(l2r), rng.range(0.5, 1.1) },
                         { P(a), rng.range(0.35, 0.7) } };
            this->afire(a, Hash("pass"), 60, vel, 0, &ov, nullptr);
            break;
        }
        case kEmit_NightWail: {
            const double note = rng.pick({ 62, 64, 65 }), dur = rng.range(4, 8);
            const Params p{ { Q(pan), rng.bi() * 0.8 }, { Q(gain), 0.6 } };
            this->afire(a, Hash("wail"), note, 0.3, dur, nullptr, &p);
            break;
        }
        case kEmit_NightHorn: {
            const double n = rng.pick({ 55, 57, 60 }), pan = rng.bi() * 0.9, d = rng.range(0.15, 0.6);
            const Ov ov{ { P(cut), 900 }, { P(rev), 0.7 } };
            const Params p{ { Q(pan), pan }, { Q(gain), 0.5 } };
            this->afire(a, Hash("horn"), n, 0.35, d, ov, p);
            this->afire(a, Hash("horn"), n + 4, 0.3, d, ov, p);
            break;
        }
        case kEmit_DayPass: {
            const double vel = rng.range(0.3, 0.7);
            const Ov ov{ { P(cut), rng.range(350, 700) }, { P(l2r), rng.range(0.6, 1.3) } };
            this->afire(a, Hash("pass"), 60, vel, 0, &ov, nullptr);
            break;
        }
        case kEmit_DayHorn: {
            const double n = rng.pick({ 55, 57, 60, 62 }), pan = rng.bi() * 0.9, d = rng.range(0.12, 0.5);
            const Ov ov{ { P(cut), 1100 }, { P(rev), 0.6 } };
            const Params p{ { Q(pan), pan }, { Q(gain), 0.55 } };
            this->afire(a, Hash("horn"), n, 0.4, d, ov, p);
            this->afire(a, Hash("horn"), n + 4, 0.35, d, ov, p);
            break;
        }
        case kEmit_Console: {
            // consoles : a few quiet notes
            const int n      = rng.integer(3) + 1;
            const double pan = rng.bi() * 0.8, base = rng.pick({ 84, 86, 89, 91, 93 });
            for (int i = 0; i < n; i++) {
                if (Event *e = this->after(i * 0.09)) {
                    e->type     = Event::kType_Console;
                    e->ambience = &a;
                    e->note     = Note{ base, false };
                    e->x        = i;
                    e->p        = Params{ { Q(pan), pan } };
                    a.pending++;
                }
            }
            break;
        }
        case kEmit_Relay:
            this->afire(a, Hash("click"), 60, 0.25, 0, Ov{ { P(cut), 1500 }, { P(rev), 0.25 } },
                        Params{ { Q(pan), rng.bi() } });
            break;
        case kEmit_Radio: {
            const double dur = rng.range(0.15, 0.6);
            this->afire(a, Hash("static"), 60, 0.18, dur, Ov{ { P(rev), 0.2 } },
                        Params{ { Q(pan), rng.bi() * 0.7 } });
            break;
        }
        case kEmit_Chirp: {
            const int note = 96 + rng.integer(18);
            this->afire(a, Hash("chirp"), note, 0.07, 0, Ov{ { P(d), 0.02 }, { P(rev), 0.3 } },
                        Params{ { Q(pan), rng.bi() } });
            break;
        }
        case kEmit_Tick:
            this->afire(a, Hash("tick"), 100, 0.12, 0, Ov{ { P(rev), 0.4 } }, Params{ { Q(pan), rng.bi() } });
            break;
        case kEmit_SpaceStatic: {
            const double dur = rng.range(0.2, 0.9);
            const Ov ov{ { P(cut), rng.range(1500, 5000) }, { P(rev), 0.4 } };
            this->afire(a, Hash("static"), 60, 0.12, dur, ov, Params{ { Q(pan), rng.bi() } });
            break;
        }
        case kEmit_SpaceTone: {
            const double note = rng.pick({ 93, 96, 98 });
            this->afire(a, Hash("tone"), note, 0.12, 0,
                        Ov{ { P(a), 0.003 }, { P(d), 0.7 }, { P(s), 0 }, { P(rev), 0.7 }, { P(del), 0.4 } },
                        Params{ { Q(pan), rng.bi() * 0.6 } });
            break;
        }
        case kEmit_Thunder: {
            Params p{ { Q(intensity), rng.range(0.3, 0.8) * a.level }, { Q(pan), rng.bi() * 0.6 } };
            p.bus = kBus_Amb;
            this->hit(kHit_Thunder, p);
            break;
        }
        case kEmit_Birds: {
            // birds : short FM phrases
            const int n = 2 + rng.integer(5), base = 96 + rng.integer(14);
            const double pan = rng.bi() * 0.9, gap = rng.range(0.07, 0.16), step = rng.pick({ -2, 0, 2, 3 });
            for (int i = 0; i < n; i++) {
                if (Event *e = this->after(i * gap)) {
                    e->type     = Event::kType_Bird;
                    e->ambience = &a;
                    e->note     = Note{ static_cast<double>(base), false };
                    e->step     = step;
                    e->x        = i;
                    e->p        = Params{ { Q(pan), pan } };
                    a.pending++;
                }
            }
            break;
        }
        case kEmit_Insects:
            this->afire(a, Hash("tone"), 109, 0.03, 0, Ov{ { P(a), 0.002 }, { P(d), 0.03 }, { P(s), 0 } },
                        Params{ { Q(pan), 0.6 } });
            break;
    }
}

void SoundEngine::State::ambTick(Ambience &a, double dt)
{
    for (int i = 0; i < a.emitCount; i++) {
        auto &e = a.emit[i];
        e.t -= dt;
        if (e.t <= 0) {
            e.t = rng.range(e.min, e.max);
            if (!a.dying) {
                this->emit(a, e.kind);
            }
        }
    }
}

void SoundEngine::State::ambLoop(Ambience &a, int name, Params p)
{
    char id[16];
    snprintf(id, sizeof(id), "amb%u", ambSeq++);
    p.bus = kBus_Amb;
    p.set(Q(fade), 0.01);
    if (Loop *s = this->loop(Id(id), name, p)) {
        s->grp             = a.grp;
        a.ids[a.idCount++] = Id(id);
    }
}

void SoundEngine::State::every(Ambience &a, double min, double max, int kind)
{
    auto &e = a.emit[a.emitCount++];
    e.t     = rng.range(min * 0.3, max);
    e.min   = min;
    e.max   = max;
    e.kind  = kind;
}

/* Replaces the ambience (kNone : none), with a cross fade. |level| and |fade| (seconds) can be NaN */
void SoundEngine::State::ambience(int name, double level, double fade)
{
    if (fade != fade) {
        fade = 2;
    }
    if (name != kNone && !ambs.empty() && ambs.back()->name == name && !ambs.back()->dying) {
        Ambience &a = *ambs.back();
        if (level == level) {
            a.level     = level;
            a.grp->to   = level;
            a.grp->time = fade;
        }
        return;
    }
    for (Ambience *a : ambs) {
        if (!a->dying) {
            a->dying         = true;
            a->grp->to       = 0;
            a->grp->time     = fade;
            a->grp->ambience = a;
        }
    }
    if (name == kNone) {
        return;
    }

    auto slot  = std::find_if(ambiences.begin(), ambiences.end(),
                              [](const Ambience &a) { return !a.used && !a.pending; });
    Group *grp = slot != ambiences.end() ? this->makeGroup(fade) : nullptr;
    if (!grp) {
        return;
    }
    Ambience &a = *slot;
    a           = Ambience();
    a.used      = true;
    a.name      = name;
    a.level     = level == level ? level : 1;
    a.grp       = grp;
    grp->to     = a.level;

    switch (name) {
        case kAmb_CityNight:
            this->ambLoop(a, kLoop_Traffic, { { Q(level), 0.55 } });
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.12 } });
            this->ambLoop(a, kLoop_Hum, { { Q(freq), 60 }, { Q(level), 0.06 }, { Q(buzz), 0.5 }, { Q(pan), -0.5 } });
            this->every(a, 3, 9, kEmit_NightPass);
            this->every(a, 14, 40, kEmit_NightWail);
            this->every(a, 7, 22, kEmit_NightHorn);
            break;
        case kAmb_CityDay:
            this->ambLoop(a, kLoop_Traffic, { { Q(level), 0.8 } });
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.08 } });
            this->every(a, 1.5, 5, kEmit_DayPass);
            this->every(a, 5, 14, kEmit_DayHorn);
            break;
        case kAmb_ControlRoom:
            this->ambLoop(a, kLoop_Room, { { Q(level), 0.55 } });
            this->ambLoop(a, kLoop_Hum, { { Q(freq), 60 }, { Q(level), 0.05 }, { Q(buzz), 0.2 } });
            this->every(a, 2, 7, kEmit_Console);
            this->every(a, 5, 16, kEmit_Relay);
            this->every(a, 9, 30, kEmit_Radio);
            break;
        case kAmb_DataCenter:
            this->ambLoop(a, kLoop_Room, { { Q(level), 0.9 } });
            this->ambLoop(a, kLoop_Hum, { { Q(freq), 60 }, { Q(level), 0.09 }, { Q(buzz), 0.6 } });
            this->ambLoop(a, kLoop_Static, { { Q(level), 0.05 }, { Q(tone), 5200 } });
            this->every(a, 0.4, 2.5, kEmit_Chirp);
            break;
        case kAmb_Lab:
            this->ambLoop(a, kLoop_Room, { { Q(level), 0.4 } });
            this->ambLoop(a, kLoop_Hum, { { Q(freq), 50 }, { Q(level), 0.04 }, { Q(buzz), 0.1 } });
            this->every(a, 6, 18, kEmit_Tick);
            break;
        case kAmb_Space: {
            this->ambLoop(a, kLoop_Room, { { Q(level), 0.3 } });
            Params p{ { Q(density), 5 }, { Q(size), 0.9 }, { Q(pitch), 0.25 }, { Q(jitter), 0.1 },
                      { Q(level), 0.16 }, { Q(rev), 0.7 } };
            p.grains = kGrain_Voice;
            this->ambLoop(a, kLoop_Grains, p);
            this->every(a, 8, 25, kEmit_SpaceStatic);
            this->every(a, 12, 35, kEmit_SpaceTone);
            break;
        }
        case kAmb_Wind:
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.5 } });
            break;
        case kAmb_Rain:
            this->ambLoop(a, kLoop_Rain, { { Q(level), 0.65 } });
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.2 } });
            this->every(a, 18, 50, kEmit_Thunder);
            break;
        case kAmb_Ocean:
            this->ambLoop(a, kLoop_Ocean, { { Q(level), 0.7 } });
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.25 } });
            break;
        case kAmb_Forest:
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.22 } });
            this->every(a, 1.5, 6, kEmit_Birds);
            this->every(a, 0.2, 0.5, kEmit_Insects);
            break;
        case kAmb_Fire:
            this->ambLoop(a, kLoop_Fire, { { Q(level), 0.6 } });
            this->ambLoop(a, kLoop_Wind, { { Q(speed), 0.08 } });
            break;
        case kAmb_Room:
            this->ambLoop(a, kLoop_Room, { { Q(level), 0.4 } });
            break;
    }
    ambs.push_back(&a);
}

// }}}

// {{{ Scores : generated music, with a level (0 to 1) that brings the layers in

/* A note of the score : the length is in steps (sixteenths) */
void SoundEngine::State::sp(uint64_t patch, double note, double vel, double steps, const Ov *ov, double pan)
{
    Voice *v = this->fire(patch, Note{ note, false }, vel, steps * 15 / seq.bpm, ov, nullptr);
    if (v) {
        v->bus = kBus_Music;
        v->grp = seq.grp;
        if (pan == pan) {
            v->pan = pan;
        }
    }
}

void SoundEngine::State::step(int i, double lvl)
{
    const int b = i & 15, bar = i >> 4;
    Rng &r = seq.rng;

    switch (seq.name) {
        // a low pulse, a cluster that doesn't resolve, a heartbeat, then everything tightens
        case kScore_Tension: {
            if ((i & 31) == 0) {
                this->sp(Hash("sub"), 26, 0.45 + 0.3 * lvl, 32);
                const Ov cut{ { P(cut), 500 + 1500 * lvl } };
                this->sp(Hash("pad"), 50, 0.35 + 0.3 * lvl, 33, cut, -0.3);
                this->sp(Hash("pad"), 51, 0.3 + 0.3 * lvl, 33, cut, 0.3);
                this->sp(Hash("pad"), 57, 0.3 + 0.3 * lvl, 33, cut);
                if (lvl > 0.5) {
                    this->sp(Hash("choir"), 62 + (bar & 2 ? 1 : 0), 0.3 * lvl, 30);
                }
            }
            if (lvl > 0.15) {
                const bool fast = lvl > 0.6;
                if (fast || (b & 1) == 0) {
                    const int oct = fast && (b & 3) == 3 ? 12 : 0;
                    this->sp(Hash("bass"), 38 + oct, (0.4 + 0.4 * lvl) * ((b & 7) == 0 ? 1 : 0.75), 1.2,
                             Ov{ { P(cut), 160 + 900 * lvl * lvl } });
                }
            }
            if (lvl > 0.3 && (b == 0 || b == 3 || (lvl > 0.75 && (b == 8 || b == 11)))) {
                this->sp(Hash("kick"), 33, b == 0 || b == 8 ? 0.85 : 0.55, 2, Ov{ { P(cut), 800 } });
            }
            if (lvl > 0.45) {
                static const double ACCENTS[] = { 0.5, 0.2, 0.35, 0.2 };
                this->sp(Hash("hat"), 60, ACCENTS[b & 3] * (0.5 + 0.5 * lvl) * (0.8 + 0.2 * r()), 1, nullptr, 0.25);
            }
            if (lvl > 0.6 && (bar & 3) == 0 && b == 0) {
                const Ov slow{ { P(a), 3 } };
                this->sp(Hash("strings"), 62, 0.4, 60, slow);
                this->sp(Hash("strings"), 68, 0.35, 60, slow);
                this->sp(Hash("strings"), 75, 0.3, 60, slow);
            }
            if (lvl > 0.85) {
                if (b == 12) {
                    this->sp(Hash("clap"), 60, 0.6, 2);
                }
                if ((bar & 3) == 3 && b == 0) {
                    this->sp(Hash("riser"), 50, 0.5, 16, Ov{ { P(a), 2.3 }, { P(fa), 2.3 } });
                }
            }
            if ((b & 3) == 0 && r() < 0.05 + 0.08 * lvl) {
                const double note = r.pick({ 74, 75, 81, 86, 87 });
                this->sp(Hash("bell"), note, 0.3, 4, Ov{ { P(del), 0.5 } }, r.bi() * 0.6);
            }
            break;
        }
        // slow chords and bells that never repeat
        case kScore_Calm: {
            static const int ROOTS[] = { 0, 5, 3, 4 }, STEPS[] = { 0, 2, 4, 2 };
            const int d              = ROOTS[(bar >> 1) & 3];
            if ((i & 31) == 0) {
                this->sp(Hash("sub"), Deg(36, LYDIAN, d), 0.3, 32);
                for (const int k : { 0, 2, 4, 6 }) {
                    this->sp(Hash("pad"), Deg(48, LYDIAN, d + k), 0.42, 34, Ov{ { P(cut), 700 + 900 * lvl } },
                             (k - 3) * 0.2);
                }
                if (lvl > 0.6) {
                    this->sp(Hash("choir"), Deg(60, LYDIAN, d + 4), 0.3, 30);
                }
            }
            if ((b & 1) == 0 && r() < 0.2 + 0.2 * lvl) {
                const double note = Deg(72, PMAJOR, r.integer(8)) + (d == 5 ? -3 : 0), vel = r.range(0.25, 0.55);
                this->sp(Hash("bell"), note, vel, 4, nullptr, r.bi() * 0.7);
            }
            if ((b & 3) == 2 && r() < 0.08) {
                const double note = Deg(84, PMAJOR, r.integer(6));
                this->sp(Hash("glass"), note, 0.35, 4, nullptr, r.bi());
            }
            if (lvl > 0.5 && (b & 3) == 0) {
                this->sp(Hash("epiano"), Deg(60, LYDIAN, d + STEPS[(b >> 2) & 3]), 0.45, 4);
            }
            break;
        }
        // night drive : four on the floor, an octave bass, an arpeggio
        case kScore_Drive: {
            static const int ROOTS[] = { 0, 5, 2, 6 }, ARP[] = { 0, 2, 4, 7, 4, 2, 7, 4 },
                             LEAD[] = { 0, 2, 3, 2, 4, 1 };
            const int LEAD_STEPS    = 1 << 0 | 1 << 3 | 1 << 6 | 1 << 8 | 1 << 11 | 1 << 14;
            const int d             = ROOTS[bar & 3];
            const double root       = Deg(33, MINOR, d);
            if (b == 0) {
                for (const int k : { 0, 2, 4 }) {
                    this->sp(Hash("strings"), Deg(57, MINOR, d + k), 0.32 + 0.1 * lvl, 16,
                             Ov{ { P(cut), 1200 + 1600 * lvl } }, (k - 2) * 0.25);
                }
            }
            if (lvl > 0.05 && (b & 1) == 0) {
                this->sp(Hash("bass"), root + ((b & 3) == 2 ? 12 : 0), 0.55 + 0.2 * lvl, 1.6,
                         Ov{ { P(cut), 200 + 500 * lvl } });
            }
            if (lvl > 0.1 && (b & 3) == 0) {
                this->sp(Hash("kick"), 36, 0.9, 2);
            }
            if (lvl > 0.3 && (b == 4 || b == 12)) {
                this->sp(Hash("snare"), 50, 0.7, 2);
            }
            if (lvl > 0.2 && ((b & 3) == 2 || (lvl > 0.7 && (b & 1)))) {
                this->sp(Hash("hat"), 60, (b & 3) == 2 ? 0.55 : 0.25, 1, nullptr, 0.3);
            }
            if (lvl > 0.4) {
                this->sp(Hash("arp"), Deg(69, MINOR, d + ARP[b & 7]), 0.4 + 0.25 * lvl, 1.5,
                         Ov{ { P(cut), 1200 + 2500 * lvl } });
            }
            if (lvl > 0.8 && (bar & 4) && In(LEAD_STEPS, b)) {
                this->sp(Hash("lead"), Deg(81, PMINOR, LEAD[(b + bar * 5) % 6]), 0.5, b == 8 ? 5 : 2.5);
            }
            break;
        }
        // open chords that keep rising
        case kScore_Wonder: {
            static const int ROOTS[] = { 0, 5, 3, 4 }, STEPS[] = { 0, 2, 4, 6, 8, 6, 4, 2 };
            const int d              = ROOTS[bar & 3];
            if (b == 0) {
                this->sp(Hash("sub"), Deg(38, MAJOR, d), 0.3, 16);
                for (const int k : { 0, 4, 6, 8 }) {
                    this->sp(Hash("strings"), Deg(50, MAJOR, d + k), 0.3 + 0.12 * lvl, 17,
                             Ov{ { P(cut), 1500 + 2000 * lvl } }, (k - 4) * 0.12);
                }
                if (lvl > 0.6) {
                    this->sp(Hash("choir"), Deg(74, MAJOR, d + 2), 0.3, 16);
                }
            }
            if ((b & 1) == 0) {
                this->sp(Hash("epiano"), Deg(62, MAJOR, d + STEPS[(b >> 1) & 7]), 0.35 + 0.2 * lvl, 3, nullptr,
                         ((b >> 1) & 1) ? 0.3 : -0.3);
            }
            if (lvl > 0.3 && (b & 3) == 2 && r() < 0.5) {
                const double note = Deg(86, PMAJOR, r.integer(7));
                this->sp(Hash("bell"), note, 0.35, 4, nullptr, r.bi() * 0.6);
            }
            if (lvl > 0.7 && (b == 0 || b == 10)) {
                this->sp(Hash("kick"), 36, 0.6, 2, Ov{ { P(cut), 600 } });
            }
            if (lvl > 0.85 && (bar & 3) == 3 && b == 8) {
                this->sp(Hash("riser"), 62, 0.35, 8, Ov{ { P(a), 1.2 }, { P(fa), 1.2 } });
            }
            break;
        }
        case kScore_Action: {
            static const int ROOTS[] = { 0, 0, 5, 6 };
            const int STAB_STEPS     = 1 << 0 | 1 << 3 | 1 << 6 | 1 << 10 | 1 << 13;
            const int d              = ROOTS[bar & 3];
            const double root        = Deg(28, MINOR, d);
            if ((b & 3) == 0) {
                this->sp(Hash("kick"), 36, 0.95, 2);
            }
            if (lvl > 0.2 && (b == 4 || b == 12)) {
                this->sp(Hash("snare"), 50, 0.8, 2);
                if (lvl > 0.6) {
                    this->sp(Hash("clap"), 60, 0.4, 2);
                }
            }
            if (lvl > 0.1) {
                this->sp(Hash("hat"), 60, (b & 1) ? 0.25 : 0.5, 1, Ov{ { P(d), (b & 3) == 2 ? 0.12 : 0.03 } }, 0.3);
            }
            if ((b & 3) != 0) {
                this->sp(Hash("bass"), root + 12, 0.6 + 0.2 * lvl, 0.9,
                         Ov{ { P(cut), 300 + 1400 * lvl }, { P(res), 2.2 } });
            }
            if (lvl > 0.4 && In(STAB_STEPS, b)) {
                for (const int k : { 0, 2, 4 }) {
                    this->sp(Hash("stab"), Deg(64, MINOR, d + k), 0.5, 1.5, Ov{ { P(cut), 900 + 2500 * lvl } },
                             (k - 2) * 0.3);
                }
            }
            if (lvl > 0.5 && (bar & 3) == 3 && b >= 12) {
                this->sp(Hash("tom"), 50 - (b - 12) * 3, 0.7, 2, nullptr, (b - 13.5) * 0.3);
            }
            if (lvl > 0.75 && (bar & 7) == 7 && b == 0) {
                this->sp(Hash("riser"), 52, 0.5, 16, Ov{ { P(a), 1.7 }, { P(fa), 1.7 } });
            }
            if (lvl > 0.7 && (b & 1) == 0 && r() < 0.5) {
                this->sp(Hash("arp"), Deg(76, PMINOR, r.integer(6)), 0.4, 1.5);
            }
            break;
        }
        // no pulse : a drone and distant voices
        case kScore_Space: {
            static const int ROOTS[] = { 0, 0, 3, -2 };
            if ((i & 63) == 0) {
                const int d = ROOTS[(bar >> 2) & 3], root = 48 + d;
                this->sp(Hash("sub"), 24 + d, 0.4, 64);
                this->sp(Hash("choir"), root, 0.4, 66, Ov{ { P(a), 3 }, { P(r), 4 } }, -0.4);
                this->sp(Hash("choir"), root + 7, 0.35, 66, Ov{ { P(a), 4 }, { P(r), 4 } }, 0.4);
                if (lvl > 0.4) {
                    this->sp(Hash("pad"), root + 14, 0.35, 66, Ov{ { P(a), 5 }, { P(cut), 1200 } });
                }
            }
            if ((b & 3) == 0 && r() < 0.12 + 0.2 * lvl) {
                const double note = Deg(72, PMINOR, r.integer(9)), vel = r.range(0.2, 0.45);
                this->sp(Hash("glass"), note, vel, 6, nullptr, r.bi());
            }
            if (b == 8 && r() < 0.15 * lvl) {
                const double note = Deg(60, PMINOR, r.integer(5));
                this->sp(Hash("bell"), note, 0.3, 8, Ov{ { P(del), 0.5 } }, r.bi() * 0.5);
            }
            break;
        }
    }
}

void SoundEngine::State::seqStep(uint32_t id)
{
    if (id != seq.id || seq.name == kNone) {
        return;
    }
    seq.level += (seq.levelTo - seq.level) * 0.3;
    this->step(seq.step, seq.level);
    seq.step++;
    seq.next += 15 / seq.bpm * SR;
    if (Event *e = this->at(seq.next)) {
        e->type   = Event::kType_Step;
        e->serial = id;
    }
}

/* Starts a score (kNone : stops it), or changes the level of the one that plays */
void SoundEngine::State::score(int name, double level, double fade, double seed)
{
    const double lvl = Clamp(level == level ? level : 0.5, 0, 1);
    if (name != kNone && name == seq.name) {
        seq.levelTo = lvl;
        return;
    }
    if (seq.grp) {
        seq.grp->to   = 0;
        seq.grp->time = fade == fade ? fade : 1.5;
        this->releaseGroup(seq.grp);
    }
    seq.id++;
    seq.name = name;
    seq.grp  = nullptr;
    if (name == kNone) {
        return;
    }
    seq.bpm   = SCORE_BPM[name];
    seq.grp   = this->makeGroup(0);
    seq.level = seq.levelTo = lvl;
    seq.step                = 0;
    seq.rng.seed(seed == seed ? Int(seed) : 4242);
    seq.next   = now;
    delay.time = 45 / seq.bpm;
    if (Event *e = this->at(now)) {
        e->type   = Event::kType_Step;
        e->serial = seq.id;
    }
}

// }}}

// {{{ Meter

void SoundEngine::State::fft(f32 *re, f32 *im)
{
    const int n = RING_N;
    for (int i = 1, j = 0; i < n; i++) {
        int bit = n >> 1;
        for (; j & bit; bit >>= 1) {
            j ^= bit;
        }
        j ^= bit;
        if (i < j) {
            std::swap(re[i], re[j]);
            std::swap(im[i], im[j]);
        }
    }
    for (int len = 2; len <= n; len <<= 1) {
        const int half = len >> 1, stepT = SIN_N / len;
        for (int i = 0; i < n; i += len) {
            for (int k = 0; k < half; k++) {
                const double wr = T.sine[(k * stepT + SIN_N / 4) & SIN_M], wi = -T.sine[(k * stepT) & SIN_M];
                const double xr = re[i + k + half] * wr - im[i + k + half] * wi,
                             xi = re[i + k + half] * wi + im[i + k + half] * wr;
                re[i + k + half] = re[i + k] - xr;
                im[i + k + half] = im[i + k] - xi;
                re[i + k] += xr;
                im[i + k] += xi;
            }
        }
    }
}

/* The bands are from 40 Hz to 16 kHz, 0 to 1, and the reductions in dB */
void SoundEngine::State::meter(Meter *m)
{
    for (int i = 0; i < RING_N; i++) {
        const double w = 0.5 - 0.5 * cos(TAU * i / RING_N);
        fftRe[i]       = ring[(ringW + i) & (RING_N - 1)] * w;
        fftIm[i]       = 0;
    }
    this->fft(fftRe, fftIm);
    for (int b = 0; b < 16; b++) {
        const double f0 = 40 * pow(400, b / 16.), f1 = 40 * pow(400, (b + 1) / 16.);
        const int k0 = Int(Max(1, floor(f0 / SR * RING_N))), k1 = Int(Max(k0 + 1, floor(f1 / SR * RING_N)));
        double e = 0;
        for (int k = k0; k < k1 && k < RING_N / 2; k++) {
            e += fftRe[k] * fftRe[k] + fftIm[k] * fftIm[k];
        }
        const double dbv = 10 * log10(e / (static_cast<double>(RING_N) * RING_N / 16) + 1e-12);
        bands[b] += (Clamp((dbv + 60) / 60, 0, 1) - bands[b]) * 0.6;
        m->bands[b] = bands[b];
    }
    m->time        = now * ISR;
    m->peak        = stat.peak;
    m->rms         = stat.count > 0 ? sqrt(stat.sum / stat.count) : 0;
    m->voices      = stat.voices;
    m->loops       = stat.loops;
    m->panics      = stat.panics;
    m->reduction   = mas.reduction;
    m->limiting    = mas.limiting;
    m->blockMs     = stat.blocks > 0 ? stat.tSum / stat.blocks : 0;
    m->blockMaxMs  = stat.tMax;
    m->blockFrames = stat.blocks > 0 ? stat.frames / stat.blocks : 0;
    m->timeline    = tl.pos;
    m->score       = seq.name != kNone ? SCORE_NAMES[seq.name] : nullptr;
    m->level       = seq.level;

    stat.peak = stat.sum = stat.count = stat.tSum = stat.tMax = stat.blocks = stat.frames = 0;
}

// }}}

// {{{ Commands

void SoundEngine::State::stopAll(double fade)
{
    for (Voice &v : voices) {
        if (v.alive) {
            v.e1.setRelease(Min(v.e1.r, fade), DT_CTL);
            v.release();
        }
    }
    for (Modal &v : modals) {
        if (v.alive) {
            v.release();
        }
    }
    for (Loop *s : loopList) {
        if (s->named) {
            this->loopStop(*s, fade);
        }
    }
    this->ambience(kNone, NAN, fade);
    this->score(kNone, 0, fade, NAN);
}

void SoundEngine::State::run(Command &c)
{
    static const Params NOTHING{};
    const Params &p = c.p ? *c.p : NOTHING;

    switch (c.op) {
        case kOp_None: break;
        case kOp_Hit: this->hit(c.name, p, c.ov.get(), c.notes.get()); break;
        case kOp_Loop: this->loop(c.id, c.name, p); break;
        case kOp_Set: this->loopSet(c.id, p); break;
        case kOp_Stop: this->loopStop(c.id, c.fade); break;
        case kOp_Ambience: this->ambience(c.name, p.get(Q(level), NAN), p.get(Q(fade), NAN)); break;
        case kOp_Score: this->score(c.name, c.level, p.get(Q(fade), NAN), p.get(Q(seed), NAN)); break;
        case kOp_Listener:
            if (c.listener) {
                this->setListener(*c.listener);
            }
            break;
        case kOp_Note:
            if (c.hasNote) {
                Params music;
                music.bus = kBus_Music;
                this->fire(c.patch, c.note, c.vel == c.vel ? c.vel : 0.7, c.dur == c.dur ? c.dur : 0, c.ov.get(),
                           c.p ? &p : &music);
            }
            break;
        case kOp_Bus:
            if (c.name != kNone && c.gain == c.gain) {
                busGain[c.name] = Max(0, c.gain);
            }
            break;
        case kOp_Master: master.gain = Clamp(c.gain == c.gain ? c.gain : 0, 0, 1); break;
        case kOp_Duck:
            if (c.amount == c.amount) {
                duck = c.amount;
            }
            break;
        case kOp_Effect:
            if (c.name != kNone && c.effect) {
                for (int i = 0; i < kMaxEffectKeys; i++) {
                    if (c.effect->has(i)) {
                        *this->field(c.name, i) = c.effect->v[i];
                    }
                }
            }
            break;
        case kOp_Patch:
            if (c.def) {
                this->definePatch(*c.def);
            }
            break;
        case kOp_Cues:
            /* The one before leaves with the command */
            std::swap(cues, c.timeline);
            tl.idx     = 0;
            tl.pos     = 0;
            tl.playing = false;
            break;
        case kOp_Sync:
            if (c.time != c.time) {
                break;
            }
            if (!c.playing) {
                // a pause : what lasts stops with the picture, and comes back when it plays again
                if (tl.playing) {
                    this->stopAll(0.25);
                }
                tl.playing = false;
                break;
            }
            if (!tl.playing || fabs(c.time - tl.pos) > (c.tolerance == c.tolerance ? c.tolerance : 0.12)) {
                if (tl.playing) {
                    this->stopAll(0.05);
                }
                this->timelineSeek(c.time);
            } else {
                tl.pos += (c.time - tl.pos) * 0.02;
            }
            tl.playing = true;
            break;
        case kOp_Seed: rng.seed(c.seed); break;
        case kOp_StopAll: this->stopAll(c.fade == c.fade ? c.fade : 0.2); break;
        case kOp_Panic: this->panic(); break;
    }
}

// }}}

// {{{ SoundEngine

SoundEngine::SoundEngine(double sampleRate, const Options &options) : m_State(new State(sampleRate, options))
{
}

SoundEngine::~SoundEngine() = default;

void SoundEngine::run(Command &command)
{
    m_State->run(command);
}

void SoundEngine::process(float *left, float *right, int frames)
{
    m_State->process(left, right, frames);
}

void SoundEngine::meter(Meter *report)
{
    m_State->meter(report);
}

double SoundEngine::getSampleRate() const
{
    return m_State->SR;
}

double SoundEngine::getTime() const
{
    return m_State->now * m_State->ISR;
}

int SoundEngine::getLatency() const
{
    return m_State->mas.LOOK;
}

const char *const *SoundEngine::Names(NameList list)
{
    switch (list) {
        case kNames_Hits: return HIT_NAMES;
        case kNames_Loops: return LOOP_NAMES;
        case kNames_Ambiences: return AMBIENCE_NAMES;
        case kNames_Scores: return SCORE_NAMES;
        case kNames_Patches: return PATCH_NAMES;
        case kNames_Materials: return MATERIAL_NAMES;
    }
    return nullptr;
}

int SoundEngine::HitId(const char *name)
{
    return IndexOf(HIT_NAMES, name);
}

int SoundEngine::LoopId(const char *name)
{
    return IndexOf(LOOP_NAMES, name);
}

int SoundEngine::AmbienceId(const char *name)
{
    return IndexOf(AMBIENCE_NAMES, name);
}

int SoundEngine::ScoreId(const char *name)
{
    return IndexOf(SCORE_NAMES, name);
}

int SoundEngine::MaterialId(const char *name)
{
    return IndexOf(MATERIAL_NAMES, name);
}

int SoundEngine::MotorId(const char *name)
{
    return IndexOf(MOTOR_NAMES, name);
}

int SoundEngine::GrainId(const char *name)
{
    return IndexOf(GRAIN_NAMES, name);
}

int SoundEngine::BusId(const char *name)
{
    return IndexOf(BUS_NAMES, name);
}

int SoundEngine::EffectId(const char *name)
{
    return IndexOf(EFFECT_NAMES, name);
}

int SoundEngine::EffectKeyId(int effect, const char *name)
{
    return effect == kNone ? kNone : IndexOf(EFFECT_KEYS[effect], name);
}

int SoundEngine::PatchKeyId(const char *name)
{
    return IndexOf(PATCH_KEY_NAMES, name);
}

int SoundEngine::ParamKeyId(const char *name)
{
    return IndexOf(PARAM_KEY_NAMES, name);
}

int SoundEngine::ListenerKeyId(const char *name)
{
    return IndexOf(LISTENER_KEY_NAMES, name);
}

uint64_t SoundEngine::PatchId(const char *name)
{
    return Hash(name);
}

double SoundEngine::PatchValue(int key, const char *name)
{
    static const char *const KINDS[]   = { "va", "fm", "wt", nullptr };
    static const char *const WAVES[]   = { "sin", "tri", "saw", "sq", "sh", nullptr };
    static const char *const FILTERS[] = { "none", "lp", "bp", "hp", "notch", nullptr };
    static const char *const COLORS[]  = { "white", "pink", "brown", nullptr };
    int id                             = 0;

    switch (key) {
        case kPatch_kind: id = IndexOf(KINDS, name); break;
        case kPatch_wave:
        case kPatch_wave2:
        case kPatch_l1w:
        case kPatch_l2w: id = strcmp(name, "square") == 0 ? static_cast<int>(kW_Sq) : IndexOf(WAVES, name); break;
        case kPatch_ft: id = IndexOf(FILTERS, name); break;
        case kPatch_color: id = IndexOf(COLORS, name); break;
        case kPatch_bus: id = IndexOf(BUS_NAMES, name); break;
        case kPatch_table: id = IndexOf(TABLE_NAMES, name); break;
    }
    return std::max(0, id);
}

int SoundEngine::ModSourceId(const char *name)
{
    return std::max(0, IndexOf(MOD_SRC_NAMES, name));
}

int SoundEngine::ModDestinationId(const char *name)
{
    return std::max(0, IndexOf(MOD_DST_NAMES, name));
}

// }}}

} // namespace AV
} // namespace Nidium
