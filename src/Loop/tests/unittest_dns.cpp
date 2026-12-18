/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <ares.h>

#include <nl_netlib.h>
#include <nl_dns.h>
#include <nl_events_loop.h>

static int shutdown_loop_on_resolve(const char *ip, void *arg, int status)
{
    EXPECT_EQ(status, ARES_SUCCESS);
    EXPECT_STREQ(ip, (char *)arg);

    nl_running = 0;

    return 1;
}

TEST(DNS, Init)
{
    nl_global *g_net;

    g_net = NL_init();
    EXPECT_EQ(g_net->dns.sockets.size, 32);
    EXPECT_EQ(g_net->dns.sockets.used, 0);

    NL_destroy(g_net);
}

TEST(DNS, Invalidate)
{
    nl_dns_state state;

    state.invalidate = 2;
    nl_dns_invalidate(&state);
    EXPECT_EQ(state.invalidate, 1);
}

TEST(DNS, Resolve)
{
    nl_global *g_net;
    nl_dns_state *dns_state;

    g_net = NL_init();

    nl_running = g_net->is_running = 1;
    // A name that doesn't depend on the network : it's in the hosts file
    dns_state = nl_gethostbyname("localhost", shutdown_loop_on_resolve,
                                  (void *)"127.0.0.1", g_net);
    NL_loop_run(g_net);

    nl_running = g_net->is_running = 1;
    dns_state = nl_gethostbyname("212.83.162.183", shutdown_loop_on_resolve,
                                  (void *)"212.83.162.183", g_net);
    NL_loop_run(g_net);

    NL_destroy(g_net);
}

