/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_kernels_h__
#define av_dsp_kernels_h__

#include <atomic>
#include <memory>
#include <vector>

#include "AV/dsp/Kernel.h"
#include "AV/dsp/Filters.h"
#include "AV/dsp/FFT.h"
#include "AV/dsp/Handover.h"
#include "AV/dsp/Spectrum.h"

namespace Nidium {
namespace AV {

/*
    The kernels, each one a type of DSP::Create(). Their constructors take
    channels that Create() checked.
*/
/* The channels they process, at most */
#define NIDIUM_DSP_MAX_CHANNELS 8

// {{{ Filters
/*
    "filter" (also "svf", "biquad") : one state variable filter per channel,
    12 dB/octave, or 24 with slope = 2.
*/
class DSPFilter : public DSP::Kernel
{
public:
    explicit DSPFilter(const DSP::Format &format);

protected:
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    int m_PType, m_PFreq, m_PQ, m_PGain, m_PSlope, m_PMix;
    bool m_Dirty = true;
    DSP::SVFCoefs m_Coefs;
    DSP::SVFState m_State[NIDIUM_DSP_MAX_CHANNELS][2];
};

/* "ladder" : the 4 poles ladder low pass, with drive */
class DSPLadder : public DSP::Kernel
{
public:
    explicit DSPLadder(const DSP::Format &format);

protected:
    void render(int offset, int count) override;

private:
    int m_PFreq, m_PRes, m_PDrive, m_PMix;
    DSP::Ladder m_State[NIDIUM_DSP_MAX_CHANNELS];
};

/*
    "eq" : 8 bands, each one a state variable filter of any type
    ("b0.type", "b0.freq", "b0.q", "b0.gain", "b0.on"), then "output" (dB).
*/
class DSPEqualizer : public DSP::Kernel
{
public:
    static const int kBands = 8;
    explicit DSPEqualizer(const DSP::Format &format);

protected:
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    struct Band
    {
        int type, freq, q, gain, on;
        bool dirty = true;
        DSP::SVFCoefs coefs;
        DSP::SVFState state[NIDIUM_DSP_MAX_CHANNELS];
    } m_Bands[kBands];
    int m_POutput;
    char m_Names[kBands][5][8];
};
// }}}

// {{{ Dynamics
/*
    "compressor" : feed forward, the level of the loudest channel (linked),
    soft knee, attack and release in the log domain, lookahead (the signal is
    delayed by it). Created with twice the inputs of its outputs, the second
    half is the sidechain (with sidechain = 1).
    "limiter" : a brickwall with lookahead, the gain never lets a sample go
    over the ceiling (the minimum of the gain needed over the lookahead,
    smoothed by an average as long).
*/
class DSPDynamics : public DSP::Kernel
{
public:
    DSPDynamics(bool limiter, const DSP::Format &format);
    ~DSPDynamics();

protected:
    void render(int offset, int count) override;

private:
    void renderCompressor(int offset, int count);
    void renderLimiter(int offset, int count);
    int lookahead() const;

    bool m_Limiter;
    int m_Channels;
    int m_PThreshold, m_PRatio, m_PAttack, m_PRelease, m_PKnee, m_PMakeup,
        m_PLookahead, m_PMix, m_PSidechain, m_PCeiling;
    int m_MReduction;
    /* Limiter : detection on the true peak (truePeak = 1), and the true peak of the output */
    int m_PTruePeak = -1, m_MTruePeak = -1;
    DSP::TruePeak m_TPIn[NIDIUM_DSP_MAX_CHANNELS], m_TPOut[NIDIUM_DSP_MAX_CHANNELS];
    float m_MaxTruePeak = 0;

    /* Delay of the lookahead, per channel */
    float *m_Delay[NIDIUM_DSP_MAX_CHANNELS];
    int m_DelaySize;
    int m_DelayPos = 0;

    /* Envelope (dB of reduction, compressor ; gain, limiter) */
    float m_Env = 0;

