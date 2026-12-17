/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef macros_h__
#define macros_h__

#ifdef __cplusplus

#include <string.h>
#include "Interface/UIInterface.h"
#include <nl_log.h>

/* The name of a file without its directory, '\\' being a separator on Windows */
static inline const char *nidium_filename(const char *path)
{
    const char *name = path;

    for (const char *c = path; *c; c++) {
        if (*c == '/' || *c == '\\') {
            name = c + 1;
        }
    }

    return name;
}
#define __FILENAME__ nidium_filename(__FILE__)

#define NDM_LOG_ERROR    NL_LOG_ERROR
#define NDM_LOG_WARN     NL_LOG_WARN
#define NDM_LOG_INFO     NL_LOG_INFO
#define NDM_LOG_DEBUG    NL_LOG_DEBUG

#define ndm_logf(level, tag, format, ...) \
    NL_logf(level, tag, "(%s:%d) " format, __FILENAME__, __LINE__, ##__VA_ARGS__)

#define ndm_log(level, tag, data) \
    NL_logf(level, tag, "(%s:%d) %s", __FILENAME__, __LINE__, data)

#define ndm_printf(format, ...) \
    NL_logf(NL_LOG_INFO, nullptr, "(%s:%d) " format, __FILENAME__, __LINE__, ##__VA_ARGS__)

#define ndm_print(data) \
    NL_logf(NL_LOG_INFO, nullptr, "(%s:%d) %s", __FILENAME__, __LINE__, data)

#define nlogf ndm_printf
#define nlog ndm_print

#endif

#endif
