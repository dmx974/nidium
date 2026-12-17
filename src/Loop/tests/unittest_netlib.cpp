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
    nl_global *g_ape;

    g_ape = NULL;

    g_ape = NL_init();
    EXPECT_TRUE(g_ape != NULL);
    EXPECT_EQ(g_ape->is_running, 1);
    EXPECT_EQ(g_ape->timersng.run_in_low_resolution, 0);
    EXPECT_EQ(g_ape->timersng.last_identifier, 0);
    EXPECT_TRUE(g_ape->timersng.heap_len == 0);
    EXPECT_TRUE(g_ape->timersng.pending == NULL);
    EXPECT_TRUE(g_ape->ctx == NULL);

    nl_running = g_ape->is_running = 0;

    NL_destroy(g_ape);
}

