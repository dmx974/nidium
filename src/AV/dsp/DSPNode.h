/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_dspnode_h__
#define av_dsp_dspnode_h__

#include <atomic>
#include <stdint.h>

#include "AV/AudioNode.h"

namespace Nidium {
namespace AV {

/*
    The native DSP nodes ("eq", "compressor", "fdn-reverb", "convolver"...),
    made for the audio thread : everything is allocated when the node is
    created (or by the main thread, handed over with an atomic pointer),
    nothing in process().

    Parameters are floats with a range. The main thread changes them with
    events (pushEvent()), written in a lock-free ring (one writer : the main
    thread, one reader : the audio thread). The audio thread sorts them by
    time and splits the block where they fall, so automation is sample
    accurate :
    - kEvent_Set : glide to the value over the smoothing time of the
      parameter (set() from JS), from the start of the next block. Before
      the node processed its first block, the value is taken at once.
    - kEvent_SetAt : the value, exactly at the sample |time|.
    - kEvent_Ramp : a linear ramp from the value at |time| to |value| at |end|.
    - kEvent_Cancel : drops the events of the parameter not applied yet, the
      value stays where it is.
    Times are samples of the graph (Audio::getSampleTime()).

    A node also exposes meters (gain reduction, levels...) : floats written by
    the audio thread and read by the main thread (getMeter()). Every node has
    "cpu" : the time of its process(), in microseconds per block.

    Every node has the "bypass" parameter : on (>= 0.5), its frames go through
    untouched (the outputs that have no input get the first one).
*/
class AudioNodeDSP : public AudioNode
{
public:
    enum EventType
    {
        kEvent_Set,
        kEvent_SetAt,
        kEvent_Ramp,
        kEvent_Cancel
    };

    struct Param
    {
        const char *name;
        float min, max, def;
        /* Samples of the glide of kEvent_Set */
        int smoothing;

        float cur, target, step;
        int remain;

        /* The next value, one sample further */
        inline float next()
        {
            if (remain) {
                cur += step;
                if (--remain == 0) {
                    cur = target;
                }
            }
            return cur;
        }
        /* Advance |n| samples at once */
        inline void skip(int n)
        {
            if (remain) {
                if (n >= remain) {
                    cur    = target;
                    remain = 0;
                } else {
                    cur += step * n;
                    remain -= n;
                }
            }
        }
        inline bool moving() const
        {
            return remain > 0;
        }
        void glide(float value, int samples);
    };

    static const int kMaxParams = 96;
    static const int kMaxMeters = 16;
    static const int kRingSize  = 512;

    /*
        Create the node of |type| ("eq", "compressor"...), or nullptr if no
        such type. Throws AudioNodeException for wrong channel counts.
    */
    static AudioNodeDSP *Create(const char *type, int in, int out, Audio *audio);

    virtual ~AudioNodeDSP();

    const char *getType() const
    {
        return m_Type;
    }

    /* Main thread */
    int findParam(const char *name) const;
    int getParamCount() const
    {
        return m_ParamCount;
    }
    const Param &getParam(int idx) const
    {
        return m_Params[idx];
    }
    bool pushEvent(int param, EventType type, float value, int64_t time, int64_t end);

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

    bool process() override;

    /*
        The value of a parameter given by a name ("lowpass" for a filter
        type, "tube" for the shape of a saturator), -1 if it has no such name.
    */
    virtual int valueFromName(int param, const char *name) const;

protected:
    AudioNodeDSP(const char *type, int inCount, int outCount, Audio *audio);

    /* At creation only */
    int addParam(const char *name, float def, float min, float max, float smoothMs = 20);
    int addMeter(const char *name);

    /*
        Process |count| samples of the frames, from |offset|. The parameters
        are at the value of the first sample : call next() once per sample
        (or skip()) for the ones that glide.
    */
    virtual void render(int offset, int count) = 0;

    /*
        Called once per block before render(), bypassed or not, with all the
        input of the block in the frames (for what works by whole blocks).
    */
    virtual void beginBlock()
    {
    }

    /* A parameter changed at once (kEvent_SetAt, start of a glide) */
    virtual void paramChanged(int idx)
    {
    }

    inline void setMeter(int idx, float value)
    {
        m_Meters[idx].store(value, std::memory_order_relaxed);
    }

    inline float *frame(int channel, int offset)
    {
        return m_Frames[channel] + offset;
    }

    double sampleRate() const;
    int blockSize() const;

    Param m_Params[kMaxParams];
    int m_ParamCount = 0;
    int m_Bypass;
    /* The meter "cpu" : microseconds per block */
    int m_MCpu;

private:
    struct Event
    {
        int64_t time;
        int64_t end;
        float value;
        int16_t param;
        uint8_t type;
    };

    void drainEvents();
    void applyEvent(const Event &ev, int64_t now);

    const char *m_Type;

    Event m_Ring[kRingSize];
    std::atomic<uint32_t> m_RingWrite{ 0 };
    std::atomic<uint32_t> m_RingRead{ 0 };

    /* Read from the ring, sorted by time */
    Event m_Pending[kRingSize];
    int m_PendingCount = 0;
    /* Before the first block, set() doesn't glide : it's the initial value */
    bool m_Started = false;

    const char *m_MeterNames[kMaxMeters];
    std::atomic<float> m_Meters[kMaxMeters];
    int m_MeterCount = 0;
};

} // namespace AV
} // namespace Nidium

#endif
