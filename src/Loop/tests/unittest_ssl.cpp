/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_ssl.h>

TEST(SSL, Simple)
{
    nl_ssl_t *ssl;

    nl_ssl_library_init();

    ssl = NULL;
    ssl = nl_ssl_init_global_client_ctx();

    EXPECT_TRUE(ssl != NULL);
    EXPECT_TRUE(ssl->ctx != NULL);
    EXPECT_TRUE(ssl->con == NULL);

    nl_ssl_destroy(ssl);
    nl_ssl_library_destroy();
}

/*
@TODO: nl_ssl_init_ctx
@TODO: nl_ssl_shutdown(sslCtx);
@TODO: nl_ssl_read
@TODO: nl_ssl_write
*/
