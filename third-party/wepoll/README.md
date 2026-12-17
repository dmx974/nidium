# wepoll

The API of epoll on Windows, on top of the "AFD" polling of Winsock, by Bert Belder
(https://github.com/piscisaureus/wepoll, BSD-2-Clause, see LICENSE): version 1.5.8,
commit 0598a791bf9cbbf480793d778930fc635b044980, the amalgamated `wepoll.c` and
`wepoll.h` of its `dist` branch. Compiled in the loop of nidium (`src/Loop`,
`nl_event_wepoll.c`) on Windows.

## Changes made for nidium

Marked `nidium:` in the sources.

- `epoll_wake(ephnd, ptr)` (`wepoll.h`): makes a wait on the port return, from any thread.
  It posts a completion packet without `OVERLAPPED` to the completion port of the epoll
  port (the handle `epoll_create1()` gives is that port). This is how `NL_loop_wakeup()`
  wakes the loop up: 1.7 us from the call to the end of the wait, against 4.7 us for the
  pair of UDP sockets it used before (`tests/bench/loop-wake`).
- `port__feed_events()` reports such a packet as an event of `EPOLLIN` whose `data.ptr` is
  what `epoll_wake()` was given, once per packet. Upstream wepoll reads every packet as
  the status of a socket, and crashes on one without `OVERLAPPED`.
