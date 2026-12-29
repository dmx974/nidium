/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_video_h__
#define av_video_h__

#include <pthread.h>
#include <stdint.h>

#include <atomic>
#include <deque>
#include <memory>

#include <nl_netlib.h>

#include "Audio.h"
#include "AudioNode.h"

extern "C" {
#include <libavcodec/avcodec.h>
}

struct AVFormatContext;
struct AVCodecContext;
struct AVFrame;
struct AVCodec;
struct SwsContext;

namespace Nidium {
namespace AV {

class DecodeQueue;

/* The pictures decoded in advance, and the ones of a video among many */
#define NIDIUM_VIDEO_BUFFER_SAMPLES 16
#define NIDIUM_VIDEO_BUFFER_SAMPLES_MANY 8
#define NIDIUM_VIDEO_MANY 8
/*
    The ones of a video that doesn't play, once nothing was asked for that long
    after a seek (ms) : for who scrubs they are never the ones that come next.
*/
#define NIDIUM_VIDEO_BUFFER_SAMPLES_PAUSED 3
#define NIDIUM_VIDEO_SETTLE 40
#define NIDIUM_VIDEO_PACKET_BUFFER 64
/*
    The packets read in advance are 64 of each stream. A file can have long
    parts with one stream only (a sound that ends before the pictures), and
    reading until the other has its 64 would read all of it in memory : no
    more is read once a stream has this much waiting.
*/
#define NIDIUM_VIDEO_PACKET_BUFFER_MAX 512
#define NIDIUM_VIDEO_PACKET_BUFFER_BYTES (64 * 1024 * 1024)

#define NIDIUM_VIDEO_SEEK_KEYFRAME 0x1
#define NIDIUM_VIDEO_SEEK_PREVIOUS 0x2
/* Its picture isn't displayed (stop()) */
#define NIDIUM_VIDEO_SEEK_HIDDEN 0x4

/*
    The pool of the frames decoded in advance. It's bigger than their buffer :
    the main thread still draws a frame after taking it out, so there is
    always a free one for the decoder.
*/
#define NIDIUM_VIDEO_FRAME_POOL (NIDIUM_VIDEO_BUFFER_SAMPLES + 2)

/*
    |frame| is only valid during the call. It holds the buffers of the
    decoder, nothing was copied : either one of the formats of
    Video::IsDrawableFormat() (planar or biplanar YUV, 8 bits, or RGBA for
    everything that had to be converted), or AV_PIX_FMT_VIDEOTOOLBOX for a
    frame decoded by the hardware (a CVPixelBuffer backed by an IOSurface).
    Graphics::VideoFrameImage() draws them.

    Null : the picture given last is lost with its device, see
    Video::DropDevice().
*/
typedef void (*VideoCallback)(AVFrame *frame, void *custom);

// {{{ Video
class VideoAudioSource;
class RingBuffer;
class Video : public AVSource
{
    friend class VideoAudioSource;

public:
    Video(nl_global *n);

    /*
        The packets of a stream that wait for its decoder. A packet that is
        taken out belongs to who took it (av_packet_free()).
    */
    class PacketQueue
    {
    public:
        ~PacketQueue()
        {
            this->clear();
        }
        /* Takes what |packet| holds, which is left empty */
        bool push(AVPacket *packet);
        AVPacket *pop();
        AVPacket *front() const
        {
            return m_Packets.empty() ? nullptr : m_Packets.front();
        }
        void clear();
        int count() const
        {
            return static_cast<int>(m_Packets.size());
        }
        /* The size of what waits, in bytes */
        size_t bytes() const
        {
            return m_Bytes;
        }

    private:
        std::deque<AVPacket *> m_Packets;
        size_t m_Bytes = 0;
    };

    struct Frame
    {
        /* Index in m_Frames */
        int index;
        double pts;
        /* Value of m_SeekSerial when the frame was decoded */
        int serial;
        Frame() : index(0), pts(0), serial(0){};
    };

    PacketQueue m_AudioQueue;
    PacketQueue m_VideoQueue;
    /* What av_read_frame() fills (decode thread) */
    AVPacket *m_ReadPacket = nullptr;

    nl_global *m_Net;
    VideoAudioSource *m_AudioSource;

    VideoCallback m_FrameCbk;
    void *m_FrameCbkArg;

    /* Shared by the main thread and the one that decodes */
    std::atomic<bool> m_Shutdown;
    /* What FFmpeg reads (a file, the network) stops at once : the video is being closed */
    std::atomic<bool> m_Interrupted{ false };
    /* The time of the picture that is displayed, or of the seek that looks for one */
    std::atomic<double> m_LastPts;
    std::atomic<bool> m_Playing;
    std::atomic<bool> m_PlayWhenReady{ false };

