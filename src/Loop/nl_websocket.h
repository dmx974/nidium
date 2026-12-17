/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_WEBSOCKET_H
#define __NL_WEBSOCKET_H

#include "nl_common.h"
#include "nl_socket.h"

/* Biggest payload accepted in a frame : its size is given by the other end */
#define NL_WS_MAX_PAYLOAD_SIZE (64 * 1024 * 1024)

typedef enum {
    WS_STEP_KEY,
    WS_STEP_START,
    WS_STEP_LENGTH,
    WS_STEP_SHORT_LENGTH,
    WS_STEP_EXTENDED_LENGTH,
    WS_STEP_DATA,
    WS_STEP_END
} ws_payload_step;

typedef struct _websocket_state {
    nl_socket *socket;

    unsigned char *data;
    void (*on_frame)(struct _websocket_state *, const unsigned char *, ssize_t,
                     int binary);

    unsigned short int error;
    // ws_version version;

    struct {
        /* cypher key */
        unsigned char val[4];
        int pos;
    } key;

#pragma pack(2)
    struct {
        unsigned char start;
        union {
            unsigned short short_length;            /* 16 bit length */
            unsigned long long int extended_length; /* 64 bit length */
        };
    } frame_payload;
#pragma pack()

    ws_payload_step step;

    int data_inkey;
    int frame_pos;
    int mask;
    int close_sent : 4;
    int is_client : 4;
} websocket_state;

#ifdef __cplusplus
extern "C" {
#endif

void nl_ws_init(websocket_state *state, int isclient);
void nl_ws_process_frame(websocket_state *websocket, const char *buf,
                          size_t len);
char *nl_ws_compute_key(const char *key, unsigned int key_len);
void nl_ws_write(websocket_state *state, unsigned char *data, size_t len,
                  int binary, nl_socket_data_autorelease data_type);

void nl_ws_close(websocket_state *state);
void nl_ws_ping(websocket_state *state);

#ifdef __cplusplus
}
#endif

#define WEBSOCKET_HARDCODED_HEADERS                                            \
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: "   \
    "Upgrade\r\n"

#endif

