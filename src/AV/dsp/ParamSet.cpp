/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/ParamSet.h"

#include <string.h>
#include <cmath>
#include <algorithm>

namespace Nidium {
namespace AV {
namespace DSP {

void Param::glide(float value, int samples)
{
    value  = std::min(max, std::max(min, value));
    target = value;
    if (samples <= 0 || value == cur) {
        cur    = value;
        remain = 0;
        step   = 0;
    } else {
        step   = (value - cur) / samples;
        remain = samples;
    }
}

int ParamSet::add(const char *name, float def, float min, float max, int smoothing)
{
    if (m_Count >= kMaxParams) {
        return -1;
    }
    Param &p    = m_Params[m_Count];
    p.name      = name;
    p.min       = min;
    p.max       = max;
    p.def       = def;
    p.smoothing = smoothing;
    p.cur = p.target = def;
    p.step           = 0;
    p.remain         = 0;

    return m_Count++;
}

int ParamSet::find(const char *name) const
{
    for (int i = 0; i < m_Count; i++) {
        if (strcmp(m_Params[i].name, name) == 0) {
            return i;
        }
    }
    return -1;
}

bool ParamSet::push(int param, EventType type, float value, int64_t time, int64_t end)
{
    if (param < 0 || param >= m_Count || !std::isfinite(value)) {
        return false;
    }

    uint32_t w = m_RingWrite.load(std::memory_order_relaxed);
    uint32_t r = m_RingRead.load(std::memory_order_acquire);
    if (w - r >= kRingSize) {
        /* Full : the audio thread doesn't run (no source plays) */
        return false;
    }

    Event &ev = m_Ring[w % kRingSize];
    ev.time   = time;
    ev.end    = end;
    ev.value  = value;
    ev.param  = static_cast<int16_t>(param);
    ev.type   = static_cast<uint8_t>(type);

    m_RingWrite.store(w + 1, std::memory_order_release);

    return true;
}

/* From the ring to m_Pending, kept sorted by time (stable : same time, same order) */
void ParamSet::begin()
{
    uint32_t r = m_RingRead.load(std::memory_order_relaxed);
    uint32_t w = m_RingWrite.load(std::memory_order_acquire);

    for (; r != w; r++) {
        const Event &ev = m_Ring[r % kRingSize];

        if (ev.type == kEvent_Cancel) {
            int n = 0;
            for (int i = 0; i < m_PendingCount; i++) {
                if (m_Pending[i].param != ev.param) {
                    m_Pending[n++] = m_Pending[i];
                }
            }
            m_PendingCount = n;
            Param &p       = m_Params[ev.param];
            p.glide(p.cur, 0);
            continue;
        }

        if (m_PendingCount >= kRingSize) {
            continue;
        }

        int i = m_PendingCount++;
        while (i > 0 && m_Pending[i - 1].time > ev.time) {
            m_Pending[i] = m_Pending[i - 1];
            i--;
        }
        m_Pending[i] = ev;
    }

    m_RingRead.store(r, std::memory_order_release);
}

void ParamSet::apply(const Event &ev, int64_t now)
{
    Param &p = m_Params[ev.param];

    switch (ev.type) {
        case kEvent_Set:
            p.glide(ev.value, m_Started ? p.smoothing : 0);
            break;
        case kEvent_SetAt:
            p.glide(ev.value, 0);
            break;
        case kEvent_Ramp:
            p.glide(ev.value, static_cast<int>(std::max<int64_t>(0, ev.end - now)));
            break;
    }
}

void ParamSet::end()
{
    m_Started = true;
    if (m_Applied) {
        memmove(m_Pending, m_Pending + m_Applied, (m_PendingCount - m_Applied) * sizeof(Event));
        m_PendingCount -= m_Applied;
        m_Applied = 0;
    }
}

} // namespace DSP
} // namespace AV
} // namespace Nidium