    /* Limiter : the gains needed over the lookahead (a ring), the minimum
       of them (a deque of indexes) and their running average */
    float *m_Needed;
    int *m_MinQueue;
    int m_MinHead = 0, m_MinTail = 0;
    float *m_Avg;
    double m_AvgSum = 0;
    int64_t m_Count = 0;
    int m_LastWin = -1;
    float m_MaxReduction = 0;
};
// }}}

// {{{ Modulation
/*
    "chorus", "flanger" : voices reading a delay line at a time modulated by
    LFOs (the right channel a quarter of a period later with spread = 1).
    "ensemble" : 3 voices, each moved by a slow and a fast LFO.
*/
class DSPChorus : public DSP::Kernel
{
public:
    enum Kind
    {
        kChorus,
        kFlanger,
        kEnsemble
    };
    DSPChorus(Kind kind, const DSP::Format &format);
    ~DSPChorus();

protected:
    void render(int offset, int count) override;

private:
    Kind m_Kind;
    int m_Channels;
    int m_PRate, m_PDepth, m_PDelay, m_PVoices, m_PSpread, m_PFeedback, m_PMix;
    float *m_Line[NIDIUM_DSP_MAX_CHANNELS];
    int m_LineSize;
    int m_Pos = 0;
    double m_Phase = 0;
    double m_Phase2 = 0;
    float m_Fb[NIDIUM_DSP_MAX_CHANNELS];
};

/* "phaser" : first order all-pass stages swept by an LFO, with feedback */
class DSPPhaser : public DSP::Kernel
{
public:
    static const int kMaxStages = 12;
    explicit DSPPhaser(const DSP::Format &format);

protected:
    void render(int offset, int count) override;

private:
    int m_Channels;
    int m_PRate, m_PDepth, m_PFreq, m_PStages, m_PFeedback, m_PSpread, m_PMix;
    double m_Phase = 0;
    float m_State[NIDIUM_DSP_MAX_CHANNELS][kMaxStages];
    float m_Fb[NIDIUM_DSP_MAX_CHANNELS];
};
// }}}

// {{{ Reverbs
/*
    "reverb" (also "fdn-reverb") : a feedback delay network of 8 lines, a
    Householder matrix, damping in each line, its decay given as the RT60,
    4 all-pass stages before it (diffusion), and 2 of its lines modulated.
    1 or 2 inputs, 2 outputs.
*/
class DSPReverb : public DSP::Kernel
{
public:
    static const int kLines = 8;
    explicit DSPReverb(const DSP::Format &format);
    ~DSPReverb();

protected:
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    void update();

    int m_PDecay, m_PSize, m_PDamping, m_PPredelay, m_PDiffusion, m_PModulation,
        m_PWidth, m_PMix;
    bool m_Dirty = true;

    float *m_Lines[kLines];
    int m_LineSize;
    int m_Pos = 0;
    float m_Length[kLines];
    float m_Gain[kLines];
    float m_LP[kLines];
    float m_Damp = 0;

    static const int kDiffusers = 4;
    float *m_Diff[2][kDiffusers];
    int m_DiffLen[kDiffusers];
    int m_DiffPos[2][kDiffusers];

    float *m_Pre[2];
    int m_PreSize;
    int m_PrePos = 0;
    double m_ModPhase = 0;
};

/*
    "convolver" : convolution by uniformly partitioned FFT (overlap save, a
    partition is a block), the impulse given by setImpulse().
    No latency : the output of a block is computed from its input.
*/
class DSPConvolver : public DSP::Kernel
{
public:
    explicit DSPConvolver(const DSP::Format &format);
    ~DSPConvolver();

    /*
        Main thread : the impulse, |count| channels of |length| samples (1 :
        the same for every output). The partitions are computed here, the
        audio thread takes them at its next block : the new impulse gets the
        input already heard (the spectra of the delay line don't depend on
        the impulse), so the tail goes on, and the output of the old one
        fades into the new one over that block. An impulse can be changed at
        every block (a FIR moved by a knob) without a click.
    */
    bool setImpulse(const float *const *channels, int count, size_t length);
    size_t getImpulseLength() const
    {
        return m_Length;
    }

