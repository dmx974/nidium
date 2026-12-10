/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/* Unnamed semaphores, on the ones of Win32 (Port.cpp) */
#ifndef port_windows_semaphore_h__
#define port_windows_semaphore_h__

#ifdef __cplusplus
extern "C" {
#endif

typedef struct { void *handle; } sem_t;

int sem_init(sem_t *sem, int pshared, unsigned int value);
int sem_destroy(sem_t *sem);
int sem_wait(sem_t *sem);
int sem_post(sem_t *sem);

#ifdef __cplusplus
}
#endif

#endif
