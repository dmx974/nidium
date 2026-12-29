/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Video.h"

#include <atomic>
#include <chrono>

#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <stdbool.h>
#include <math.h>
#include <limits.h>
#include <pthread.h>

#include <thread>
#include <unordered_set>

#include "RingBuffer.h"

extern "C" {
#include <libavformat/avformat.h>
#include <libavutil/hwcontext.h>
#include <libavutil/imgutils.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

#ifdef __APPLE__
#include <CoreVideo/CoreVideo.h>
#endif
#ifdef _WIN32
#include <mutex>

#ifdef NIDIUM_D3D12
#include <windows.h>
#include <d3d11_4.h>

extern "C" {
#include <libavutil/hwcontext_d3d11va.h>
}
#endif

#include "DecodeQueue_win.h"
#include "Graphics/VideoFrameImage.h"
#endif


using Nidium::Core::PthreadAutoLock;

namespace Nidium {
namespace AV {

/* The videos that have a file, in the process */
static std::atomic<int> g_OpenedVideos{ 0 };
/* Every video (main thread) */
static std::unordered_set<Video *> g_Videos;
/* Another one each time the device of the GPU was replaced */
static std::atomic<int> g_DeviceSerial{ 0 };

#undef DPRINT
#define DPRINT(...) (void)0

// XXX : Well, Video need a better interaction with Audio.
// There's a lot of little hack to work nicely with it.

Video::Video(nl_global *n)
    : m_Net(n),
      m_AudioSource(NULL), m_FrameCbk(NULL), m_FrameCbkArg(NULL),
      m_Shutdown(false), m_LastPts(0),
      m_Playing(false), m_Width(0), m_Height(0),
      m_SwsCtx(NULL), m_CodecCtx(NULL), m_VideoStream(-1), m_AudioStream(-1),
      m_rBuff(NULL), m_AvioBuffer(NULL), m_FramesIdx(0),
      m_DecodedFrame(NULL), m_Reader(NULL),
      m_Audio(NULL), m_ThreadCreated(false)
{
    NIDIUM_PTHREAD_VAR_INIT(&m_BufferCond);

    pthread_mutex_init(&m_AudioLock, NULL);
    pthread_mutex_init(&m_FramesLock, NULL);

    pthread_mutexattr_t mta;
    pthread_mutexattr_init(&mta);
    pthread_mutexattr_settype(&mta, PTHREAD_MUTEX_RECURSIVE);
    pthread_mutex_init(&m_DecodeThreadLock, &mta);

    m_ReadPacket = av_packet_alloc();

    m_SeekFlags = 0;

    g_Videos.insert(this);

    for (int i = 0; i < NIDIUM_VIDEO_FRAME_POOL; i++) {
        m_Frames[i] = NULL;
    }
}

// {{{ Open
#define RETURN_WITH_ERROR(err)                       \
    this->sendEvent(SOURCE_EVENT_ERROR, err, false); \
    this->closeInternal(true);                       \
    return err;

int Video::open(void *buffer, int size)
{
    if (m_Container) {
        this->closeInternal(true);
    }

    if (!(m_AvioBuffer = static_cast<unsigned char *>(av_malloc(
              NIDIUM_AVIO_BUFFER_SIZE + AV_INPUT_BUFFER_PADDING_SIZE)))) {
        RETURN_WITH_ERROR(ERR_OOM);
    }

    m_Reader    = new AVBufferReader((uint8_t *)buffer, size);
    m_Container = avformat_alloc_context();
    if (!m_Container || !m_Reader) {
        RETURN_WITH_ERROR(ERR_OOM);
    }

    m_Container->pb
        = avio_alloc_context(m_AvioBuffer, NIDIUM_AVIO_BUFFER_SIZE, 0, m_Reader,
                             AVBufferReader::read, NULL, AVBufferReader::seek);
    if (!m_Container->pb) {
        av_freep(&m_AvioBuffer);
        RETURN_WITH_ERROR(ERR_OOM);
    }

    m_IOContext = m_Container->pb;

    this->openInit();

    if (pthread_create(&m_ThreadDecode, NULL, Video::decode, this) != 0) {
        RETURN_WITH_ERROR(ERR_INTERNAL);
    }
    m_ThreadCreated = true;
    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

    return 0;
}

int Video::open(const char *src)
{
    DPRINT("Open %s\n", src);
    if (m_Container != NULL) {
        this->closeInternal(true);
    }

    m_Container = avformat_alloc_context();
    if (!m_Container) {
        RETURN_WITH_ERROR(ERR_OOM);
    }

    Core::Path p = Core::Path(src);
    if (!p.path()) {
        /* Outside of what the application is allowed to read */
        RETURN_WITH_ERROR(ERR_FAILED_OPEN);
    }

    m_Filename = strdup(p.path());

    this->openInit();

    if (pthread_create(&m_ThreadDecode, NULL, Video::decode, this) != 0) {
        RETURN_WITH_ERROR(ERR_INTERNAL);
    }

    m_ThreadCreated = true;

    return 0;
}
#undef RETURN_WITH_ERROR

int Video::openInit()
{
    DPRINT("openInit()\n");
    m_SourceDoOpen = true;
    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);
    return 0;
}

/*
    The decoder of the pictures of the file. It belongs to the video, which
    releases it (Video::closeFFMpeg(), replaceDecoder()).
*/
AVCodecContext *Video::openDecoder()
{
    AVStream *stream        = m_Container->streams[m_VideoStream];
    const AVCodec *codec    = avcodec_find_decoder(stream->codecpar->codec_id);
    AVCodecContext *context = avcodec_alloc_context3(codec);

    /* Before the device is asked : another one that comes meanwhile is seen */
    m_DeviceSerial = g_DeviceSerial;

    if (!context || avcodec_parameters_to_context(context, stream->codecpar) < 0) {
        avcodec_free_context(&context);
        return nullptr;
    }

    context->pkt_timebase = stream->time_base;

    /*
        When it's decoded by the CPU : by several cores, more of them for the
        big frames (2 threads up to 720p, 4 for 1080p, 10 for 4K). Each
        thread keeps frames of its own, as many as there are cores would
        use hundreds of MB for nothing.
    */
    int64_t pixels = (int64_t)context->width * context->height;
    int threads    = 1 + (int)((pixels + 1280 * 720 - 1) / (1280 * 720));
    int cores      = (int)std::thread::hardware_concurrency();

    context->thread_count = nidium_max(1, nidium_min(nidium_min(threads, cores), 16));
    context->thread_type  = FF_THREAD_FRAME | FF_THREAD_SLICE;

    this->setupHardwareDecoding(context, codec);

    if (avcodec_open2(context, codec, NULL) < 0) {
        avcodec_free_context(&context);
        return nullptr;
    }

    return context;
}

int Video::openInitInternal()
{
    DPRINT("openInitInternal");
    // FFmpeg stuff
    AVStream *stream;


    /*
        The main thread waits for this one when it closes the video : a read
        that waits for the network would keep it for as long, and without
        end when the server is in this process.
    */
    m_Container->interrupt_callback.opaque = this;
    m_Container->interrupt_callback.callback
        = [](void *video) -> int { return static_cast<Video *>(video)->m_Interrupted; };

    int ret
        = avformat_open_input(&m_Container, m_Filename, NULL, NULL);

    if (ret != 0) {
        char error[1024];
        av_strerror(ret, error, 1024);
        DPRINT("Couldn't open file : %s\n", error);
        return ERR_FAILED_OPEN;
    }

    /* Reads the file : without the lock, which the main thread takes to close any source */
    if (avformat_find_stream_info(m_Container, NULL) < 0) {
        DPRINT("Couldn't find stream information\n");
        return ERR_NO_INFORMATION;
    }

    PthreadAutoLock lock(&AVSource::m_FfmpegLock);


    for (unsigned int i = 0; i < m_Container->nb_streams; i++) {
        if (m_Container->streams[i]->codecpar->codec_type == AVMEDIA_TYPE_VIDEO
            && m_VideoStream == -1) {
            m_VideoStream = i;
        } else if (m_Container->streams[i]->codecpar->codec_type
                       == AVMEDIA_TYPE_AUDIO
                   && m_AudioStream == -1) {
            m_AudioStream = i;
        }
    }

    if (m_VideoStream == -1) {
        return ERR_NO_VIDEO;
    }

    stream = m_Container->streams[m_VideoStream];

    if (!avcodec_find_decoder(stream->codecpar->codec_id)) {
        DPRINT("Codec not found");
        return ERR_NO_CODEC;
    }

    /* Each picture in advance is memory of the GPU, or of the CPU : less of them for each video of a wall */
    if (!m_Counted) {
        m_Counted      = true;
        m_BufferFrames = ++g_OpenedVideos > NIDIUM_VIDEO_MANY ? NIDIUM_VIDEO_BUFFER_SAMPLES_MANY
                                                              : NIDIUM_VIDEO_BUFFER_SAMPLES;
    }

    if (!(m_CodecCtx = this->openDecoder())) {
        DPRINT("Could not find or open the needed codec\n");
        return ERR_NO_CODEC;
    }

    m_Decoder = m_CodecCtx;

    // Ringbuffer that hold reference to decoded frames
    m_rBuff = new RingBuffer(sizeof(Video::Frame), m_BufferFrames);

    if (!m_rBuff->valid()) {
        DPRINT("Failed to alloc buffer\n");
        return ERR_OOM;
    }

    int err;
    if ((err = this->allocFrames()) < 0) {
        return err;
    }

    m_Opened = true;

    if (m_PlayWhenReady) {
        /* By the main thread : play() makes a timer */
        this->postMessage(this, AVSource::MSG_PLAY);
    }

    this->sendEvent(SOURCE_EVENT_READY, 0, false);

    return 0;
}
#undef RETURN_WITH_ERROR
// }}}

void Video::frameCallback(VideoCallback cbk, void *arg)
{
    m_FrameCbk    = cbk;
    m_FrameCbkArg = arg;
}

void Video::play()
{
    if (m_Playing) {
        return;
    }

    if (!m_Opened) {
        m_PlayWhenReady = true;
        return;
    }

    m_Playing       = true;
    m_PlayWhenReady = false;
    m_Settling      = false;
    m_EndTold       = false;
    /* The next picture starts the clock, and the sound */
    m_ShowNext      = true;

    this->scheduleDisplay(1);

    this->sendEvent(SOURCE_EVENT_PLAY, 0, false);
}

void Video::pause()
{
    m_Playing = false;

    if (!m_SeekShows) {
        this->clearTimer();
    } /* Otherwise the picture of the seek is still to display */

    if (m_AudioSource != NULL) {
        m_AudioSource->pause();
    }

    this->sendEvent(SOURCE_EVENT_PAUSE, 0, false);
}

void Video::close()
{
    m_Playing = false;
    m_Error   = 0;

    this->closeInternal(true);
}

void Video::stop()
{
    m_Playing = false;
    m_Error   = 0;

    if (m_AudioSource != NULL) {
        m_AudioSource->stop();
    }

    /* Whatever was asked before is over, without its picture */
    bool sought = m_SeekShows;

    m_SeekShows  = false;
    m_HasPicture = false;
    this->seek(0, NIDIUM_VIDEO_SEEK_HIDDEN);

    this->flushBuffers();
    this->clearTimer();

    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

    this->sendEvent(SOURCE_EVENT_STOP, 0, false);

    /* Each seek has its event */
    if (sought) {
        this->sendEvent(SOURCE_EVENT_SEEK, 0, false);
    }
    if (m_Opened) {
        this->sendEvent(SOURCE_EVENT_SEEK, 0, false);
    }
}

double Video::getClock()
{
    return m_LastPts;
}

// {{{ Seek
void Video::seek(double time, uint32_t flags)
{
    DPRINT("Seek called\n");
    if (!m_Opened) {
        return;
    }

    double duration = this->getDuration();

    /* Where it is, until the picture of that time is displayed */
    m_LastPts = time < 0 ? 0 : duration > 0 && time > duration ? duration : time;

    /*
        One at a time : the last one that is asked meanwhile is done after it,
        once its picture was displayed. A hand that scrubs sees where it goes,
        and the picture that stays is the one of where it stopped.
    */
    m_SeekQueued = m_SeekShows;

    if (m_SeekQueued) {
        m_QueuedTime  = time;
        m_QueuedFlags = flags;
        return;
    }

    m_DoSeekTime = time < 0 ? 0 : time;
    m_SeekFlags  = flags;
    m_SeekShows  = !(flags & NIDIUM_VIDEO_SEEK_HIDDEN);
    m_Settling   = !m_Playing;
    m_Restored   = false;
    m_EndTold    = false;
    m_SeeksAsked++;
    /* Last : it's what the decode thread looks at */
    m_SeekSerial++;
    m_ShowNext   = true;

    /*
        Its sound stops until the picture of that time is displayed : a
        source that plays and has nothing to give keeps the whole graph
        waiting, and with it every other sound.
    */
    if (m_AudioSource != NULL) {
        m_AudioSource->pause();
    }

    this->clearTimer();
    this->flushBuffers();

    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

    this->scheduleDisplay(1);
}

/* Seconds, on a clock that never goes back */
static double Video_Now()
{
    return std::chrono::duration_cast<std::chrono::microseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
               .count()
           / 1000000.0;
}

/* How far ahead of what was decoded a time is reached by decoding, without looking for a keyframe */
#define SEEK_FORWARD 1.0

/*
    The decode thread goes to |time| : the picture that is on screen at that
    time (the last one that starts before it) is the next one given to
    display(), and the sound goes on from there.

    The file is read from the keyframe before |time| (the only place a
    decoder can start from), and the pictures before the one asked are
    decoded and left out. A time shortly after what was decoded is reached
    from there, the same way. After the last picture of the file, it's the
    last one that is given.
*/
void Video::seekInternal(int serial, double time, int flags)
{
    AVStream *stream = m_Container->streams[m_VideoStream];
    bool keyframe    = (flags & NIDIUM_VIDEO_SEEK_KEYFRAME) != 0;
    bool previous    = (flags & NIDIUM_VIDEO_SEEK_PREVIOUS) != 0;
    double duration  = this->getDuration();

    // The frames decoded from now on belong to this seek
    m_DecodeSerial = serial;

    if (duration > 0 && time > duration) {
        time = duration;
    }

    bool forward = !keyframe && !previous && m_Error == 0 && !m_Eof
                   && m_DecodedPts >= 0 && time > m_DecodedPts
                   && time - m_DecodedPts < SEEK_FORWARD;

    /* Whether it's one of the few that seek on the GPU, and to be told when it's over */
    bool hasGPU = this->chooseDecoder(&forward);

    if (!forward) {
        int64_t ts = llrint(time / av_q2d(stream->time_base));

        if (previous && ts > 0) {
            /* The picture before the one of this time */
            ts--;
        }

        /* The keyframe before, or the first one of a file that starts later */
        if (avformat_seek_file(m_Container, m_VideoStream, INT64_MIN, ts, ts, 0) < 0
            && avformat_seek_file(m_Container, m_VideoStream, ts, ts, INT64_MAX, 0) < 0) {
            this->sendEvent(SOURCE_EVENT_ERROR, ERR_SEEKING, true);
            this->leaveSeek(hasGPU);
            return;
        }

        m_VideoQueue.clear();
        avcodec_flush_buffers(m_CodecCtx);
        if (m_SeekCodecCtx) {
            avcodec_flush_buffers(m_SeekCodecCtx);
        }

        m_Switching  = false;
        m_Draining   = false;
        m_Error      = 0;
        m_Eof        = false;
        m_DecodedPts = -1;
    }

    {
        /* The main thread can release the audio source at any time */
        PthreadAutoLock lock(&m_AudioLock);

        if (forward) {
            this->dropAudioBefore(time);
        } else {
            m_AudioQueue.clear();
        }

        if (m_AudioSource != NULL) {
            m_AudioSource->restart(time);
        }
    }

    /* The last picture that was left out : the one to show when the file ends before |time| */
    AVFrame *before  = m_SkippedFrame;
    double beforePts = 0;
    bool found       = false;

    av_frame_unref(before);

    double startedAt = Video_Now();

    m_SkipBefore = keyframe ? -1 : time;

    /* Until another one is asked (stop()) */
    while (!found && serial == m_SeekSerial && !this->isDeviceLost()) {
        /*
            Before any picture decoded in advance, and the seek that is the
            nearest to its end first : videos that seek together wait half as
            long as if they went at the same pace. Unless it waited for long.
        */
        double left = m_DecodedPts >= 0 ? (time - m_DecodedPts) / this->frameDuration(nullptr) : 0;

        m_Urgency = Video_Now() - startedAt > 0.25
                        ? INT_MIN
                        : static_cast<int>(nidium_min(nidium_max(left, 0.), 10000.)) - 10000;

        int ret = this->decodeNextFrame();

        if (ret == 0) {
            /* Sound that would be over at |time| isn't kept */
            if (this->readPacket(keyframe ? -1 : time) < 0 && m_Error != AVERROR_EOF) {
                break;
            }
            continue;
        }

        if (ret < 0) {
            /* The end of the file */
            if (before->buf[0] || before->data[0]) {
                found = this->processFrame(before, beforePts);
            }
            break;
        }

        double pts  = this->getPts(m_DecodedFrame);
        double span = this->frameDuration(m_DecodedFrame);

        m_DecodedPts = pts;

        if (previous) {
            /* The one before the first that isn't before |time| */
            if (pts >= time - span * 0.01) {
                found = before->buf[0] ? this->processFrame(before, beforePts)
                                       : this->processFrame(m_DecodedFrame, pts);
                break;
            }
        } else if (keyframe || pts + span > time + span * 0.01) {
            found = this->processFrame(m_DecodedFrame, pts);
            break;
        }

        av_frame_unref(before);
        av_frame_move_ref(before, m_DecodedFrame);
        beforePts = pts;
    }

    av_frame_unref(before);

    m_SkipBefore = -1;

    this->leaveSeek(hasGPU);
}
#undef SEEK_FORWARD
/// }}}

// {{{ Frame
void Video::nextFrame()
{
    if (m_Playing || !m_Opened) {
        return;
    }
    m_ShowNext = true;
    m_Settling = false;
    m_EndTold  = false;
    this->scheduleDisplay(1);
}

void Video::prevFrame()
{
    if (m_Playing || !m_Opened) {
        return;
    }
    this->seek(this->getClock(), NIDIUM_VIDEO_SEEK_PREVIOUS);
}

void Video::frameAt(double time, bool keyframe)
{
    if (m_Playing || !m_Opened) {
        return;
    }

    this->seek(time, keyframe ? NIDIUM_VIDEO_SEEK_KEYFRAME : 0);
}
// }}}

VideoAudioSource *Video::getAudioNode(Audio *audio)
{

    if (m_AudioSource) {
        return m_AudioSource;
    }

    m_Audio = audio;

    /* The decode thread uses the source and the queue of audio packets */
    PthreadAutoLock decodeLock(&m_DecodeThreadLock);

    if (m_AudioStream != -1 && audio) {
        m_AudioSource = new VideoAudioSource(2, this, true);
        audio->addSource(m_AudioSource, true);
        m_AudioSource->m_AudioStream = m_AudioStream;
        m_AudioSource->m_Container = m_Container;
        m_AudioSource->setEventTarget(Core::Messages::Handle()); // No events
        if (0 != m_AudioSource->initInternal()) {
            this->sendEvent(SOURCE_EVENT_ERROR, ERR_INIT_VIDEO_AUDIO, false);
            delete m_AudioSource;
            m_AudioSource = NULL;
        }

        if (this->getClock() > 0) {
            m_AudioQueue.clear();
        } else if (m_Playing && m_AudioSource) {
            m_AudioSource->play();
        }
    }
    return m_AudioSource;
}

int Video::display(void *custom)
{
    Video *video = static_cast<Video *>(custom);

    // The timer is over
    video->m_HasTimer = false;

    if (video->m_Settling && !video->m_ShowNext) {
        /* Nothing was asked since the seek : the pictures after the one it gave */
        video->m_Settling = false;
        NIDIUM_PTHREAD_SIGNAL(&video->m_BufferCond);
        return 0;
    }

    video->displayFrame();

    return 0;
}

/*
    The time of the video while it plays : a picture is displayed when it
    reaches its own.

    It's the one of its sound, as long as some gets to the device : what is
    heard now (AudioSource::getHeardClock()), so the picture waits for the
    sound that starts and follows what the device does. Without sound (none
    in the file or at this place of it, no node, a sound that is over
    before the pictures) it's the time that passed since it last was known :
    the first picture displayed after play() or a seek, or the last time the
    sound gave it.
*/
double Video::clockNow()
{
    double now = Video_Now();
    double heard;

    if (m_AudioSource != NULL && m_AudioSource->m_IsConnected
        && m_AudioSource->getHeardClock(&heard)) {
        m_ClockBase = heard;
        m_ClockTime = now;
    }

    return m_ClockBase + (now - m_ClockTime);
}

/*
    The picture that is |offset| after the next one to display, which stays
    in the buffer. The ones decoded before the last seek are dropped.
*/
bool Video::peekFrame(Frame *frame, int offset)
{
    PthreadAutoLock lock(&m_FramesLock);

    while (m_rBuff->peek(frame, 0) && frame->serial != m_SeekSerial) {
        m_rBuff->skip(1);
        m_FrameUsed[frame->index] = false;
    }

    return m_rBuff->peek(frame, offset) && frame->serial == m_SeekSerial;
}

/* The next picture leaves the buffer. It stays used until releaseFrame() */
void Video::takeFrame()
{
    PthreadAutoLock lock(&m_FramesLock);

    m_rBuff->skip(1);
}

/*
    Main thread, from a timer : displays the next picture if it's time for
    it, and comes back for the one after.
*/
void Video::displayFrame()
{
    if (!m_Opened || !m_rBuff) {
        // Closed since the timer was created
        return;
    }

    Frame frame;
    /* Asked before looking for a picture : a seek that is done has given one */
    bool seeking = this->isSeeking();

    if (!this->peekFrame(&frame, 0)) {
        NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

        if (m_SeekShows && !seeking) {
            /* There is no picture there */
            this->seekEnded();

            if (m_SeekShows) {
                /* Another one */
                return;
            }
        }

        /* Until the decode thread does the seek, the end is the one of before */
        if (m_Eof && !seeking) {
            DPRINT("No frame, eof reached\n");
            if (!m_EndTold) {
                m_EndTold = true;
                this->sendEvent(SOURCE_EVENT_EOF, 0, false);
            }
        } else {
            /* Being decoded */
            this->scheduleDisplay(2);
        }

        return;
    }

    /*
        A video that doesn't play shows what it's asked (a seek,
        nextFrame()), and one that plays its first picture : at once.
    */
    bool first = m_ShowNext;

    if (m_Playing && !first) {
        double clock = this->clockNow();
        double wait  = frame.pts - clock;

        if (wait > 0.001) {
            /* Not yet. The clock is looked at again before long : it can change its pace */
            this->scheduleDisplay(static_cast<int>(nidium_min(wait, 0.1) * 1000));
            return;
        }

        /* The pictures whose time has passed too : the last of them is the one to show */
        Frame next;

        while (this->peekFrame(&next, 1) && next.pts <= clock) {
            this->takeFrame();
            this->releaseFrame(frame.index);
            m_DroppedFrames++;

            frame = next;
        }
    }

    this->takeFrame();

    m_ShowNext = false;
    m_LastPts  = frame.pts;

    if (first) {
        bool sound = m_AudioSource != NULL && m_Playing;

        /*
            Its sound starts with it (not for the picture a paused video
            shows after a seek), and is heard a latency later : the next
            pictures wait for it from now on, not only once the device
            tells what it plays.
        */
        m_ClockBase = frame.pts
                      - (sound && m_AudioSource->m_IsConnected ? m_Audio->getLatency() : 0);
        m_ClockTime = Video_Now();

        if (sound) {
            m_AudioSource->play();
        }
    }

    if (m_FrameCbk != NULL) {
        m_FrameCbk(m_Frames[frame.index], m_FrameCbkArg);
    }
    m_ShownFrames++;
    m_HasPicture = true;

    /* Nothing looks at the decoder of the device that was lost anymore */
    if (AVCodecContext *old = m_OldCodecCtx.exchange(nullptr)) {
        avcodec_free_context(&old);
    }

    /* The decode thread can now decode another picture in it */
    this->releaseFrame(frame.index);

    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

    if (m_SeekShows) {
        this->seekEnded();

        if (m_SeekShows) {
            /* Another one */
            return;
        }
    }

    if (m_Playing) {
        Frame next;
        double wait = this->peekFrame(&next, 0) ? next.pts - this->clockNow() : 0.002;

        this->scheduleDisplay(static_cast<int>(nidium_min(wait, 0.1) * 1000));
    } else if (m_Settling) {
        this->scheduleDisplay(NIDIUM_VIDEO_SETTLE);
    }
}

/*
    The picture of a seek is on screen : only now is it over, for who asked it.
    Told when it was decoded, a script that asks for the next one at once (a
    hand that scrubs) had its pictures dropped before they were displayed.
*/
void Video::seekEnded()
{
    m_SeekShows = false;
    this->sendEvent(SOURCE_EVENT_SEEK, 0, false);

    if (m_SeekQueued) {
        this->seek(m_QueuedTime, m_QueuedFlags);
    }
}

/* The pool of frames, once per file (decode thread, before the video is opened for the others) */
int Video::allocFrames()
{
    bool allocated = true;

    m_DecodedFrame  = av_frame_alloc();
    m_TransferFrame = av_frame_alloc();
    m_SkippedFrame  = av_frame_alloc();

    for (int i = 0; i < NIDIUM_VIDEO_FRAME_POOL; i++) {
        m_Frames[i] = av_frame_alloc();
        allocated   = allocated && m_Frames[i];
    }

    if (!m_DecodedFrame || !m_TransferFrame || !m_SkippedFrame || !allocated) {
        DPRINT("Failed to alloc frame\n");
        return ERR_OOM;
    }

    if (m_Width == 0 || m_Height == 0) {
        m_Width  = m_CodecCtx->width;
        m_Height = m_CodecCtx->height;
    }

    return 0;
}

/*
    The size the pictures are drawn at, for who draws them : nothing here
    scales them (main thread). 0 is the size of the video : what a canvas
    that wasn't laid out yet gives.
*/
void Video::setSize(int width, int height)
{
    m_Width  = width > 0 || !m_CodecCtx ? width : m_CodecCtx->width;
    m_Height = height > 0 || !m_CodecCtx ? height : m_CodecCtx->height;
}

// {{{ Buffer
void Video::buffer()
{
    if (m_Error != 0) {
        DPRINT("=> Not buffering cause of error\n");
        return;
    }

    this->bufferInternal();
}


void Video::bufferInternal()
{
    DPRINT("hello buffer internal\n");

    bool loopCond = false;

    int needAudio = 0;
    int needVideo = 0;

    if (m_Playing) {
        {
            PthreadAutoLock lock(&m_AudioLock);

            if (m_AudioSource != NULL && m_AudioSource->m_IsConnected) {
                needAudio = NIDIUM_VIDEO_PACKET_BUFFER - m_AudioQueue.count();
            }
        }
        needVideo = NIDIUM_VIDEO_PACKET_BUFFER - m_VideoQueue.count();
    } else {
        needVideo = 1;
    }


    if (needAudio > 0 || needVideo > 0) {
        loopCond = true;
    }

    while (loopCond) {
        DPRINT("    => buffering loop needAudio=%d / needVideo=%d\n", needAudio,
               needVideo);
        if (m_VideoQueue.count() >= NIDIUM_VIDEO_PACKET_BUFFER_MAX
            || m_AudioQueue.count() >= NIDIUM_VIDEO_PACKET_BUFFER_MAX
            || m_VideoQueue.bytes() + m_AudioQueue.bytes() >= NIDIUM_VIDEO_PACKET_BUFFER_BYTES) {
            /* The stream that needs packets has none in this part of the file */
            break;
        }

        int ret = this->readPacket(-1);

        // If a seek is asked while buffering. Return.
        if (this->isSeeking()) {
            break;
        }

        // Got a read error. Return.
        if (ret < 0) {
            return;
        }

        if (ret == READ_VIDEO) {
            needVideo--;
        } else if (ret == READ_AUDIO) {
            needAudio--;
        }

        if ((needVideo <= 0 && needAudio <= 0) || m_Error != 0) {
            DPRINT("=> Bufffering loop finished\n");
            break;
        }
    }
}

/*
    Reads a packet of the file and puts it in its queue. Returns what it was
    (READ_VIDEO, READ_AUDIO, READ_NOTHING for what isn't kept), or -1 when
    nothing more can be read : the end of the file or an error, see m_Error.

    |audioFrom| : during a seek, the sound that is over at this time is left out.
*/
int Video::readPacket(double audioFrom)
{
    AVPacket *packet = m_ReadPacket;
    int ret          = packet ? av_read_frame(m_Container, packet) : AVERROR(ENOMEM);

    if (ret < 0) {
        return this->readError(ret) != 0 ? -1 : READ_NOTHING;
    }

    int read = READ_NOTHING;

    if (packet->stream_index == m_VideoStream) {
        if (m_VideoQueue.push(packet)) {
            read = READ_VIDEO;
        }
    } else if (packet->stream_index == m_AudioStream) {
        /*
            The queue of audio packets and the source belong to this
            thread, but the main thread releases them when the audio
            node is destroyed (releaseAudioNode()).
        */
        PthreadAutoLock lock(&m_AudioLock);
        bool wanted = (m_AudioSource != NULL && m_AudioSource->m_IsConnected)
                      || this->getClock() == 0;

        if (wanted && audioFrom >= 0 && packet->pts != AV_NOPTS_VALUE) {
            double end = (packet->pts + packet->duration)
                         * av_q2d(m_Container->streams[m_AudioStream]->time_base);

            wanted = end > audioFrom;
        }

        if (wanted && m_AudioQueue.push(packet)) {
            read = READ_AUDIO;
        }
    }

    /* Empty when a queue took it */
    av_packet_unref(packet);

    return read;
}

/* The sound of the queue that is over at |time| isn't played */
void Video::dropAudioBefore(double time)
{
    /* A video without sound has no such stream : streams[-1] was read (a crash without optimizations) */
    if (m_AudioStream < 0) {
        return;
    }

    double base = av_q2d(m_Container->streams[m_AudioStream]->time_base);

    for (;;) {
        AVPacket *packet = m_AudioQueue.front();

        if (!packet || packet->pts == AV_NOPTS_VALUE
            || (packet->pts + packet->duration) * base > time) {
            break;
        }

        packet = m_AudioQueue.pop();
        av_packet_free(&packet);
    }
}
// }}}

void *Video::decode(void *args)
{
    Video *v = static_cast<Video *>(args);

    for (;;) {
        DPRINT("decode loop\n");
        /* Something is left to do : it doesn't wait to be woken up */
        bool more = false;
        bool lost = false;

        v->lockDecodeThread();

        if (v->m_Shutdown) {
            v->unlockDecodeThread();
            break;
        }

        if (v->m_Opened && v->m_DeviceSerial != g_DeviceSerial) {
            v->replaceDecoder();
        }

        lost = v->m_Opened && v->isDeviceLost();

        if (lost) {
            /* Nothing can be decoded : until deviceRestored() */
        } else if (v->m_Opened) {
            int serial = v->m_SeekSerial;

            if (serial != v->m_SeekDone) {
                DPRINT("seeking\n");
                v->seekInternal(serial, v->m_DoSeekTime, v->m_SeekFlags);
                lost = v->isDeviceLost();

                /* Not the one the main thread asked since */
                if (!lost) {
                    v->m_SeekDone = serial;
                }
                DPRINT("done seeking\n");
                /* The pictures after the one it gave */
                more = true;
            } else {
                DPRINT("buffering\n");
                v->buffer();
            }

            if (!v->isSeeking()) {
                DPRINT("processing\n");
                /*
                    One picture, then the sound : pictures that take long
                    to decode (more than they last, on a machine too slow
                    for the file) leave the buffer as fast as they come,
                    and the sound would wait for a buffer that never fills.
                */
                if (v->processVideo()) {
                    more = true;
                }
                v->processAudio();
            }
        } else if (v->m_SourceDoOpen) {
            v->m_SourceDoOpen = false;
            int ret = v->openInitInternal();
            if (ret != 0) {
                v->sendEvent(SOURCE_EVENT_ERROR, ret, true /* threaded */);
                v->postMessage(v, AVSource::MSG_CLOSE);
            }
        }

        v->unlockDecodeThread();

        if (v->m_Shutdown) break;

        if (lost || (!v->isSeeking() && !more)) {
            DPRINT("wait bufferCond, no work needed\n");
            NIDIUM_PTHREAD_WAIT(&v->m_BufferCond);
            DPRINT("Waked up from bufferCond!");
        }
    }

    v->m_Shutdown = false;

    return NULL;
}

void Video::releaseAudioNode(bool del)
{
    if (!m_AudioSource) return;

    PthreadAutoLock lock(&m_AudioLock);

    m_AudioQueue.clear();

    if (del) {
        delete m_AudioSource;
    }

    m_Audio = NULL;
    m_AudioSource = NULL;
}


// {{{ process
bool Video::processAudio()
{
    PthreadAutoLock lock(&m_AudioLock);
    DPRINT("processing audio\n");

    if (m_AudioSource == NULL) {
        return false;
    }

    if (!m_AudioSource->m_IsConnected) {
        return false;
    }

    while (m_AudioSource->work()) {
    }

    // TODO : We should wakup the thread only
    // if source had processed data
    if (m_Audio->canWriteFrame()) {
        DPRINT("Wakeup thread\n");
        NIDIUM_PTHREAD_SIGNAL(&m_Audio->m_QueueHaveData);
    }

    return true;
}

/*
    Decodes the next picture when the buffer has room for it. Returns false
    when there is nothing more to do for now : the buffer is full, the
    packets that were read gave no picture, or the file is over.
*/
bool Video::processVideo()
{
    DPRINT("process video\n");

    if (static_cast<long>(m_rBuff->writeAvailable()) <= 0
        || (!m_Playing
            && (m_Settling
                || m_rBuff->readAvailable() >= NIDIUM_VIDEO_BUFFER_SAMPLES_PAUSED))) {
        return false;
    }

    m_Urgency = static_cast<int>(m_rBuff->readAvailable());

    int ret = this->decodeNextFrame();

    if (ret <= 0) {
        if (ret < 0 && !this->isDeviceLost()) {
            m_Eof = true;
        }

        return false;
    }

    m_DecodedPts = this->getPts(m_DecodedFrame);

    this->processFrame(m_DecodedFrame, m_DecodedPts);

    return true;
}

/*
    The next picture of the file, in m_DecodedFrame : 1 when it's there, 0
    when the packets that were read give none, -1 after the last one.
*/
int Video::decodeNextFrame()
{
    for (;;) {
        if (m_Decoder != m_CodecCtx && this->switchDecoder()) {
            return 1;
        }

        AVPacket *packet = m_VideoQueue.pop();

        if (packet == NULL) {
            if (m_Error != AVERROR_EOF) {
                return 0;
            }

            /*
                End of the file : the decoder still holds the last
                frames (the ones it had to reorder).
            */
            if (!m_Draining) {
                m_Draining = true;
                avcodec_send_packet(m_Decoder, nullptr);
            }

            return avcodec_receive_frame(m_Decoder, m_DecodedFrame) == 0 ? 1 : -1;
        }

        /*
            A picture a seek leaves out is only decoded for the ones made from
            it : most of the pictures of a film aren't used by any other.
        */
        bool skipped = m_SkipBefore >= 0 && packet->pts != AV_NOPTS_VALUE && packet->duration > 0
                       && (packet->pts + 2 * packet->duration)
                                  * av_q2d(m_Container->streams[m_VideoStream]->time_base)
                              < m_SkipBefore;

        m_Decoder->skip_frame = skipped ? AVDISCARD_NONREF : AVDISCARD_DEFAULT;

        int gotFrame = this->decodePacket(packet, m_DecodedFrame);

        av_packet_free(&packet);

        if (gotFrame) {
            return 1;
        }
    }
}

/* How long a picture stays, in seconds */
double Video::frameDuration(const AVFrame *frame)
{
    AVStream *stream = m_Container->streams[m_VideoStream];

    if (frame && frame->duration > 0) {
        return frame->duration * av_q2d(stream->time_base);
    }

    AVRational rate = av_guess_frame_rate(m_Container, stream, nullptr);

    if (rate.num > 0 && rate.den > 0) {
        return static_cast<double>(rate.den) / rate.num;
    }

    return 40e-3;
}

/*
    Decode a packet. Returns 1 if |frame| has been filled : the decoder
    gives at most one frame per packet, sometimes with a delay.
*/
int Video::decodePacket(AVPacket *packet, AVFrame *frame)
{
#ifdef _WIN32
    /* Null when it's decoded by the CPU */
    bool byGPU = m_Decoder == m_CodecCtx && m_CodecCtx->hw_frames_ctx;
    DecodeQueue::Turn turn(byGPU ? m_DecodeQueue.get() : nullptr, m_Urgency);
#endif
    int ret = avcodec_send_packet(m_Decoder, packet);

    if (ret == AVERROR(EAGAIN)) {
        /* A frame has to be read before the decoder accepts the packet */
        if (avcodec_receive_frame(m_Decoder, frame) != 0) {
            return 0;
        }

        avcodec_send_packet(m_Decoder, packet);

        return 1;
    }

    if (ret < 0 && ret != AVERROR_EOF) {
        return 0;
    }

    return avcodec_receive_frame(m_Decoder, frame) == 0;
}

// {{{ The decoder a video seeks with
/*
    Whether a decoder can start at |packet| and give every picture from there :
    nothing after it needs what comes before. More than a keyframe, which can
    be followed by pictures displayed before it and made from older ones.
*/
static bool Video_StartsAt(const AVCodecParameters *codec, const AVPacket *packet)
{
    if (!(packet->flags & AV_PKT_FLAG_KEY)) {
        return false;
    }

    bool hevc = codec->codec_id == AV_CODEC_ID_HEVC;

    if (codec->codec_id != AV_CODEC_ID_H264 && !hevc) {
        return codec->codec_id == AV_CODEC_ID_VP9;
    }

    const uint8_t *extra = codec->extradata;
    const uint8_t *data = packet->data, *end = data + packet->size;
    int extraSize = codec->extradata_size;

    /* Units with their size before them (mp4, mkv), or with a start code (ts) */
    if (extraSize < (hevc ? 23 : 7) || extra[0] != 1) {
        return false;
    }

    int sizeBytes = (extra[hevc ? 21 : 4] & 3) + 1;

    while (end - data > sizeBytes) {
        uint32_t size = 0;

        for (int i = 0; i < sizeBytes; i++) {
            size = size << 8 | *data++;
        }

        if (size == 0 || size > (uint32_t)(end - data)) {
            return false;
        }

        int type = hevc ? data[0] >> 1 & 0x3f : data[0] & 0x1f;

        if (hevc ? type == 19 || type == 20 : type == 5) {
            return true;
        }

        data += size;
    }

    return false;
}

bool Video::openSeekDecoder()
{
    AVCodecParameters *codec = m_Container->streams[m_VideoStream]->codecpar;
    const AVCodec *decoder   = avcodec_find_decoder(codec->codec_id);

    m_SeekCodecCtx = avcodec_alloc_context3(decoder);

    if (!m_SeekCodecCtx || avcodec_parameters_to_context(m_SeekCodecCtx, codec) < 0) {
        avcodec_free_context(&m_SeekCodecCtx);
        return false;
    }

    /* Each video has its own thread already, and there are many of them when this is used */
    m_SeekCodecCtx->thread_count = 1;
    m_SeekCodecCtx->pkt_timebase = m_CodecCtx->pkt_timebase;

    if (avcodec_open2(m_SeekCodecCtx, decoder, nullptr) < 0) {
        avcodec_free_context(&m_SeekCodecCtx);
        return false;
    }

    return true;
}

/*
    What decodes a seek : the GPU, unless it does the ones of others already.
    A GPU has one or two video decoders for every video, and the CPU has many
    cores : 30 videos that seek together get their pictures three times faster
    this way. |forward| : it would go on from the last picture that was decoded.
    It's then with the decoder that did it, or from the keyframe before with
    the other one. Returns what leaveSeek() has to be given
    once the seek is over.
*/
bool Video::chooseDecoder(bool *forward)
{
#ifdef _WIN32
    if (*forward && m_Decoder != m_CodecCtx) {
        return false;
    }

    if (m_DecodeQueue && m_CodecCtx->hw_frames_ctx) {
        if (m_DecodeQueue->enterSeek()) {
            m_Decoder = m_CodecCtx;
            return true;
        }

        AVCodecID codec = m_CodecCtx->codec_id;

        /* Bigger pictures take the CPU too long, and the other codecs don't come back to the GPU */
        if ((int64_t)m_CodecCtx->width * m_CodecCtx->height <= 1920 * 1088
            && (codec == AV_CODEC_ID_H264 || codec == AV_CODEC_ID_HEVC
                || codec == AV_CODEC_ID_VP9)
            && (m_SeekCodecCtx || this->openSeekDecoder())) {
            m_Decoder = m_SeekCodecCtx;
            *forward  = false;
            return false;
        }
    }
#endif

    if (!*forward) {
        m_Decoder = m_CodecCtx;
    }

    return false;
}

void Video::leaveSeek(bool hasGPU)
{
#ifdef _WIN32
    if (hasGPU) {
        m_DecodeQueue->leaveSeek();
    }
#endif
}

/*
    The CPU decodes since a seek : it goes on until the GPU can start, once the
    video plays, then gives the pictures it still has. True for each of them
    (in m_DecodedFrame).
*/
bool Video::switchDecoder()
{
    if (!m_Switching) {
        const AVPacket *next = m_VideoQueue.front();

        if (!m_Playing || !next
            || !Video_StartsAt(m_Container->streams[m_VideoStream]->codecpar, next)) {
            return false;
        }

        m_Switching = true;
        avcodec_send_packet(m_Decoder, nullptr);
    }

    if (avcodec_receive_frame(m_Decoder, m_DecodedFrame) == 0) {
        return true;
    }

    m_Switching = false;
    m_Decoder   = m_CodecCtx;
    /* Its pictures are memory a video that plays doesn't need */
    avcodec_free_context(&m_SeekCodecCtx);

    return false;
}
// }}}

/*
    A frame of VideoToolbox that can be drawn without leaving the GPU : an
    IOSurface with a plane of luma and one of chroma, 8 or 10 bits.
*/
static bool Video_IsDrawableHardwareFrame(const AVFrame *frame)
{
#ifdef __APPLE__
    if (frame->format != AV_PIX_FMT_VIDEOTOOLBOX || !frame->data[3]) {
        return false;
    }

    CVPixelBufferRef buffer = reinterpret_cast<CVPixelBufferRef>(frame->data[3]);

    if (!CVPixelBufferGetIOSurface(buffer)) {
        return false;
    }

    switch (CVPixelBufferGetPixelFormatType(buffer)) {
        case kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange:
        case kCVPixelFormatType_420YpCbCr8BiPlanarFullRange:
        case kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange:
        case kCVPixelFormatType_420YpCbCr10BiPlanarFullRange:
            return true;
        default:
            return false;
    }
#elif defined(_WIN32)
    /* A texture of D3D11, converted to RGB by the GPU when it's drawn */
    return frame->format == AV_PIX_FMT_D3D11 && frame->data[0]
           && Graphics::D3D11FramesDrawable();
#else
    return false;
#endif
}

/*
    Queue a decoded frame for Video::display() (main thread).

    The frame of the pool only takes a reference to the buffers of the decoder
    when they can be drawn as they are (the conversion to RGB is then done by
    the GPU) : a frame in one of the formats of IsDrawableFormat(), or one
    decoded by the hardware, which then never leaves the GPU. The other
    frames of the hardware are first copied to memory.
*/
bool Video::processFrame(AVFrame *avFrame, double pts)
{
    DPRINT("Processing video frame\n");
    Frame frame;
    const AVFrame *src = avFrame;
    bool ok;

    frame.index  = this->acquireFrame();
    frame.pts    = pts;
    frame.serial = m_DecodeSerial;

    if (frame.index < 0) {
        return false;
    }

    AVFrame *dst = m_Frames[frame.index];

    /* What it held was displayed or dropped */
    av_frame_unref(dst);

    if (Video_IsDrawableHardwareFrame(avFrame)) {
        m_DecodePath = kDecodeGPU;
        ok           = av_frame_ref(dst, avFrame) == 0;
    } else {
        m_DecodePath = avFrame->hw_frames_ctx ? kDecodeGPUCopied : kDecodeCPU;

        if (avFrame->hw_frames_ctx) {
            av_frame_unref(m_TransferFrame);

            ok = av_hwframe_transfer_data(m_TransferFrame, avFrame, 0) == 0
                 && av_frame_copy_props(m_TransferFrame, avFrame) == 0;

            src = m_TransferFrame;
        } else {
            ok = true;
        }

        if (ok && !src->data[0]) {
            ok = false;
        }

        if (!ok) {
            /* Nothing to draw */
        } else if (Video::IsDrawableFormat(src->format) && src->linesize[0] > 0) {
            if (src == m_TransferFrame) {
                av_frame_move_ref(dst, m_TransferFrame);
            } else {
                /* |avFrame| still belongs to the caller */
                ok = av_frame_ref(dst, src) == 0;
            }
        } else {
            ok = this->convertFrame(src, dst);
        }
    }

    if (!ok) {
        av_frame_unref(dst);
        this->releaseFrame(frame.index);

        return false;
    }

    // Write frame to rBuff, the frame will be consumed
    // later by Video::display() (UI Thread)
    if (m_rBuff->write(&frame, 1) != 1) {
        /* Full : the callers check that it isn't */
        this->releaseFrame(frame.index);

        return false;
    }

    return true;
}

/*
    A frame of the pool that is neither waiting in the buffer nor being
    displayed. There is always one : the buffer is smaller than the pool.
*/
int Video::acquireFrame()
{
    PthreadAutoLock lock(&m_FramesLock);

    for (int i = 0; i < NIDIUM_VIDEO_FRAME_POOL; i++) {
        int index = (m_FramesIdx + i) % NIDIUM_VIDEO_FRAME_POOL;

        if (!m_FrameUsed[index] && m_Frames[index]) {
            m_FrameUsed[index] = true;
            m_FramesIdx        = (index + 1) % NIDIUM_VIDEO_FRAME_POOL;

            return index;
        }
    }

    return -1;
}

void Video::releaseFrame(int index)
{
    PthreadAutoLock lock(&m_FramesLock);

    m_FrameUsed[index] = false;
}
// }}}

bool Video::IsDrawableFormat(int format)
{
    switch (format) {
        case AV_PIX_FMT_YUV420P:
        case AV_PIX_FMT_YUVJ420P:
        case AV_PIX_FMT_YUV422P:
        case AV_PIX_FMT_YUVJ422P:
        case AV_PIX_FMT_YUV444P:
        case AV_PIX_FMT_YUVJ444P:
        case AV_PIX_FMT_NV12:
        case AV_PIX_FMT_RGBA:
        /* 16 bits per sample */
        case AV_PIX_FMT_YUV420P16LE:
        case AV_PIX_FMT_YUV422P16LE:
        case AV_PIX_FMT_YUV444P16LE:
        case AV_PIX_FMT_P010LE:
        case AV_PIX_FMT_P016LE:
            return true;
        default:
            return false;
    }
}

/*
    The formats that aren't drawn as they are are converted by the CPU.

    Planes of 9 to 14 bits per sample (what the decoders of the CPU give
    for a video of 10 bits : the samples are in the low bits) become
    planes of 16 bits, which the GPU draws : samples are only shifted, the
    conversion to RGB stays for the GPU. The others (alpha, palettes, RGB...)
    become RGBA, with the matrix and the range of the frame.
*/
bool Video::convertFrame(const AVFrame *src, AVFrame *dst)
{
    if (!m_SwsCtx && !(m_SwsCtx = sws_alloc_context())) {
        return false;
    }

    const AVPixFmtDescriptor *desc
        = av_pix_fmt_desc_get(static_cast<AVPixelFormat>(src->format));
    int format = AV_PIX_FMT_RGBA;

    if (desc && desc->nb_components == 3 && desc->comp[0].depth > 8
        && (desc->flags & AV_PIX_FMT_FLAG_PLANAR)
        && !(desc->flags & (AV_PIX_FMT_FLAG_RGB | AV_PIX_FMT_FLAG_ALPHA | AV_PIX_FMT_FLAG_PAL
                            | AV_PIX_FMT_FLAG_FLOAT))) {
        if (desc->log2_chroma_w == 1 && desc->log2_chroma_h == 1) {
            format = AV_PIX_FMT_YUV420P16LE;
        } else if (desc->log2_chroma_w == 1 && desc->log2_chroma_h == 0) {
            format = AV_PIX_FMT_YUV422P16LE;
        } else if (desc->log2_chroma_w == 0 && desc->log2_chroma_h == 0) {
            format = AV_PIX_FMT_YUV444P16LE;
        }
    }

    dst->format = format;
    dst->width  = src->width;
    dst->height = src->height;

    /*
        The same light and the same colors : swscale would convert them
        to what |dst| says (a HDR frame to one that isn't, its way), and
        what draws the frame does it, see Graphics::VideoFrameColorFilter().
    */
    dst->color_trc       = src->color_trc;
    dst->color_primaries = src->color_primaries;

    if (format != AV_PIX_FMT_RGBA) {
        /* The same values, with more bits */
        dst->colorspace  = src->colorspace;
        dst->color_range = src->color_range;
    }

    /* Allocates the buffer of |dst|, and follows the changes of format */
    if (sws_scale_frame(m_SwsCtx, dst, src) < 0) {
        return false;
    }

    for (AVFrameSideDataType type : { AV_FRAME_DATA_CONTENT_LIGHT_LEVEL,
                                      AV_FRAME_DATA_MASTERING_DISPLAY_METADATA }) {
        const AVFrameSideData *side = av_frame_get_side_data(src, type);

        if (side && side->buf && !av_frame_get_side_data(dst, type)) {
            av_frame_new_side_data_from_buf(dst, type, av_buffer_ref(side->buf));
        }
    }

    return true;
}

#if defined(__APPLE__)
#define NIDIUM_HW_DEVICE_TYPE AV_HWDEVICE_TYPE_VIDEOTOOLBOX
#define NIDIUM_HW_PIX_FMT AV_PIX_FMT_VIDEOTOOLBOX
#elif defined(_WIN32)
#define NIDIUM_HW_DEVICE_TYPE AV_HWDEVICE_TYPE_D3D11VA
#define NIDIUM_HW_PIX_FMT AV_PIX_FMT_D3D11
#endif

#ifdef NIDIUM_HW_DEVICE_TYPE
static enum AVPixelFormat
Video_GetHardwareFormat(AVCodecContext *ctx, const enum AVPixelFormat *formats)
{
    for (const enum AVPixelFormat *format = formats;
         *format != AV_PIX_FMT_NONE; format++) {
        if (*format == NIDIUM_HW_PIX_FMT) {
            return *format;
        }
    }

    /* The hardware can't decode this stream */
    return avcodec_default_get_format(ctx, formats);
}
#endif

#ifdef _WIN32
/*
    One D3D11 device for all the videos : their frames are drawn by the same
    OpenGL context (see VideoFrameImage_win.cpp). Created by the first video
    that needs it, with what they wait in before its decoder, and kept until
    the end of the process, or until the GPU is lost.
*/
static AVBufferRef *Video_D3D11Device(std::shared_ptr<DecodeQueue> *queue)
{
    static std::mutex lock;
    static AVBufferRef *device = nullptr;
    static std::shared_ptr<DecodeQueue> decodeQueue;
    static int serial = -1;

    std::lock_guard<std::mutex> guard(lock);

    if (serial != g_DeviceSerial) {
        serial = g_DeviceSerial;
        /* The videos keep the one before until they replace their decoder */
        decodeQueue.reset();
        av_buffer_unref(&device);

        if (av_hwdevice_ctx_create(&device, AV_HWDEVICE_TYPE_D3D11VA, nullptr,
                                   nullptr, 0) < 0) {
            device = nullptr;
        } else {
            decodeQueue = DecodeQueue::Create(device);
        }
    }

    *queue = decodeQueue;

    return device ? av_buffer_ref(device) : nullptr;
}
#endif

/*
    Let the GPU decode what it can (H.264, HEVC...) : VideoToolbox on macOS,
    D3D11VA on Windows. libavcodec goes back to the CPU by itself when it
    can't. NIDIUM_NO_HW_DECODING=1 disables it.
*/
void Video::setupHardwareDecoding(AVCodecContext *context, const AVCodec *codec)
{
#ifdef NIDIUM_HW_DEVICE_TYPE
    if (getenv("NIDIUM_NO_HW_DECODING")) {
        return;
    }

    for (int i = 0;; i++) {
        const AVCodecHWConfig *config = avcodec_get_hw_config(codec, i);

        if (!config) {
            return;
        }

        if ((config->methods & AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX)
            && config->device_type == NIDIUM_HW_DEVICE_TYPE) {
            break;
        }
    }

    AVBufferRef *device = nullptr;

#ifdef _WIN32
    if (!(device = Video_D3D11Device(&m_DecodeQueue))) {
        return;
    }

    /*
        The decoder has a fixed number of textures (an array) : the frames
        waiting to be displayed keep theirs, so it needs as many more. One
        thread : each thread of the decoder would need its own frames too.
    */
    context->extra_hw_frames = m_BufferFrames + 2;
    context->thread_count    = 1;
#else
    if (av_hwdevice_ctx_create(&device, NIDIUM_HW_DEVICE_TYPE, nullptr,
                               nullptr, 0) < 0) {
        return;
    }
#endif

    /* Released with the context */
    context->hw_device_ctx = device;
    context->get_format    = Video_GetHardwareFormat;
#endif
}

// {{{ A device that is lost
/*
    Whether what decodes its pictures is gone (decode thread). Only where
    somebody makes another one : see UIInterface::recoverDevice().
*/
bool Video::isDeviceLost() const
{
#ifdef NIDIUM_D3D12
    if (m_CodecCtx && m_CodecCtx->hw_device_ctx) {
        auto device = reinterpret_cast<AVHWDeviceContext *>(m_CodecCtx->hw_device_ctx->data);

        return FAILED(static_cast<AVD3D11VADeviceContext *>(device->hwctx)->device->GetDeviceRemovedReason());
    }
#endif

    return false;
}

/*
    Decode thread, with its lock : the decoder and the pictures are the ones of
    a device that isn't there anymore. The seek of deviceRestored() follows,
    whatever is decoded before it is dropped.
*/
void Video::replaceDecoder()
{
    m_DeviceSerial = g_DeviceSerial;

    if (!m_CodecCtx->hw_device_ctx) {
        return;
    }

    this->flushBuffers();

    {
        PthreadAutoLock lock(&m_FramesLock);

        for (int i = 0; i < NIDIUM_VIDEO_FRAME_POOL; i++) {
            if (!m_FrameUsed[i]) {
                av_frame_unref(m_Frames[i]);
            }
        }
    }

    av_frame_unref(m_DecodedFrame);
    av_frame_unref(m_TransferFrame);
    av_frame_unref(m_SkippedFrame);

    AVCodecContext *context = this->openDecoder();

    if (!context) {
        /* The one there is : it gives nothing anymore */
        return;
    }

    AVCodecContext *before = m_CodecCtx;

    m_CodecCtx = context;
    m_Decoder  = context;
    avcodec_free_context(&m_SeekCodecCtx);

    m_VideoQueue.clear();
    m_Switching  = false;
    m_Draining   = false;
    m_DecodedPts = -1;

    if ((before = m_OldCodecCtx.exchange(before))) {
        avcodec_free_context(&before);
    }
}

void Video::DropDevice()
{
    for (Video *video : g_Videos) {
        if (video->m_FrameCbk) {
            video->m_FrameCbk(nullptr, video->m_FrameCbkArg);
        }
    }

#ifdef NIDIUM_D3D12
    Graphics::D3D11DropFrames();
#endif
}

void Video::DeviceRestored()
{
    g_DeviceSerial++;

    for (Video *video : g_Videos) {
        video->deviceRestored();
    }
}

/* What seek() does, to the picture that is on screen, or that was asked */
void Video::deviceRestored()
{
    if (!m_Opened) {
        /* It looks at the serial once it is */
        NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);
        return;
    }

    const bool shows = m_SeekShows || m_HasPicture || m_Playing;

    if (!m_SeekShows && !(this->isSeeking() && !m_Restored)) {
        m_DoSeekTime = m_LastPts.load();
        m_SeekFlags  = 0;
        m_Restored   = true;
    }

    m_Settling = !m_Playing;
    m_SeekSerial++;

    if (m_AudioSource != NULL) {
        m_AudioSource->pause();
    }

    this->clearTimer();
    this->flushBuffers();

    NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);

    if (shows) {
        m_ShowNext = true;
        this->scheduleDisplay(1);
    }
}
// }}}