    bool needsWholeBlocks() const override
    {
        return true;
    }

    /* The partitions of an impulse, and the input they are convolved with */
    struct Impulse;

protected:
    void beginBlock(int frames) override;
    void render(int offset, int count) override;

private:
    void freeRetired();
    void retire(Impulse *k);
    /* The input of this block into the delay line of |k|, and the wet blocks of its head into |wet| */
    void convolve(Impulse *k, float **wet);
    /* A k-th of the work of the tail of |k|, and what it plays during this block added to |wet| */
    void tail(Impulse *k, float **wet);

    int m_PMix, m_PGain;
    int m_Block;
    size_t m_Length = 0;
    /* The number of this convolver : the periods of their tails don't start at the same block */
    unsigned m_Stagger;

    /* Audio thread */
    DSP::RealFFT m_FFT;
    /* Main thread */
    DSP::RealFFT m_MainFFT;

    std::atomic<Impulse *> m_Next{ nullptr };
    std::atomic<Impulse *> m_Retired{ nullptr };
    Impulse *m_Impulse = nullptr;

    /* The input of the last 2 blocks, per input ; the wet block, per output */
    float *m_Heard[NIDIUM_DSP_MAX_CHANNELS];
    float *m_Wet[NIDIUM_DSP_MAX_CHANNELS];
    /* The wet block of the old impulse, the block a new one comes in */
    float *m_WetOld[NIDIUM_DSP_MAX_CHANNELS];
    float *m_Work;
    float *m_AccRe, *m_AccIm;
};
// }}}

// {{{ Analyser
/*
    "analyser" : passes its input through, and measures it. The audio thread
    keeps the last samples (a ring the main thread copies from) and sets the
    meters : "peak", "rms" (dB, of the block, the loudest channel), "peakL",
    "peakR", "lufsM", "lufsS", "lufsI" (momentary 400 ms, short term 3 s,
    integrated, gated as ITU-R BS.1770), "correlation". The main thread
    computes the spectrum (getSpectrum()) and copies the scope (getScope()).
    Who draws the spectra of many tracks at each frame has them made by the
    threads of the graph (keepSpectrum()), and only reads them.
*/
class DSPAnalyser : public DSP::Kernel
{
public:
    static const int kHistory = 32768;
    static const int kMaxFFT  = 2 * DSP::Spectrum::kMaxBins;

    explicit DSPAnalyser(const DSP::Format &format);
    ~DSPAnalyser();

    /* Main thread : |size| magnitudes in dB of the last 2 * |size| samples (Blackman-Harris) */
    bool getSpectrum(float *out, int size, int channel, float smoothing);
    /* Main thread : from the next block the audio thread keeps the spectrum of |bins| up to date (0 : it stops) */
    bool keepSpectrum(int bins, int channel, float smoothing);
    /* Main thread : the bins of the one it keeps (0 : none), and the last one it made */
    int keptBins() const
    {
        return m_Kept ? m_Kept->bins() : 0;
    }
    bool readSpectrum(float *out)
    {
        return m_Kept && m_Kept->read(out);
    }
    /* Main thread : the last |size| samples, from a rising zero crossing with |trigger| */
    bool getScope(float *out, int size, int channel, bool trigger);
    void resetLoudness()
    {
        m_ResetLoudness.store(true);
    }

protected:
    void beginBlock(int frames) override;
    void render(int offset, int count) override;

private:
    bool copyLast(float *out, int size, int channel);

    int m_Channels;
    float *m_History[NIDIUM_DSP_MAX_CHANNELS];
    std::atomic<uint64_t> m_Written{ 0 };

    int m_MPeak, m_MRms, m_MPeakL, m_MPeakR, m_MLufsM, m_MLufsS, m_MLufsI, m_MCorrelation;
    int m_MTruePeak;
    DSP::TruePeak m_TP[NIDIUM_DSP_MAX_CHANNELS];

