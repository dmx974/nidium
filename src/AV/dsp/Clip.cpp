/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Kernels.h"

#include <algorithm>
#include <cmath>
#include <string.h>

namespace Nidium {
namespace AV {

DSPClip::DSPClip(const DSP::Format &format) : Kernel("clip", format)
{
    m_PPlay     = this->addParam("play", 0, 0, 1, 3);
    m_PLoop     = this->addParam("loop", 0, 0, 1, 0);
    m_PPosition = this->addParam("position", 0, 0, 86400, 0);
    m_PSpeed    = this->addParam("speed", 1, 0, 16);
    m_PGain     = this->addParam("gain", 0, -90, 24);

    m_MPosition = this->addMeter("position");
    m_MPlaying  = this->addMeter("playing");

    m_Level.assign(this->blockSize(), 0.f);
}

void DSPClip::setSamples(std::shared_ptr<const Samples> samples)
{
    if (samples && (samples->channels.empty() || samples->length <= 0 || samples->sampleRate <= 0)) {
        samples = nullptr;
    }
    m_Given = std::move(samples);
    m_Samples.give(m_Given);
}

bool DSPClip::isPlaying() const
{
    const Param &play = m_Params[m_PPlay];

    if (m_Params.waiting() || m_Samples.waiting()) {
        return true;
    }

    return m_Samples.get() && !m_Ended && (play.cur > 0 || play.moving());
}

void DSPClip::beginBlock(int frames)
{
    if (!m_Samples.take()) {
        return;
    }

    m_At    = 0;
    m_Part  = 0;
    m_Ended = false;
}

void DSPClip::paramChanged(int idx)
{
    if (idx == m_PPosition) {
        const double rate = m_Samples.get() ? m_Samples.get()->sampleRate : this->sampleRate();

        m_At    = llround(static_cast<double>(m_Params[m_PPosition].cur) * rate);
        m_Part  = 0;
        m_Ended = false;
    } else if (idx == m_PPlay && m_Ended && m_Params[m_PPlay].target > 0) {
        m_At    = 0;
        m_Part  = 0;
        m_Ended = false;
    }
}

float DSPClip::sampleAt(const std::vector<float> &channel, int64_t at, bool loops) const
{
    const int64_t length = static_cast<int64_t>(channel.size());

    if (loops) {
        at = (at % length + length) % length;
    }

    return at >= 0 && at < length ? channel[at] : 0.f;
}

bool DSPClip::wrap(bool loops)
{
    const int64_t length = m_Samples.get()->length;

    if (m_At < length) {
        return true;
    }
    if (!loops) {
        m_Ended = true;
        return false;
    }
    m_At %= length;

    return true;
}

void DSPClip::render(int offset, int count)
{
    const Samples *samples = m_Samples.get();
    Param &play = m_Params[m_PPlay], &gain = m_Params[m_PGain], &speed = m_Params[m_PSpeed];
    const bool loops = m_Params[m_PLoop].cur >= 0.5f;
    /* It's heard until the end of the glide that stops it */
    const int heard = !samples || m_Ended ? 0 : play.target > 0 ? count : std::min(count, play.remain);
    int done        = 0;

    /* What each sample is multiplied by */
    const bool moves   = play.moving() || gain.moving();
    const float steady = play.cur * DSP::DbToGain(gain.cur);
    if (heard && moves) {
        float g = DSP::DbToGain(gain.cur);
        for (int i = 0; i < count; i++) {
            if (gain.moving()) {
                g = DSP::DbToGain(gain.next());
            }
            m_Level[i] = play.next() * g;
        }
    } else {
        play.skip(count);
        gain.skip(count);
    }

    if (heard) {
        const double ratio = samples->sampleRate / this->sampleRate();
        const int channels = static_cast<int>(samples->channels.size());

        if (!speed.moving() && speed.cur * ratio == 1 && m_Part == 0) {
            /* As they are */
            while (done < heard && this->wrap(loops)) {
                const int n = static_cast<int>(std::min<int64_t>(heard - done, samples->length - m_At));

                for (int ch = 0; ch < m_OutCount; ch++) {
                    const float *from = samples->channels[std::min(ch, channels - 1)].data() + m_At;
                    float *to         = this->frame(ch, offset + done);

                    if (moves) {
                        for (int i = 0; i < n; i++) {
                            to[i] = from[i] * m_Level[done + i];
                        }
                    } else {
                        for (int i = 0; i < n; i++) {
                            to[i] = from[i] * steady;
                        }
                    }
                }
                m_At += n;
                done += n;
            }
        } else {
            for (; done < heard && this->wrap(loops); done++) {
                const float level = moves ? m_Level[done] : steady;
                const float t     = static_cast<float>(m_Part);
                const bool inside = m_At >= 1 && m_At + 2 < samples->length;

                /* Between the four samples around (Catmull-Rom) */
                for (int ch = 0; ch < m_OutCount; ch++) {
                    const std::vector<float> &from = samples->channels[std::min(ch, channels - 1)];
                    float y[4];

                    for (int k = 0; k < 4; k++) {
                        y[k] = inside ? from[m_At + k - 1] : this->sampleAt(from, m_At + k - 1, loops);
                    }
                    const float a = 0.5f * (y[3] - y[0]) + 1.5f * (y[1] - y[2]);
                    const float b = y[0] - 2.5f * y[1] + 2 * y[2] - 0.5f * y[3];
                    const float c = 0.5f * (y[2] - y[0]);

                    this->frame(ch, offset)[done] = (((a * t + b) * t + c) * t + y[1]) * level;
                }

                const double next  = m_Part + speed.next() * ratio;
                const double whole = std::floor(next);

                m_At += static_cast<int64_t>(whole);
                m_Part = next - whole;
            }
        }
    }

    speed.skip(count - done);
    for (int ch = 0; ch < m_OutCount; ch++) {
        std::fill_n(this->frame(ch, offset) + done, count - done, 0.f);
    }

    this->setMeter(m_MPlaying, done ? 1.f : 0.f);
    if (samples) {
        this->setMeter(m_MPosition,
                       static_cast<float>(std::min(m_At, samples->length) / samples->sampleRate));
    }
}

} // namespace AV
} // namespace Nidium
