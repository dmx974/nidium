/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_audionodeinput_h__
#define av_audionodeinput_h__

#include <string>
#include <vector>

#include "AV/AudioNodeDSP.h"

namespace Nidium {
namespace AV {

class AudioInput;

/*
    "input" : a source node (0 inputs, 1 or 2 outputs) that plays a capture
    device (AudioInput) in the graph.

    The device runs on its own clock, the graph on the one of the output :
    the node reads the ring of the device with a resampler (windowed sinc,
    48 taps, 256 phases) whose ratio follows the clocks : a PI loop keeps the
    frames waiting in the ring at a target (a period of the device and a
    block, plus a margin), within +-0.5 % of the nominal ratio. The ratio
    also converts the rate of the device to the one of the graph.
    What the loop measures is smoothed on both sides : the position of the
    device is extrapolated from its last write (not the steps of its
    periods), at the time of the block given by a delay-locked loop on the
    times the graph computes its blocks (not their bursts, when the output
    asks for several at once).
    An underrun (the device is late) gives silence and waits for the target
    again, a ring too full (the device came back after a pause) jumps to the
    target; both fade in over 5 ms.

    Parameters : "gain" (dB), "mode" (0 stereo, 1 left, 2 right, 3 mono :
    the sum of both), and "bypass" (silence, the device is still read).
    Meters : "latency" (ms : from the sound to the graph, the device and the
    ring), "drift" (ppm : the correction of the clocks), "fill" (ms in the
    ring), "underruns", "overruns" (frames lost by the device), "resyncs",
    "glitches" (of the device), "rate" (of the device), "jitter" (ms : how
    much the fill moved over the last second, before the loop averages it).
    Several nodes can play the same device (8 at most), each one reads it at
    its own position.

    This is the kernel of the node. It isn't one of AV/dsp : it follows the
    clocks of the graph and of its output (Audio).
*/
class InputKernel : public DSP::Kernel
{
public:
    InputKernel(const DSP::Format &format, Audio *audio);
    ~InputKernel();

    /* Main thread : plays the device |id| (see AudioInput::Acquire()), or nothing */
    bool open(const std::string &id, std::string *error);
    void close();
    AudioInput *device() const
    {
        return m_Device;
    }

    static const int kTaps   = 48;
    static const int kPhases = 256;

protected:
    void beginBlock(int frames) override;
    void render(int offset, int count) override;

private:
    Audio *m_Audio;
    int m_PGain, m_PMode;
    int m_MLatency, m_MDrift, m_MFill, m_MUnderruns, m_MOverruns, m_MResyncs, m_MGlitches, m_MRate, m_MJitter;

    /* Changed by the main thread with the queue locked */
    AudioInput *m_Device = nullptr;
    /* The reader of the node in the ring of m_Device */
    int m_Reader = -1;
    /* (kPhases + 1) * kTaps coefficients for the ratio of m_Device */
    std::vector<float> m_Taps;
    double m_Nominal = 1;
    double m_Target  = 0;
    /* The target when the device was opened (underruns raise m_Target) */
    double m_BaseTarget = 0;

    /* Audio thread */
    enum State
    {
        kPriming,
        kRunning
    };
    State m_State      = kPriming;
    /* The clock of the graph : output hardware clock when available, else a DLL */
    bool m_ClockOn  = false;
    bool m_DllOn    = false;
    double m_OutAnchor = 0;
    double m_DllT0 = 0, m_DllT1 = 0, m_DllE2 = 0;
    /* Seconds since the loop of the graph started */
    double m_DllTime = 0;
    double m_Pos       = 0;
    double m_FillAvg   = 0;
    double m_Integral  = 0;
    double m_Adjust    = 0;
    double m_DriftAvg  = 0;
    /* Seconds since the device was opened (the loop is fast at first) */
    double m_RunTime   = 0;
    double m_FillMin = 1e12, m_FillMax = -1e12, m_JitterTime = 0;
    int m_Fade         = 0;
    uint32_t m_Underruns = 0, m_Resyncs = 0;
    /* The block, resampled, before the gain */
    std::vector<float> m_Block[2];

    void restart();
    static void MakeTaps(std::vector<float> &taps, double cutoff);
};

class AudioNodeInput : public AudioNodeDSP
{
public:
    AudioNodeInput(const DSP::Format &format, Audio *audio);
    ~AudioNodeInput();

    InputKernel *input() const
    {
        return static_cast<InputKernel *>(this->kernel());
    }

    bool isPlaying() override;
    bool isReady() override
    {
        return true;
    }
};

} // namespace AV
} // namespace Nidium

#endif
