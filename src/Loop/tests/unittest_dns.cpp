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

/*
    A process started before the network was there, or on another one, has
    name servers that aren't the ones of the system : nl_dns_refresh(), which a
    lookup calls when the configuration may have changed, gives it these.
*/
TEST(DNS, Refresh)
{
    nl_global *g_net;
    ares_channel_t *fresh;
    char *expected, *servers;

    g_net = NL_init();

    ASSERT_EQ(ares_init_options(&fresh, NULL, 0), ARES_SUCCESS);
    expected = ares_get_servers_csv(fresh);
    ares_destroy(fresh);
    ASSERT_TRUE(expected != NULL);

    // An address of documentation (TEST-NET-1) : no server is there
    ASSERT_EQ(ares_set_servers_ports_csv(g_net->dns.channel, "192.0.2.1"),
              ARES_SUCCESS);
    servers = ares_get_servers_csv(g_net->dns.channel);
    EXPECT_STRNE(servers, expected);
    ares_free_string(servers);

    nl_dns_refresh(g_net);

    servers = ares_get_servers_csv(g_net->dns.channel);
    EXPECT_STREQ(servers, expected);
    ares_free_string(servers);

    // The servers it has already : nothing changes
    nl_dns_refresh(g_net);

    servers = ares_get_servers_csv(g_net->dns.channel);
    EXPECT_STREQ(servers, expected);
    ares_free_string(servers);

    ares_free_string(expected);

    NL_destroy(g_net);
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

