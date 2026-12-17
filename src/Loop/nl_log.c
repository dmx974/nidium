/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <string.h>
#include <stdio.h>
#include <stdlib.h>

#include "nl_log.h"
#include "nl_netlib.h"

void NL_setlogger(const nl_log_lvl_t lvl,
    const nl_log_init_callback_t init, const nl_log_log_callback_t log,
    const nl_log_cleanup_callback_t cleanup, void *ctx)
{
    nl_logger_t *logger = &NL_get()->logger;

    if (logger->cleanup) {
        logger->cleanup(logger->ctx, logger->cb_args);
    }

    logger->lvl = lvl;
    logger->init = init;
    logger->log = log;
    logger->cleanup = cleanup;
    logger->ctx = ctx;

    if (logger->init) {
        logger->cb_args = logger->init(ctx);
    }
}

const char *NL_getloglabel(nl_log_lvl_t lvl)
{
    return nl_log_levellabels[lvl];
}

int NL_log(const nl_log_lvl_t lvl,
    const char *tag, const char *buffer)
{
    nl_logger_t *logger = &NL_get()->logger;

    if (logger->log && lvl <= logger->lvl) {
        logger->log(logger->ctx, logger->cb_args, lvl, tag, buffer);

        return 1;
    }

    return 0;
}

int NL_logf(const nl_log_lvl_t lvl,
    const char *tag, const char * fmt, ...)
{
    int logged;
    va_list args;
    char* buff;

    va_start(args, fmt);
    vasprintf(&buff, fmt, args);
    va_end(args);

    logged = NL_log(lvl, tag, buff);

    free(buff);
    
    return logged;
}

