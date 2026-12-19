/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/* What nidium uses of <unistd.h>, for Windows */
#ifndef port_windows_unistd_h__
#define port_windows_unistd_h__

#include <direct.h>
#include <io.h>
#include <process.h>

#ifndef STDIN_FILENO
#define STDIN_FILENO 0
#define STDOUT_FILENO 1
#define STDERR_FILENO 2
#endif

#ifndef F_OK
#define F_OK 0
#define W_OK 2
#define R_OK 4
#define X_OK 0
#endif

#ifdef __cplusplus
extern "C" {
#endif

unsigned int sleep(unsigned int seconds);
int usleep(unsigned int usec);
/*
    POSIX puts it in <time.h> (struct timespec is there). Precise to about 0.5 ms
    (a high resolution waitable timer), where Sleep() waits up to 15.6 ms
*/
struct timespec;
int nanosleep(const struct timespec *req, struct timespec *rem);
/*
    The user and the primary group of the process, as the last number of their SID (see
    "Users and groups" in Port.cpp). A process can't become someone else : setuid() and
    setgid() accept these ids and fail with EPERM for any other.
*/
unsigned int getuid(void);
unsigned int getgid(void);
int setuid(unsigned int uid);
int setgid(unsigned int gid);
/*
    A symbolic link, to a file or to a directory (Windows has one kind for each : |target|
    is looked at, a target that doesn't exist gets a link to a file). EPERM without the
    right to make one : an account that isn't an administrator needs the developer mode.
*/
int symlink(const char *target, const char *linkpath);
/*
    Reads at a place of the file, and leaves the place the next read() starts from where
    it was. Returns what was read, 0 at the end of the file.
*/
#ifndef _SSIZE_T_DEFINED
#define _SSIZE_T_DEFINED
#include <stdint.h>
typedef intptr_t ssize_t;
#endif
ssize_t pread(int fd, void *buf, size_t count, long long offset);
/* The file gets this size : cut, or longer with zeros */
int truncate(const char *path, long long length);

#ifdef __cplusplus
}
#endif

#endif
