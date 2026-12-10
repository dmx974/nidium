/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_nodes_h__
#define av_dsp_nodes_h__

#include <atomic>
#include <vector>

#include "AV/dsp/DSPNode.h"
#include "AV/dsp/Filters.h"
#include "AV/dsp/FFT.h"

namespace Nidium {
namespace AV {

/* What they all share : the channels they process (in == out) */
#define NIDIUM_DSP_MAX_CHANNELS 8

// {{{ Filters
/*
    "filter" (also "svf", "biquad") : one state variable filter per channel,
    12 dB/octave, or 24 with slope = 2.
*/
class DSPFilter : public AudioNodeDSP
{
public:
    DSPFilter(int in, int out, Audio *audio);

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
class DSPLadder : public AudioNodeDSP
{
public:
    DSPLadder(int in, int out, Audio *audio);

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
class DSPEqualizer : public AudioNodeDSP
{
public:
    static const int kBands = 8;
    DSPEqualizer(int in, int out, Audio *audio);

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
class DSPDynamics : public AudioNodeDSP
{
public:
    DSPDynamics(bool limiter, int in, int out, Audio *audio);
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
class DSPChorus : public AudioNodeDSP
{
public:
    enum Kind
    {
        kChorus,
        kFlanger,
        kEnsemble
    };
    DSPChorus(Kind kind, int in, int out, Audio *audio);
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
class DSPPhaser : public AudioNodeDSP
{
public:
    static const int kMaxStages = 12;
    DSPPhaser(int in, int out, Audio *audio);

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
class DSPReverb : public AudioNodeDSP
{
public:
    static const int kLines = 8;
    DSPReverb(int in, int out, Audio *audio);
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
    partition is a block of the graph), the impulse given by setImpulse().
    No latency : the output of a block is computed from its input.
*/
class DSPConvolver : public AudioNodeDSP
{
public:
    DSPConvolver(int in, int out, Audio *audio);
    ~DSPConvolver();

    /*
        Main thread : the impulse, |count| channels of |length| samples (1 :
        the same for every output). The partitions are computed here, the
        audio thread takes them at its next block (the tail playing is cut).
    */
    bool setImpulse(const float *const *channels, int count, size_t length);
    size_t getImpulseLength() const
    {
        return m_Length;
    }

    struct Kernel;

protected:
    void beginBlock() override;
    void render(int offset, int count) override;

private:
    void freeRetired();

    int m_PMix, m_PGain;
    int m_Block;
    size_t m_Length = 0;

    /* Audio thread */
    DSP::RealFFT m_FFT;
    /* Main thread */
    DSP::RealFFT m_MainFFT;

    std::atomic<Kernel *> m_Next{ nullptr };
    std::atomic<Kernel *> m_Retired{ nullptr };
    Kernel *m_Kernel = nullptr;

    /* The input of the last 2 blocks, per input ; the wet block, per output */
    float *m_In[NIDIUM_DSP_MAX_CHANNELS];
    float *m_Wet[NIDIUM_DSP_MAX_CHANNELS];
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
*/
class DSPAnalyser : public AudioNodeDSP
{
public:
    static const int kHistory = 32768;
    static const int kMaxFFT  = 16384;

    DSPAnalyser(int in, int out, Audio *audio);
    ~DSPAnalyser();

    /* Main thread : |size| magnitudes in dB of the last 2 * |size| samples (Blackman-Harris) */
    bool getSpectrum(float *out, int size, int channel, float smoothing);
    /* Main thread : the last |size| samples, from a rising zero crossing with |trigger| */
    bool getScope(float *out, int size, int channel, bool trigger);
    void resetLoudness()
    {
        m_ResetLoudness.store(true);
    }

protected:
    void beginBlock() override;
    void render(int offset, int count) override;

private:
    bool copyLast(float *out, int size, int channel);

    int m_Channels;
    float *m_History[NIDIUM_DSP_MAX_CHANNELS];
    std::atomic<uint64_t> m_Written{ 0 };

    int m_MPeak, m_MRms, m_MPeakL, m_MPeakR, m_MLufsM, m_MLufsS, m_MLufsI, m_MCorrelation;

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

    /* Main thread */
    DSP::RealFFT m_FFT;
    int m_FFTSize = 0;
    float *m_FFTIn, *m_FFTRe, *m_FFTIm, *m_Window, *m_Smoothed;
};
// }}}

} // namespace AV
} // namespace Nidium

#endif
