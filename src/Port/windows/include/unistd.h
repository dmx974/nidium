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
/* There is no user id : always 0 */
unsigned int getuid(void);

#ifdef __cplusplus
}
#endif

#endif