    /* K weighting, per channel */
    DSP::SVFCoefs m_KShelf, m_KHigh;
    DSP::SVFState m_KState[NIDIUM_DSP_MAX_CHANNELS][2];
    /* Mean squares of steps of 100 ms : the last 30 (3 s) */
    double m_StepSum = 0;
    int m_StepCount = 0, m_StepLen;
    double m_Steps[30];
    int m_StepIndex = 0, m_StepsFilled = 0;
    /* Integrated : a histogram of the momentary loudness, by 0.1 LU from -70 */
    static const int kHistBins = 800;
    uint32_t m_Hist[kHistBins];
    std::atomic<bool> m_ResetLoudness{ false };

    /* The one the audio thread keeps, and the samples that came since it made it */
    DSP::Handover<DSP::KeptSpectrum> m_Spectra;
    int m_Since = 0;

    /* Main thread */
    std::shared_ptr<DSP::KeptSpectrum> m_Kept;
    DSP::Spectrum m_Spectrum;
    std::vector<float> m_Scope;
};
// }}}

// {{{ Effects
/*
    "stereo-delay" : a stereo delay. pingpong (0 to 1) sends what each side repeats
    to the other one (1 : the repeats alternate, the input summed in the
    left line). The repeats go through a low cut and a high cut (lowcut,
    tone). A change of time glides (smoothing of 50 ms) : a pitch bend, as
    a tape would.
*/
class DSPDelay : public DSP::Kernel
{
public:
    explicit DSPDelay(const DSP::Format &format);
    ~DSPDelay();

protected:
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    int m_Channels;
    int m_PTime, m_PFeedback, m_PPingPong, m_PTone, m_PLowCut, m_PMix;
    float *m_Line[2];
    int m_LineSize;
    int m_Pos = 0;
    bool m_Dirty = true;
    float m_LpA = 0, m_HpA = 0;
    float m_Lp[2] = { 0, 0 }, m_Hp[2] = { 0, 0 };
};

/*
    "tape-delay" : a delay whose time moves like a tape : wow (slow, ±2.5 ms
    at 1) and flutter (fast, ±0.2 ms at 1), with a saturation (drive), a
    low cut and a high cut (tone) in the loop : the repeats darken and
    stay bounded, even with feedback over 1.
*/
class DSPTapeDelay : public DSP::Kernel
{
public:
    explicit DSPTapeDelay(const DSP::Format &format);
    ~DSPTapeDelay();

protected:
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    int m_Channels;
    int m_PTime, m_PFeedback, m_PWow, m_PFlutter, m_PDrive, m_PTone, m_PLowCut, m_PSpread,
        m_PMix;
    float *m_Line[NIDIUM_DSP_MAX_CHANNELS];
    int m_LineSize;
    int m_Pos = 0;
    bool m_Dirty = true;
    float m_LpA = 0, m_HpA = 0;
    float m_Lp[NIDIUM_DSP_MAX_CHANNELS], m_Hp[NIDIUM_DSP_MAX_CHANNELS];
    float m_Fb[NIDIUM_DSP_MAX_CHANNELS];
    double m_WowPhase = 0, m_FlutterPhase = 0;
    /* The random part of the wow : a slow walk */
    float m_Drift = 0, m_DriftTarget = 0;
    uint32_t m_Seed = 0x12345678;
};

/*
    "saturator" : a waveshaper run at 1, 2, 4 or 8 times the sample rate
    (oversample, 4 by default) : the harmonics over the Nyquist frequency are
    filtered before they fold back. Shapes : "soft" (tanh), "tube"
    (asymmetric : even harmonics), "tape" (atan), "hard" (clip), "fold"
    (sine folder). bias adds even harmonics to any shape (a DC blocker
    follows). The mix is done at the high rate, so dry and wet are aligned :
    everything is delayed by the "latency" meter (samples, 31 at 2x).
*/
class DSPSaturator : public DSP::Kernel
{
public:
    explicit DSPSaturator(const DSP::Format &format);
    ~DSPSaturator();

