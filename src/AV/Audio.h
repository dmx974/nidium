/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_audio_h__
#define av_audio_h__

#include <stdint.h>

#include <vector>
#include <pthread.h>

#include <ape_netlib.h>
#include "Core/SharedMessages.h"

#include "AV.h"

struct PaUtilRingBuffer;
struct PaStreamCallbackTimeInfo;
typedef void PaStream;
typedef unsigned long PaStreamCallbackFlags;
typedef int PaStreamCallback(const void *input,
                             void *output,
                             unsigned long frameCount,
                             const PaStreamCallbackTimeInfo *timeInfo,
                             PaStreamCallbackFlags statusFlags,
                             void *userData);

namespace Nidium {
namespace AV {

#define SPAM(a) (void)0

#define NIDIUM_AUDIO_CHECK_EXIT_THREAD \
    if (audio->m_ThreadShutdown) {     \
        SPAM(("Exiting\n"));           \
        return NULL;                   \
    }

class AudioSource;
class AudioNode;
class AudioNodeTarget;
class NodeLink;
class WasapiOutput;
typedef void (*AudioMessageCallback)(void *custom);

class Audio
{
public:
    Audio(ape_global *net,
          unsigned int bufferSize = 0,
          unsigned int channels = 2,
          unsigned int sampleRate = 44100);

    friend class Video;
    friend class AudioSource;
    friend class AudioSourceCustom;

    enum SampleFormat
    {
        FLOAT32 = sizeof(float),
        DOUBLE  = sizeof(double),
        INT32   = sizeof(int32_t),
        INT24   = sizeof(int),
        INT16   = sizeof(int16_t),
        UINT8   = sizeof(uint8_t)
    };

    enum Node
    {
        SOURCE,
        GAIN,
        TARGET,
        CUSTOM,
        CUSTOM_SOURCE,
        REVERB,
        DELAY,
        STEREO_ENHANCER
    };

    struct CallbackMessage
    {
        AudioMessageCallback m_Cbk;
        void *m_Custom;
        CallbackMessage(AudioMessageCallback cbk, void *custom)
            : m_Cbk(cbk), m_Custom(custom)
        {
        }
    };

    ape_global *m_Net;

    AudioParameters *m_OutputParameters;
    AudioParameters *m_InputParameters;
    Core::SharedMessages *m_SharedMsg;
    int m_SourcesCount;
    int64_t m_PlaybackStartTime;
    int64_t m_PlaybackConsumedFrame;
    AudioNodeTarget *m_Output;

    static void *queueThread(void *args);
    void bufferData();
    static int InitPortAudioOutput(AudioParameters *params,
                                   PaStream **outputStream,
                                   PaStreamCallback *callback,
                                   void *userData);
    static int GetOutputBufferSize(AudioParameters *params);
    int openOutput();
    int openInput();
    AudioNode *addSource(AudioNode *source, bool externallyManaged);
    void removeSource(AudioNode *source);
    AudioNode *createNode(Audio::Node node, int input, int ouput);
    bool connect(NodeLink *input, NodeLink *output);
    bool disconnect(NodeLink *input, NodeLink *output);
    void setVolume(float volume);
    float getVolume();
    static int getOutputBufferSize();
    double getLatency();
    /*
        The latency of the output once it's opened, in seconds : what the graph
        keeps ready, and the latency of the system.
    */
    double getOutputLatency();
    /*
        What the output is : "wasapi" or "portaudio", the mode ("shared",
        "shared-low-latency", "exclusive"), the period of the device and its
        buffer (frames), the latency the driver reports, and the one measured
        (written and not played yet), in seconds.
    */
    struct OutputInfo
    {
        const char *backend;
        const char *mode;
        int periodFrames;
        int bufferFrames;
        int queueFrames;
        double streamLatency;
        double measuredLatency;
        uint32_t deviceGlitches;
    };
    OutputInfo getOutputInfo();
    /*
        The clock of the output device : |frames| played at |time| (seconds
        of MIDIClock::Now()). False when the output doesn't give it
        (PortAudio) or before its first period.
    */
    bool getOutputClock(int64_t *frames, double *time);
    /* The gaps in the output since it was opened, see renderOutput() */
    uint32_t getUnderruns()
    {
        return m_Underruns;
    }
    void wakeup(bool block = true);
    void shutdown();
    void lockSources();
    void unlockSources();
    void lockQueue();
    void unlockQueue();
    /*
        A wire, a node or a source was added or removed : the order of the
        nodes is computed again before the next round. With the queue locked.
    */
    /*
        The time of the graph, in samples : the first sample of the block the
        next round computes (of the one being computed, on the audio thread).
        The timed events of the DSP nodes use it.
    */
    /*
        The time the graph takes to compute a block, as a fraction of the
        duration of the block : its average (over about 20 blocks), and its
        peak (which decays by 0.1 % per block).
    */
    float getLoad() const
    {
        return m_Load.load(std::memory_order_relaxed);
    }
    float getPeakLoad() const
    {
        return m_PeakLoad.load(std::memory_order_relaxed);
    }