    int m_Width;
    int m_Height;

    SwsContext *m_SwsCtx;
    AVCodecContext *m_CodecCtx;
    /*
        The decoder of the CPU a video that is decoded by the GPU seeks with,
        when too many do at the same time, and what decodes now : one of the
        two (decode thread). See chooseDecoder().
    */
    AVCodecContext *m_SeekCodecCtx = nullptr;
    AVCodecContext *m_Decoder      = nullptr;
    /* The seek one gives its last pictures, the packet that follows is for the GPU */
    bool m_Switching = false;
    /* The pictures that are over at this time aren't displayed (a seek), -1 when they all are */
    double m_SkipBefore = -1;
    /* The size of m_rBuff, and whether the video is one of the ones that are opened */
    int m_BufferFrames = NIDIUM_VIDEO_BUFFER_SAMPLES;
    bool m_Counted     = false;
    int m_VideoStream;
    int m_AudioStream;

    RingBuffer *m_rBuff;
    unsigned char *m_AvioBuffer;
    /*
        A frame of the pool refers to the buffers of the decoder (or holds
        the converted picture). It's "used" from the time the decode thread
        picks it until the main thread has displayed or dropped it, and only
        then picked again : m_FramesLock protects these flags, and the
        reads of the buffer of frames (the main thread displays, any thread
        can flush).
    */
    AVFrame *m_Frames[NIDIUM_VIDEO_FRAME_POOL];
    bool m_FrameUsed[NIDIUM_VIDEO_FRAME_POOL] = {};
    pthread_mutex_t m_FramesLock;
    int m_FramesIdx;
    /*
        A seek can be requested (main thread) while the decode thread is
        filling the frames buffer : every seek gets a serial, and the frames
        decoded for an older one are dropped instead of being displayed.
    */
    std::atomic<int> m_SeekSerial{ 0 };
    /* The seeks that were asked and that have an event : not the ones of deviceRestored() (main thread) */
    int m_SeeksAsked = 0;
    /*
        The serial of the last seek that is done, written by the decode thread
        alone, as m_SeekSerial is by the main one : a flag that one sets and
        the other clears can lose the seek asked between the picture of the
        one before and its end.
    */
    std::atomic<int> m_SeekDone{ 0 };
    /*
        The pictures given to the callback, and the ones that weren't because
        their time had passed when they came : what tells if a video plays
        well without looking at it.
    */
    std::atomic<uint32_t> m_ShownFrames{ 0 };
    std::atomic<uint32_t> m_DroppedFrames{ 0 };
    int m_DecodeSerial = 0;
    AVFrame *m_DecodedFrame;
    /* Copy in memory of a frame decoded by the hardware */
    AVFrame *m_TransferFrame = nullptr;
    /* How the last frame was decoded and given to the GPU, see processFrame() */
    enum DecodePath
    {
        kDecodeNone,
        kDecodeCPU,
        kDecodeGPUCopied,
        kDecodeGPU
    };
    std::atomic<int> m_DecodePath{ kDecodeNone };
    /* During a seek : the last picture that was before the time asked */
    AVFrame *m_SkippedFrame = nullptr;
    /*
        How much the next picture is needed (decode thread) : the ones that
        wait to be displayed, less than none during a seek. See DecodeQueue.
    */
    int m_Urgency = 0;
#ifdef _WIN32
    /* The one of every video, when the GPU decodes */
    std::shared_ptr<DecodeQueue> m_DecodeQueue;
#endif
    /* The device its decoder was made for, see DeviceRestored() (decode thread) */
    int m_DeviceSerial = 0;
    /* The decoder before, that the main thread can be looking at : it frees it */
    std::atomic<AVCodecContext *> m_OldCodecCtx{ nullptr };
    /* Time of the last picture the decoder gave (decode thread), -1 after a seek in the file */
    double m_DecodedPts = -1;
    char *m_Filename = nullptr;

    pthread_t m_ThreadDecode;
    NIDIUM_PTHREAD_VAR_DECL(m_BufferCond);

    void play();
    void pause();
    void stop();
    void close();
    int open(const char *src);
    int open(void *buffer, int size);
    int openInit();
    int openInitInternal();
    double getClock();
    void seek(double time)
    {
        this->seek(time, 0);
    }
    void seek(double time, uint32_t flags);
    /* A seek is being done, or waits for the one that is */
    /* The decode thread has a seek to do, or does one */
    bool isSeeking() const
    {
        return m_SeekDone != m_SeekSerial;
    }

