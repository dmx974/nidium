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
    nl_global *net;
    nl_gethostbyname_callback callback;
    const char *origin;
    void *arg;
    int invalidate : 4;
    int done : 4;
    /* Where the addresses after the first one go (nl_gethostbyname_all()) */
    struct in_addr *more;
    uint8_t *more_count;
    int more_max;
} nl_dns_state;

void nl_dns_invalidate(nl_dns_state *state);
int nl_dns_init(nl_global *net);

/*
    Reads the name servers of the system again, and gives them to the channel
    when they aren't the ones it has. A lookup does it when the configuration
    of the system may have changed, see nl_dns.c.
*/
void nl_dns_refresh(nl_global *net);

nl_dns_state *nl_gethostbyname(const char *host,
                                 nl_gethostbyname_callback callback, void *arg,
                                 nl_global *net);

/*
    The same, and the other IPv4 addresses of the name (|max| at most) are
    written in |more| (their number in |*count|) before |callback| is given
    the first one. Nothing is written once the state is invalidated.
*/
nl_dns_state *nl_gethostbyname_all(const char *host,
                                     nl_gethostbyname_callback callback,
                                     void *arg, nl_global *net,
                                     struct in_addr *more, uint8_t *count,
                                     int max);

#ifdef __cplusplus
}
#endif

#endif

