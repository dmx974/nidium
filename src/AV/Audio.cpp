/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Audio.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>

#include <algorithm>
#include <chrono>
#include <math.h>

#include "AV/MIDI.h"
#ifdef _WIN32
#include "AV/WasapiOutput.h"
#endif
#include <unistd.h>
#include <pthread.h>
#ifdef __APPLE__
#include <TargetConditionals.h>
#include <pthread/qos.h>
#include <mach/mach.h>
#include <mach/mach_time.h>
#include <mach/thread_policy.h>
#include <os/workgroup.h>
#include <AudioToolbox/AudioWorkInterval.h>
#endif
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/socket.h>

#include "AudioOutput.h"
#include "RingBuffer.h"

extern "C" {
#include "libavformat/avformat.h"
}

#include "AudioNodeGain.h"
#include "AudioNodeDelay.h"

using Nidium::Core::SharedMessages;

namespace Nidium {
namespace AV {

/*
    The gain applied to everything sent to the device, whatever the
    application does : NIDIUM_AUDIO_VOLUME=<0..1> sets it. A nidium started
    by a tool or a test (NIDIUM_BACKGROUND=1) is silent, unless
    NIDIUM_AUDIO_SOUND=1 : someone may be working on the machine. The graph
    runs as usual, only the samples given to the system are scaled.
*/
static float OutputGain()
{
    static const float gain = []() {
        const char *volume = getenv("NIDIUM_AUDIO_VOLUME");
        const char *sound  = getenv("NIDIUM_AUDIO_SOUND");
        const char *bg     = getenv("NIDIUM_BACKGROUND");

        if (volume && *volume) {
            float v = strtof(volume, nullptr);
            return v < 0 ? 0.0f : (v > 1 ? 1.0f : v);
        }
        if (sound && strcmp(sound, "0") != 0 && *sound) {
            return 1.0f;
        }
        if (bg && strcmp(bg, "0") != 0 && *bg) {
            return 0.0f;
        }
        return 1.0f;
    }();

    return gain;
}

// {{{ Audio
/* The most frames a device is expected to ask for at once */
#define MAX_PERIOD 16384

Audio::Audio(nl_global *n,
             unsigned int bufferSize,
             unsigned int channels,
             unsigned int sampleRate)
    : m_Net(n), m_Output(NULL), m_Device(NULL), m_volume(1),
      m_QueueFreeLock(false), m_SharedMsgFlush(false),
      m_ThreadShutdown(false), m_Sources(NULL)
{
    const char *mute = getenv("NIDIUM_MUTE");

    m_Muted = mute != nullptr && mute[0] != '\0' && mute[0] != '0';

    NIDIUM_PTHREAD_VAR_INIT(&m_QueueHaveData);
    NIDIUM_PTHREAD_VAR_INIT(&m_QueueHaveSpace);
    NIDIUM_PTHREAD_VAR_INIT(&m_QueueMessagesFlushed);

    pthread_mutexattr_t mta;
    pthread_mutexattr_init(&mta);
    pthread_mutexattr_settype(&mta, PTHREAD_MUTEX_RECURSIVE);

    pthread_mutex_init(&m_SourcesLock, &mta);
    pthread_mutex_init(&m_RecurseLock, &mta);


    m_Device    = AudioOutput::Create();
    m_SharedMsg = new SharedMessages();

    if (channels == 0) channels = 2;
    if (sampleRate == 0) {
        /* The rate of the device : what is played isn't converted a second time */
        int rate = m_Device ? m_Device->deviceSampleRate() : 0;

        sampleRate = rate >= 22050 && rate <= 96000 ? rate : 44100;
    }

    /*
        In bytes, for one channel. By default a block is 1024 frames : about
        20 ms, which leaves time to the nodes written in JS. It has nothing
        to do with the device, which is asked for the latency of one block
        and does what it can.
    */
    int actualBufferSize = bufferSize ? bufferSize : 1024 * Audio::FLOAT32;

    m_OutputParameters = new AudioParameters(
        bufferSize, actualBufferSize, channels, Audio::FLOAT32, sampleRate);

    /* Room for what canWriteFrame() lets in, whatever the device asks for at once */
    int block = m_OutputParameters->m_FramesPerBuffer;

    m_rBufferOut = new RingBuffer(
        Audio::FLOAT32, static_cast<size_t>(MAX_PERIOD + 2 * block) * channels);
    m_Block = static_cast<float *>(
        calloc(static_cast<size_t>(block) * channels, Audio::FLOAT32));
    m_Scratch = static_cast<float *>(
        calloc(static_cast<size_t>(block) * DSP::WorkGraph::kMaxThreads, Audio::FLOAT32));

    DSP::WorkGraph::ThreadHooks hooks;
    hooks.enter   = &Audio::EnterGraphThread;
    hooks.leave   = &Audio::LeaveGraphThread;
    hooks.context = this;
    m_Rounds.reset(new DSP::WorkGraph(hooks));
    this->setMaxThreads(0);

    pthread_create(&m_ThreadQueue, NULL, Audio::queueThread, this);
}

#ifdef __APPLE__
/*
    The thread of the graph works in bursts, a fraction of a millisecond every
    few : for the scheduler of an Apple processor that is a thread with
    little to do, which it leaves on an efficiency core or at a low frequency
    as long as nothing else keeps the machine busy. A block then took twice
    the time it takes while the other cores are loaded (the piano demo : 1.6 ms
    of the 5.3 of a block at rest, 4 at worst, with rounds that took a whole
    block, for 0.7 ms under load), and the device ran out now and then on a
    machine that did nothing else. It needs what Windows gives it with MMCSS,
    in the two ways the system has :
    - the thread says it has a deadline (a time constraint : so much work
      every period), which makes it a real time thread ;
    - it has a work interval of its own (AudioWorkIntervalCreate(), what
      <AudioToolbox/AudioWorkInterval.h> says of a thread whose cadence isn't
      the one of the IO cycle : this one feeds a ring buffer the device reads
      when it wants), and says when each burst of work starts, ends and was
      due : the system then gives it the performance that meets it.
*/
struct GraphThreadPriority
{
    os_workgroup_interval_t interval = nullptr;
    os_workgroup_join_token_s token;
    /* A period (a block), in ticks of mach_absolute_time() */
    uint64_t period = 0;
    bool working    = false;
};

/*
    |shared| is the work interval of the queue thread, for the threads that
    help it (Audio::processQueue()) : they join it, and the queue thread alone
    says when each burst starts and ends.
*/
static void BoostGraphThread(double period, GraphThreadPriority *state, void *shared = nullptr)
{
    mach_timebase_info_data_t timebase;

    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
    pthread_setname_np("nidium-audio");

    /* NIDIUM_NO_AUDIO_REALTIME=1 : as it was until 2026-12-21, to compare */
    if (getenv("NIDIUM_NO_AUDIO_REALTIME") || period <= 0
        || mach_timebase_info(&timebase) != KERN_SUCCESS || !timebase.numer) {
        return;
    }

    const bool debug = getenv("NIDIUM_AUDIO_DEBUG") != nullptr;
    /* Ticks of mach_absolute_time() in a second (they aren't nanoseconds on arm64) */
    const double ticks = 1e9 * timebase.denom / timebase.numer;
    /* What the kernel takes : a computation of 50 us to 50 ms, no longer than its constraint */
    const double work = std::min(std::max(period * 0.5, 100e-6), 20e-3);
    thread_time_constraint_policy_data_t policy;

    policy.period      = static_cast<uint32_t>(period * ticks);
    policy.computation = static_cast<uint32_t>(work * ticks);
    policy.constraint  = static_cast<uint32_t>(std::max(period, work) * ticks);
    policy.preemptible = 1;

    kern_return_t set
        = thread_policy_set(pthread_mach_thread_np(pthread_self()), THREAD_TIME_CONSTRAINT_POLICY,
                            reinterpret_cast<thread_policy_t>(&policy), THREAD_TIME_CONSTRAINT_POLICY_COUNT);
    int joined = -1;

    if (__builtin_available(macOS 11.0, iOS 14.0, *)) {
        os_workgroup_interval_t interval
            = shared ? static_cast<os_workgroup_interval_t>(os_retain(static_cast<os_workgroup_interval_t>(shared)))
                     : AudioWorkIntervalCreate("nidium-audio", OS_CLOCK_MACH_ABSOLUTE_TIME, nullptr);

        if (interval) {
            joined = os_workgroup_join(interval, &state->token);

            if (joined == 0) {
                state->interval = interval;
                state->period   = static_cast<uint64_t>(period * ticks);
            } else {
                os_release(interval);
            }
        }
    }

    if (debug) {
        fprintf(stderr, "[audio] %s : a deadline every %.2f ms, %.2f ms of work (%s), "
                        "a work interval (%s)\n",
                shared ? "a thread that helps the one of the graph" : "the thread of the graph", period * 1e3, work * 1e3, set == KERN_SUCCESS ? "set" : "refused",
                joined == 0 ? "joined" : joined == -1 ? "none" : strerror(joined));
    }
}

/* A burst of work starts : the blocks the device has room for, due in a period */
static inline void BeginGraphWork(GraphThreadPriority *state)
{
    if (state->interval && !state->working) {
        if (__builtin_available(macOS 11.0, iOS 14.0, *)) {
            uint64_t now = mach_absolute_time();

            state->working = os_workgroup_interval_start(state->interval, now, now + state->period, nullptr) == 0;
        }
    }
}

static inline void EndGraphWork(GraphThreadPriority *state)
{
    if (state->working) {
        if (__builtin_available(macOS 11.0, iOS 14.0, *)) {
            (void)os_workgroup_interval_finish(state->interval, nullptr);
        }
        state->working = false;
    }
}

static void RevertGraphThread(GraphThreadPriority *state)
{
    EndGraphWork(state);

    if (state->interval) {
        if (__builtin_available(macOS 11.0, iOS 14.0, *)) {
            os_workgroup_leave(state->interval, &state->token);
        }
        os_release(state->interval);
        state->interval = nullptr;
    }
}
#endif

/* The threads that help the queue thread have its deadline, so its priority */
void *Audio::EnterGraphThread(void *arg)
{
#ifdef _WIN32
    return WasapiOutput::BoostThreadPriority();
#elif defined(__APPLE__)
    Audio *audio  = static_cast<Audio *>(arg);
    auto *state   = new GraphThreadPriority();
    double period = static_cast<double>(audio->m_OutputParameters->m_FramesPerBuffer)
                    / audio->m_OutputParameters->m_SampleRate;

    BoostGraphThread(period, state, audio->m_WorkInterval.load());

    return state;
#else
    return nullptr;
#endif
}

void Audio::LeaveGraphThread(void *arg, void *state)
{
#ifdef _WIN32
    WasapiOutput::RevertThreadPriority(state);
#elif defined(__APPLE__)
    RevertGraphThread(static_cast<GraphThreadPriority *>(state));
    delete static_cast<GraphThreadPriority *>(state);
#endif
}

void *Audio::queueThread(void *args)
{
    Audio *audio = static_cast<Audio *>(args);
#ifdef _WIN32
    /* The graph has a deadline of a block : the priority of the audio threads */
    void *priority = WasapiOutput::BoostThreadPriority();
#elif defined(__APPLE__)
    /* It feeds the device, a block at a time : a thread with a deadline */
    GraphThreadPriority priority;
    BoostGraphThread(audio->m_OutputParameters->m_SampleRate > 0
                         ? static_cast<double>(audio->m_OutputParameters->m_FramesPerBuffer)
                               / audio->m_OutputParameters->m_SampleRate
                         : 0,
                     &priority);
    audio->m_WorkInterval.store(priority.interval);
#endif

    while (true) {
        bool msgFlush = audio->m_SharedMsgFlush;
        /* The round stopped because the device has all it can take (else : the sources have nothing) */
        bool needSpace = false;

        audio->readMessages(msgFlush);

        if (msgFlush && audio->m_SharedMsgFlush) {
            audio->m_SharedMsgFlush = false;
            NIDIUM_PTHREAD_SIGNAL(&audio->m_QueueMessagesFlushed);
        }

        // Using a trylock because we don't want to wait for another thread to
        // finish working with the recurseLock for being able to read shared
        // messages.
        //
        // Example : For shutdown, we need to suspend the queue thread (using
        // Audio::lockQueue()) but we also need the ability to read
        // shared messages for shuting down various nodes.
        int lockErr = pthread_mutex_trylock(&audio->m_RecurseLock);

        if (lockErr == 0 && audio->m_Output != NULL && msgFlush != true) {
            if (audio->m_ThreadShutdown) {
                pthread_mutex_unlock(&audio->m_RecurseLock);
                break;
            }

            for (;;) {
                if (!audio->canWriteFrame()) {
                    needSpace = true;
                    break;
                } else if (audio->m_QueueFreeLock) {
                    usleep(500);
                    break;
                }

#ifdef __APPLE__
                BeginGraphWork(&priority);
#endif
                audio->processQueue();

                if (!audio->m_Output->m_Processed) {
                    break;
                }

                audio->m_Output->m_Processed = false;

                /* The block of the target node, interleaved, goes to the device */
                int frames   = audio->m_OutputParameters->m_FramesPerBuffer;
                int channels = audio->m_OutputParameters->m_Channels;
                float volume = audio->m_Muted ? 0.0f
                                              : audio->m_volume.load() * OutputGain();
                float *out   = audio->m_Block;

                for (int i = 0; i < frames; i++) {
                    for (int j = 0; j < channels; j++) {
                        *out++ = audio->m_Output->m_Frames[j][i] * volume;
                    }
                }

                audio->m_rBufferOut->write(
                    audio->m_Block, static_cast<size_t>(frames) * channels);
                audio->m_FramesQueued.fetch_add(frames);

                /*
                    From its first block on, what plays must not leave the
                    device without sound. What the device asked for while
                    that block was being made isn't a gap : until 2026-12-21
                    it counted as one (the flag was set before the block
                    was made), for one sound in fourteen that started.
                */
                if (audio->m_RoundPlays) {
                    audio->m_Feeding.store(true, std::memory_order_relaxed);
                }
            }
        }

        if (lockErr == 0) {
            pthread_mutex_unlock(&audio->m_RecurseLock);
        }

#ifdef __APPLE__
        EndGraphWork(&priority);
#endif

        if (audio->m_ThreadShutdown) break;

        if (needSpace) {
            SPAM(("Waiting for more space\n"));
            NIDIUM_PTHREAD_WAIT(&audio->m_QueueHaveSpace)
        } else {
            SPAM(("Waiting for more data\n"));
            NIDIUM_PTHREAD_WAIT(&audio->m_QueueHaveData)
        }

        if (audio->m_ThreadShutdown) break;

        SPAM(("Queue thead is now working shutdown=%d\n",
              audio->m_ThreadShutdown));
    }

    audio->readMessages(true);

    /* The threads that help it leave its work interval before it does */
    audio->m_Rounds.reset();

    SPAM(("Exiting queueThread\n"));
#ifdef _WIN32
    WasapiOutput::RevertThreadPriority(priority);
#elif defined(__APPLE__)
    RevertGraphThread(&priority);
#endif

    return NULL;
}
// }}}

// {{{ Messages
void Audio::readMessages()
{
    this->readMessages(false);
}

void Audio::readMessages(bool flush)
{
#define MAX_MSG_IN_ROW 1024
    SharedMessages::Message *msg;
    int nread = 0;
    while (((!flush && ++nread < MAX_MSG_IN_ROW) || flush)
           && (msg = m_SharedMsg->readMessage())) {
        switch (msg->event()) {
            case NIDIUM_AUDIO_NODE_CALLBACK: {
                AudioNode::CallbackMessage *cbkMsg
                    = static_cast<AudioNode::CallbackMessage *>(msg->dataPtr());
                cbkMsg->m_Cbk(cbkMsg->m_Node, cbkMsg->m_Custom);
                delete cbkMsg;
            } break;
            case NIDIUM_AUDIO_NODE_SET: {
                AudioNode::Message *nodeMsg
                    = static_cast<AudioNode::Message *>(msg->dataPtr());
                if (nodeMsg->m_Arg->m_Ptr == NULL) {
                    nodeMsg->m_Arg->m_Cbk(nodeMsg->m_Node, nodeMsg->m_Arg->m_Id,
                                          nodeMsg->m_Val, nodeMsg->m_Size);
                } else {
                    memcpy(nodeMsg->m_Arg->m_Ptr, nodeMsg->m_Val,
                           nodeMsg->m_Size);
                }

                delete nodeMsg;
            } break;
            case NIDIUM_AUDIO_CALLBACK:
                Audio::CallbackMessage *cbkMsg
                    = static_cast<Audio::CallbackMessage *>(msg->dataPtr());
                cbkMsg->m_Cbk(cbkMsg->m_Custom);
                delete cbkMsg;
                break;
        }
        delete msg;
    }
#undef MAX_MSG_IN_ROW
}
// }}}

/*
    One round : a block goes from every source to the target.

    Nothing is read before every source that plays has a block : the round
    would stop at the first node mixing a source that has none, and the
    blocks already read would be lost. The sources that don't play give
    silence, so a paused sound doesn't stop the ones it's mixed with.
*/
void Audio::processQueue()
{
    SPAM(("Process queue\n"));
    AudioSources *sources;
    bool playing = false;

    for (sources = m_Sources; sources != NULL; sources = sources->next) {
        AudioNode *source = sources->curr;

        if (source == NULL || !source->m_IsConnected) {
            continue;
        }

        if (!source->isReady()) {
            /* Its thread signals m_QueueHaveData once it has decoded more */
            return;
        }

        if (source->isPlaying()) {
            playing = true;
        }
    }

    m_RoundPlays = playing;

    if (!playing) {
        /* The device runs out of what it was given, and that isn't a gap */
        m_Feeding.store(false, std::memory_order_relaxed);
        return;
    }

    {
        /*
            The line between the clock and the samples. The rounds come by
            bursts (the output asks for a period at once), so now - at
            jumps by up to a burst : the line follows its lower bound (the
            graph the most ahead), which is stable to a few microseconds,
            and rises by 100 ppm at most (the drift of the clocks). Two
            messages then keep their spacing to the sample, whatever round
            reads them. A pause of the graph (now - at 100 ms over the line)
            starts it again.
        */
        const double now  = MIDIClock::Now();
        const double sr   = m_OutputParameters->m_SampleRate;
        const double at   = static_cast<double>(m_SampleTime.load()) / sr;
        const double here = now - at;
        double origin     = m_ClockOrigin.load(std::memory_order_relaxed);
        if (origin == 0 || here > origin + 0.1) {
            origin = here;
        } else {
            origin = std::min(here, origin + m_OutputParameters->m_FramesPerBuffer / sr * 1e-4);
        }
        m_ClockOrigin.store(origin, std::memory_order_relaxed);
    }

    const double blocks = static_cast<double>(m_OutputParameters->m_SampleRate)
                          / m_OutputParameters->m_FramesPerBuffer;
    auto start          = std::chrono::steady_clock::now();

    if (!m_Rounds->run(this->roundThreads(), &Audio::RunNode, this)) {
        return;
    }

    double load = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count() * blocks;
    double work = (m_Rounds->shared() + m_Rounds->pinned()) * blocks;
    float avg   = m_Load.load(std::memory_order_relaxed);
    m_Load.store(static_cast<float>(avg + (load - avg) * 0.05), std::memory_order_relaxed);
    avg = m_Work.load(std::memory_order_relaxed);
    m_Work.store(static_cast<float>(avg + (work - avg) * 0.05), std::memory_order_relaxed);
    m_Threads.store(m_Rounds->threads(), std::memory_order_relaxed);

    /* At once when there is more, slowly when there is less */
    m_ToShare = std::max(m_Rounds->shared() * blocks, m_ToShare * 0.99);
    m_Shares  = m_Rounds->threads() > 1;

    float peak = m_PeakLoad.load(std::memory_order_relaxed) * 0.999f;
    m_PeakLoad.store(std::max(peak, static_cast<float>(load)), std::memory_order_relaxed);

    m_SampleTime.fetch_add(m_OutputParameters->m_FramesPerBuffer,
                           std::memory_order_release);
}

bool Audio::RunNode(void *arg, int place, int thread)
{
    Audio *audio = static_cast<Audio *>(arg);

    return audio->m_Order[place]->run(
        audio->m_Scratch + static_cast<size_t>(thread) * audio->m_OutputParameters->m_FramesPerBuffer);
}

/*
    NIDIUM_AUDIO_THREADS=<n> gives every round n threads, whatever it has to
    do, unless the application asks for another number : to test and compare.
*/
static int ForcedThreads()
{
    static const int forced = []() {
        const char *threads = getenv("NIDIUM_AUDIO_THREADS");
        return threads ? std::clamp(atoi(threads), 0, DSP::WorkGraph::kMaxThreads) : 0;
    }();

    return forced;
}

/*
    How many threads the next round takes. One as long as what the nodes do
    is a small part of a block : waking threads up would only cost. Then one
    more each time they have an eighth of a block to do, so that a round
    keeps its margin whatever the graph has, up to what the machine can.
*/
int Audio::roundThreads() const
{
    const int most = m_MaxThreads.load(std::memory_order_relaxed);

    if (ForcedThreads()) {
        return most;
    }
    if (m_ToShare < (m_Shares ? 0.15 : 0.25)) {
        return 1;
    }

    return std::min(most, static_cast<int>(ceil(m_ToShare * 8)));
}

void Audio::setMaxThreads(int threads)
{
    if (threads <= 0) {
        threads = ForcedThreads()
                      ? ForcedThreads()
                      : std::clamp(static_cast<int>(std::thread::hardware_concurrency()) / 2, 1, 8);
    }

    m_MaxThreads.store(std::min(threads, DSP::WorkGraph::kMaxThreads), std::memory_order_relaxed);
}

/*
    The wires changed, or a node went (with the queue locked) : which nodes
    are processed, and in which order. A node is, when samples can come to
    it from a source and go from it to a target : one that isn't fed
    anymore must not be mixed by the next one, its last block would be
    played again and again.
*/
void Audio::updateGraph()
{
    std::vector<AudioNode *> fed, heard;

    for (AudioNode *node : m_Nodes) {
        node->m_Fed     = node->m_InCount == 0;
        node->m_Heard   = node->m_OutCount == 0;
        node->m_Visited = false;
        node->m_Place   = -1;

        if (node->m_Fed) {
            fed.push_back(node);
        }
        if (node->m_Heard) {
            heard.push_back(node);
        }
    }

    AudioNode::Spread(fed, &AudioNode::m_Fed, true);
    AudioNode::Spread(heard, &AudioNode::m_Heard, false);

    for (AudioNode *node : m_Nodes) {
        node->m_IsConnected = node->m_Fed && node->m_Heard;
        node->m_Processed   = false;
    }

    m_Order.clear();

    for (AudioNode *node : m_Nodes) {
        if (node->m_IsConnected) {
            node->order(m_Order);
        }
    }

    /*
        What a node needs is what its inputs are wired to. But the wire that
        closes a loop : the node it comes from has its turn later, and gives
        the block of the round before. It needs this one (that's how the walk
        came here), so that block stays until this node has read it.
    */
    if (!m_Rounds) {
        /* The queue thread ended, and what is left is destroyed */
        return;
    }

    m_Rounds->begin();

    for (AudioNode *node : m_Order) {
        m_Rounds->step(node->isPinned());

        for (int i = 0; i < node->m_InCount; i++) {
            for (const NodeLink::Wire &wire : node->m_Input[i]->m_Wires) {
                const int from = wire.m_Node->m_Place;

                if (from >= 0 && from < node->m_Place) {
                    m_Rounds->needs(from);
                }
            }
        }
    }

    m_Rounds->end();
}

void Audio::addNode(AudioNode *node)
{
    this->lockQueue();
    m_Nodes.push_back(node);
    this->unlockQueue();
}

void Audio::removeNode(AudioNode *node)
{
    this->lockQueue();

    auto at = std::find(m_Nodes.begin(), m_Nodes.end(), node);

    if (at != m_Nodes.end()) {
        m_Nodes.erase(at);
    }

    this->updateGraph();
    this->unlockQueue();
}

int Audio::openOutput()
{
    if (m_Device == nullptr) {
        ndm_log(NDM_LOG_ERROR, "Audio", "No audio output");
        return 1;
    }

    if (m_DeviceOpened) {
        return 0;
    }

    if (!m_Device->open(m_OutputParameters->m_Channels,
                        m_OutputParameters->m_SampleRate,
                        m_OutputParameters->m_FramesPerBuffer,
                        &Audio::OutputCallback, this)) {
        return 2;
    }

    m_DeviceOpened = true;

    return 0;
}

/*
    The device asks for |frames| frames : what the graph has ready, then
    silence. The queue thread is told there is room for more.
*/
/* Microseconds, on a clock that never goes back */
static int64_t Audio_Now()
{
    return std::chrono::duration_cast<std::chrono::microseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

void Audio::OutputCallback(void *user, float *out, int frames)
{
    Audio *audio = static_cast<Audio *>(user);
    size_t wanted
        = static_cast<size_t>(frames) * audio->m_OutputParameters->m_Channels;
    size_t got = audio->m_rBufferOut->read(out, wanted);

    /* See getHeardFrame() */
    uint32_t seq = audio->m_PlayedSeq.load(std::memory_order_relaxed);

    audio->m_PlayedSeq.store(seq + 1);
    audio->m_PlayedBefore.store(audio->m_PlayedBefore.load(std::memory_order_relaxed)
                                + audio->m_PlayedCount.load(std::memory_order_relaxed));
    audio->m_PlayedCount.store(
        static_cast<int>(got / audio->m_OutputParameters->m_Channels));
    audio->m_PlayedAt.store(Audio_Now());
    /* With the silence it gets when the graph is late : it's a clock */
    audio->m_DeviceClock.took(frames, MIDIClock::Now(), audio->m_OutputParameters->m_SampleRate);
    audio->m_PlayedSeq.store(seq + 2);

    if (frames > audio->m_PeriodFrames.load(std::memory_order_relaxed)) {
        audio->m_PeriodFrames.store(frames, std::memory_order_relaxed);
    }

    if (got < wanted) {
        memset(out + got, 0, (wanted - got) * sizeof(float));

        if (audio->m_Feeding.load(std::memory_order_relaxed)) {
            audio->m_Underruns.fetch_add(1, std::memory_order_relaxed);
        }
    }

    NIDIUM_PTHREAD_SIGNAL(&audio->m_QueueHaveSpace);
}

bool Audio::getOutputClock(int64_t *frames, double *time)
{
    if (m_DeviceOpened && m_Device) {
        return m_Device->playedFrames(frames, time) || m_DeviceClock.read(frames, time);
    }
    return false;
}

Audio::OutputInfo Audio::getOutputInfo()
{
    AudioOutput::Info dev
        = m_Device ? m_Device->info()
                   : AudioOutput::Info{ AudioOutput::Backend(), "shared", 0, 0, 0, 0, 0 };
    OutputInfo info;
    info.backend         = dev.backend;
    info.mode            = dev.mode;
    info.periodFrames    = dev.periodFrames ? dev.periodFrames
                                            : m_PeriodFrames.load(std::memory_order_relaxed);
    info.bufferFrames    = dev.bufferFrames;
    info.queueFrames     = static_cast<int>(m_rBufferOut->readAvailable()
                                        / m_OutputParameters->m_Channels);
    info.streamLatency   = dev.streamLatency;
    info.measuredLatency = dev.measuredLatency;
    info.deviceGlitches  = dev.deviceGlitches;
    return info;
}

bool Audio::haveSourceActive(bool excludeExternal)
{
    pthread_mutex_lock(&m_SourcesLock);
    AudioSources *sources = m_Sources;
    while (sources != NULL) {
        AudioNode *node = sources->curr;
        if (node != NULL
            && (!excludeExternal
                || (excludeExternal && !sources->externallyManaged))) {
            if (node->isActive()) {
                pthread_mutex_unlock(&m_SourcesLock);
                return true;
            }
        }
        sources = sources->next;
    }
    pthread_mutex_unlock(&m_SourcesLock);
    return false;
}

double Audio::getLatency()
{
    double queued = static_cast<double>(m_rBufferOut->readAvailable())
                    / m_OutputParameters->m_Channels
                    / m_OutputParameters->m_SampleRate;

    return queued + (m_DeviceOpened ? m_Device->latency() : 0);
}

double Audio::getHeardFrame()
{
    uint64_t before;
    int64_t at;
    int count;

    for (;;) {
        uint32_t seq = m_PlayedSeq.load();

        if (seq & 1) {
            continue;
        }

        before = m_PlayedBefore.load();
        count  = m_PlayedCount.load();
        at     = m_PlayedAt.load();

        if (m_PlayedSeq.load() == seq) {
            break;
        }
    }

    if (at == 0) {
        /* The device never asked for anything */
        return 0;
    }

    /*
        The first frame of its last callback is heard a latency after it.
        Until then it's what it took before that is, and nothing after the
        last frame it took.
    */
    double since = (Audio_Now() - at) / 1000000.0
                   - (m_DeviceOpened ? m_Device->latency() : 0);
    double frames = since * m_OutputParameters->m_SampleRate;

    return static_cast<double>(before) + (frames > count ? count : frames);
}

AudioNode *Audio::addSource(AudioNode *source, bool externallyManaged)
{
    AudioSources *sources = new AudioSources();

    this->lockSources();
    this->lockQueue();

    sources->curr              = source;
    sources->externallyManaged = externallyManaged;
    sources->prev              = NULL;
    sources->next              = m_Sources;

    if (m_Sources != NULL) {
        m_Sources->prev = sources;
    }

    m_Sources = sources;

    this->unlockSources();
    this->unlockQueue();

    return sources->curr;
}

void Audio::removeSource(AudioNode *source)
{
    this->lockSources();
    this->lockQueue();

    AudioSources *sources = m_Sources;

    while (sources != NULL) {
        if (sources->curr != NULL && sources->curr == source) {

            if (sources->prev != NULL) {
                sources->prev->next = sources->next;
            } else {
                m_Sources = sources->next;
            }
            if (sources->next != NULL) {
                sources->next->prev = sources->prev;
            }

            delete sources;

            this->unlockSources();
            this->unlockQueue();

            return;
        }
        sources = sources->next;
    }

    this->unlockSources();
    this->unlockQueue();
}

AudioNode *Audio::createNode(Audio::Node node, int input, int output)
{
    try {
        switch (node) {
            case SOURCE: {
                AudioSource *source = new AudioSource(output, this, false);
                this->addSource(source, false);
                return source;
            } break;
            case CUSTOM_SOURCE: {
                AudioSourceCustom *source = new AudioSourceCustom(output, this);
                this->addSource(source, true);
                return source;
            } break;
            case GAIN:
                return new AudioNodeGain(input, output, this);
                break;
            case CUSTOM:
                return new AudioNodeCustom(input, output, this);
                break;
            case REVERB:
                return new AudioNodeReverb(input, output, this);
                break;
            case DELAY:
                return new AudioNodeDelay(input, output, this);
                break;
            case STEREO_ENHANCER:
                return new AudioNodeStereoEnhancer(input, output, this);
                break;
            case TARGET:
                if (m_Output == NULL) {
                    m_Output = new AudioNodeTarget(input, output, this);
                    return m_Output;
                }
                return NULL;
                break;
            default:
                break;
        }
    } catch (AudioNodeException *e) {
        throw;
    }

    return NULL;
}

uint64_t Audio::getUnderruns()
{
    return m_Underruns.load(std::memory_order_relaxed);
}

const char *Audio::getBackend()
{
    return m_Device ? m_Device->name() : AudioOutput::Backend();
}

/* |output| is an output of a node, |input| an input of another (or of the same) */
bool Audio::connect(NodeLink *output, NodeLink *input)
{
    return input->m_Node->queue(output, input);
}

bool Audio::disconnect(NodeLink *output, NodeLink *input)
{
    return input->m_Node->unqueue(output, input);
}

void Audio::setVolume(float volume)
{
    m_volume = volume;
}

float Audio::getVolume()
{
    return m_volume;
}

void Audio::wakeup(bool block)
{
    if (block) {
        m_SharedMsgFlush = true;
    }

    m_QueueFreeLock  = true;

    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveData);
    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveSpace);

