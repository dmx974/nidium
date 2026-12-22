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

#include <atomic>
#include <memory>

#include <nl_netlib.h>
#include "AV/dsp/DeviceClock.h"
#include "AV/dsp/WorkGraph.h"
#include "Core/SharedMessages.h"

#include "AV.h"

namespace Nidium {
namespace AV {

#define SPAM(a) (void)0

class AudioSource;
class AudioOutput;
class RingBuffer;
class AudioNode;
class AudioNodeTarget;
class NodeLink;
class WasapiOutput;
typedef void (*AudioMessageCallback)(void *custom);

class Audio
{
public:
    Audio(nl_global *net,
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

    nl_global *m_Net;

    AudioParameters *m_OutputParameters;
    Core::SharedMessages *m_SharedMsg;
    AudioNodeTarget *m_Output;

    static void *queueThread(void *args);
    void bufferData();
    /* Starts the output device. 0 when it plays */
    int openOutput();
    AudioNode *addSource(AudioNode *source, bool externallyManaged);
    void removeSource(AudioNode *source);
    AudioNode *createNode(Audio::Node node, int input, int ouput);
    bool connect(NodeLink *output, NodeLink *input);
    bool disconnect(NodeLink *output, NodeLink *input);
    /* For the nodes : they tell when they come, go, and when their wires change */
    void addNode(AudioNode *node);
    void removeNode(AudioNode *node);
    void updateGraph();
    void setVolume(float volume);
    float getVolume();
    /*
        Seconds between a block of the graph and its sound : what waits
        for the device, and what the device says it takes.
    */
    double getLatency();
    /*
        What the output is : "wasapi", "cubeb" or "portaudio", the mode ("shared",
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
        of MIDIClock::Now()), or taken, when it doesn't say what it played
        (every output but WASAPI) : a constant away, so as good to follow
        the device. False before its first period.
    */
    bool getOutputClock(int64_t *frames, double *time);
    /*
        Which frame is heard now, counted from the first one the graph gave
        to the output (m_FramesQueued counts them) : what the device took,
        where it is in what it took last, minus what it says it needs to
        play it. It moves with the time, not with the callbacks of the
        device : a source tells from it what is heard of its file, see
        AudioSource::getClock(). Any thread.
    */
    double getHeardFrame();
    /* The frames the graph gave to the output (queue thread) */
    std::atomic<uint64_t> m_FramesQueued{ 0 };
    /*
        How many times the device asked for sound and got less than it
        wanted while a source was playing : each one is a gap that was
        heard.
    */
    uint64_t getUnderruns();
    /* The library that plays the sound, see AudioOutput::name() */
    const char *getBackend();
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
        What the nodes took, all the threads added, as a fraction of the
        duration of a block : what getLoad() would be with one thread.
        And the threads the last round ran on, see roundThreads().
    */
    float getWork() const
    {
        return m_Work.load(std::memory_order_relaxed);
    }
    int getThreads() const
    {
        return m_Threads.load(std::memory_order_relaxed);
    }
    /* The most threads a round can take, 1 : the queue thread alone. 0 : what suits the machine */
    int getMaxThreads() const
    {
        return m_MaxThreads.load(std::memory_order_relaxed);
    }
    void setMaxThreads(int threads);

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
        this->updateGraph();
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

    /* The device. Null when the system has none */
    AudioOutput *m_Device;
    bool m_DeviceOpened = false;
    /* The members below that are atomic are set by one thread and read by others */
    std::atomic<float> m_volume;
    /* NIDIUM_MUTE is set : the graph runs as usual, what goes out is silence */
    bool m_Muted = false;
    pthread_t m_ThreadQueue;
    NIDIUM_PTHREAD_VAR_DECL(m_QueueHaveData)
    NIDIUM_PTHREAD_VAR_DECL(m_QueueHaveSpace)
    NIDIUM_PTHREAD_VAR_DECL(m_QueueMessagesFlushed)
    pthread_mutex_t m_ShutdownLock, m_RecurseLock, m_SourcesLock;
    /* What goes to the device : interleaved samples, written by the queue thread */
    RingBuffer *m_rBufferOut;
    /* One block, interleaved, on its way there */
    float *m_Block = nullptr;
    /* One channel of a block for each thread, to sum what comes to an input */
    float *m_Scratch = nullptr;
    /* Every node, and the ones a round goes through, in order : see updateGraph() */
    std::vector<AudioNode *> m_Nodes;
    std::vector<AudioNode *> m_Order;
    /* What each node of m_Order needs before its turn, and the threads that run them */
    std::unique_ptr<DSP::WorkGraph> m_Rounds;
    std::atomic<int> m_MaxThreads{ 1 };
    std::atomic<int> m_Threads{ 1 };
    std::atomic<float> m_Work{ 0 };
    /* What the last rounds had to share, and whether they were (the queue thread) */
    double m_ToShare = 0;
    bool m_Shares    = false;
#ifdef __APPLE__
    /* The work interval of the queue thread, which the other threads join */
    std::atomic<void *> m_WorkInterval{ nullptr };
#endif
    /* The most frames the device asked for at once */
    std::atomic<int> m_PeriodFrames{ 0 };
    /*
        The device has blocks made while a source played : from the first
        one on, and until a round finds nothing that plays.
    */
    std::atomic<bool> m_Feeding{ false };
    /* A source was playing at the last round (the queue thread) */
    bool m_RoundPlays = false;
    std::atomic<uint64_t> m_Underruns{ 0 };
    std::atomic<int64_t> m_SampleTime{ 0 };
    std::atomic<float> m_Load{ 0 };
    /* MIDIClock::Now() of the sample 0 of the graph, see sampleTimeAt() */
    std::atomic<double> m_ClockOrigin{ 0 };
    std::atomic<float> m_PeakLoad{ 0 };
    /*
        What the device took : the frames before its last callback, the ones
        of that callback and its time (microseconds). Written by the
        callback only ; m_PlayedSeq is odd while it does, and has another
        value afterwards, so that who reads them knows they go together.
    */
    std::atomic<uint32_t> m_PlayedSeq{ 0 };
    std::atomic<uint64_t> m_PlayedBefore{ 0 };
    std::atomic<int> m_PlayedCount{ 0 };
    std::atomic<int64_t> m_PlayedAt{ 0 };
    DSP::DeviceClock m_DeviceClock;
    std::atomic<bool> m_QueueFreeLock;
    std::atomic<bool> m_SharedMsgFlush;
    std::atomic<bool> m_ThreadShutdown;
    AudioSources *m_Sources;

    void readMessages();
    void readMessages(bool flush);
    void processQueue();
    int roundThreads() const;
    static bool RunNode(void *audio, int place, int thread);
    static void *EnterGraphThread(void *audio);
    static void LeaveGraphThread(void *audio, void *state);
    bool canWriteFrame();

    inline bool haveSourceActive(bool excludeExternal);
    /* Called by the device, see AudioOutput */
    static void OutputCallback(void *user, float *out, int frames);
};

} // namespace AV
} // namespace Nidium

#endif