    int valueFromName(int param, const char *name) const override;

    /* A half-band FIR stage : 2x up or down */
    struct HalfBand
    {
        const float *coefs = nullptr; /* the odd taps, (taps + 1) / 2 of them */
        int half           = 0;       /* number of odd taps */
        int center         = 0;       /* delay of the center tap */
        float *hist        = nullptr; /* history, twice its size (no wrap) */
        int histSize       = 0;
        int pos            = 0;
    };

protected:
    void render(int offset, int count) override;

private:
    int m_Channels;
    int m_PDrive, m_PShape, m_PBias, m_POutput, m_PMix, m_POversample;
    int m_MLatency;
    int m_Factor = 0;
    static const int kMaxStages = 3;
    /* [channel][stage] : up then down */
    HalfBand m_Up[NIDIUM_DSP_MAX_CHANNELS][kMaxStages];
    HalfBand m_Down[NIDIUM_DSP_MAX_CHANNELS][kMaxStages];
    float m_Dc[NIDIUM_DSP_MAX_CHANNELS][2];
    std::vector<float> m_Coefs[kMaxStages];
    float *m_Work = nullptr;
    float *m_Work2 = nullptr;
    void setFactor(int factor);
};

/*
    "bitcrusher" : the samples quantized to |bits| (fractions accepted), held
    at |rate| Hz (no filter : the aliasing is the point), with an optional
    TPDF dither.
*/
class DSPBitcrusher : public DSP::Kernel
{
public:
    explicit DSPBitcrusher(const DSP::Format &format);

protected:
    void render(int offset, int count) override;

private:
    int m_Channels;
    int m_PBits, m_PRate, m_PDither, m_PMix;
    double m_Phase = 1;
    float m_Held[NIDIUM_DSP_MAX_CHANNELS];
    uint32_t m_Seed = 0x9E3779B9;
};
// }}}

// {{{ Clip
/*
    "clip" : plays samples that are in memory, given by setSamples(). As many
    clips as wanted share them, and nothing is decoded nor waited for : it's
    what plays the tracks of an arrangement or the notes of a sampler, each
    one from its sample.

    "play" starts (1) and stops (0) it : at its sample with an event that has
    a time, with a glide of 3 ms, so without a click, otherwise. A clip that
    stopped goes on from where it was, one that ended starts again.
    "position" (seconds) moves it, "loop" makes its end its start, "speed"
    changes the speed and the pitch together (cubic interpolation).
*/
class DSPClip : public DSP::Kernel
{
public:
    /* Never changed once a clip has them */
    struct Samples
    {
        std::vector<std::vector<float>> channels;
        int64_t length = 0;
        double sampleRate = 0;
    };

    explicit DSPClip(const DSP::Format &format);

    /* Main thread : played from the start at the next block. An output takes the channel of its number (the last, over them) */
    void setSamples(std::shared_ptr<const Samples> samples);
    const std::shared_ptr<const Samples> &getSamples() const
    {
        return m_Given;
    }

    /* Audio thread, between two blocks : it's heard, or will be when its events come */
    bool isPlaying() const;

protected:
    void beginBlock(int frames) override;
    void render(int offset, int count) override;
    void paramChanged(int idx) override;

private:
    float sampleAt(const std::vector<float> &channel, int64_t at, bool loops) const;
    /* The end : the start again, or nothing more */
    bool wrap(bool loops);

    int m_PPlay, m_PLoop, m_PPosition, m_PSpeed, m_PGain;
    int m_MPosition, m_MPlaying;

    /* Main thread */
    std::shared_ptr<const Samples> m_Given;
    DSP::Handover<const Samples> m_Samples;

    /* Audio thread : the next sample to play (and what is after it, 0 to 1) */
    int64_t m_At  = 0;
    double m_Part = 0;
    bool m_Ended  = false;
    /* The gain of each sample of the block, when it moves */
    std::vector<float> m_Level;
};
// }}}

} // namespace AV
} // namespace Nidium

#endif
