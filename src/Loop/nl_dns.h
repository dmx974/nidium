/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_DNS_H_
#define __NL_DNS_H_

#define _HAS_ARES_SUPPORT

#include "nl_common.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef int (*nl_gethostbyname_callback)(const char *ip, void *arg,
                                          int status);


struct _ares_sockets {
    _NL_FD_DELEGATE_TPL
};

typedef struct _nl_dns_cb_argv {
    nl_global *ape;
    nl_gethostbyname_callback callback;
    const char *origin;
    void *arg;
    int invalidate : 4;
    int done : 4;
} nl_dns_state;

void nl_dns_invalidate(nl_dns_state *state);
int nl_dns_init(nl_global *ape);

nl_dns_state *nl_gethostbyname(const char *host,
                                 nl_gethostbyname_callback callback, void *arg,
                                 nl_global *ape);

#ifdef __cplusplus
}
#endif

#endif

