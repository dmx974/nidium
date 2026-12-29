/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef _NL_LOG_H
#define _NL_LOG_H

#include <stdarg.h>

#ifdef __cplusplus
extern "C" {
#endif

static const char *nl_log_levellabels[] = {"ERROR", "WARN", "INFO", "DEBUG", ""};


typedef enum _nl_log_lvl_t {
    NL_LOG_ERROR = 0,
    NL_LOG_WARN,
    NL_LOG_INFO,
    NL_LOG_DEBUG,
    NL_LOG_COUNT
} nl_log_lvl_t;

const char *NL_getloglabel(nl_log_lvl_t lvl);

typedef void *(*nl_log_init_callback_t)(void *ctx);
typedef void (*nl_log_log_callback_t)(void *ctx, void *cb_args, nl_log_lvl_t lvl,
                                            const char *tag, const char *buff);
typedef void (*nl_log_cleanup_callback_t)(void *ctx, void *cb_args);

typedef struct _nl_logger_t {
    nl_log_lvl_t            lvl;
    nl_log_init_callback_t  init;
    nl_log_log_callback_t   log;
    nl_log_cleanup_callback_t cleanup;
    void *                   cb_args;
    void *                   ctx;
} nl_logger_t;

/*
    The logger of the process. NL_log() and NL_logf() can be called from any
    thread, and so is the callback. Once NL_setlogger() returned nothing uses
    the one there was before, whose cleanup was called.
*/
void NL_setlogger(const nl_log_lvl_t lvl,
    const nl_log_init_callback_t init, const nl_log_log_callback_t log,
    const nl_log_cleanup_callback_t cleanup, void *ctx);
int NL_logf(const nl_log_lvl_t lvl,
    const char *tag, const char *fmt, ...);
int NL_log(const nl_log_lvl_t lvl,
    const char *tag, const char *buffer);

  #define NL_DEBUG(tag, fmt, ...) /*pass*/
  #define NL_WARN(tag, fmt, ...)  /*pass*/
  #define NL_ERROR(tag, fmt, ...) /*pass*/
  #define NL_INFO(tag, fmt, ...)  /*pass*/


#ifdef __cplusplus
}
#endif
#endif /* nl_log.h */

