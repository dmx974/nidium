#include "nl_ssl.h"
#include "nl_log.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "nl_common.h"
#include <time.h>

#include <openssl/ssl.h>
#include <openssl/err.h>
#include <openssl/x509v3.h>

#ifdef _WIN32
#include <windows.h>
#include <wincrypt.h>
#pragma comment(lib, "crypt32.lib")
#endif

/*
    aNULL : ciphers without authentication. The server doesn't need a certificate with
    them, so there would be nothing to verify.
*/
#define CIPHER_LIST "HIGH:!aNULL:!MD5"

/*
    Certificates of the authorities trusted by the system. The default paths of OpenSSL
    are the ones of its own installation, which doesn't exist when it's linked statically.
*/
static const char *ca_files[] = {
    "/etc/ssl/cert.pem",                                 /* macOS, Alpine, BSD */
    "/etc/ssl/certs/ca-certificates.crt",                /* Debian, Ubuntu, Arch */
    "/etc/pki/tls/certs/ca-bundle.crt",                  /* Fedora, RHEL */
    "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem", /* CentOS, RHEL */
    "/etc/ssl/ca-bundle.pem",                            /* openSUSE */
    NULL
};

/* {{{ Sessions, to be resumed */
/*
    What a server gives at the end of a handshake to make the next one shorter : the keys are
    agreed on again, but its certificates aren't sent nor verified again, which is most of what a
    handshake costs (10 ms of a Raspberry Pi 4, of the thread that runs the loop : twenty
    pictures asked at once to the same server were a fifth of a second during which nothing else
    ran, and are a fifth of that with their sessions).

    They are kept by the context of the clients, under the name of the server, and only for
    connections whose certificate was verified for that name : a session that is resumed isn't
    verified again, so one that was made without verifying says nothing about who answers.
    A session of TLS 1.2 is used as long as the server takes it. One of TLS 1.3 should be used
    once (RFC 8446, C.4 : a second use tells who watches the network that it's the same client),
    and a server gives one or two at each connection : each is used once, but the last one of a
    server, which is kept until another one comes. Twenty connections opened at once would
    otherwise find two sessions and make eighteen handshakes; what watches them sees the same
    address ask the same server anyway. curl uses its sessions the same way.
*/
#define NL_SSL_SESSION_HOSTS 16
#define NL_SSL_SESSIONS_PER_HOST 8

typedef struct {
    char name[256];
    /* The last one given is the last one */
    SSL_SESSION *sessions[NL_SSL_SESSIONS_PER_HOST];
    int count;
    /* When it was last used, for the one that leaves its place to a new host */
    unsigned long used;
} nl_ssl_host_t;

typedef struct {
    nl_ssl_host_t hosts[NL_SSL_SESSION_HOSTS];
    unsigned long clock;
} nl_ssl_sessions_t;

static CRYPTO_ONCE nl_ssl_sessions_once = CRYPTO_ONCE_STATIC_INIT;
static int nl_ssl_sessions_index        = -1;

static void nl_ssl_host_clear(nl_ssl_host_t *host)
{
    for (int i = 0; i < host->count; i++) {
        SSL_SESSION_free(host->sessions[i]);
    }

    host->count   = 0;
    host->name[0] = '\0';
}

/* With the context they belong to */
static void nl_ssl_sessions_free(void *parent, void *ptr, CRYPTO_EX_DATA *ad, int idx, long argl, void *argp)
{
    nl_ssl_sessions_t *kept = ptr;

    if (kept == NULL) {
        return;
    }

    for (int i = 0; i < NL_SSL_SESSION_HOSTS; i++) {
        nl_ssl_host_clear(&kept->hosts[i]);
    }

    free(kept);
}

static void nl_ssl_sessions_make_index(void)
{
    nl_ssl_sessions_index = SSL_CTX_get_ex_new_index(0, NULL, NULL, NULL, nl_ssl_sessions_free);
}

static nl_ssl_sessions_t *nl_ssl_sessions_of(SSL *con)
{
    return nl_ssl_sessions_index < 0 ? NULL : SSL_CTX_get_ex_data(SSL_get_SSL_CTX(con), nl_ssl_sessions_index);
}

/* The sessions of a server. |make| : a place is made for it, an empty one or the one of the server that wasn't used for the longest */
static nl_ssl_host_t *nl_ssl_sessions_host(nl_ssl_sessions_t *kept, const char *name, int make)
{
    nl_ssl_host_t *place = NULL;

    for (int i = 0; i < NL_SSL_SESSION_HOSTS; i++) {
        nl_ssl_host_t *host = &kept->hosts[i];

        if (host->name[0] == '\0') {
            if (place == NULL || place->name[0] != '\0') {
                place = host;
            }
        } else if (strcasecmp(host->name, name) == 0) {
            host->used = ++kept->clock;
            return host;
        } else if (place == NULL || (place->name[0] != '\0' && host->used < place->used)) {
            place = host;
        }
    }

    if (!make || strlen(name) >= sizeof(place->name)) {
        return NULL;
    }

    nl_ssl_host_clear(place);
    strcpy(place->name, name);
    place->used = ++kept->clock;

    return place;
}

