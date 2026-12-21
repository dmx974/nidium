/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <string>
#include <utility>
#include <vector>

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
/* What each call was given, and whether it was binary */
static std::vector<std::pair<std::string, int>> ws_messages;

static void ws_on_frame(websocket_state *state, const unsigned char *data,
                        ssize_t len, int binary)
{
    ws_frames++;
    ws_last_len = len;
    ws_messages.emplace_back(
        std::string(data ? reinterpret_cast<const char *>(data) : "",
                    data ? len : 0),
        binary);
}

static void ws_start(websocket_state *wss)
{
    nl_ws_init(wss, 0);
    wss->on_frame = ws_on_frame;
    ws_frames     = 0;
    ws_messages.clear();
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
    A message in several frames (what a browser sends for a long one) is given
    whole, once. It was dropped until December 2026 : its first frame was given
    alone and the others refused as unknown.
*/
TEST(Websocket, MessageInSeveralFrames)
{
    websocket_state wss;
    const char frames[] = {
        '\x01', 3, 'h', 'e', 'l', /* text, and more to come */
        '\x00', 2, 'l', 'o',      /* a continuation */
        '\x89', 0,                /* a ping : control frames come between */
        '\x80', 1, '!',           /* the last one */
        '\x81', 2, 'o', 'k'       /* then a message in one frame */
    };

    /* Given at once, then a byte at a time */
    for (size_t step : { sizeof(frames), static_cast<size_t>(1) }) {
        ws_start(&wss);

        for (size_t pos = 0; pos < sizeof(frames); pos += step) {
            nl_ws_process_frame(&wss, frames + pos, step);
        }

        ASSERT_EQ(ws_frames, 2) << step;
        EXPECT_EQ(ws_messages[0].first, "hello!");
        EXPECT_EQ(ws_messages[0].second, 0);
        EXPECT_EQ(ws_messages[1].first, "ok");
        EXPECT_EQ(wss.step, WS_STEP_START);
        EXPECT_TRUE(wss.message == NULL);
        EXPECT_EQ(wss.message_opcode, 0);

        nl_ws_release(&wss);
    }
}

/* As a client sends them : masked, each frame with its key */
TEST(Websocket, MaskedMessageInSeveralFrames)
{
    websocket_state wss;
    const unsigned char frames[] = {
        0x02, 0x82, 1, 2, 3, 4, 'a' ^ 1, 'b' ^ 2,
        0x00, 0x80, 5, 5, 5, 5, /* a frame of the message without data */
        0x80, 0x83, 9, 8, 7, 6, 'c' ^ 9, 'd' ^ 8, 'e' ^ 7
    };

    ws_start(&wss);
    nl_ws_process_frame(&wss, reinterpret_cast<const char *>(frames),
                        sizeof(frames));

    ASSERT_EQ(ws_frames, 1);
    EXPECT_EQ(ws_messages[0].first, "abcde");
    EXPECT_EQ(ws_messages[0].second, 1);

    nl_ws_release(&wss);
}

/*
    A masked payload given in pieces of any size : it's unmasked by words,
    from the byte of the key each piece starts at.
*/
TEST(Websocket, MaskedPayloadInPieces)
{
    websocket_state wss;
    const unsigned char key[4] = { 0x12, 0x34, 0x56, 0x78 };
    std::string payload;
    std::vector<char> frame = { '\x82', '\xFE', 0x03, '\xE8' }; /* 1000 */

    for (int i = 0; i < 1000; i++) {
        payload += static_cast<char>(i * 31 + 7);
    }

    frame.insert(frame.end(), key, key + 4);
    for (size_t i = 0; i < payload.size(); i++) {
        frame.push_back(static_cast<char>(payload[i] ^ key[i % 4]));
    }

    for (size_t step = 1; step <= 13; step++) {
        ws_start(&wss);

        for (size_t pos = 0; pos < frame.size(); pos += step) {
            nl_ws_process_frame(&wss, frame.data() + pos,
                                std::min(step, frame.size() - pos));
        }

        ASSERT_EQ(ws_frames, 1) << step;
        EXPECT_TRUE(ws_messages[0].first == payload) << step;
        EXPECT_EQ(ws_messages[0].second, 1);
        EXPECT_EQ(wss.step, WS_STEP_START);

        nl_ws_release(&wss);
    }
}

TEST(Websocket, FramesOutOfOrder)
{
    websocket_state wss;
    /* A continuation of nothing */
    const char alone[] = { '\x80', 1, 'a', '\x81', 1, 'b' };
    /* A message that starts while the one before didn't end */
    const char twice[] = { '\x01', 1, 'a', '\x01', 1, 'b', '\x80', 1, 'c' };

    ws_start(&wss);
    nl_ws_process_frame(&wss, alone, sizeof(alone));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_END);

    ws_start(&wss);
    nl_ws_process_frame(&wss, twice, sizeof(twice));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_END);
    EXPECT_TRUE(wss.message == NULL);
    EXPECT_TRUE(wss.data == NULL);
}