    if (block) {
        NIDIUM_PTHREAD_WAIT(&m_QueueMessagesFlushed);
    }

    m_QueueFreeLock = false;
}

void Audio::shutdown()
{
    m_ThreadShutdown = true;

    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveData)
    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveSpace)

    pthread_join(m_ThreadQueue, NULL);
}

void Audio::lockQueue()
{
    m_QueueFreeLock = true;
    pthread_mutex_lock(&m_RecurseLock);
    m_QueueFreeLock = false;
}

void Audio::unlockQueue()
{
    pthread_mutex_unlock(&m_RecurseLock);

    /*
        The queue thread gives up its turn when it sees someone waiting for
        the lock, and then waits for data : nobody else would tell it to
        try again.
    */
    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveData);
}

void Audio::lockSources()
{
    pthread_mutex_lock(&m_SourcesLock);
}

void Audio::unlockSources()
{
    pthread_mutex_unlock(&m_SourcesLock);
}

void Audio::postMessage(AudioMessageCallback cbk, void *custom, bool block)
{
    m_SharedMsg->postMessage(
        static_cast<void *>(new CallbackMessage(cbk, custom)),
        NIDIUM_AUDIO_CALLBACK);

    if (block) {
        this->wakeup();
    }
}
void Audio::postMessage(AudioMessageCallback cbk, void *custom)
{
    this->postMessage(cbk, custom, false);
}

/*
    A block is written while what waits for the device is less than what it
    asks for at once (or a block, if that's more) and one block : a round
    that comes a period late is then not a gap. It's about two blocks of
    latency, which getLatency() counts.
*/
bool Audio::canWriteFrame()
{
    int channels  = m_OutputParameters->m_Channels;
    int block     = m_OutputParameters->m_FramesPerBuffer;
    int period    = m_PeriodFrames.load(std::memory_order_relaxed);
    size_t queued = m_rBufferOut->readAvailable() / channels;

    return queued < static_cast<size_t>((period > block ? period : block) + block)
           && m_rBufferOut->writeAvailable()
                  >= static_cast<size_t>(block) * channels;
}

Audio::~Audio()
{
    if (m_ThreadShutdown == false) {
        this->shutdown();
    }

    /* Its callback reads the ring buffer : it goes first */
    delete m_Device;

    free(m_Block);
    free(m_Scratch);
    delete m_OutputParameters;
    delete m_rBufferOut;
    delete m_SharedMsg;
}

} // namespace AV
} // namespace Nidium