/* OpenSSL has a new session : 1 if it's kept (its reference is then ours) */
static int nl_ssl_session_new(SSL *con, SSL_SESSION *session)
{
    nl_ssl_sessions_t *kept = nl_ssl_sessions_of(con);
    const char *name         = SSL_get_servername(con, TLSEXT_NAMETYPE_host_name);
    nl_ssl_host_t *host;

    if (kept == NULL || name == NULL || (SSL_get_verify_mode(con) & SSL_VERIFY_PEER) == 0
        || SSL_get_verify_result(con) != X509_V_OK || !SSL_SESSION_is_resumable(session)
        || (host = nl_ssl_sessions_host(kept, name, 1)) == NULL) {
        return 0;
    }

    if (host->count == NL_SSL_SESSIONS_PER_HOST) {
        SSL_SESSION_free(host->sessions[0]);
        memmove(&host->sessions[0], &host->sessions[1], sizeof(host->sessions[0]) * --host->count);
    }

    host->sessions[host->count++] = session;

    return 1;
}

/* A connection to |name|, whose certificate is verified, resumes a session if there is one */
static void nl_ssl_session_resume(SSL *con, const char *name)
{
    nl_ssl_sessions_t *kept = nl_ssl_sessions_of(con);
    nl_ssl_host_t *host     = kept != NULL ? nl_ssl_sessions_host(kept, name, 0) : NULL;
    time_t now               = time(NULL);

    while (host != NULL && host->count > 0) {
        SSL_SESSION *session = host->sessions[host->count - 1];
        int once             = SSL_SESSION_get_protocol_version(session) >= TLS1_3_VERSION;
        int usable           = SSL_SESSION_is_resumable(session)
                               && SSL_SESSION_get_time_ex(session) + (time_t)SSL_SESSION_get_timeout(session) > now;

        if (usable) {
            /* The connection takes a reference of its own */
            SSL_set_session(con, session);
        }

        if (!usable || (once && host->count > 1)) {
            SSL_SESSION_free(session);
            host->count--;
        }

        if (usable) {
            return;
        }
    }
}
/* }}} */

void nl_ssl_library_init()
{
    /* The default settings load the error strings, the ciphers and digests */
    OPENSSL_init_ssl(0, NULL);
}

void nl_ssl_library_destroy()
{
    /* Since 1.1.0 OpenSSL frees its resources when the process exits */
}

static void nl_ssl_info_callback(const SSL *s, int where, int ret)
{
}

nl_ssl_t *nl_ssl_init_ctx(const char *cert, const char *key)
{
    nl_ssl_t *ssl = NULL;
    SSL_CTX *ctx   = SSL_CTX_new(TLS_server_method());

    if (ctx == NULL) {
        NL_ERROR("loop", "[SSL] Failed to init SSL ctx\n");
        return NULL;
    }

    ssl      = malloc(sizeof(*ssl));
    ssl->ctx = ctx;
    ssl->con = NULL;
    SSL_CTX_set_info_callback(ssl->ctx, nl_ssl_info_callback);
    SSL_CTX_set_options(ssl->ctx, SSL_OP_ALL);
    SSL_CTX_set_read_ahead(ssl->ctx, 1);

    /*
        see NL_socket_write() nl_socket.c. The buffers of a connection
        (some 40 KB) are freed while it has nothing to read nor to write
    */
    SSL_CTX_set_mode(ssl->ctx, SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER
                                   | SSL_MODE_RELEASE_BUFFERS);

    /* TODO: what for? */
    // SSL_CTX_set_read_ahead(ssl->ctx, 1);

    if (SSL_CTX_set_cipher_list(ssl->ctx, CIPHER_LIST) <= 0) {
        NL_ERROR("loop", "[SSL] Failed to set cipher\n");
        SSL_CTX_free(ctx);
        free(ssl);
        return NULL;
    }

    if (SSL_CTX_use_certificate_chain_file(ssl->ctx, cert) == 0) {
        NL_ERROR("loop", "[SSL] Failed to load cert\n");
        SSL_CTX_free(ctx);
        free(ssl);
        return NULL;
    }
    if (SSL_CTX_use_PrivateKey_file(ssl->ctx, (key != NULL ? key : cert),
                                    SSL_FILETYPE_PEM)
        == 0) {
        NL_ERROR("loop", "[SSL] Failed to load private key\n");
        SSL_CTX_free(ctx);
        free(ssl);
        return NULL;
    }

    if (SSL_CTX_check_private_key(ssl->ctx) == 0) {
        NL_ERROR("loop", "[SSL] Private key does not match the certificate public key\n");
        SSL_CTX_free(ctx);
        free(ssl);
        return NULL;
    }

    NL_ERROR("loop", "[SSL] New context\n");

    return ssl;
}

