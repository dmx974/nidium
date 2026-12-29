/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_loopturn_h__
#define interface_loopturn_h__

#include <nl_netlib.h>

namespace Nidium {
namespace Interface {

/*
    What the system calls from its own run loop (UIKit : the display link, the size
    of the view, a warning of memory ; AppKit while an application at rest waits : a
    panel that ended) is outside of the turns of the loop of nidium, where the
    handles of the JS engine are made and freed (NidiumJS : the begin and end hooks
    of the loop). Each one is a turn of its own : without it, what it made of JS
    was kept until the end of the application.
*/
class LoopTurn
{
public:
    explicit LoopTurn(nl_global *net) : m_Net(net)
    {
        if (m_Net && m_Net->turn.begin) {
            m_Net->turn.begin(m_Net, m_Net->turn.arg);
        }
    }
    ~LoopTurn()
    {
        if (m_Net && m_Net->turn.end) {
            m_Net->turn.end(m_Net, m_Net->turn.arg);
        }
    }

private:
    nl_global *m_Net;
};

} // namespace Interface
} // namespace Nidium

#endif
