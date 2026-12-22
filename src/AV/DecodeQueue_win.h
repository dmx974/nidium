/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_decodequeue_win_h__
#define av_decodequeue_win_h__

#include <stdint.h>

#include <condition_variable>
#include <memory>
#include <mutex>
#include <set>

struct AVBufferRef;
struct AVD3D11VADeviceContext;
struct ID3D11DeviceContext4;
struct ID3D11Fence;

namespace Nidium {
namespace AV {

/*
    What the videos wait in before they give a picture to the decoder of the
    GPU, which there is one of (or two) for all of them.

    A few pictures are given in advance, no more. The driver has a queue too,
    but once it's full it keeps who gives the next one waiting with the lock of
    the device, which the main thread takes to show a picture : with 30 videos
    that start together, the window was drawn 9 times in a second.

    And the video that needs a picture the most goes first : one that has none
    to show, or that seeks, before the ones that decode in advance.
*/
class DecodeQueue
{
public:
    /* |device| is an AVHWDeviceContext of D3D11VA. Null when it has no fence (Windows 10, 1703) */
    static std::unique_ptr<DecodeQueue> Create(AVBufferRef *device);
    ~DecodeQueue();

    /* The turn of a video to decode one packet. |ready| is how many pictures it has in advance */
    class Turn
    {
    public:
        Turn(DecodeQueue *queue, int ready);
        ~Turn();

    private:
        DecodeQueue *m_Queue;
    };

    /*
        A video that seeks decodes up to a whole group of pictures, for one
        to show : a few of them at a time have the GPU, the others are told to
        do it otherwise (false). leaveSeek() for the ones that had it.
    */
    bool enterSeek();
    void leaveSeek();

private:
    DecodeQueue() = default;

    void enter(int ready);
    void leave();

    AVBufferRef *m_Device           = nullptr;
    AVD3D11VADeviceContext *m_D3D11 = nullptr;
    ID3D11DeviceContext4 *m_Context = nullptr;
    ID3D11Fence *m_Fence            = nullptr;
    /* A HANDLE : the fence reached what's waited for */
    void *m_Event = nullptr;

    std::mutex m_Lock;
    std::condition_variable m_Changed;
    /* The ones that wait, the most urgent first */
    std::multiset<int> m_Waiting;
    /* One of them looks at the GPU, the others at m_Changed */
    bool m_Looking = false;
    /* The ones that are giving a picture, and what was given since the start */
    int m_Giving     = 0;
    uint64_t m_Given = 0;
    int m_Seeks      = 0;
};

} // namespace AV
} // namespace Nidium

#endif