/*
    As usual with OpenSSL, the SSL_CERT_FILE and SSL_CERT_DIR environment variables
    replace the authorities of the system.
*/
#ifdef _WIN32
static int nl_ssl_load_windows_root_store(SSL_CTX *ctx)
{
    HCERTSTORE store = CertOpenSystemStoreA(0, "ROOT");
    X509_STORE *xstore = SSL_CTX_get_cert_store(ctx);
    PCCERT_CONTEXT cert = NULL;
    int loaded = 0;

    if (store == NULL || xstore == NULL) {
        if (store != NULL) {
            CertCloseStore(store, 0);
        }
        return 0;
    }

    while ((cert = CertEnumCertificatesInStore(store, cert)) != NULL) {
        const unsigned char *der = cert->pbCertEncoded;
        X509 *x509 = d2i_X509(NULL, &der, cert->cbCertEncoded);
        if (x509 != NULL) {
            if (X509_STORE_add_cert(xstore, x509) == 1) {
                loaded++;
            }
            X509_free(x509);
        }
    }

    CertCloseStore(store, 0);
    ERR_clear_error();
    return loaded;
}
#endif

static void nl_ssl_load_authorities(SSL_CTX *ctx)
{
    int i;
    const char *file = getenv(X509_get_default_cert_file_env());
    const char *dir  = getenv(X509_get_default_cert_dir_env());

    if (file != NULL || dir != NULL) {
        if (SSL_CTX_load_verify_locations(ctx, file, dir) != 1) {
            fprintf(stderr, "[SSL] Failed to load the certificates of %s\n",
                    file != NULL ? file : dir);
        }
    } else {
        int loaded = 0;
#ifdef _WIN32
        loaded = nl_ssl_load_windows_root_store(ctx) > 0;
#endif
        if (!loaded) {
            for (i = 0; ca_files[i] != NULL; i++) {
                if (SSL_CTX_load_verify_locations(ctx, ca_files[i], NULL) == 1) {
                    loaded = 1;
                    break;
                }
            }
        }

        if (!loaded) {
            fprintf(stderr, "[SSL] The certificates of the system haven't been found, "
                            "set SSL_CERT_FILE\n");
        }
    }

    /* Without any authority, every certificate is refused */
    ERR_clear_error();
}

nl_ssl_t *nl_ssl_init_global_client_ctx()
{
    nl_ssl_t *ssl = NULL;
    SSL_CTX *ctx   = SSL_CTX_new(TLS_client_method());

    ssl      = malloc(sizeof(*ssl));
    ssl->ctx = ctx;
    ssl->con = NULL;

    SSL_CTX_set_options(ssl->ctx, SSL_OP_ALL);
    SSL_CTX_set_read_ahead(ssl->ctx, 1);

    /*
        see NL_socket_write() nl_socket.c. The buffers of a connection
        (some 40 KB) are freed while it has nothing to read nor to write
    */
    SSL_CTX_set_mode(ssl->ctx, SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER
                                   | SSL_MODE_RELEASE_BUFFERS);
    // SSL_MODE_AUTO_RETRY

    SSL_CTX_set_min_proto_version(ssl->ctx, TLS1_2_VERSION);
    SSL_CTX_set_verify(ssl->ctx, SSL_VERIFY_PEER, NULL);

    if (SSL_CTX_set_cipher_list(ssl->ctx, CIPHER_LIST) <= 0) {
        NL_ERROR("loop", "[SSL] Failed to set cipher\n");
        SSL_CTX_free(ctx);
        free(ssl);
        return NULL;
    }

    /* The sessions are kept here (by the name of their server), and not by OpenSSL */
    CRYPTO_THREAD_run_once(&nl_ssl_sessions_once, nl_ssl_sessions_make_index);

    if (nl_ssl_sessions_index >= 0) {
        nl_ssl_sessions_t *kept = calloc(1, sizeof(*kept));

        if (kept != NULL && SSL_CTX_set_ex_data(ctx, nl_ssl_sessions_index, kept) == 1) {
            SSL_CTX_set_session_cache_mode(ctx, SSL_SESS_CACHE_CLIENT | SSL_SESS_CACHE_NO_INTERNAL);
            SSL_CTX_sess_set_new_cb(ctx, nl_ssl_session_new);
        } else {
            free(kept);
        }
    }

    return ssl;
}

