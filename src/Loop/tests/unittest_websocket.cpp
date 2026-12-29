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

#include <nl_netlib.h>
#include <nl_websocket.h>

#ifndef _WIN32
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#endif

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

/*
    A state whose socket is one end of a connection : what it sends is read
    from the other
*/
struct ws_pair {
    nl_global *net;
    websocket_state wss;
    int fd = -1;

    explicit ws_pair(int isclient) : net(NL_init())
    {
        struct sockaddr_in addr;
        socklen_t len = sizeof(addr);
        int listener  = static_cast<int>(socket(AF_INET, SOCK_STREAM, 0));
        int accepted;

        memset(&addr, 0, sizeof(addr));
        addr.sin_family      = AF_INET;
        addr.sin_addr.s_addr = inet_addr("127.0.0.1");

        /* Any port that is free */
        EXPECT_EQ(bind(listener, (struct sockaddr *)&addr, sizeof(addr)), 0);
        EXPECT_EQ(listen(listener, 1), 0);
        EXPECT_EQ(getsockname(listener, (struct sockaddr *)&addr, &len), 0);

        fd = static_cast<int>(socket(AF_INET, SOCK_STREAM, 0));
        EXPECT_EQ(connect(fd, (struct sockaddr *)&addr, sizeof(addr)), 0);
        accepted = static_cast<int>(accept(listener, NULL, NULL));
        sclose(listener);

        nl_ws_init(&wss, isclient);
        wss.on_frame             = ws_on_frame;
        wss.socket               = NL_socket_new(NL_SOCKET_PT_TCP, accepted, net);
        wss.socket->states.state = NL_SOCKET_ST_ONLINE;
        wss.socket->states.type  = NL_SOCKET_TP_CLIENT;
        ws_frames                = 0;
        ws_messages.clear();
    }

    ~ws_pair()
    {
        nl_ws_release(&wss);
        if (wss.socket) {
            nl_socket_destroy(wss.socket);
        }
        sclose(fd);
        NL_destroy(net);
    }

    void receive(const std::string &data)
    {
        nl_ws_process_frame(&wss, data.data(), data.size());
    }

    /* All it sent : read until the end of what it sends, so only once */
    std::string sent()
    {
        std::string all;
        char data[512];
        int len;

        shutdown(wss.socket->s.fd, 1 /* SHUT_WR, SD_SEND */);
        while ((len = static_cast<int>(recv(fd, data, sizeof(data), 0))) > 0) {
            all.append(data, len);
        }

        return all;
    }
};

/* What the server answers to |data|, given whole, then byte by byte */
static std::string ws_answer(const std::string &data)
{
    std::string answers[2];

    for (int cut = 0; cut < 2; cut++) {
        ws_pair server(0);

        for (size_t pos = 0; pos < data.size(); pos += cut ? 1 : data.size()) {
            server.receive(data.substr(pos, cut ? 1 : data.size()));
        }
        answers[cut] = server.sent();
    }
    EXPECT_EQ(answers[0], answers[1]);

    return answers[0];
}

static std::string ws_closed(int code)
{
    return std::string("\x88\x02", 2) + static_cast<char>(code >> 8)
           + static_cast<char>(code & 0xFF);
}

static std::string ws_text(const std::string &text, char start = '\x81')
{
    return std::string(1, start) + static_cast<char>(text.size()) + text;
}

/* The answer has what the ping had (RFC 6455, 5.5.3) */
TEST(Websocket, PongHasThePayloadOfThePing)
{
    EXPECT_EQ(ws_answer(std::string("\x89\x02hi", 4)), std::string("\x8a\x02hi", 4));
    EXPECT_EQ(ws_answer(std::string("\x89\x00", 2)), std::string("\x8a\x00", 2));

    /* The longest one */
    std::string most(125, 'p');
    EXPECT_EQ(ws_answer(ws_text(most, '\x89')), ws_text(most, '\x8a'));

    /* Masked by a client */
    ws_pair client(1);

    client.receive(std::string("\x89\x05hello", 7));
    std::string pong = client.sent();

    ASSERT_EQ(pong.size(), 11u);
    EXPECT_EQ(pong.substr(0, 2), "\x8a\x85");
    for (int i = 0; i < 5; i++) {
        EXPECT_EQ(pong[6 + i] ^ pong[2 + i % 4], "hello"[i]);
    }
}

/* Answered with its code, once, and nothing is read after it */
TEST(Websocket, CloseIsAnsweredWithItsCode)
{
    {
        ws_pair closed(0);

        closed.receive(std::string("\x88\x04\x03\xe8ok\x81\x01x", 9));
        EXPECT_EQ(closed.wss.step, WS_STEP_END);
        closed.receive(ws_text("y") + ws_text("", '\x88'));

        EXPECT_EQ(ws_frames, 0);
        EXPECT_EQ(closed.sent(), ws_closed(1000));
    }

    EXPECT_EQ(ws_answer(ws_text("", '\x88')), std::string("\x88\x00", 2));
}

