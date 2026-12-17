# wepoll

The API of epoll on Windows, on top of the "AFD" polling of Winsock, by Bert Belder
(https://github.com/piscisaureus/wepoll, BSD-2-Clause, see LICENSE): version 1.5.8,
commit 0598a791bf9cbbf480793d778930fc635b044980, the amalgamated `wepoll.c` and
`wepoll.h` of its `dist` branch. Compiled in the loop of nidium (`src/Loop`,
`nl_event_wepoll.c`) on Windows.
