/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/AudioNodeInput.h"
#include "AV/AudioInput.h"
#include "AV/Audio.h"
#include "AV/MIDI.h"

#include <string.h>
#include <cmath>
#include <algorithm>

namespace Nidium {
namespace AV {

static const int kHalf = AudioNodeInput::kTaps / 2;
/* The correction of the clocks, at most */
static const double kMaxAdjust = 0.005;

AudioNodeInput::AudioNodeInput(int in, int out, Audio *audio)
    : AudioNodeDSP("input", in, out, audio)
{
    if (in != 0 || out < 1 || out > 2) {
        throw new AudioNodeException("an input has no inputs and 1 or 2 outputs");
    }
    m_PGain = this->addParam("gain", 0, -60, 24);
    m_PMode = this->addParam("mode", 0, 0, 3, 0);

    m_MLatency   = this->addMeter("latency");
    m_MDrift     = this->addMeter("drift");
    m_MFill      = this->addMeter("fill");
    m_MUnderruns = this->addMeter("underruns");
    m_MOverruns  = this->addMeter("overruns");
    m_MResyncs   = this->addMeter("resyncs");
    m_MGlitches  = this->addMeter("glitches");
    m_MRate      = this->addMeter("rate");
    m_MJitter    = this->addMeter("jitter");

    m_Block[0].assign(this->blockSize(), 0.f);
    m_Block[1].assign(this->blockSize(), 0.f);
    m_Kernel.assign((kPhases + 1) * kTaps, 0.f);

    /* A source : the graph is walked from it */
    m_Audio->addSource(this, true);
}

AudioNodeInput::~AudioNodeInput()
{
    /* The caller locked the queue (see ~AudioNode()) */
    m_Audio->removeSource(this);
    if (m_Device) {
        m_Device->removeReader(m_Reader);
        AudioInput::Release(m_Device);
        m_Device = nullptr;
    }
}

bool AudioNodeInput::isPlaying()
{
    return m_Device != nullptr;
}

// {{{ The resampler
static double BesselI0(double x)
{
    double sum = 1, term = 1;
    for (int k = 1; k < 32; k++) {
        term *= (x / (2 * k)) * (x / (2 * k));
        sum += term;
        if (term < sum * 1e-12) {
            break;
        }
    }
    return sum;
}

/*
    The coefficients of the fractional delays 0, 1/kPhases... 1 : a sinc of
    |cutoff| (a fraction of the Nyquist frequency of the device) under a
    Kaiser window, each phase normalized to a gain of 1 at DC. Tap k of
    phase p is the weight of the frame (k - kHalf + 1) after the position,
    p / kPhases being the fraction of the position.
*/
void AudioNodeInput::MakeKernel(std::vector<float> &kernel, double cutoff)
{
    const double beta = 9.0;
    const double i0b  = BesselI0(beta);
    kernel.assign((kPhases + 1) * kTaps, 0.f);
    for (int p = 0; p <= kPhases; p++) {
        double frac = static_cast<double>(p) / kPhases;
        double sum  = 0;
        double h[kTaps];
        for (int k = 0; k < kTaps; k++) {
            double d = (k - kHalf + 1) - frac;
            double x = 3.14159265358979323846 * cutoff * d;
            double s = std::fabs(x) < 1e-9 ? 1.0 : std::sin(x) / x;
            double t = d / kHalf;
            double w = std::fabs(t) >= 1 ? 0 : BesselI0(beta * std::sqrt(1 - t * t)) / i0b;
            h[k]     = s * w;
            sum += h[k];
        }
        for (int k = 0; k < kTaps; k++) {
            kernel[p * kTaps + k] = static_cast<float>(h[k] / sum);
        }
    }
}
// }}}

// {{{ Main thread
bool AudioNodeInput::open(const std::string &id, std::string *error)
{
    AudioInput *dev = AudioInput::Acquire(id, error);
    if (dev == nullptr) {
        return false;
    }
    int reader = dev->addReader();
    if (reader < 0) {
        AudioInput::Release(dev);
        if (error) {
            *error = "too many nodes play this input";
        }
        return false;
    }

    const double graphRate = this->sampleRate();
    const double nominal   = dev->sampleRate() / graphRate;
    /* Down from the rate of the device : the band of the graph, else the whole band */
    const double cutoff = std::min(1.0, 1.0 / nominal) * 0.94;
    std::vector<float> kernel;
    MakeKernel(kernel, cutoff);

    /*
        What waits in the ring, at the start of a block : the block, half a
        graph burst (the DLL tracks the mean time of the blocks, so an early
        block in a burst runs up to half a burst ahead of m_DllT0), a period
        of the device (it writes by periods : just before the next one, a
        period less is there), the half of the taps that are ahead, and 4 ms
        for thread scheduling. An underrun adds 2 ms (see beginBlock()).
    */
    const double block  = this->blockSize() * nominal;
    const double burst  = std::max(block, m_Audio->getOutputInfo().periodFrames * nominal);
    const double period = dev->periodFrames();
    const double target = block + 0.5 * burst + period + kHalf + 0.004 * dev->sampleRate();

    m_Audio->lockQueue();
    AudioInput *old = m_Device;
    int oldReader   = m_Reader;
    m_Device        = dev;
    m_Reader        = reader;
    m_ClockOn       = false;
    m_DllOn         = false;
    m_Kernel.swap(kernel);
    m_Nominal = nominal;
    m_Target  = target;
    m_BaseTarget = target;
    this->restart();
    m_Integral = 0;
    m_Adjust   = 0;
    m_DriftAvg = 0;
    m_RunTime  = 0;
    m_Audio->graphChanged();
    m_Audio->unlockQueue();

    this->setMeter(m_MRate, static_cast<float>(dev->sampleRate()));
    this->setMeter(m_MLatency, static_cast<float>((target / dev->sampleRate() + dev->deviceLatency()) * 1000));

    if (old) {
        old->removeReader(oldReader);
        AudioInput::Release(old);
    }
    /* The graph may have stopped : nothing played */
    m_Audio->wakeup(false);

    return true;
}

void AudioNodeInput::close()
{
    m_Audio->lockQueue();
    AudioInput *old = m_Device;
    int oldReader   = m_Reader;
    m_Device        = nullptr;
    m_Reader        = -1;
    m_Audio->unlockQueue();
    if (old) {
        old->removeReader(oldReader);
        AudioInput::Release(old);
    }
}
// }}}

// {{{ Audio thread
void AudioNodeInput::restart()
{
    m_State   = kPriming;
    m_ClockOn = false;
    m_DllOn   = false;
    m_FillAvg = m_Target;
}

void AudioNodeInput::beginBlock()
{
    const int n = this->blockSize();
    float *L    = m_Block[0].data();
    float *R    = m_Block[1].data();

    /* Bypassed, render() isn't called : silence (the device is still read) */
    for (int ch = 0; ch < m_OutCount; ch++) {
        if (m_Frames[ch]) {
            memset(m_Frames[ch], 0, n * sizeof(float));
        }
    }

    AudioInput *dev = m_Device;
    if (dev == nullptr) {
        memset(L, 0, n * sizeof(float));
        memset(R, 0, n * sizeof(float));
        return;
    }

    const int reader      = m_Reader;
    const double rate     = dev->sampleRate();
    const double blockSec = n / this->sampleRate();
    double readable       = dev->readable(reader);

    /*
        The clock of the graph, for measuring the fill without the bursts of
        the queue thread. While priming, use wall time directly so startup
        bursts don't disturb the clock. Once running:
        - When the output exposes its hardware clock (WASAPI), advance from
          the graph sample counter relative to the output played frames: exact,
          zero burst jitter and zero startup transient.
        - Otherwise (PortAudio), fall back to a 2nd-order DLL on wall time.
    */
    const double now       = MIDIClock::Now();
    const double graphRate = this->sampleRate();
    double blockTime       = now;
    if (m_State == kRunning) {
        int64_t outFrames = 0;
        double outTime    = 0;
        if (m_Audio->getOutputClock(&outFrames, &outTime)) {
            const int64_t sampleTime = m_Audio->getSampleTime();
            const double delta       = static_cast<double>(sampleTime - outFrames);
            if (!m_ClockOn) {
                m_OutAnchor = delta - (now - outTime) * graphRate;
                m_ClockOn   = true;
                m_DllTime   = 0;
            }
            blockTime = outTime + (delta - m_OutAnchor) / graphRate;
            if (std::fabs(blockTime - now) > 0.25) {
                m_OutAnchor = delta - (now - outTime) * graphRate;
                blockTime   = now;
                m_DllTime   = 0;
            } else {
                m_DllTime += blockSec;
            }
        } else {
            if (!m_DllOn || std::fabs(now - m_DllT1) > 0.25) {
                m_DllE2   = blockSec;
                m_DllT0   = now;
                m_DllT1   = now + blockSec;
                m_DllOn   = true;
                m_DllTime = 0;
            } else {
                const double omega = 2 * 3.14159265358979323846 * (m_DllTime < 1.5 ? 1.0 : 0.2) * blockSec;
                m_DllTime += blockSec;
                const double e = std::max(-0.025, std::min(0.025, now - m_DllT1));
                m_DllT0        = m_DllT1;
                m_DllT1 += 1.4142135623730951 * omega * e + m_DllE2;
                m_DllE2 += omega * omega * e;
            }
            blockTime = m_DllT0;
        }
    }

    /*
        What the loop follows : the position of the device at the time of
        the block (extrapolated from its last write, so without the steps of
        its periods), less where the node reads.
    */
    uint64_t stampFrames;
    double stampTime;
    dev->lastWrite(&stampFrames, &stampTime);
    const double since = std::max(-0.5, std::min(0.5, blockTime - stampTime));
    double ahead = static_cast<double>(static_cast<int64_t>(stampFrames - dev->position(reader))) + since * rate;

    /* What the first block needs, whatever the clocks say */
    const double needed = n * m_Nominal * (1 + kMaxAdjust) + 2 * kHalf + 1;

    if (m_State == kPriming) {
        if (ahead - (kHalf - 1) < m_Target || readable < needed) {
            memset(L, 0, n * sizeof(float));
            memset(R, 0, n * sizeof(float));
            this->setMeter(m_MFill, static_cast<float>(std::max(0.0, ahead - kHalf) / rate * 1000));
            return;
        }
        /* Starts with exactly the target ahead */
        double skip = std::min(ahead - (kHalf - 1) - m_Target, readable - needed);
        uint32_t s  = static_cast<uint32_t>(std::max(0.0, skip));
        dev->consume(reader, s);
        readable -= s;
        ahead -= s;
        m_Pos     = kHalf - 1;
        m_FillAvg = ahead - m_Pos;
        m_Fade    = 1;
        m_State   = kRunning;
        /* Anchor the output clock on this exact block so ahead - m_Pos stays at m_Target on block B+1 */
        int64_t outFrames = 0;
        double outTime    = 0;
        if (m_Audio->getOutputClock(&outFrames, &outTime)) {
            m_OutAnchor = static_cast<double>(m_Audio->getSampleTime() - outFrames) - (now - outTime) * graphRate;
            m_ClockOn   = true;
            m_DllTime   = 0;
        }
    }

    double fill        = ahead - m_Pos;
    const double limit = m_Target + std::max(4.0 * dev->periodFrames(), 0.06 * rate);
    if (fill > limit && readable - m_Pos > limit) {
        /* Far too much : the device came back after a pause, the rest is old */
        uint32_t skip = static_cast<uint32_t>(std::min(fill, readable - m_Pos) - m_Target);
        dev->consume(reader, skip);
        readable -= skip;
        fill -= skip;
        m_FillAvg = fill;
        m_Fade    = 1;
        m_Resyncs++;
        this->setMeter(m_MResyncs, static_cast<float>(m_Resyncs));
    }

    /* How much the fill moves (the bursts of the device and of the graph), over a second */
    m_FillMin = std::min(m_FillMin, fill);
    m_FillMax = std::max(m_FillMax, fill);
    m_JitterTime += blockSec;
    if (m_JitterTime >= 1) {
        this->setMeter(m_MJitter, static_cast<float>((m_FillMax - m_FillMin) / rate * 1000));
        m_FillMin    = 1e12;
        m_FillMax    = -1e12;
        m_JitterTime = 0;
    }

    /*
        The clocks : a PI loop on the average of the fill, once the clock of
        the graph is steady (0.5 s). Fast for 3 s (it finds the drift : about
        1 rad/s), then slower and slower until 12 s (0.1 rad/s, averaged
        over 2 s) : what the loop follows of the jitter moves the pitch, a
        few ppm once it settled.
    */
    const double k   = std::max(0.0, std::min(1.0, (m_RunTime - 3) / 9));
    const double kp  = 0.45 * std::pow(0.15 / 0.45, k);
    const double ki  = 0.18 * std::pow(0.012 / 0.18, k);
    const double tau = 0.65 * std::pow(2.5 / 0.65, k);
    m_FillAvg += (fill - m_FillAvg) * std::min(1.0, blockSec / tau);
    if (m_DllTime > 0.5) {
        m_RunTime += blockSec;
        const double err = (m_FillAvg - m_Target) / rate;
        /* The integral is kept scaled by ki : changing ki doesn't move the ratio */
        m_Integral = std::max(-kMaxAdjust, std::min(kMaxAdjust, m_Integral + ki * err * blockSec));
        m_Adjust   = std::max(-kMaxAdjust, std::min(kMaxAdjust, kp * err + m_Integral));
    }
    const double step = m_Nominal * (1 + m_Adjust);

    /* Not enough for the block : the device is late */
    if (m_Pos + n * step + kHalf + 1 > readable) {
        /*
            The device or the graph is burstier than expected : more margin,
            up to 40 ms. Not when the graph just started : it computes a few
            blocks at once to fill the output, the node only primes again.
        */
        if (m_DllTime > 0.5) {
            m_Underruns++;
            this->setMeter(m_MUnderruns, static_cast<float>(m_Underruns));
            if (m_Target < m_BaseTarget + 0.04 * rate) {
                m_Target += 0.002 * rate;
                this->setMeter(m_MLatency, static_cast<float>((m_Target / rate + dev->deviceLatency()) * 1000));
            }
        }
        memset(L, 0, n * sizeof(float));
        memset(R, 0, n * sizeof(float));
        this->restart();
        return;
    }

    const float *kernel = m_Kernel.data();
    const int fadeLen   = static_cast<int>(this->sampleRate() * 0.005);
    double pos          = m_Pos;
    for (int i = 0; i < n; i++) {
        const int ip       = static_cast<int>(pos);
        const double phase = (pos - ip) * kPhases;
        const int p0       = static_cast<int>(phase);
        const float w      = static_cast<float>(phase - p0);
        const float *k0    = kernel + p0 * kTaps;
        const float *k1    = k0 + kTaps;
        float sl = 0, sr = 0;
        const int first = ip - kHalf + 1;
        for (int k = 0; k < kTaps; k++) {
            const float c   = k0[k] + (k1[k] - k0[k]) * w;
            const float *fr = dev->frameAt(reader, first + k);
            sl += c * fr[0];
            sr += c * fr[1];
        }
        if (m_Fade) {
            const float g = static_cast<float>(m_Fade) / fadeLen;
            sl *= g;
            sr *= g;
            m_Fade = m_Fade >= fadeLen ? 0 : m_Fade + 1;
        }
        L[i] = sl;
        R[i] = sr;
        pos += step;
    }

    /* Keeps the frames the taps still need behind the position */
    const int keep = static_cast<int>(pos) - (kHalf - 1);
    if (keep > 0) {
        dev->consume(reader, keep);
        pos -= keep;
    }
    m_Pos = pos;

    m_DriftAvg += (m_Adjust * 1e6 - m_DriftAvg) * std::min(1.0, blockSec / 3.0);
    this->setMeter(m_MDrift, static_cast<float>(m_DriftAvg));
    this->setMeter(m_MFill, static_cast<float>(m_FillAvg / rate * 1000));
    this->setMeter(m_MOverruns, static_cast<float>(dev->overruns()));
    this->setMeter(m_MGlitches, static_cast<float>(dev->glitches()));
}

void AudioNodeInput::render(int offset, int count)
{
    Param &gain    = m_Params[m_PGain];
    const int mode = static_cast<int>(m_Params[m_PMode].cur + 0.5f);
    const float *L = m_Block[0].data() + offset;
    const float *R = m_Block[1].data() + offset;
    float *o0      = this->frame(0, offset);
    float *o1      = m_OutCount > 1 ? this->frame(1, offset) : nullptr;

    float g = std::pow(10.f, gain.cur * 0.05f);
    for (int i = 0; i < count; i++) {
        if (gain.moving()) {
            g = std::pow(10.f, gain.next() * 0.05f);
        }
        float l = L[i], r = R[i];
        switch (mode) {
            case 1: r = l; break;
            case 2: l = r; break;
            case 3: l = r = 0.5f * (l + r); break;
            default: break;
        }
        if (o1) {
            o0[i] = l * g;
            o1[i] = r * g;
        } else {
            o0[i] = (mode == 0 ? 0.5f * (l + r) : l) * g;
        }
    }
}
// }}}

} // namespace AV
} // namespace Nidium