    bool hasSeeks() const
    {
        return m_SeekShows || (this->isSeeking() && !m_Restored);
    }

    // {{{ A device that is lost (Direct3D 12)
    /*
        The device the pictures are drawn with is lost, and so is the one that decodes them : main thread, no JS.
        DropDevice() forgets every picture that was given to the callbacks, which are called with null.
        DeviceRestored() has each video decode its picture again, with a decoder on another device, from where it
        is : nobody is told, a seek that was asked keeps its event.
    */
    static void DropDevice();
    static void DeviceRestored();
    // }}}

    void nextFrame();
    void prevFrame();
    void frameAt(double time, bool keyframe);

    void frameCallback(VideoCallback cbk, void *arg);
    /* The pixel formats (AVPixelFormat) given as they are to the callback */
    static bool IsDrawableFormat(int format);

    VideoAudioSource *getAudioNode(Audio *audio);
    static void *decode(void *args);
    static int display(void *custom);
    void displayFrame();
    void setSize(int width, int height);
    void releaseAudioNode(bool del = true);


    ~Video();

private:
    AVReader *m_Reader;
    Audio *m_Audio;
    bool m_ThreadCreated;
    pthread_mutex_t m_AudioLock;
    pthread_mutex_t m_DecodeThreadLock;

    int allocFrames();

    void closeInternal(bool reset);
    void seekInternal(int serial, double time, int flags);

    enum { READ_NOTHING = 0, READ_VIDEO, READ_AUDIO };
    int readPacket(double audioFrom);
    void dropAudioBefore(double time);
    int decodeNextFrame();
    bool chooseDecoder(bool *forward);
    void leaveSeek(bool hasGPU);
    bool openSeekDecoder();
    bool switchDecoder();
    double frameDuration(const AVFrame *frame);

    void buffer();
    void bufferInternal();

    bool processAudio();
    bool processVideo();
    bool processFrame(AVFrame *frame, double pts);
    int acquireFrame();
    void releaseFrame(int index);
    int decodePacket(AVPacket *packet, AVFrame *frame);
    bool convertFrame(const AVFrame *frame, AVFrame *dst);
    AVCodecContext *openDecoder();
    void setupHardwareDecoding(AVCodecContext *context, const AVCodec *codec);
    bool isDeviceLost() const;
    void replaceDecoder();
    void deviceRestored();

    double getPts(const AVFrame *frame);

    /*
        Main thread. The one timer that calls displayFrame(), the clock
        pictures are displayed on (see clockNow()), and whether the next
        picture is displayed whatever its time : the first one after
        play(), the one of a seek, of nextFrame().
    */
    uint64_t m_TimerId = 0;
    bool m_HasTimer    = false;
    double m_ClockBase = 0;
    double m_ClockTime = 0;
    bool m_ShowNext    = false;
    /* What was asked while a seek was being done : the last one, done after it */
    bool m_SeekQueued = false;
    /* Since a seek, until NIDIUM_VIDEO_SETTLE passed or the video plays : nothing is decoded in advance */
    std::atomic<bool> m_Settling{ false };
    /* The picture of the seek that was asked wasn't displayed yet */
    bool m_SeekShows = false;
    /* The seek is the one of deviceRestored() */
    bool m_Restored = false;
    /* A picture was displayed, and it's still there */
    bool m_HasPicture = false;
    /* The end was told */
    bool m_EndTold = false;
    double m_QueuedTime    = 0;
    uint32_t m_QueuedFlags = 0;

    void scheduleDisplay(int delay);
    void clearTimer();
    double clockNow();
    bool peekFrame(Frame *frame, int offset);
    void takeFrame();
    void seekEnded();
    void flushBuffers();
    void lockDecodeThread();
    void unlockDecodeThread();
    void closeFFMpeg();
};
// }}}

// {{{ VideoAudioSource
class VideoAudioSource : public AudioSource
{
public:
    VideoAudioSource(int out, Video *video, bool external)
        : AudioSource(out, video->m_Audio, external), m_Video(video){};

    /* Takes the next packet of sound the video read */
    bool buffer() override;
    void restart(double time);
    /*
        Never keeps the graph waiting : the sound of a video that has none
        for now (a file with pictures only for a while, a slow disk) is
        silent, the others go on. Its picture follows what is heard anyway.
    */
    bool isReady() override
    {
        return true;
    }

private:
    Video *m_Video;

    /* The graph took a block : the thread of the video decodes the next */
    void wakeup() override;
};
// }}}

} // namespace AV
} // namespace Nidium

#endif
