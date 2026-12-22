/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_kernel_h__
#define av_dsp_kernel_h__

#include <atomic>
#include <stdint.h>

#include "AV/dsp/ParamSet.h"

namespace Nidium {
namespace AV {
namespace DSP {

/* What a kernel is made for */
struct Format
{
    int in, out;
    double sampleRate;
    /* The samples of a block, at most */
    int blockSize;
};

/*
    A kernel is what computes an effect ("eq", "compressor", "fdn-reverb",
    "convolver"...), a source or a meter, and knows nothing of who runs it :
    channels of samples come in, channels go out. The nodes of the audio graph
    wrap one each (AudioNodeDSP). Nothing here needs the graph, the engine of
    JS nor a device : the directory AV/dsp is the standard library only
    (the nidiumdsp target), so a kernel can be run from anywhere, offline or
    in a test (tests/gunittest/dsp.cpp).

    It's made for a real time thread : everything is allocated when it's
    created (or by the thread that owns it, handed over with an atomic
    pointer), nothing in process(), which never waits either.

    What sets it is its parameters (ParamSet). It also has meters (gain
    reduction, levels...) : floats written by process() and read by another
    thread (getMeter()). Every kernel has "cpu" : the time of its process(),
    in microseconds per block.

    Every kernel has the "bypass" parameter : on (>= 0.5), what comes in goes
    out untouched (the outputs that have no input get the first one).
*/
class Kernel
{
public:
    static const int kMaxMeters = 16;

    virtual ~Kernel();
    Kernel(const Kernel &) = delete;
    Kernel &operator=(const Kernel &) = delete;

    const char *getType() const
    {
        return m_Type;
    }
    double sampleRate() const
    {
        return m_Format.sampleRate;
    }
    int blockSize() const
    {
        return m_Format.blockSize;
    }

    ParamSet &params()
    {
        return m_Params;
    }
    const ParamSet &params() const
    {
        return m_Params;
    }
    /*
        The value of a parameter given by a name ("lowpass" for a filter
        type, "tube" for the shape of a saturator), -1 if it has no such name.
    */
    virtual int valueFromName(int param, const char *name) const;

    int findMeter(const char *name) const;
    int getMeterCount() const
    {
        return m_MeterCount;
    }
    const char *getMeterName(int idx) const
    {
        return m_MeterNames[idx];
    }
    float getMeter(int idx) const
    {
        return m_Meters[idx].load(std::memory_order_relaxed);
    }
    void setMeter(int idx, float value)
    {
        m_Meters[idx].store(value, std::memory_order_relaxed);
    }

    /*
        One block of |frames| samples per channel, |time| being the sample its
        first one is, on the clock of the events. An input can be the output
        of the same number (in place), they can't overlap otherwise. False,
        and nothing done, for a size it wasn't made for : more than
        blockSize(), or less for a kernel that needs whole blocks.
    */
    bool process(const float *const *in, float *const *out, int frames, int64_t time);
    virtual bool needsWholeBlocks() const
    {
        return false;
    }

protected:
    typedef DSP::Param Param;

    Kernel(const char *type, const Format &format);

    /* At creation only */
    int addParam(const char *name, float def, float min, float max, float smoothMs = 20);
    int addMeter(const char *name);

    /*
        Compute |count| samples from |offset|. m_Out has the inputs already
        (as many as there are outputs), m_In is for the ones that have no
        output (a sidechain). The parameters are at the value of the first
        sample : call next() once per sample (or skip()) for the ones that
        glide.
    */
    virtual void render(int offset, int count) = 0;

    /*
        Called once per block before render(), bypassed or not, with all the
        input of the block (for what works by whole blocks).
    */
    virtual void beginBlock(int frames)
    {
    }

    /* A parameter changed at once (ParamSet::kEvent_SetAt, start of a glide) */
    virtual void paramChanged(int idx)
    {
    }

    inline float *frame(int channel, int offset)
    {
        return m_Out[channel] + offset;
    }

    ParamSet m_Params;
    const int m_InCount;
    const int m_OutCount;
    /* The block being processed */
    const float *const *m_In = nullptr;
    float *const *m_Out      = nullptr;

private:
    const char *m_Type;
    const Format m_Format;
    int m_Bypass;
    /* The meter "cpu" : microseconds per block */
    int m_MCpu;

    const char *m_MeterNames[kMaxMeters];
    std::atomic<float> m_Meters[kMaxMeters];
    int m_MeterCount = 0;
};

/*
    A kernel of |type| ("eq", "compressor"...), null if there is no such type
    or if it can't have these channels (|error| then says why).
*/
Kernel *Create(const char *type, const Format &format, const char **error);
bool HasType(const char *type);

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
