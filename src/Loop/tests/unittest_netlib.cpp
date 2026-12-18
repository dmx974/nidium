/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_netlib.h>

TEST(Netlib, Simple)
{
    nl_global *g_net;

    g_net = NULL;

    g_net = NL_init();
    EXPECT_TRUE(g_net != NULL);
    EXPECT_EQ(g_net->is_running, 1);
    EXPECT_EQ(g_net->timersng.run_in_low_resolution, 0);
    EXPECT_EQ(g_net->timersng.last_identifier, 0);
    EXPECT_TRUE(g_net->timersng.heap_len == 0);
    EXPECT_TRUE(g_net->timersng.pending == NULL);
    EXPECT_TRUE(g_net->ctx == NULL);

    nl_running = g_net->is_running = 0;

    NL_destroy(g_net);
}

