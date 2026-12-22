/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_deviceclock_h__
#define av_dsp_deviceclock_h__

#include <algorithm>
#include <atomic>
#include <stdint.h>

namespace Nidium {
namespace AV {
namespace DSP {

/*
    The clock of a device that only calls when it wants samples : how many it
    took, and the time that is on the line its calls follow.

    A call comes late (the scheduler, a driver that asks for several blocks at
    once) and never early : the line is the lower bound of the times, not their
    average, so what is late moves nothing. It rises by 200 ppm to follow a
    device slower than the clock of the system, and goes at once to where the
    calls are when none came near it for half a second (a device that took its
    first blocks before it started, or that was paused).

    One thread calls took(), any reads.
*/
class DeviceClock
{
public:
    /* The device takes |frames| frames at |now| (seconds) */
    void took(int frames, double now, double rate)
    {
        m_Taken += frames;
        const double at = now - m_Taken / rate;
        if (m_WindowEnd == 0 || at > m_Origin + 0.25) {
            m_Origin    = at;
            m_Lowest    = at;
            m_WindowEnd = now + kWindow;
        } else {
            m_Origin = std::min(at, m_Origin + (now - m_Last) * kRise);
            m_Lowest = std::min(m_Lowest, at);
            if (now >= m_WindowEnd) {
                if (m_Lowest > m_Origin + 0.0005) {
                    m_Origin = m_Lowest;
                }
                m_Lowest    = at;
                m_WindowEnd = now + kWindow;
            }
        }
        m_Last = now;

        const uint32_t seq = m_Seq.load(std::memory_order_relaxed);
        m_Seq.store(seq + 1, std::memory_order_relaxed);
        std::atomic_thread_fence(std::memory_order_release);
        m_Frames.store(m_Taken, std::memory_order_relaxed);
        m_Time.store(m_Origin + m_Taken / rate, std::memory_order_relaxed);
        m_Seq.store(seq + 2, std::memory_order_release);
    }

    /* |frames| were taken at |time|. False before the first call */
    bool read(int64_t *frames, double *time) const
    {
        for (;;) {
            const uint32_t seq = m_Seq.load(std::memory_order_acquire);
            if (seq == 0) {
                return false;
            }
            const int64_t f = m_Frames.load(std::memory_order_relaxed);
            const double t  = m_Time.load(std::memory_order_relaxed);
            std::atomic_thread_fence(std::memory_order_acquire);
            if (!(seq & 1) && m_Seq.load(std::memory_order_relaxed) == seq) {
                *frames = f;
                *time   = t;
                return true;
            }
        }
    }

private:
    static constexpr double kWindow = 0.5;
    static constexpr double kRise   = 200e-6;

    /* The thread of the device */
    int64_t m_Taken    = 0;
    double m_Origin    = 0;
    double m_Lowest    = 0;
    double m_WindowEnd = 0;
    double m_Last      = 0;

    std::atomic<uint32_t> m_Seq{ 0 };
    std::atomic<int64_t> m_Frames{ 0 };
    std::atomic<double> m_Time{ 0 };
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
