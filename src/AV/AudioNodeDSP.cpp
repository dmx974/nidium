/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/AudioNodeDSP.h"
#include "AV/AudioNodeInput.h"

#include <string.h>

namespace Nidium {
namespace AV {

AudioNodeDSP::AudioNodeDSP(DSP::Kernel *kernel, int in, int out, Audio *audio)
    : AudioNode(in, out, audio), m_Kernel(kernel)
{
}

AudioNodeDSP::~AudioNodeDSP()
{
    delete m_Kernel;
}

bool AudioNodeDSP::process()
{
    return m_Kernel->process(m_Frames, m_Frames, m_Kernel->blockSize(), m_Audio->getSampleTime());
}

bool AudioNodeDSP::HasType(const char *type)
{
    return strcmp(type, "input") == 0 || DSP::HasType(type);
}

AudioNodeDSP *AudioNodeDSP::Create(const char *type, int in, int out, Audio *audio)
{
    if (!HasType(type)) {
        return nullptr;
    }
    const DSP::Format format = { in, out, static_cast<double>(audio->m_OutputParameters->m_SampleRate),
                                 audio->m_OutputParameters->m_FramesPerBuffer };
    if (strcmp(type, "input") == 0) {
        if (in != 0 || out < 1 || out > 2) {
            throw new AudioNodeException("an input has no inputs and 1 or 2 outputs");
        }
        return new AudioNodeInput(format, audio);
    }

    const char *error   = nullptr;
    DSP::Kernel *kernel = DSP::Create(type, format, &error);
    if (kernel == nullptr) {
        throw new AudioNodeException(error);
    }
    return new AudioNodeDSP(kernel, in, out, audio);
}

} // namespace AV
} // namespace Nidium