/* The time of a picture the decoder just gave. One that has none comes after the one before */
double Video::getPts(const AVFrame *frame)
{
    int64_t pts = frame->best_effort_timestamp;

    if (pts == AV_NOPTS_VALUE) {
        return m_DecodedPts >= 0 ? m_DecodedPts + this->frameDuration(nullptr) : 0;
    }

    return pts * av_q2d(m_Container->streams[m_VideoStream]->time_base);
}

/* displayFrame() in |delay| ms, instead of when it was to be called */
void Video::scheduleDisplay(int delay)
{
    if (!m_Opened) {
        return;
    }

    this->clearTimer();

    m_TimerId = NL_timer_getid(NL_timer_create(m_Net, delay < 1 ? 1 : delay,
                                                 Video::display, this));
    m_HasTimer = true;
}

void Video::clearTimer()
{
    if (m_HasTimer) {
        NL_timer_clearbyid(m_Net, m_TimerId, 1);
        m_HasTimer = false;
    }
}

bool Video::PacketQueue::push(AVPacket *packet)
{
    AVPacket *own = av_packet_alloc();

    if (!own) {
        return false;
    }

    av_packet_move_ref(own, packet);

    /* The queue outlives the buffer of a demuxer that lends its own */
    if (av_packet_make_refcounted(own) < 0) {
        av_packet_free(&own);
        return false;
    }

    m_Bytes += own->size;
    m_Packets.push_back(own);

    return true;
}

