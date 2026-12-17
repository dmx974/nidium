/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <Net/HTTPServer.h>
#include <Binding/NidiumJS.h>

TEST(HTTPServer, Simple)
{
    nl_global *g_ape = NL_init();
    Nidium::Binding::NidiumJS njs(g_ape);

    Nidium::Net::HTTPServer nl(8111);

    EXPECT_EQ(nl.getPort(), 8111);
    EXPECT_TRUE(strcmp(nl.getIP(), "0.0.0.0") == 0);
    EXPECT_TRUE(nl.getSocket() != NULL);

    nl.start(false);
    nl.stop();

    nl_running = 0;
    NL_loop_run(g_ape);

    NL_destroy(g_ape);
}

