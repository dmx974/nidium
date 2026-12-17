# Waking the loop up on Windows

How long another thread takes to wake up the event loop of nidium (`NL_loop_wakeup()`,
`src/Loop`): from the call that asks for it to the end of the wait of the loop. Messages
between threads (`Core::Messages`), the display link and the audio and video threads all
wake the loop up this way.

The benchmark is isolated from nidium: one C++ file, the copy of wepoll of the repository
(`third-party/wepoll`) and Winsock. It compares:

- **wepoll UDP**: what the loop did until December 2026. A byte sent on a pair of UDP
  sockets of the loopback, the receiving one polled by wepoll, then read after the wait
  (outside of the time measured).
- **wepoll epoll_wake**: what the loop does now. A packet posted to the completion port
  wepoll waits on (`epoll_wake()`, added to the copy of wepoll), reported by
  `epoll_wait()` like an event of a socket.
- **IOCP**: `PostQueuedCompletionStatus()` and `GetQueuedCompletionStatusEx()` alone,
  without wepoll: the least it can cost.

Each way is measured 10 000 times after 1 000 that aren't counted, one wake up at a time
(the thread that asks waits until the loop was woken up), in turns: the three are run in
each of their 6 orders, 60 000 samples each.

## Installation

Nothing to install: the tools that build nidium on Windows (`tools\windows\devenv.cmd`,
see the Windows section of the README of the repository).

## Run

In Windows Command Prompt, from this directory:

```
run.cmd
```

It builds `out\wake.exe` and runs it (about 10 seconds).

## Results

Windows 10 22H2, December 2026, on the development machine (with other builds running):

| | p50 | p95 | p99 |
|---|---|---|---|
| wepoll UDP | 4.70 us | 9.90 us | 14.80 us |
| wepoll epoll_wake | 1.70 us | 2.40 us | 3.50 us |
| IOCP | 1.90 us | 2.30 us | 3.50 us |

A first measurement on the same machine, quiet, with the code of the loop of the time for
the UDP path: UDP p50 5.2 us / p99 8.1 us, IOCP p50 1.5 us / p99 1.9 us. A Rust variant
(mio's `Waker`, which is also a packet of the completion port) gave the same as IOCP.

`epoll_wake()` costs what the completion port costs: wepoll adds nothing measurable to it,
and the loop doesn't read anything after the wait.
