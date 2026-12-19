/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    What nidium maps (Port.cpp) : anonymous memory (VirtualAlloc(), committed
    when it's reserved : Windows has no overcommit, the pages are only given
    when they are touched ; with PROT_NONE only the addresses are reserved,
    and mprotect() commits a part) and files read only (MapViewOfFile()).
    A file mapped MAP_PRIVATE to be written is a copy nobody else sees : it's
    read at once in anonymous memory, and the file isn't kept (Windows doesn't
    remove nor replace a file that is mapped).
*/
#ifndef port_windows_sys_mman_h__
#define port_windows_sys_mman_h__

#include <stddef.h>
#include <sys/types.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PROT_NONE 0
#define PROT_READ 1
#define PROT_WRITE 2

#define MAP_SHARED 0x01
#define MAP_PRIVATE 0x02
#define MAP_ANON 0x20
#define MAP_ANONYMOUS MAP_ANON
#define MAP_NORESERVE 0

#define MAP_FAILED ((void *)-1)

void *mmap(void *addr, size_t len, int prot, int flags, int fd, long long off);
int mprotect(void *addr, size_t len, int prot);
int munmap(void *addr, size_t len);

#ifdef __cplusplus
}
#endif

#endif