nl_ssl_t *nl_ssl_init_con(nl_ssl_t *parent, int fd, int accept)
{
    if (parent == NULL) {
        return NULL;
    }
    nl_ssl_t *ssl = NULL;
    SSL_CTX *ctx   = parent->ctx;

    SSL *con = SSL_new(ctx);

    if (con == NULL) {
        return NULL;
    }

    if (accept) {
        SSL_set_accept_state(con);
    } else {
        SSL_set_connect_state(con);
    }

    if (SSL_set_fd(con, fd) != 1) {
        NL_ERROR("loop", "[SSL] Failed to set fd on ssl\n");
        SSL_free(con);
        return NULL;
    }

    // SSL_accept(con);

    ssl      = malloc(sizeof(*ssl));
    ssl->ctx = NULL;
    ssl->con = con;

    return ssl;
}

/*
    Must be called before the handshake. Tell which server is expected :
        - Its name is sent (SNI), most of the servers hosting several domains need it
        - Its certificate must be valid for this name, or this IP address, and be signed
          by a trusted authority. Unless |verify| is 0.

    Returns 0 on failure, the connection must not be used.
*/
int nl_ssl_setup_client(nl_ssl_t *ssl, const char *hostname, int verify)
{
    ASN1_OCTET_STRING *ip;
    X509_VERIFY_PARAM *param;
    char name[256];
    size_t len;
    int isip, ret;

    if (ssl == NULL || ssl->con == NULL || hostname == NULL) {
        return 0;
    }

    /* "example.com." is the same host, but it's not written like this in certificates */
    len = strlen(hostname);
    if (len > 1 && hostname[len - 1] == '.') {
        len--;
    }

    /* An empty name would disable the verification of the host */
    if (len == 0 || len >= sizeof(name)) {
        return 0;
    }

    memcpy(name, hostname, len);
    name[len] = '\0';

    ip   = a2i_IPADDRESS(name);
    isip = (ip != NULL);
    ASN1_OCTET_STRING_free(ip);

    /* IP addresses are not allowed (RFC 6066) */
    if (!isip && SSL_set_tlsext_host_name(ssl->con, name) != 1) {
        return 0;
    }

    if (!verify) {
        SSL_set_verify(ssl->con, SSL_VERIFY_NONE, NULL);
        return 1;
    }

    /* Only loaded if needed : it takes a few milliseconds */
    if (SSL_CTX_get_app_data(SSL_get_SSL_CTX(ssl->con)) == NULL) {
        SSL_CTX *ctx = SSL_get_SSL_CTX(ssl->con);

        nl_ssl_load_authorities(ctx);
        SSL_CTX_set_app_data(ctx, ctx);
    }

    param = SSL_get0_param(ssl->con);

    if (isip) {
        ret = X509_VERIFY_PARAM_set1_ip_asc(param, name);
    } else {
        X509_VERIFY_PARAM_set_hostflags(param, X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
        ret = X509_VERIFY_PARAM_set1_host(param, name, 0);
    }

    SSL_set_verify(ssl->con, SSL_VERIFY_PEER, NULL);

    /* An address has no name to keep its sessions under (none is sent to the server) */
    if (ret == 1 && !isip) {
        nl_ssl_session_resume(ssl->con, name);
    }

    return ret == 1;
}

/*
    Returns why the certificate of the server has been refused, NULL if it wasn't
*/
const char *nl_ssl_get_verify_error(nl_ssl_t *ssl)
{
    long err;

    if (ssl == NULL || ssl->con == NULL
        || SSL_get_verify_mode(ssl->con) == SSL_VERIFY_NONE
        || (err = SSL_get_verify_result(ssl->con)) == X509_V_OK) {
        return NULL;
    }

    return X509_verify_cert_error_string(err);
}

int nl_ssl_read(nl_ssl_t *ssl, void *buf, int num)
{
    if (ssl == NULL || ssl->con == NULL) {
        return 0;
    }
    return SSL_read(ssl->con, buf, num);
}

int nl_ssl_write(nl_ssl_t *ssl, void *buf, int num)
{
    if (ssl == NULL || ssl->con == NULL) {
        NL_ERROR("loop", "[SSL] Can not write : no ssl ctx\n");
        return 0;
    }
    return SSL_write(ssl->con, buf, num);
}

void nl_ssl_shutdown(nl_ssl_t *ssl)
{
    if (ssl == NULL || ssl->con == NULL) {
        NL_ERROR("loop", "[SSL] Can not read : no ssl ctx\n");
        return;
    }
    SSL_shutdown(ssl->con);
}

void nl_ssl_destroy(nl_ssl_t *ssl)
{
    if (ssl == NULL) return;

    if (ssl->ctx != NULL) SSL_CTX_free(ssl->ctx);
    if (ssl->con != NULL) SSL_free(ssl->con);

    free(ssl);
}
