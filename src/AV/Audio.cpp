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
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/socket.h>

#include <portaudio.h>
#ifdef _WIN32
#include <pa_win_wasapi.h>
#endif
#include "pa_ringbuffer.h"

extern "C" {
#include "libavformat/avformat.h"
}

#include "AudioNodeGain.h"
#include "AudioNodeDelay.h"

using Nidium::Core::SharedMessages;

namespace Nidium {
namespace AV {

// {{{ Functions
// Next power of 2
// Taken from
// http://graphics.stanford.edu/~seander/bithacks.html#RoundUpPowerOf2
static uint32_t upperPow2(uint32_t num)
{
    uint32_t n = num > 0 ? num - 1 : 0;

    n |= n >> 1;
    n |= n >> 2;
    n |= n >> 4;
    n |= n >> 8;
    n |= n >> 16;
    n++;

    return n;
}
// }}}

static PaDeviceIndex OutputDevice();
static unsigned int HostBurstFrames(unsigned int sampleRate, unsigned int channels,
                                    unsigned int frames);

/*
    Windows : the output is WASAPI, without PortAudio (see WasapiOutput),
    unless NIDIUM_AUDIO_PORTAUDIO=1. NIDIUM_AUDIO_EXCLUSIVE=1 asks for the
    exclusive mode.
*/
static bool UseWasapi()
{
#ifdef _WIN32
    const char *pa = getenv("NIDIUM_AUDIO_PORTAUDIO");
    return !(pa && *pa && strcmp(pa, "0") != 0);
#else
    return false;
#endif
}

static bool WasapiExclusive()
{
    const char *ex = getenv("NIDIUM_AUDIO_EXCLUSIVE");
    return ex && *ex && strcmp(ex, "0") != 0;
}

// {{{ Audio
Audio::Audio(ape_global *n,
             unsigned int bufferSize,
             unsigned int channels,
             unsigned int sampleRate)
    : m_Net(n), m_SourcesCount(0), m_PlaybackStartTime(0),
      m_PlaybackConsumedFrame(0), m_Output(NULL), m_InputStream(NULL),
      m_OutputStream(NULL), m_rBufferOutData(NULL), m_volume(1),
      m_QueueFreeLock(false), m_SharedMsgFlush(false),
      m_ThreadShutdown(false), m_Sources(NULL)
{
    NIDIUM_PTHREAD_VAR_INIT(&m_QueueHaveData);
    NIDIUM_PTHREAD_VAR_INIT(&m_QueueHaveSpace);
    NIDIUM_PTHREAD_VAR_INIT(&m_QueueMessagesFlushed);

    pthread_mutexattr_t mta;
    pthread_mutexattr_init(&mta);
    pthread_mutexattr_settype(&mta, PTHREAD_MUTEX_RECURSIVE);

    pthread_mutex_init(&m_SourcesLock, &mta);
    pthread_mutex_init(&m_RecurseLock, &mta);


    Pa_Initialize();

    m_SharedMsg = new SharedMessages();

    if (channels == 0) channels = 2;
#ifdef _WIN32
    /*
        The rate of the mixer of the system : no conversion, and the period of
        the device can be its smallest (WasapiOutput).
    */
    if (sampleRate == 0 && UseWasapi()) {
        int mix = WasapiOutput::MixSampleRate();
        if (mix >= 22050 && mix <= 96000) {
            sampleRate = mix;
        }
    }
#endif
    if (sampleRate == 0) sampleRate = 44100;

    /*
        With WASAPI, the default is one period of its mixer (512 samples at 44.1
        or 48 kHz) : smaller buffers don't lower the latency much (see
        HostBurstFrames()), and they cost more to the JS nodes.
    */
    unsigned int burst   = HostBurstFrames(sampleRate, channels,
                                         bufferSize ? bufferSize / Audio::FLOAT32 : 512);
    int actualBufferSize = bufferSize;
    if (bufferSize == 0 && burst > 0) {
        actualBufferSize = upperPow2(burst) * Audio::FLOAT32;
    } else if (bufferSize == 0) {
        AudioParameters tmp(0, 0, channels, Audio::FLOAT32, sampleRate);
        actualBufferSize = Audio::GetOutputBufferSize(&tmp);
        if (actualBufferSize == 0) {
            ndm_log(NDM_LOG_ERROR, "Audio",
                    "Failed to request optimal buffer size. Defaulting "
                    "to 4096");
            actualBufferSize = 4096;
        } else {
            /*
             * Portaudio does not necessarily give us a power of 2 for the
             * buffer size, which is not appropriate for audio processing
             */
            actualBufferSize = upperPow2(actualBufferSize) * Audio::FLOAT32;
        }
    }

    m_OutputParameters = new AudioParameters(
        bufferSize, actualBufferSize, channels, Audio::FLOAT32, sampleRate);

    /*
        What the queue thread keeps ready for the output, in samples : one
        buffer, or what the output reads at once (see HostBurstFrames()) and
        one buffer. The latency of the graph is this, plus the one of the
        output. Portaudio ring buffer require a power of two for the number of
        elements in the ring buffer : it can be bigger than that.
    */
    unsigned int frames = m_OutputParameters->m_FramesPerBuffer;

    m_QueueFrames = frames * NIDIUM_AUDIO_BUFFER_MULTIPLIER;
    if (burst > 0 && burst + frames > m_QueueFrames) {
        m_QueueFrames = burst + frames;
    }

    /*
        Room for the period the output really gets (it's known once it's
        opened, see openOutput()) : up to 2048 frames more.
    */
    uint32_t count = upperPow2(std::max<unsigned int>(m_QueueFrames, frames + 2048) * channels);
    m_RingFrames   = count / channels;

    m_rBufferOut     = new PaUtilRingBuffer();
    m_rBufferOutData = static_cast<float *>(calloc(count, Audio::FLOAT32));

    PaUtil_InitializeRingBuffer(m_rBufferOut, Audio::FLOAT32, count,
                                m_rBufferOutData);

    pthread_create(&m_ThreadQueue, NULL, Audio::queueThread, this);
}

void *Audio::queueThread(void *args)
{
    Audio *audio = static_cast<Audio *>(args);
    bool wrote;
    bool needSpace;
#ifdef _WIN32
    /* The graph has a deadline of a block : the priority of the audio threads */
    void *priority = WasapiOutput::BoostThreadPriority();
#endif

    while (true) {
        bool msgFlush = audio->m_SharedMsgFlush;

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
            wrote     = false;
            needSpace = false;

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

                audio->processQueue();

                if (!audio->m_Output->m_Processed) {
                    break;
                }

                wrote                        = true;
                audio->m_Output->m_Processed = false;

                // Copy output node frame data to output ring buffer
                // XXX : Find a more efficient way to copy data to output right
                // buffer
                for (int i = 0;
                     i < audio->m_OutputParameters->m_FramesPerBuffer; i++) {
                    for (int j = 0; j < audio->m_OutputParameters->m_Channels;
                         j++) {
                        audio->m_Output->m_Frames[j][i] *= audio->m_volume;
                        PaUtil_WriteRingBuffer(audio->m_rBufferOut,
                                               &audio->m_Output->m_Frames[j][i],
                                               1);
                    }
                }
            }

            /*
                The sources are woken up by what was read from them, see
                AudioSource::process().
            */
            (void)wrote;
        }

