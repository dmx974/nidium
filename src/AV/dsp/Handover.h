/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_handover_h__
#define av_dsp_handover_h__

#include <atomic>
#include <memory>

namespace Nidium {
namespace AV {
namespace DSP {

/*
    What the main thread makes for the thread of the audio, which takes it
    between two blocks (take()) and never allocates nor frees : what it had
    before is freed by the main thread, the next time it gives something.
*/
template <typename T>
class Handover
{
public:
    Handover() = default;
    ~Handover()
    {
        delete m_Next.exchange(nullptr);
        delete m_Current;
        this->freeUsed();
    }
    Handover(const Handover &) = delete;
    Handover &operator=(const Handover &) = delete;

    /* Main thread : null for nothing anymore. One that wasn't taken yet never will be */
    void give(std::shared_ptr<T> object)
    {
        delete m_Next.exchange(new Item{ std::move(object), nullptr }, std::memory_order_acq_rel);
        this->freeUsed();
    }

    /* Audio thread : true when get() isn't the same anymore */
    bool take()
    {
        Item *next = m_Next.exchange(nullptr, std::memory_order_acq_rel);

        if (!next) {
            return false;
        }
        if (m_Current) {
            m_Current->next = m_Used.load(std::memory_order_relaxed);
            while (!m_Used.compare_exchange_weak(m_Current->next, m_Current, std::memory_order_release,
                                                 std::memory_order_relaxed)) {
            }
        }
        m_Current = next;

        return true;
    }
    T *get() const
    {
        return m_Current ? m_Current->object.get() : nullptr;
    }
    /* Something was given that isn't taken yet */
    bool waiting() const
    {
        return m_Next.load(std::memory_order_acquire) != nullptr;
    }

private:
    struct Item
    {
        std::shared_ptr<T> object;
        Item *next;
    };

    void freeUsed()
    {
        Item *item = m_Used.exchange(nullptr, std::memory_order_acquire);

        while (item) {
            Item *next = item->next;
            delete item;
            item = next;
        }
    }

    std::atomic<Item *> m_Next{ nullptr };
    std::atomic<Item *> m_Used{ nullptr };
    /* Audio thread */
    Item *m_Current = nullptr;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
