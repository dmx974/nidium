/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/DecodeQueue_win.h"

#include <windows.h>
#include <d3d11_4.h>

extern "C" {
#include <libavutil/buffer.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
}

namespace Nidium {
namespace AV {

/* What the decoder has in advance : enough to never wait for who gives it the next one */
static const uint64_t kAhead = 6;
/* The videos that seek on the GPU at the same time */
static const int kSeeks = 3;
/* A GPU that doesn't answer keeps nobody longer */
static const DWORD kPatienceMs = 100;

std::unique_ptr<DecodeQueue> DecodeQueue::Create(AVBufferRef *device)
{
    std::unique_ptr<DecodeQueue> queue(new DecodeQueue());
    AVHWDeviceContext *context = reinterpret_cast<AVHWDeviceContext *>(device->data);

    queue->m_Device = av_buffer_ref(device);
    queue->m_D3D11  = static_cast<AVD3D11VADeviceContext *>(context->hwctx);
    queue->m_Event  = CreateEventW(nullptr, FALSE, FALSE, nullptr);

    ID3D11Device5 *d3d = nullptr;

    bool ok = queue->m_Event
              && SUCCEEDED(queue->m_D3D11->device->QueryInterface(__uuidof(ID3D11Device5),
                                                                  (void **)&d3d))
              && SUCCEEDED(queue->m_D3D11->device_context->QueryInterface(
                  __uuidof(ID3D11DeviceContext4), (void **)&queue->m_Context))
              && SUCCEEDED(d3d->CreateFence(0, D3D11_FENCE_FLAG_NONE, __uuidof(ID3D11Fence),
                                            (void **)&queue->m_Fence));

    if (d3d) {
        d3d->Release();
    }

    return ok ? std::move(queue) : nullptr;
}

DecodeQueue::~DecodeQueue()
{
    if (m_Fence) {
        m_Fence->Release();
    }
    if (m_Context) {
        m_Context->Release();
    }
    if (m_Event) {
        CloseHandle(m_Event);
    }

    av_buffer_unref(&m_Device);
}

DecodeQueue::Turn::Turn(DecodeQueue *queue, int ready) : m_Queue(queue)
{
    if (m_Queue) {
        m_Queue->enter(ready);
    }
}

DecodeQueue::Turn::~Turn()
{
    if (m_Queue) {
        m_Queue->leave();
    }
}

bool DecodeQueue::enterSeek()
{
    std::lock_guard<std::mutex> lock(m_Lock);

    if (m_Seeks >= kSeeks) {
        return false;
    }

    m_Seeks++;

    return true;
}

void DecodeQueue::leaveSeek()
{
    std::lock_guard<std::mutex> lock(m_Lock);

    m_Seeks--;
}

void DecodeQueue::enter(int ready)
{
    std::unique_lock<std::mutex> lock(m_Lock);
    auto mine = m_Waiting.insert(ready);

    for (;;) {
        m_Changed.wait(lock, [&] { return !m_Looking && mine == m_Waiting.begin(); });

        uint64_t done = m_Fence->GetCompletedValue();

        /* UINT64_MAX when the device is lost : nothing is waited for then */
        if (done >= m_Given || m_Given - done + m_Giving < kAhead) {
            if (m_Giving < (int)kAhead) {
                break;
            }
        }

        m_Looking = true;

        if (done < m_Given) {
            /* Until one of them is decoded */
            m_Fence->SetEventOnCompletion(done + 1, m_Event);
            lock.unlock();
            WaitForSingleObject(m_Event, kPatienceMs);
            lock.lock();
        } else {
            /* The others are giving theirs */
            int giving = m_Giving;
            m_Changed.wait(lock, [&] { return m_Giving < giving; });
        }

        m_Looking = false;
        /* Somebody more urgent can have come */
        m_Changed.notify_all();
    }

    m_Waiting.erase(mine);
    m_Giving++;
    m_Changed.notify_all();
}

void DecodeQueue::leave()
{
    /* Always the lock of the device before the one of the queue */
    m_D3D11->lock(m_D3D11->lock_ctx);

    {
        std::lock_guard<std::mutex> lock(m_Lock);

        m_Giving--;
        m_Context->Signal(m_Fence, ++m_Given);
        m_Changed.notify_all();
    }

    m_Context->Flush();
    m_D3D11->unlock(m_D3D11->lock_ctx);
}

} // namespace AV
} // namespace Nidium
