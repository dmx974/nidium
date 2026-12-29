/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <string.h>
#include <stdio.h>
#include <stdlib.h>

#include "nl_log.h"
#include "nl_common.h"

#ifdef _WIN32
static SRWLOCK g_lock           = SRWLOCK_INIT;
static CONDITION_VARIABLE g_out = CONDITION_VARIABLE_INIT;
#define LOG_LOCK() AcquireSRWLockExclusive(&g_lock)
#define LOG_UNLOCK() ReleaseSRWLockExclusive(&g_lock)
#define LOG_WAIT() SleepConditionVariableSRW(&g_out, &g_lock, INFINITE, 0)
#define LOG_SIGNAL() WakeAllConditionVariable(&g_out)
#else
#include <pthread.h>

static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t g_out   = PTHREAD_COND_INITIALIZER;
#define LOG_LOCK() pthread_mutex_lock(&g_lock)
#define LOG_UNLOCK() pthread_mutex_unlock(&g_lock)
#define LOG_WAIT() pthread_cond_wait(&g_out, &g_lock)
#define LOG_SIGNAL() pthread_cond_broadcast(&g_out)
#endif

/*
    One for the process, whatever the thread that logs (until 2026-12-29 it
    was the one of the loop of the thread : a thread without a loop crashed).
    The lock isn't held while the callback runs, which takes others (it posts
    a message, it can log itself) : |g_users| counts the calls that are in the
    logger, and NL_setlogger() waits for the ones of the other threads.
*/
static nl_logger_t g_logger;
static int g_users;
static _Thread_local int g_inside;
/* The level that is logged, -1 for none : read without the lock */
static int g_level = -1;

static int log_wanted(nl_log_lvl_t lvl)
{
    return (int)lvl <= __atomic_load_n(&g_level, __ATOMIC_ACQUIRE);
}

void NL_setlogger(const nl_log_lvl_t lvl,
    const nl_log_init_callback_t init, const nl_log_log_callback_t log,
    const nl_log_cleanup_callback_t cleanup, void *ctx)
{
    nl_logger_t before, after = { lvl, init, log, cleanup, NULL, ctx };

    LOG_LOCK();

    before = g_logger;
    memset(&g_logger, 0, sizeof(g_logger));
    __atomic_store_n(&g_level, -1, __ATOMIC_RELEASE);

    while (g_users > g_inside) {
        LOG_WAIT();
    }

    LOG_UNLOCK();

    if (before.cleanup) {
        before.cleanup(before.ctx, before.cb_args);
    }

    if (init) {
        after.cb_args = init(ctx);
    }

    LOG_LOCK();
    g_logger = after;
    __atomic_store_n(&g_level, log ? (int)lvl : -1, __ATOMIC_RELEASE);
    LOG_UNLOCK();
}

const char *NL_getloglabel(nl_log_lvl_t lvl)
{
    return nl_log_levellabels[lvl];
}

int NL_log(const nl_log_lvl_t lvl,
    const char *tag, const char *buffer)
{
    nl_logger_t logger;

    if (!log_wanted(lvl)) {
        return 0;
    }

    LOG_LOCK();

    logger = g_logger;

    if (logger.log == NULL || lvl > logger.lvl) {
        LOG_UNLOCK();
        return 0;
    }

    g_users++;
    LOG_UNLOCK();

    g_inside++;
    logger.log(logger.ctx, logger.cb_args, lvl, tag, buffer);
    g_inside--;

    LOG_LOCK();
    g_users--;
    LOG_SIGNAL();
    LOG_UNLOCK();

    return 1;
}

int NL_logf(const nl_log_lvl_t lvl,
    const char *tag, const char * fmt, ...)
{
    int logged;
    va_list args;
    char *buff;

    /* Nothing is formatted for nobody */
    if (!log_wanted(lvl)) {
        return 0;
    }

    va_start(args, fmt);
    logged = vasprintf(&buff, fmt, args);
    va_end(args);

    if (logged == -1) {
        return 0;
    }

    logged = NL_log(lvl, tag, buff);

    free(buff);
    
    return logged;
}

