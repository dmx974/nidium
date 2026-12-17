/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_websocket.h>

TEST(Websocket, Simple)
{
    websocket_state wss;

    nl_ws_init(&wss, 0);
    EXPECT_EQ(wss.step, WS_STEP_START);
    nl_ws_close(&wss);
}

static int ws_frames      = 0;
static size_t ws_last_len = 0;

static void ws_on_frame(websocket_state *state, const unsigned char *data,
                        ssize_t len, int binary)
{
    ws_frames++;
    ws_last_len = len;
}

TEST(Websocket, Frame)
{
    websocket_state wss;
    const char frame[] = { '\x81', 5, 'h', 'e', 'l', 'l', 'o' };

    nl_ws_init(&wss, 0);
    wss.on_frame = ws_on_frame;
    ws_frames    = 0;

    nl_ws_process_frame(&wss, frame, sizeof(frame));

    EXPECT_EQ(ws_frames, 1);
    EXPECT_EQ(ws_last_len, 5u);
    EXPECT_EQ(wss.step, WS_STEP_START);
}

TEST(Websocket, Frame64BitsLength)
{
    websocket_state wss;
    /* 300 bytes, with the length on 64 bits */
    char frame[10 + 300] = { '\x82', 127, 0, 0, 0, 0, 0, 0, 1, 44 };

    nl_ws_init(&wss, 0);
    wss.on_frame = ws_on_frame;
    ws_frames    = 0;

    nl_ws_process_frame(&wss, frame, sizeof(frame));

    EXPECT_EQ(ws_frames, 1);
    EXPECT_EQ(ws_last_len, 300u);
}

TEST(Websocket, FrameTooBig)
{
    websocket_state wss;
    /* The length is chosen by the other end : 4GB - 1, then 2^40 */
    const char frame[] = { '\x82', 127, 0, 0, 0, 0, '\xff', '\xff', '\xff', '\xff', 'a', 'b' };
    const char frame2[] = { '\x82', 127, 0, 0, 1, 0, 0, 0, 0, 0, 'a', 'b' };

    nl_ws_init(&wss, 0);
    wss.on_frame = ws_on_frame;
    ws_frames    = 0;

    nl_ws_process_frame(&wss, frame, sizeof(frame));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_END);
    EXPECT_TRUE(wss.data == NULL);

    /* What follows is ignored */
    nl_ws_process_frame(&wss, frame, sizeof(frame));
    EXPECT_EQ(ws_frames, 0);

    nl_ws_init(&wss, 0);
    wss.on_frame = ws_on_frame;

    nl_ws_process_frame(&wss, frame2, sizeof(frame2));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_END);
}

/*
//@TODO: nl_ws_write
//@TODO: void nl_ws_ping(websocket_state *state)
*/


// The example of RFC 6455
TEST(Websocket, ComputeKey)
{
    const char *key = "dGhlIHNhbXBsZSBub25jZQ==";
    char *accept = nl_ws_compute_key(key, strlen(key));

    ASSERT_TRUE(accept != NULL);
    EXPECT_STREQ(accept, "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");

    free(accept);

    // Keys are 24 characters : a longer one is refused
    EXPECT_TRUE(nl_ws_compute_key("0123456789012345678901234567890123", 34) == NULL);
}
