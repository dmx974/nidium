/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_paramset_h__
#define av_dsp_paramset_h__

#include <atomic>
#include <stdint.h>

namespace Nidium {
namespace AV {
namespace DSP {

/* A number an effect is set by, and its glide to the next value it's given */
struct Param
{
    const char *name;
    float min, max, def;
    /* Samples of the glide of ParamSet::kEvent_Set */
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

/*
    The parameters of a kernel, and the events that change them. Another
    thread pushes the events (push()) in a lock-free ring : one writer, and
    one reader, the thread that processes the kernel. This one sorts them by
    time and applies each at its sample, so automation is sample accurate :
    - kEvent_Set : glide to the value over the smoothing time of the
      parameter, from the start of the next block. Before the first block was
      processed, the value is taken at once.
    - kEvent_SetAt : the value, exactly at the sample |time|.
    - kEvent_Ramp : a linear ramp from the value at |time| to |value| at |end|.
    - kEvent_Cancel : drops the events of the parameter not applied yet, the
      value stays where it is.
    Nothing is allocated : the sizes are fixed.
*/
class ParamSet
{
public:
    enum EventType
    {
        kEvent_Set,
        kEvent_SetAt,
        kEvent_Ramp,
        kEvent_Cancel
    };

    static const int kMaxParams = 96;
    static const int kRingSize  = 512;

    /* Before anything else. |name| isn't copied. Returns its number, -1 when there are too many */
    int add(const char *name, float def, float min, float max, int smoothing);

    int count() const
    {
        return m_Count;
    }
    /* -1 if there is none of this name */
    int find(const char *name) const;
    Param &operator[](int idx)
    {
        return m_Params[idx];
    }
    const Param &operator[](int idx) const
    {
        return m_Params[idx];
    }

    /*
        The thread that writes. False if the event isn't taken : no such
        parameter, a value that isn't finite, or a full ring (nothing
        processes the kernel).
    */
    bool push(int param, EventType type, float value, int64_t time, int64_t end);

    /* The thread that processes : a block is begin(), then until() and apply() along it, then end() */
    void begin();
    /* Applies what is due at the sample |now|, calls changed(param) for each */
    template <typename Changed>
    void apply(int64_t now, Changed changed)
    {
        while (m_Applied < m_PendingCount && m_Pending[m_Applied].time <= now) {
            const Event &ev = m_Pending[m_Applied++];
            this->apply(ev, now);
            changed(ev.param);
        }
    }
    /* The samples from |now| to the next event, |max| at most */
    int until(int64_t now, int max) const
    {
        if (m_Applied == m_PendingCount || m_Pending[m_Applied].time - now >= max) {
            return max;
        }
        return static_cast<int>(m_Pending[m_Applied].time - now);
    }
    void end();
    /* Something was pushed that isn't applied yet (the thread that processes, between two blocks) */
    bool waiting() const
    {
        return m_PendingCount > 0
               || m_RingRead.load(std::memory_order_relaxed) != m_RingWrite.load(std::memory_order_acquire);
    }

    /* Every parameter |n| samples further */
    void skip(int n)
    {
        for (int i = 0; i < m_Count; i++) {
            m_Params[i].skip(n);
        }
    }

private:
    struct Event
    {
        int64_t time;
        int64_t end;
        float value;
        int16_t param;
        uint8_t type;
    };

    void apply(const Event &ev, int64_t now);

    Param m_Params[kMaxParams];
    int m_Count = 0;

    Event m_Ring[kRingSize];
    std::atomic<uint32_t> m_RingWrite{ 0 };
    std::atomic<uint32_t> m_RingRead{ 0 };

    /* Read from the ring, sorted by time ; the first m_Applied ones were applied during this block */
    Event m_Pending[kRingSize];
    int m_PendingCount = 0;
    int m_Applied      = 0;
    /* Before the first block kEvent_Set doesn't glide : it's the initial value */
    bool m_Started = false;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