TEST(Websocket, RefusedFrames)
{
    /* Reserved bits, opcodes that don't exist, control frames in parts */
    for (int start : { 0xC1, 0xA1, 0x91, 0x83, 0x87, 0x8B, 0x8F, 0x09, 0x0A, 0x08 }) {
        EXPECT_EQ(ws_answer(std::string(1, static_cast<char>(start)) + "\x01x"), ws_closed(1002)) << start;
    }
    /* Nothing to continue, and a message in another one */
    EXPECT_EQ(ws_answer(ws_text("x", '\x80')), ws_closed(1002));
    EXPECT_EQ(ws_answer(ws_text("x", '\x01') + ws_text("y")), ws_closed(1002));
    /* A control frame that is too long, a message that is */
    EXPECT_EQ(ws_answer(std::string("\x89\x7e\x00\x7e", 4)), ws_closed(1002));
    EXPECT_EQ(ws_answer(std::string("\x82\x7f\x00\x00\x00\x00\xff\xff\xff\xff", 10)), ws_closed(1009));
    EXPECT_EQ(ws_answer(std::string("\x82\x7f\x00\x00\x00\x01\x00\x00\x00\x00", 10)), ws_closed(1009));
}

TEST(Websocket, Utf8)
{
    /* The limits of each length */
    for (const char *text : { "", "abcdefghijklmnop", "\x7f", "\xc2\x80", "\xdf\xbf", "\xe0\xa0\x80",
                              "\xed\x9f\xbf", "\xee\x80\x80", "\xef\xbf\xbf", "\xf0\x90\x80\x80",
                              "\xf4\x8f\xbf\xbf", "abcdefgh\xce\xba" }) {
        EXPECT_EQ(ws_answer(ws_text(text)), "") << text;
        /* Cut in two frames, with a ping between them that isn't a text */
        for (size_t cut = 0; cut <= strlen(text); cut++) {
            EXPECT_EQ(ws_answer(ws_text(std::string(text, cut), '\x01') + ws_text("\xff", '\x89')
                                + ws_text(text + cut, '\x80')),
                      ws_text("\xff", '\x8a')) << text << " cut at " << cut;
        }
    }

    /* Too long for what they say, surrogates, after the last one, alone, not ended */
    for (const char *text : { "\x80", "\xc0\x80", "\xc1\xbf", "\xe0\x9f\xbf", "\xed\xa0\x80", "\xf0\x8f\xbf\xbf",
                              "\xf4\x90\x80\x80", "\xf5\x80\x80\x80", "\xff", "\xce", "\xe2\x82", "\xf0\x9f\x98",
                              "abcdefgh\xce", "\xce" "a" }) {
        EXPECT_EQ(ws_answer(ws_text(text)), ws_closed(1007)) << text;
        /* Bytes are bytes */
        EXPECT_EQ(ws_answer(ws_text(text, '\x82')), "") << text;
    }
}

/* A client masks what the server gets : it's checked once unmasked */
TEST(Websocket, Utf8Masked)
{
    const std::string text = "ab\xc3\xa9 \xf0\x9f\x98\x80!";
    const char key[4]      = { '\x81', '\xff', '\x7f', '\xc0' };
    std::string frame      = { '\x81', static_cast<char>(0x80 | text.size()) };

    frame.append(key, 4);
    for (size_t i = 0; i < text.size(); i++) {
        frame += static_cast<char>(text[i] ^ key[i % 4]);
    }

    EXPECT_EQ(ws_answer(frame), "");
    ASSERT_EQ(ws_messages.size(), 1u);
    EXPECT_EQ(ws_messages[0].first, text);
}

TEST(Websocket, CloseCodes)
{
    auto close = [](int code, const std::string &reason) {
        return ws_text(ws_closed(code).substr(2) + reason, '\x88');
    };

    for (int code : { 1000, 1003, 1007, 1014, 3000, 4999 }) {
        EXPECT_EQ(ws_answer(close(code, "why")), ws_closed(code)) << code;
    }
    for (int code : { 0, 999, 1004, 1005, 1006, 1015, 1016, 2999, 5000, 65535 }) {
        EXPECT_EQ(ws_answer(close(code, "why")), ws_closed(1002)) << code;
    }
    EXPECT_EQ(ws_answer(ws_text("x", '\x88')), ws_closed(1002));
    EXPECT_EQ(ws_answer(close(1000, "\xce")), ws_closed(1007));
}