AVPacket *Video::PacketQueue::pop()
{
    if (m_Packets.empty()) {
        return nullptr;
    }

    AVPacket *packet = m_Packets.front();

    m_Packets.pop_front();
    m_Bytes -= packet->size;

    return packet;
}

void Video::PacketQueue::clear()
{
    for (AVPacket *packet : m_Packets) {
        av_packet_free(&packet);
    }

    m_Packets.clear();
    m_Bytes = 0;
}

void Video::flushBuffers()
{
    if (m_rBuff == NULL) return;

    /*
        Read rather than reset : the frames go back to the pool, and
        Video::display() can be reading it from the main thread.
    */
    PthreadAutoLock lock(&m_FramesLock);
    Frame frame;

    while (static_cast<long>(m_rBuff->readAvailable()) > 0) {
        m_rBuff->read((void *)&frame, 1);
        m_FrameUsed[frame.index] = false;
    }
}

void Video::lockDecodeThread()
{
    pthread_mutex_lock(&m_DecodeThreadLock);
}

void Video::unlockDecodeThread()
{
    pthread_mutex_unlock(&m_DecodeThreadLock);
}

void Video::closeFFMpeg()
{
    m_Decoder = nullptr;
    avcodec_free_context(&m_SeekCodecCtx);

    if (AVCodecContext *old = m_OldCodecCtx.exchange(nullptr)) {
        avcodec_free_context(&old);
    }

    if (m_Counted) {
        m_Counted = false;
        g_OpenedVideos--;
    }

    if (m_Opened) {
        PthreadAutoLock lock(&AVSource::m_FfmpegLock);
        avcodec_free_context(&m_CodecCtx);
        avformat_close_input(&m_Container);
    } else {
        avcodec_free_context(&m_CodecCtx);

        if (m_Container) {
            avformat_free_context(m_Container);
        }
    }

    /* Only set when the video is read from memory */
    this->freeIOContext();
}

