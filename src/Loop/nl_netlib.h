/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef _NL_NETLIB_H_
#define _NL_NETLIB_H_

#include "nl_common.h"
#include "nl_socket.h"
#include "nl_events_loop.h"
#include "nl_timers_next.h"

#ifdef __cplusplus
extern "C" {
#endif

nl_global *NL_init();
void NL_destroy(nl_global *ape);

/* Read back the value from thread local storage */
nl_global *NL_get();

#ifdef __cplusplus
}

#endif

#endif

