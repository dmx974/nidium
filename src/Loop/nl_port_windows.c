/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* See port/windows.h */

#include "nl_common.h"

#ifdef _WIN32

#include <bcrypt.h>
#include <stdio.h>
#include <stdlib.h>

int nl_socket_errno(void)
{
    int err = WSAGetLastError();

    switch (err) {
        case WSAEWOULDBLOCK:
            return EAGAIN;
        case WSAEINPROGRESS:
        case WSAEALREADY:
            return EINPROGRESS;
        case WSAEINTR:
            return EINTR;
        case WSAECONNRESET:
            return ECONNRESET;
        case WSAECONNREFUSED:
            return ECONNREFUSED;
        case WSAECONNABORTED:
            return ECONNABORTED;
        case WSAETIMEDOUT:
            return ETIMEDOUT;
        case WSAENOTCONN:
            return ENOTCONN;
        case WSAEADDRINUSE:
            return EADDRINUSE;
        case WSAEADDRNOTAVAIL:
            return EADDRNOTAVAIL;
        case WSAENETUNREACH:
            return ENETUNREACH;
        case WSAEHOSTUNREACH:
            return EHOSTUNREACH;
        case WSAEMSGSIZE:
            return EMSGSIZE;
        case WSAENOBUFS:
            return ENOBUFS;
        case WSAEBADF:
        case WSAENOTSOCK:
            return EBADF;
        case WSAEINVAL:
            return EINVAL;
        case WSAEACCES:
            return EACCES;
        case 0:
            return 0;
        default:
            return EIO;
    }
}

ssize_t nl_writev(int fd, const struct iovec *iov, int iovcnt)
{
    WSABUF stackbufs[16];
    WSABUF *bufs = stackbufs;
    DWORD sent   = 0;
    int i, ret;

    if (iovcnt > (int)(sizeof(stackbufs) / sizeof(stackbufs[0]))) {
        bufs = malloc(sizeof(WSABUF) * iovcnt);
        if (bufs == NULL) {
            errno = ENOMEM;
            return -1;
        }
    }

    for (i = 0; i < iovcnt; i++) {
        bufs[i].buf = (CHAR *)iov[i].iov_base;
        bufs[i].len = (ULONG)iov[i].iov_len;
    }

    ret = WSASend((SOCKET)fd, bufs, (DWORD)iovcnt, &sent, 0, NULL, NULL);

    if (bufs != stackbufs) {
        free(bufs);
    }

    if (ret == SOCKET_ERROR) {
        errno = nl_socket_errno();
        return -1;
    }

    return (ssize_t)sent;
}

int nl_random_bytes(void *buf, size_t len)
{
    return BCryptGenRandom(NULL, (PUCHAR)buf, (ULONG)len,
                           BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0
               ? 0
               : -1;
}

int vasprintf(char **strp, const char *fmt, va_list ap)
{
    va_list copy;
    int len;

    va_copy(copy, ap);
    len = _vscprintf(fmt, copy);
    va_end(copy);

    *strp = NULL;
    if (len < 0 || (*strp = malloc((size_t)len + 1)) == NULL) {
        return -1;
    }

    return vsnprintf(*strp, (size_t)len + 1, fmt, ap);
}

static INIT_ONCE g_WinsockInit = INIT_ONCE_STATIC_INIT;

static BOOL CALLBACK nl_winsock_startup(PINIT_ONCE once, PVOID param,
                                         PVOID *ctx)
{
    WSADATA data;

    (void)once;
    (void)param;
    (void)ctx;

    return WSAStartup(MAKEWORD(2, 2), &data) == 0;
}

void nl_winsock_init(void)
{
    InitOnceExecuteOnce(&g_WinsockInit, nl_winsock_startup, NULL, NULL);
}

#endif