void Video::closeInternal(bool reset)
{
    this->clearTimer();

    if (m_ThreadCreated) {
        /* The thread has its lock while it reads */
        m_Interrupted = true;
        this->lockDecodeThread();

        m_Shutdown = true;
        this->closeFFMpeg();

        this->unlockDecodeThread();

        NIDIUM_PTHREAD_SIGNAL(&m_BufferCond);
        pthread_join(m_ThreadDecode, NULL);
        m_ThreadCreated = false;

        m_Shutdown    = false;
        m_Interrupted = false;
    } else {
        this->closeFFMpeg();
    }

    if (m_Reader) {
        delete m_Reader;
        m_Reader = NULL;
    }

    this->flushBuffers();

    for (int i = 0; i < NIDIUM_VIDEO_FRAME_POOL; i++) {
        av_frame_free(&m_Frames[i]);
        m_FrameUsed[i] = false;
    }

    m_FramesIdx = 0;

    m_AudioQueue.clear();
    m_VideoQueue.clear();

    if (!reset) {
        av_packet_free(&m_ReadPacket);
    }

    delete m_rBuff;

    av_frame_free(&m_TransferFrame);
    av_frame_free(&m_SkippedFrame);
    av_frame_free(&m_DecodedFrame);

    sws_free_context(&m_SwsCtx);

    free(m_Filename);

    m_rBuff          = NULL;
    m_CodecCtx       = NULL;
    m_TransferFrame  = NULL;
    m_SkippedFrame   = NULL;
    m_DecodedFrame   = NULL;
    m_DecodedPts     = -1;
    m_SwsCtx         = NULL;
    m_Container      = NULL;
    m_Reader         = NULL;
    m_AvioBuffer     = NULL;
    m_Filename       = NULL;

    if (m_AudioSource != NULL) {
        delete m_AudioSource;
        m_AudioSource = NULL;
    }

    m_Opened        = false;
    m_Playing       = false;
    m_SourceDoOpen  = false;
    m_PlayWhenReady = false;
    m_Draining      = false;
    /*
        A seek that was asked and that the thread didn't take before it
        ended : left there, the next file opened refused every seek.
    */
    m_SeekDone      = m_SeekSerial.load();
    m_SeekQueued    = false;
    m_SeekShows     = false;
    m_Settling      = false;
    m_Restored      = false;
    m_HasPicture    = false;
    m_EndTold       = false;
}

