/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Core/SharedMessages.h"

#include <pthread.h>

#include "Utils.h"

namespace Nidium {
namespace Core {

SharedMessages::SharedMessages()
    :

      m_Cleaner(NULL)
{
    m_MessagesList.count      = 0;
    m_MessagesList.asyncCount = 0;
    m_MessagesList.head       = NULL;
    m_MessagesList.queue      = NULL;

    pthread_mutex_init(&m_MessagesList.lock, NULL);
}

SharedMessages::~SharedMessages()
{
    this->delMessagesForDest(NULL);
}

void SharedMessages::postMessage(Message *message)
{
    this->addMessage(message);
}

void SharedMessages::postMessage(Message *message, Chain *chain)
{
    this->addMessage(message, chain);
}

void SharedMessages::postMessage(void *dataptr, int event)
{
    this->addMessage(new Message(dataptr, event));
}

void SharedMessages::postMessage(uint64_t dataint, int event)
{
    this->addMessage(new Message(dataint, event));
}

void SharedMessages::addMessage(Message *msg, Chain *chain)
{
    PthreadAutoLock lock(&m_MessagesList.lock);

    msg->prev = NULL;
    msg->next = m_MessagesList.head;

    if (m_MessagesList.head) {
        m_MessagesList.head->prev = msg;
    }

    if (chain) {
        msg->m_Chain     = chain;
        msg->m_ChainPrev = chain->last;
        msg->m_ChainNext = NULL;

        if (chain->last) {
            chain->last->m_ChainNext = msg;
        } else {
            chain->first = msg;
        }

        chain->last = msg;
    } else {
        msg->m_Chain = NULL;
    }

    if (m_MessagesList.queue == NULL) {
        m_MessagesList.queue = msg;
    }

    if (msg->forceAsync()) {
        m_MessagesList.asyncCount++;
    }

    m_MessagesList.head = msg;
    m_MessagesList.count++;
}

SharedMessages::Message *SharedMessages::readMessage(bool stopOnAsync)
{
    PthreadAutoLock lock(&m_MessagesList.lock);

    Message *message = m_MessagesList.queue;

    if (message == NULL) {
        return NULL;
    }

    if (stopOnAsync && message->forceAsync()) {
        return NULL;
    }

    this->unlink(message);

    return message;
}

void SharedMessages::unlink(Message *message)
{
    /* The one posted after it, and the one before */
    Message *newer = message->prev;
    Message *older = message->next;

    if (newer) {
        newer->next = older;
    } else {
        m_MessagesList.head = older;
    }

    if (older) {
        older->prev = newer;
    } else {
        m_MessagesList.queue = newer;
    }

    message->prev = NULL;
    message->next = NULL;

    if (Chain *chain = message->m_Chain) {
        if (message->m_ChainPrev) {
            message->m_ChainPrev->m_ChainNext = message->m_ChainNext;
        } else {
            chain->first = message->m_ChainNext;
        }

        if (message->m_ChainNext) {
            message->m_ChainNext->m_ChainPrev = message->m_ChainPrev;
        } else {
            chain->last = message->m_ChainPrev;
        }

        message->m_Chain     = NULL;
        message->m_ChainPrev = NULL;
        message->m_ChainNext = NULL;
    }

    if (message->forceAsync()) {
        m_MessagesList.asyncCount--;
    }

    m_MessagesList.count--;
}

/* A message that won't be read */
void SharedMessages::drop(Message *message)
{
    this->unlink(message);

    if (m_Cleaner) {
        m_Cleaner(*message);
    }

    delete message;
}

void SharedMessages::delMessagesOfChain(Chain *chain, int event)
{
    PthreadAutoLock lock(&m_MessagesList.lock);

    Message *message = chain->first;

    while (message != NULL) {
        Message *next = message->m_ChainNext;

        if (event == -1 || event == message->event()) {
            this->drop(message);
        }

        message = next;
    }
}

void SharedMessages::delMessagesForDest(void *dest, int event)
{
    PthreadAutoLock lock(&m_MessagesList.lock);

    Message *message = m_MessagesList.queue;

    while (message != NULL) {
        Message *newer = message->prev;

        if ((dest == NULL || message->dest() == dest)
            && (event == -1 || event == message->event())) {

            this->drop(message);
        }

        message = newer;
    }
}

} // namespace Core
} // namespace Nidium
