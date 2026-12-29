/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_WEBSOCKET_H
#define __NL_WEBSOCKET_H

#include "nl_common.h"
#include "nl_socket.h"

/*
    Biggest payload accepted in a frame, and biggest message accepted in
    several frames : their size is given by the other end
*/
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
    /*
        What |data| has room for : it grows as the payload comes, so that a
        length announced by the other end costs nothing until the data is there
    */
    size_t data_size;

    /*
        A message sent in several frames (a first one without FIN, then
        continuation frames, the last one with FIN) : what its frames had so
        far, and its opcode (0 when no such message is being received).
        on_frame is called once, with the whole message.
    */
    unsigned char *message;
    size_t message_len;
    int message_opcode;
    /* Where the text received is in a character, see nl_ws_utf8() */
    uint32_t utf8;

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
/*
    Frees what a frame or a message that didn't end left : when the
    connection is gone. The state must have been given to nl_ws_init().
*/
void nl_ws_release(websocket_state *state);
void nl_ws_process_frame(websocket_state *websocket, const char *buf,
                          size_t len);
char *nl_ws_compute_key(const char *key, unsigned int key_len);
/*
    The data is left as it is : a client masks what it sends in a copy
    (until December 2026 it masked the buffer of the caller, the ArrayBuffer
    of a script).
*/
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