    /*
        The sample of the graph that corresponds to |wall|, a time of
        MIDIClock::Now() (seconds) : the time the graph computes it, from a
        line that follows the rounds (the earliest the graph computes a
        sample, see processQueue()). -1 before the first round.
    */
    double sampleTimeAt(double wall) const
    {
        double origin = m_ClockOrigin.load(std::memory_order_relaxed);
        if (origin == 0) {
            return -1;
        }
        return (wall - origin) * m_OutputParameters->m_SampleRate;
    }

    int64_t getSampleTime() const
    {
        return m_SampleTime.load(std::memory_order_acquire);
    }

    void graphChanged()
    {
        m_GraphChanged = true;
    }
    void postMessage(AudioMessageCallback cbk, void *custom);
    void postMessage(AudioMessageCallback cbk, void *custom, bool block);

    ~Audio();

private:
    struct AudioSources
    {
        AudioNode *curr;
        bool externallyManaged;

        AudioSources *next;
        AudioSources *prev;
    };

    PaStream *m_InputStream;
    PaStream *m_OutputStream;
    /* The output of Windows, when PortAudio isn't used (see openOutput()) */
    WasapiOutput *m_Wasapi = nullptr;
    /* Gives the output |frames| frames from the queue (on the thread of the output) */
    void renderOutput(float *out, unsigned long frames, bool systemUnderflow);
    static void WasapiRender(void *user, float *out, int frames);
    float *m_rBufferOutData;
    float m_volume;
    pthread_t m_ThreadQueue;
    NIDIUM_PTHREAD_VAR_DECL(m_QueueHaveData)
    NIDIUM_PTHREAD_VAR_DECL(m_QueueHaveSpace)
    NIDIUM_PTHREAD_VAR_DECL(m_QueueMessagesFlushed)
    pthread_mutex_t m_ShutdownLock, m_RecurseLock, m_SourcesLock;
    PaUtilRingBuffer *m_rBufferOut;
    bool m_HaveData, m_NotEmpty;
    bool m_QueueFreeLock;
    /* The nodes in the order they are processed, see buildOrder() */
    std::vector<AudioNode *> m_Order;
    bool m_GraphChanged = true;
    uint64_t m_Visit    = 0;
    void buildOrder();
    void visitNode(AudioNode *node);
    /* Samples (per channel) the queue thread keeps ready in m_rBufferOut */
    std::atomic<unsigned int> m_QueueFrames{ 0 };
    /* What m_rBufferOut can hold, in frames */
    unsigned int m_RingFrames = 0;
    double m_OutputLatency     = 0;
    std::atomic<uint32_t> m_Underruns{ 0 };
    std::atomic<int64_t> m_SampleTime{ 0 };
    std::atomic<float> m_Load{ 0 };
    /* MIDIClock::Now() of the sample 0 of the graph, see sampleTimeAt() */
    std::atomic<double> m_ClockOrigin{ 0 };
    std::atomic<float> m_PeakLoad{ 0 };
    bool m_LastCallbackFull = false;
    bool m_SharedMsgFlush;
    bool m_ThreadShutdown;
    AudioSources *m_Sources;
    int m_QueueCount;

    void readMessages();
    void readMessages(bool flush);
    void processQueue();
    bool canWriteFrame();

    inline bool haveSourceActive(bool excludeExternal);
    static int paOutputCallback(const void *inputBuffer,
                                void *outputBuffer,
                                unsigned long framesPerBuffer,
                                const PaStreamCallbackTimeInfo *timeInfo,
                                PaStreamCallbackFlags statusFlags,
                                void *userData);

    int paOutputCallbackMethod(const void *inputBuffer,
                               void *outputBuffer,
                               unsigned long framesPerBuffer,
                               const PaStreamCallbackTimeInfo *timeInfo,
                               PaStreamCallbackFlags statusFlags);
};

} // namespace AV
} // namespace Nidium

#endif