Video::~Video()
{
    g_Videos.erase(this);
    this->closeInternal(false);
}

/*
    The video went elsewhere in its file : what was being decoded is dropped
    (decode thread of the video, with its m_AudioLock).
*/
void VideoAudioSource::restart(double time)
{
    /* Where it is, until something is decoded */
    m_Clock = time;

    avcodec_flush_buffers(m_CodecCtx);
    this->resetConverter();
    this->flushRing();
    this->resetFrames();

    if (!m_PacketConsumed) {
        /* A packet of before, that the decoder didn't take yet */
        av_packet_unref(m_TmpPacket);
        m_PacketConsumed = true;
    }

    m_FrameConsumed = true;
    m_Eof           = false;
    m_Error         = 0;
    m_Draining      = false;
    m_DoNotProcess  = false;
}

void VideoAudioSource::wakeup()
{
    NIDIUM_PTHREAD_SIGNAL(&m_Video->m_BufferCond);
}

bool VideoAudioSource::buffer()
{
    AVPacket *packet = m_Video->m_AudioQueue.pop();

    if (!packet) {
        /*
            The file has nothing more : the decoder gives what it holds,
            and decode() then tells that the sound is over.
        */
        if (m_Video->m_Error == AVERROR_EOF && !m_Draining
            && avcodec_send_packet(m_CodecCtx, nullptr) == 0) {
            m_Draining = true;

            return true;
        }

        return false;
    }

    /* The source has its own packet : what the one of the queue holds goes there */
    av_packet_unref(m_TmpPacket);
    av_packet_move_ref(m_TmpPacket, packet);
    av_packet_free(&packet);

    m_PacketConsumed = false;

    return true;
}

} // namespace AV
} // namespace Nidium