        if (lockErr == 0) {
            pthread_mutex_unlock(&audio->m_RecurseLock);
        }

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

    SPAM(("Exiting queueThread\n"));
#ifdef _WIN32
    WasapiOutput::RevertThreadPriority(priority);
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

    if (!playing) {
        return;
    }

    if (m_GraphChanged) {
        this->buildOrder();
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

    /* Each node after the ones it reads (but for the feedbacks), once */
    auto start = std::chrono::steady_clock::now();
    for (AudioNode *node : m_Order) {
        node->processBlock();
    }
    double spent = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    double load  = spent * m_OutputParameters->m_SampleRate / m_OutputParameters->m_FramesPerBuffer;
    float avg    = m_Load.load(std::memory_order_relaxed);
    m_Load.store(static_cast<float>(avg + (load - avg) * 0.05), std::memory_order_relaxed);
    float peak = m_PeakLoad.load(std::memory_order_relaxed) * 0.999f;
    m_PeakLoad.store(std::max(peak, static_cast<float>(load)), std::memory_order_relaxed);

    m_SampleTime.fetch_add(m_OutputParameters->m_FramesPerBuffer,
                           std::memory_order_release);
    SPAM(("-------------------------- finished\n"));
}

/*
    The order of the nodes : a depth first search from the sources, along
    the wires, gives each node after all the ones it reads (the reverse of
    the order the search leaves them). A wire to a node that the search is
    still in closes a loop : it's a feedback, read one round later (see
    NodeIO), so the loop runs. As the DelayNode of the Web Audio API, but
    any loop gets it : a delay node in the loop adds its own delay.
    Computed again before the round that follows a change of the graph.
*/
void Audio::buildOrder()
{
    m_Order.clear();
    m_Visit++;

    for (AudioSources *sources = m_Sources; sources != NULL;
         sources = sources->next) {
        if (sources->curr != NULL && sources->curr->m_Visit != m_Visit) {
            this->visitNode(sources->curr);
        }
    }

    std::reverse(m_Order.begin(), m_Order.end());

    /*
        The buffers of the feedbacks, and the frames they're mixed in : the
        reader of a feedback mixes its inputs in its own frame (it would
        erase the one of the node before, which is processed after it).
    */
    int frameSamples = m_OutputParameters->m_FramesPerBuffer;

    for (AudioNode *node : m_Order) {
        for (int i = 0; i < node->m_InCount; i++) {
            NodeLink *link = node->m_Input[i];

            for (int j = 0; j < NIDIUM_AUDIO_NODE_WIRE_SIZE; j++) {
                NodeIO *wire = link->wire[j];
                if (wire == NULL) {
                    continue;
                }
                if (wire->m_Feedback && wire->m_Delay == NULL) {
                    wire->m_Delay
                        = static_cast<float *>(calloc(frameSamples, sizeof(float)));
                } else if (!wire->m_Feedback && wire->m_Delay != NULL) {
                    free(wire->m_Delay);
                    wire->m_Delay = NULL;
                }
            }

            if (link->m_HaveFeedback) {
                node->ownFrame(i);
            }
        }
    }

    m_GraphChanged = false;
}

void Audio::visitNode(AudioNode *node)
{
    node->m_Visit   = m_Visit;
    node->m_OnStack = true;

    /* What the wires to this node were : they're classified again */
    for (int i = 0; i < node->m_InCount; i++) {
        node->m_Input[i]->m_HaveFeedback = false;
        for (int j = 0; j < NIDIUM_AUDIO_NODE_WIRE_SIZE; j++) {
            if (node->m_Input[i]->wire[j] != NULL) {
                node->m_Input[i]->wire[j]->m_Feedback = false;
            }
        }
    }

    for (int i = 0; i < node->m_OutCount; i++) {
        for (int j = 0; j < NIDIUM_AUDIO_NODE_WIRE_SIZE; j++) {
            NodeIO *wire = node->m_Output[i]->wire[j];
            if (wire == NULL) {
                continue;
            }

            AudioNode *next = wire->m_Node;
            wire->m_Feedback = false;
            wire->m_Peer     = NULL;

            if (next->m_Visit == m_Visit && next->m_OnStack) {
                /* A loop : the end of the wire on the side of |next| */
                NodeLink *in = next->m_Input[wire->m_Channel];
                for (int k = 0; k < NIDIUM_AUDIO_NODE_WIRE_SIZE; k++) {
                    NodeIO *peer = in->wire[k];
                    if (peer != NULL && peer->m_Node == node
                        && peer->m_Channel == i && !peer->m_Feedback) {
                        peer->m_Feedback   = true;
                        in->m_HaveFeedback = true;
                        wire->m_Feedback   = true;
                        wire->m_Peer       = peer;
                        break;
                    }
                }
            } else if (next->m_Visit != m_Visit) {
                this->visitNode(next);
            }
        }
    }

    node->m_OnStack = false;
    m_Order.push_back(node);
}

/*
    The device of the output. On Windows, the default host API of PortAudio is
    MME (the first one it knows), whose latency is about 100 ms : WASAPI (shared
    mode) is used when it has a device. Its mixer has its own sample rate (48 kHz
    usually), the conversion is asked to WASAPI.
*/
static PaDeviceIndex OutputDevice()
{
    PaDeviceIndex device = paNoDevice;
#ifdef _WIN32
    PaHostApiIndex wasapi = Pa_HostApiTypeIdToHostApiIndex(paWASAPI);
    if (wasapi >= 0) {
        device = Pa_GetHostApiInfo(wasapi)->defaultOutputDevice;
    }
#endif
    if (device == paNoDevice) {
        device = Pa_GetDefaultOutputDevice();
    }
    return device;
}

/*
    The most frames the output can read at once, whatever the size of the
    buffers is. WASAPI reads a period of its mixer (10 ms, its default period)
    in one callback, and the callbacks come every 10 to 12 ms : the output
    must have a period and a buffer ready when one arrives, or it plays
    silence. 0 when the output reads one buffer at a time.
*/
static unsigned int HostBurstFrames(unsigned int sampleRate, unsigned int channels,
                                    unsigned int frames)
{
#ifdef _WIN32
    if (UseWasapi()) {
        int period = WasapiOutput::ProbePeriod(sampleRate, channels, frames, WasapiExclusive());
        if (period > 0) {
            return static_cast<unsigned int>(period);
        }
    }
    PaDeviceIndex device = OutputDevice();
    if (device == paNoDevice) {
        return 0;
    }
    const PaDeviceInfo *infos = Pa_GetDeviceInfo(device);
    if (Pa_GetHostApiInfo(infos->hostApi)->type != paWASAPI) {
        return 0;
    }
    double period = infos->defaultHighOutputLatency > 0
                        ? infos->defaultHighOutputLatency
                        : 0.01;
    return (unsigned int)(period * sampleRate + 0.5);
#else
    (void)sampleRate;
    (void)channels;
    (void)frames;
    return 0;
#endif
}

int Audio::InitPortAudioOutput(AudioParameters *params,
                               PaStream **outputStream,
                               PaStreamCallback *callback,
                               void *userData)
{
    const PaDeviceInfo *infos;
    PaDeviceIndex device;
    PaError error;
    PaStreamParameters paOutputParameters;

    // TODO : Device should be defined by user
    device = OutputDevice();
    if (device == paNoDevice) {
        return 1;
    }

    infos = Pa_GetDeviceInfo(device);

    // Set output parameters for PortAudio
    paOutputParameters.device                    = device;
    paOutputParameters.channelCount              = params->m_Channels;
    paOutputParameters.suggestedLatency          = infos->defaultLowInputLatency;
    paOutputParameters.hostApiSpecificStreamInfo = 0; /* no api specific data */
    paOutputParameters.sampleFormat              = paFloat32;
#ifdef _WIN32
    PaWasapiStreamInfo wasapiInfo;
    bool wasapi = Pa_GetHostApiInfo(infos->hostApi)->type == paWASAPI;
    paOutputParameters.suggestedLatency = infos->defaultLowOutputLatency;
    if (wasapi) {
        memset(&wasapiInfo, 0, sizeof(wasapiInfo));
        wasapiInfo.size        = sizeof(PaWasapiStreamInfo);
        wasapiInfo.hostApiType = paWASAPI;
        wasapiInfo.version     = 1;
        wasapiInfo.flags       = paWinWasapiAutoConvert;
        paOutputParameters.hostApiSpecificStreamInfo = &wasapiInfo;
    }
#endif

    int outputBufferSize = (params->m_FramesPerBuffer * params->m_Channels)/4;
#ifdef _WIN32
    /*
        WASAPI (shared mode) asks for a whole period of its mixer at once (10 ms),
        whatever the size of the buffers is : PortAudio would add its own
        buffering to cut it in smaller buffers. The ring buffer of the output
        absorbs it instead, see HostBurstFrames().
    */
    if (wasapi) {
        outputBufferSize = paFramesPerBufferUnspecified;
    }
#endif

    // Try to open the output
    error = Pa_OpenStream(
        outputStream, 0, &paOutputParameters, params->m_SampleRate, outputBufferSize,
        paPrimeOutputBuffersUsingStreamCallback, callback, userData);

    if (error) {
        ndm_logf(NDM_LOG_ERROR, "Audio", "Error opening output. Code = %i", error);
        Pa_Terminate();
        return error;
    }

    error = Pa_StartStream(*outputStream);
    if (error) {
        ndm_logf(NDM_LOG_ERROR, "Audio", "Failed to start PortAudio stream. Code=%i",
                error);
        return 2;
    }

    return 0;
}

/*
 * Return the number of *samples* per buffer. This method should only be used
 * when no portaudio
 * stream is running. It's intended  to get an estimation of the audio bufer
 * size selected by
 * portaudio before allocating the buffers for Audio
 */
int Audio::GetOutputBufferSize(AudioParameters *params)
{
    PaStream *outputStream = NULL;

    Audio::InitPortAudioOutput(params, &outputStream, nullptr, nullptr);
    if (outputStream == NULL) {
        return 0;
    }

    const PaStreamInfo *streamInfo = Pa_GetStreamInfo(outputStream);

    double latency = streamInfo == nullptr ? 0 : streamInfo->outputLatency;

    Pa_StopStream(outputStream);
    Pa_CloseStream(outputStream);

    if (latency > 0) {
        return latency * params->m_SampleRate;
    } else {
        return 0;
    }
}

int Audio::openOutput()
{
#ifdef _WIN32
    if (m_Wasapi) {
        return 0;
    }
    if (UseWasapi()) {
        std::string error;
        m_Wasapi = WasapiOutput::Open(
            m_OutputParameters->m_SampleRate, m_OutputParameters->m_Channels,
            m_OutputParameters->m_FramesPerBuffer, WasapiExclusive(),
            &Audio::WasapiRender, this, &error);
        if (m_Wasapi) {
            const WasapiOutput::Info &info = m_Wasapi->info();
            m_OutputLatency = info.streamLatency;
            /*
                The period can differ from the one expected (another
                application chose the period of the engine) : the queue
                needs a period and a block.
            */
            unsigned int need = info.periodFrames + m_OutputParameters->m_FramesPerBuffer;
            if (need > m_QueueFrames) {
                m_QueueFrames = std::min(need, m_RingFrames);
            }
            return 0;
        }
        ndm_logf(NDM_LOG_ERROR, "Audio", "WASAPI output : %s, using PortAudio",
                 error.c_str());
    }
#endif
    int ret = Audio::InitPortAudioOutput(m_OutputParameters, &m_OutputStream,
                                         &Audio::paOutputCallback, (void *)this);
    if (ret == 0 && m_OutputStream) {
        const PaStreamInfo *info = Pa_GetStreamInfo(m_OutputStream);
        m_OutputLatency          = info ? info->outputLatency : 0;
    }

    return ret;
}

double Audio::getOutputLatency()
{
    double queue = (double)m_QueueFrames.load() / m_OutputParameters->m_SampleRate;
#ifdef _WIN32
    if (m_Wasapi) {
        /* What the device has and didn't play, measured once it runs */
        double device = m_Wasapi->measuredBufferLatency();
        if (device <= 0) {
            device = (double)m_Wasapi->info().bufferFrames
                     / m_OutputParameters->m_SampleRate;
        }
        return queue + device;
    }
#endif
    return m_OutputLatency + queue;
}

bool Audio::getOutputClock(int64_t *frames, double *time)
{
#ifdef _WIN32
    if (m_Wasapi) {
        return m_Wasapi->playedFrames(frames, time);
    }
#endif
    (void)frames;
    (void)time;
    return false;
}

Audio::OutputInfo Audio::getOutputInfo()
{
    OutputInfo info;
    info.backend         = "portaudio";
    info.mode            = "shared";
    info.periodFrames    = 0;
    info.bufferFrames    = 0;
    info.queueFrames     = static_cast<int>(m_QueueFrames);
    info.streamLatency   = m_OutputLatency;
    info.measuredLatency = 0;
    info.deviceGlitches  = 0;
#ifdef _WIN32
    if (m_Wasapi) {
        const WasapiOutput::Info &w = m_Wasapi->info();
        info.backend      = "wasapi";
        info.mode         = w.mode == WasapiOutput::kExclusive
                                ? "exclusive"
                                : (w.mode == WasapiOutput::kSharedLowLatency
                                       ? "shared-low-latency"
                                       : "shared");
        info.periodFrames    = w.periodFrames;
        info.bufferFrames    = w.bufferFrames;
        info.streamLatency   = w.streamLatency;
        info.measuredLatency = m_Wasapi->measuredBufferLatency();
        info.deviceGlitches  = m_Wasapi->deviceGlitches();
    }
#endif
    return info;
}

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

int Audio::paOutputCallbackMethod(const void *inputBuffer,
                                  void *outputBuffer,
                                  unsigned long framesPerBuffer,
                                  const PaStreamCallbackTimeInfo *timeInfo,
                                  PaStreamCallbackFlags statusFlags)
{
    (void)timeInfo;
    (void)inputBuffer;

    this->renderOutput(static_cast<float *>(outputBuffer), framesPerBuffer,
                       (statusFlags & paOutputUnderflow) != 0);
    return paContinue;
}

void Audio::WasapiRender(void *user, float *out, int frames)
{
    static_cast<Audio *>(user)->renderOutput(out, frames, false);
}

void Audio::renderOutput(float *out, unsigned long framesPerBuffer, bool systemUnderflow)
{
    int channels = m_OutputParameters->m_Channels;
    ring_buffer_size_t avail
        = PaUtil_GetRingBufferReadAvailable(m_rBufferOut) / channels;
    avail    = framesPerBuffer > avail ? avail : framesPerBuffer;
    int left = framesPerBuffer - avail;

    if (m_PlaybackStartTime == 0 || systemUnderflow) {
        /*
         * Reset in case of underflow, since it will
         * break the calculation  of the buffer size
         */
        m_PlaybackStartTime     = av_gettime();
        m_PlaybackConsumedFrame = 0;
    }

    if (m_PlaybackStartTime > 0) {
        m_PlaybackConsumedFrame += framesPerBuffer;
    }

    PaUtil_ReadRingBuffer(m_rBufferOut, out, avail * channels);

    float gain = OutputGain();
    if (gain != 1.0f) {
        for (ring_buffer_size_t i = 0; i < avail * channels; i++) {
            out[i] *= gain;
        }
    }
    out += avail * channels;

    /*
        A gap : the output wanted more than what the graph had ready, while it
        was playing (the end of a sound counts too). Or the system itself ran
        out of data.
    */
    bool full = left == 0;
    if ((!full && m_LastCallbackFull) || systemUnderflow) {
        m_Underruns++;
    }
    m_LastCallbackFull = full;


    for (unsigned int i = 0; i < left * channels; i++) {
        *out++ = 0.0f;
    }

    NIDIUM_PTHREAD_SIGNAL(&m_QueueHaveSpace);
}

int Audio::paOutputCallback(const void *inputBuffer,
                            void *outputBuffer,
                            unsigned long framesPerBuffer,
                            const PaStreamCallbackTimeInfo *timeInfo,
                            PaStreamCallbackFlags statusFlags,
                            void *userData)
{
    return (static_cast<Audio *>(userData))
        ->paOutputCallbackMethod(inputBuffer, outputBuffer, framesPerBuffer,
                                 timeInfo, statusFlags);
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
    ring_buffer_size_t queuedAudio
        = PaUtil_GetRingBufferReadAvailable(m_rBufferOut);
    double nidiumAudioLatency
        = (((queuedAudio) * (1.0 / m_OutputParameters->m_SampleRate))
           / m_OutputParameters->m_Channels);
    double paLatency = 0;

    if (m_PlaybackStartTime != 0) {
        int64_t now = av_gettime();
        double playbackDuration
            = ((1.0 / m_OutputParameters->m_SampleRate)
               * static_cast<double>(m_PlaybackConsumedFrame));

        paLatency = playbackDuration
                    - static_cast<double>(now - m_PlaybackStartTime) / 1000000;
    }

    SPAM(("latency=%f nidium=%f pa=%f\n", paLatency + nidiumAudioLatency,
          nidiumAudioLatency, paLatency));

    return paLatency + nidiumAudioLatency;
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
    m_SourcesCount++;
    m_GraphChanged = true;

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
            m_GraphChanged = true;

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

bool Audio::connect(NodeLink *input, NodeLink *output)
{
    return output->m_Node->queue(input, output);
}

bool Audio::disconnect(NodeLink *input, NodeLink *output)
{
    return output->m_Node->unqueue(input, output);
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

bool Audio::canWriteFrame()
{
    int channels = m_OutputParameters->m_Channels;

    return PaUtil_GetRingBufferWriteAvailable(m_rBufferOut)
               >= m_OutputParameters->m_FramesPerBuffer * channels
           && PaUtil_GetRingBufferReadAvailable(m_rBufferOut)
                      + m_OutputParameters->m_FramesPerBuffer * channels
                  <= (ring_buffer_size_t)(m_QueueFrames * channels);
}

Audio::~Audio()
{
    if (m_ThreadShutdown == false) {
        this->shutdown();
    }

#ifdef _WIN32
    delete m_Wasapi;
    m_Wasapi = nullptr;
#endif

    if (m_OutputStream != NULL) {
        Pa_StopStream(m_OutputStream);
        Pa_CloseStream(m_OutputStream);
        m_OutputStream = nullptr;
    }

    if (m_InputStream != NULL) {
        Pa_StopStream(m_InputStream);
        Pa_CloseStream(m_InputStream);
        m_InputStream = nullptr;
    }

    Pa_Terminate();

    free(m_rBufferOutData);

    delete m_OutputParameters;
    delete m_rBufferOut;
    delete m_SharedMsg;
}

} // namespace AV
} // namespace Nidium
