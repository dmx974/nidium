/*
    How long a thread takes to wake up the loop of nidium on Windows : from the
    call that asks for it to the end of the wait of the loop.

    Isolated from nidium : only wepoll (third-party/wepoll) and Winsock. Three
    ways, measured in turns (every order of the three, 10 000 wake ups each
    time, after 1 000 that aren't counted) :

    - "wepoll UDP" : what the loop did until December 2026. A byte sent on a
      pair of UDP sockets of the loopback, the receiving one polled by wepoll,
      and read again after the wait (outside of the time measured).
    - "wepoll epoll_wake" : what it does now. A packet posted to the completion
      port of wepoll (epoll_wake(), in the copy of wepoll of nidium), reported
      by epoll_wait().
    - "IOCP" : PostQueuedCompletionStatus() and GetQueuedCompletionStatusEx()
      alone, without wepoll : the least it can cost.

    One wake up at a time : the thread that asks waits until the loop said it
    was woken up before it asks again. See README.md.
*/

#include <winsock2.h>
#include <windows.h>
#include <mmsystem.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include <vector>

#include "wepoll.h"

static void check(bool ok, const char *what)
{
    if (!ok) {
        std::fprintf(stderr, "Failed: %s (error %lu, WSA %d)\n", what, GetLastError(), WSAGetLastError());
        std::exit(1);
    }
}

static long long ticks()
{
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return t.QuadPart;
}

static int marker;

struct WepollUdp {
    HANDLE ep;
    SOCKET recvSocket, sendSocket;

    WepollUdp()
    {
        ep         = epoll_create1(0);
        recvSocket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        sendSocket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        check(ep && recvSocket != INVALID_SOCKET && sendSocket != INVALID_SOCKET, "UDP sockets");

        sockaddr_in addr{};
        int len              = sizeof(addr);
        u_long nonblocking   = 1;
        addr.sin_family      = AF_INET;
        addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        check(bind(recvSocket, (sockaddr *)&addr, sizeof(addr)) == 0
                  && getsockname(recvSocket, (sockaddr *)&addr, &len) == 0
                  && connect(sendSocket, (sockaddr *)&addr, sizeof(addr)) == 0
                  && ioctlsocket(recvSocket, FIONBIO, &nonblocking) == 0
                  && ioctlsocket(sendSocket, FIONBIO, &nonblocking) == 0,
              "UDP pair");

        epoll_event ev{};
        ev.events   = EPOLLIN | EPOLLPRI;
        ev.data.ptr = &marker;
        check(epoll_ctl(ep, EPOLL_CTL_ADD, recvSocket, &ev) == 0, "epoll_ctl");
    }
    void post()
    {
        char one = 1;
        send(sendSocket, &one, 1, 0);
    }
    void wait()
    {
        epoll_event ev;
        check(epoll_wait(ep, &ev, 1, 3000) == 1 && ev.data.ptr == &marker, "UDP wait");
    }
    // Level triggered : read, or it's reported again
    void ack()
    {
        char buf[64];
        while (recv(recvSocket, buf, sizeof(buf), 0) > 0) {
        }
    }
    ~WepollUdp()
    {
        closesocket(recvSocket);
        closesocket(sendSocket);
        epoll_close(ep);
    }
};

struct WepollWake {
    HANDLE ep = epoll_create1(0);

    WepollWake() { check(ep != nullptr, "epoll_create1"); }
    void post() { epoll_wake(ep, &marker); }
    void wait()
    {
        epoll_event ev;
        check(epoll_wait(ep, &ev, 1, 3000) == 1 && ev.data.ptr == &marker, "wake wait");
    }
    void ack() {}
    ~WepollWake() { epoll_close(ep); }
};

struct Iocp {
    HANDLE port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, nullptr, 0, 0);
    OVERLAPPED_ENTRY entries[32]{};

    Iocp() { check(port != nullptr, "CreateIoCompletionPort"); }
    void post() { PostQueuedCompletionStatus(port, 0, 1, nullptr); }
    void wait()
    {
        ULONG n = 0;
        check(GetQueuedCompletionStatusEx(port, entries, 32, &n, 3000, FALSE) && n == 1
                  && entries[0].lpCompletionKey == 1,
              "IOCP wait");
    }
    void ack() {}
    ~Iocp() { CloseHandle(port); }
};

using Samples = std::vector<long long>;

template <class Loop>
static void sample(Loop &loop, Samples &out)
{
    constexpr int warmup = 1000, count = 10000;
    HANDLE done = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    std::atomic<long long> start{0};

    check(done != nullptr, "CreateEvent");

    std::thread sender([&] {
        for (int i = -warmup; i < count; i++) {
            start.store(ticks(), std::memory_order_release);
            loop.post();
            check(WaitForSingleObject(done, 3000) == WAIT_OBJECT_0, "acknowledgement");
        }
    });

    for (int i = -warmup; i < count; i++) {
        loop.wait();
        const long long dt = ticks() - start.load(std::memory_order_acquire);
        if (i >= 0) {
            out.push_back(dt);
        }
        loop.ack();
        SetEvent(done);
    }

    sender.join();
    CloseHandle(done);
}

int main()
{
    WSADATA wsa;
    LARGE_INTEGER freq;

    check(WSAStartup(MAKEWORD(2, 2), &wsa) == 0, "WSAStartup");
    // What the loop of nidium does (nl_event_wepoll.c)
    timeBeginPeriod(1);
    QueryPerformanceFrequency(&freq);
    const double tickUs = 1e6 / (double)freq.QuadPart;

    WepollUdp udp;
    WepollWake wake;
    Iocp iocp;
    const char *names[] = { "wepoll UDP", "wepoll epoll_wake", "IOCP" };
    Samples results[3];
    int order[] = { 0, 1, 2 };

    do {
        for (int i : order) {
            if (i == 0) sample(udp, results[i]);
            if (i == 1) sample(wake, results[i]);
            if (i == 2) sample(iocp, results[i]);
        }
    } while (std::next_permutation(order, order + 3));

    std::printf("From the call to the end of the wait, %zu wake ups each:\n", results[0].size());
    for (int i = 0; i < 3; i++) {
        Samples &r = results[i];
        std::sort(r.begin(), r.end());
        auto at = [&](double q) { return r[(size_t)(q * (double)(r.size() - 1))] * tickUs; };
        std::printf("  %-18s p50 %6.2f us   p95 %6.2f us   p99 %6.2f us\n", names[i], at(0.50), at(0.95),
                    at(0.99));
    }

    timeEndPeriod(1);
    WSACleanup();

    return 0;
}
