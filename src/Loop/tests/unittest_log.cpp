/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <atomic>
#include <chrono>
#include <string>
#include <thread>
#include <vector>

#include "unittest.h"

#include <nl_netlib.h>
#include <nl_log.h>


static void loglog(void *ctx, void *cb_args, nl_log_lvl_t lvl, const char * tag,
    const char * buffer )
{
    FILE *file_h = (FILE *)cb_args;
    if (file_h) {
        int datelen;
        char date[32];
        time_t log_ts;

        log_ts = time(NULL);
        datelen = strftime(&date[0], 32, "%Y-%m-%d %H:%M:%S - ", localtime(&log_ts));
        fprintf(file_h, "%s\t%s\n", date, buffer);
    }
}

static void *loginit(void *ctx)
{
    const char * tmp_file = "/tmp/test_nl_logging.log";

    FILE *file_h = fopen(tmp_file, "wb");

    fprintf(file_h, "writing stuff\n");

    return file_h;
}

static void logcleanup (void *ctx, void * cb_args)
{
    FILE *file_h = (FILE *)cb_args;

    if (file_h) {
        fprintf(file_h, "clearing log\n");
        fflush(file_h);
        fclose(file_h);
    }
}

TEST(Logger,  Logger)
{
    nl_global *g_net;
    g_net = NL_init();
    int fwd;

    NL_setlogger(NL_LOG_ERROR, loginit, loglog, logcleanup, NULL);

    fwd = NL_logf(NL_LOG_ERROR, "tag", "should %s print", "indeed");
    EXPECT_TRUE(fwd == 1);
    fwd = NL_logf(NL_LOG_INFO, "tag", "should %s print", "not");
    EXPECT_TRUE(fwd == 0);
    fwd = NL_log(NL_LOG_ERROR, "tag", "should print");
    EXPECT_TRUE(fwd == 1);
    fwd = NL_log(NL_LOG_INFO, "tag", "should not print");
    EXPECT_TRUE(fwd == 0);

    /* Which calls the cleanup of the one before : its file is closed once */
    NL_setlogger(NL_LOG_ERROR, NULL, NULL, NULL, NULL);
    NL_destroy(g_net);
}

static void thread_log(void *ctx, void *cb_args, nl_log_lvl_t lvl,
                       const char *tag, const char *buffer)
{
    static_cast<std::string *>(ctx)->append(buffer);
}

// A thread that has no loop logs as the others do : it crashed
TEST(Logger, FromAnotherThread)
{
    nl_global *net = NL_init();
    std::string lines;
    int logged = 0;

    NL_setlogger(NL_LOG_ERROR, NULL, thread_log, NULL, &lines);

    std::thread thread([&] {
        logged = NL_logf(NL_LOG_ERROR, "tag", "from %s", "a thread");
    });
    thread.join();

    NL_setlogger(NL_LOG_ERROR, NULL, NULL, NULL, NULL);
    EXPECT_EQ(NL_log(NL_LOG_ERROR, "tag", "nobody listens"), 0);

    NL_destroy(net);

    EXPECT_EQ(logged, 1);
    EXPECT_EQ(lines, "from a thread");
}

struct log_state {
    std::atomic<int> inside{0};
    std::atomic<int> late{0};
    std::atomic<bool> gone{false};
};

static void slow_log(void *ctx, void *cb_args, nl_log_lvl_t lvl,
                     const char *tag, const char *buffer)
{
    log_state *st = static_cast<log_state *>(ctx);

    st->inside++;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));

    if (st->gone) {
        st->late++;
    }
    st->inside--;
}

static void slow_cleanup(void *ctx, void *cb_args)
{
    log_state *st = static_cast<log_state *>(ctx);

    EXPECT_EQ(st->inside, 0);
    st->gone = true;
}

// Once NL_setlogger() returned, no thread is in the logger there was before
TEST(Logger, ReplacedWhileThreadsLog)
{
    std::atomic<bool> stop{false};
    std::vector<std::thread> threads;

    for (int i = 0; i < 4; i++) {
        threads.emplace_back([&] {
            while (!stop) {
                NL_log(NL_LOG_ERROR, "tag", "a line");
            }
        });
    }

    for (int i = 0; i < 30; i++) {
        log_state st;

        NL_setlogger(NL_LOG_ERROR, NULL, slow_log, slow_cleanup, &st);
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
        NL_setlogger(NL_LOG_ERROR, NULL, NULL, NULL, NULL);

        EXPECT_EQ(st.inside, 0);
        EXPECT_EQ(st.late, 0);
    }

    stop = true;
    for (std::thread &thread : threads) {
        thread.join();
    }
}

static void log_again(void *ctx, void *cb_args, nl_log_lvl_t lvl,
                      const char *tag, const char *buffer)
{
    if ((*static_cast<int *>(ctx))++ == 0) {
        NL_log(NL_LOG_ERROR, "tag", "from the logger");
    }
}

// What prints a line can have something to say itself
TEST(Logger, LogsFromTheLogger)
{
    int calls = 0;

    NL_setlogger(NL_LOG_ERROR, NULL, log_again, NULL, &calls);
    NL_log(NL_LOG_ERROR, "tag", "a line");
    NL_setlogger(NL_LOG_ERROR, NULL, NULL, NULL, NULL);

    EXPECT_EQ(calls, 2);
}
