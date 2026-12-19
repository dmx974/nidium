/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    Force-included in every C++ file of nidium on Windows : what POSIX has and
    the CRT names differently. It never includes <windows.h> (its macros would
    reach every file) : what needs it is in Port.cpp.

    The process uses UTF-8 as its code page (see nidium.manifest) : the
    functions of the CRT and the "A" functions of Win32 take UTF-8 paths.
*/
#ifndef port_windows_port_h__
#define port_windows_port_h__

#include <direct.h>
#include <io.h>
#include <process.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>

#ifdef __cplusplus
extern "C" {
#endif

#ifndef _SSIZE_T_DEFINED
#define _SSIZE_T_DEFINED
typedef intptr_t ssize_t;
#endif

typedef int pid_t;
typedef unsigned int uid_t;
typedef unsigned short mode_t;

#ifndef PATH_MAX
#define PATH_MAX 4096
#endif
#ifndef MAXPATHLEN
#define MAXPATHLEN PATH_MAX
#endif

#define strcasecmp _stricmp
#define strncasecmp _strnicmp

#ifndef S_ISDIR
#define S_ISDIR(m) (((m) & _S_IFMT) == _S_IFDIR)
#endif
#ifndef S_ISREG
#define S_ISREG(m) (((m) & _S_IFMT) == _S_IFREG)
#endif

/* Modes : only the ones of the user mean something (read-only or not) */
#ifndef S_IRUSR
#define S_IRUSR _S_IREAD
#define S_IWUSR _S_IWRITE
#define S_IXUSR _S_IEXEC
#define S_IRWXU (S_IRUSR | S_IWUSR | S_IXUSR)
#define S_IRGRP 0
#define S_IWGRP 0
#define S_IXGRP 0
#define S_IRWXG 0
#define S_IROTH 0
#define S_IWOTH 0
#define S_IXOTH 0
#define S_IRWXO 0
#endif

/* mkdir() of the CRT has no mode */
#define mkdir(path, mode) _mkdir(path)

/* The current directory, with '/' as separator */
char *nidium_getcwd(char *buf, int size);
#define getcwd(buf, size) nidium_getcwd((buf), (size))

char *strndup(const char *str, size_t len);
char *strsep(char **stringp, const char *delim);
char *strcasestr(const char *haystack, const char *needle);
/* *strp is allocated, freed with free(). vasprintf() is in the loop (src/Loop/nl_port_windows.c) */
int asprintf(char **strp, const char *fmt, ...);
int vasprintf(char **strp, const char *fmt, va_list ap);
int setenv(const char *name, const char *value, int overwrite);
int unsetenv(const char *name);
/* The absolute path, with '/' as separator. NULL if it doesn't exist */
char *realpath(const char *path, char *resolved);

/*
    rename() of the CRT fails when the new name exists : the one of POSIX replaces it, at
    once for who opens the name (it fails while somebody has the file that is replaced open
    without sharing its removal). <stdio.h> and <io.h> declare the one of the CRT : they come first.
    Any function named rename() is renamed with it, the ones of <filesystem> included.
*/
#include <stdio.h>
int nidium_rename(const char *from, const char *to);
#define rename(...) nidium_rename(__VA_ARGS__)

/*
    A file opened with it isn't given to the processes this one starts : _O_NOINHERIT for
    the CRT, whose <fcntl.h> doesn't have the name
*/
#ifndef O_CLOEXEC
#define O_CLOEXEC 0x0080
#endif

/*
    <sys/stat.h> : the times of an open file (when it was read last, and written), now when
    |times| is NULL. The file can be one that was opened to be read.
*/
struct timespec;
int futimens(int fd, const struct timespec times[2]);
/* The same for a path : relative to the current directory only (AT_FDCWD), |flags| is 0 */
#ifndef AT_FDCWD
#define AT_FDCWD -100
#endif
int utimensat(int dirfd, const char *path, const struct timespec times[2], int flags);
/* <stdlib.h> : makes a directory nobody has, named after a template that ends with XXXXXX */
char *mkdtemp(char *tmpl);
/* <time.h> : the time of a date that is UTC */
#define timegm _mkgmtime

#ifdef __cplusplus
}
#endif

#endif
