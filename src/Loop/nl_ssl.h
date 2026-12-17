/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_SSL_H
#define __NL_SSL_H



/* Don't expose the headers of OpenSSL to everything including this one */
typedef struct ssl_ctx_st SSL_CTX;
typedef struct ssl_st SSL;

#ifdef __cplusplus
extern "C" {
#endif

typedef struct _nl_ssl {
    SSL_CTX *ctx;
    SSL *con;
} nl_ssl_t;

void nl_ssl_library_init();
void nl_ssl_library_destroy();
nl_ssl_t *nl_ssl_init_ctx(const char *cert, const char *key);
nl_ssl_t *nl_ssl_init_con(nl_ssl_t *parent, int fd, int accept);
nl_ssl_t *nl_ssl_init_global_client_ctx();
int nl_ssl_setup_client(nl_ssl_t *ssl, const char *hostname, int verify);
const char *nl_ssl_get_verify_error(nl_ssl_t *ssl);
int nl_ssl_read(nl_ssl_t *ssl, void *buf, int num);
int nl_ssl_write(nl_ssl_t *ssl, void *buf, int num);
void nl_ssl_shutdown(nl_ssl_t *ssl);
void nl_ssl_destroy(nl_ssl_t *ssl);

#ifdef __cplusplus
}
#endif

#endif
