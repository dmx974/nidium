/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_audionodedsp_h__
#define av_audionodedsp_h__

#include "AV/AudioNode.h"
#include "AV/dsp/Kernel.h"
#include "AV/dsp/Kernels.h"

namespace Nidium {
namespace AV {

/*
    The native DSP nodes ("eq", "compressor", "fdn-reverb", "convolver"...) :
    a kernel (AV/dsp) in the graph. It works in place, in the frames of the
    node, and the times of its events are samples of the graph
    (Audio::getSampleTime()). The main thread sets it by its parameters
    (kernel()->params()), and reads its meters.
*/
class AudioNodeDSP : public AudioNode
{
public:
    /*
        Create the node of |type| ("eq", "compressor"...), or nullptr if no
        such type. Throws AudioNodeException for wrong channel counts.
    */
    static AudioNodeDSP *Create(const char *type, int in, int out, Audio *audio);
    static bool HasType(const char *type);

    virtual ~AudioNodeDSP();

    DSP::Kernel *kernel() const
    {
        return m_Kernel;
    }

    bool process() override;

protected:
    /* Takes |kernel| */
    AudioNodeDSP(DSP::Kernel *kernel, int in, int out, Audio *audio);

private:
    DSP::Kernel *m_Kernel;
};

/* "clip" : a source, the graph runs while one plays */
class AudioNodeClip : public AudioNodeDSP
{
public:
    AudioNodeClip(DSPClip *clip, int out, Audio *audio);
    ~AudioNodeClip();

    bool isPlaying() override;
    /* What it plays is in memory */
    bool isReady() override
    {
        return true;
    }
};

} // namespace AV
} // namespace Nidium

#endif