/* Frames that are accepted alone, and make more than a message can have */
TEST(Websocket, MessageTooBig)
{
    websocket_state wss;
    const unsigned int max = NL_WS_MAX_PAYLOAD_SIZE;
    const char first[] = { '\x02', 127, 0, 0, 0, 0,
                           static_cast<char>(max >> 24),
                           static_cast<char>(max >> 16),
                           static_cast<char>(max >> 8),
                           static_cast<char>(max) };
    const char second[] = { '\x80', 1, 'a' };
    std::vector<char> payload(1024 * 1024);

    ws_start(&wss);
    nl_ws_process_frame(&wss, first, sizeof(first));

    for (unsigned int sent = 0; sent < max; sent += payload.size()) {
        nl_ws_process_frame(&wss, payload.data(), payload.size());
    }

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_START);
    EXPECT_EQ(wss.message_len, max);

    /* Refused when its length is known */
    nl_ws_process_frame(&wss, second, 2);

    EXPECT_EQ(ws_frames, 0);
    EXPECT_EQ(wss.step, WS_STEP_END);
    EXPECT_TRUE(wss.message == NULL);
    EXPECT_EQ(wss.message_len, 0u);
}

/* What a connection that goes left of a frame and of a message */
TEST(Websocket, Release)
{
    websocket_state wss;
    const char frames[] = { '\x01', 3, 'h', 'e', 'l', '\x00', 4, 'l', 'o' };

    ws_start(&wss);
    nl_ws_process_frame(&wss, frames, sizeof(frames));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_TRUE(wss.message != NULL);
    EXPECT_TRUE(wss.data != NULL);

    nl_ws_release(&wss);

    EXPECT_TRUE(wss.message == NULL);
    EXPECT_TRUE(wss.data == NULL);
    EXPECT_EQ(wss.message_opcode, 0);

    /* Twice is once */
    nl_ws_release(&wss);
}

/*
    A frame that announces a big payload costs what came of it : until
    2026-12-21 the whole payload was allocated at its first byte, so a peer
    that announced 64 MB, sent a byte and left made us take them.
*/
TEST(Websocket, BigFrameCostsWhatCame)
{
    websocket_state wss;
    const unsigned int max = NL_WS_MAX_PAYLOAD_SIZE;
    const char head[]      = { '\x82', 127, 0, 0, 0, 0,
                               static_cast<char>(max >> 24),
                               static_cast<char>(max >> 16),
                               static_cast<char>(max >> 8),
                               static_cast<char>(max), 'x' };
    std::vector<char> payload(100000, 'y');

    ws_start(&wss);
    nl_ws_process_frame(&wss, head, sizeof(head));

    EXPECT_EQ(ws_frames, 0);
    EXPECT_TRUE(wss.data != NULL);
    EXPECT_LE(wss.data_size, 4096u);

    /* It grows with the data */
    nl_ws_process_frame(&wss, payload.data(), payload.size());

    EXPECT_EQ(ws_frames, 0);
    EXPECT_GE(wss.data_size, 100001u);
    EXPECT_LE(wss.data_size, 4u * 100001u);

    nl_ws_release(&wss);

    EXPECT_TRUE(wss.data == NULL);
    EXPECT_EQ(wss.data_size, 0u);
}

/* A small frame takes what it has, a big one that comes at once one allocation */
TEST(Websocket, FrameBufferIsItsSize)
{
    websocket_state wss;
    const char small[] = { '\x01', 3, 'h', 'e', 'l' };

    ws_start(&wss);
    nl_ws_process_frame(&wss, small, sizeof(small));

    /* The first frame of a message, kept : what it had and its final 0 */
    EXPECT_TRUE(wss.message != NULL);
    EXPECT_EQ(wss.message_len, 3u);
    EXPECT_EQ(wss.data_size, 0u);

    nl_ws_release(&wss);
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
