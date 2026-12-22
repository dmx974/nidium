/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dirent.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <filesystem>
#include <memory>
#include <string>
#include <thread>
#include <vector>

#include "unittest.h"

#include <nl_netlib.h>

#include <Core/Context.h>
#include <Core/Path.h>
#include <Binding/NidiumJS.h>
#include <Binding/JSCodeCache.h>
#include <Core/CacheFiles.h>

using Nidium::Binding::JSCodeCache;
using Nidium::Binding::NidiumJS;

/* A run of an application : its own loop, context and isolate */
class CodeCacheRun
{
public:
    CodeCacheRun(const std::string &dir)
    {
        m_Net     = NL_init();
        m_Context = new Nidium::Core::Context(m_Net);
        m_JS      = m_Context->getNJS();

        if (!dir.empty()) {
            m_JS->setCodeCache(JSCodeCache::Create(dir.c_str()));
        }
    }

    ~CodeCacheRun()
    {
        delete m_Context;
        NL_destroy(m_Net);
    }

    JSCodeCache *cache()
    {
        return m_JS->getCodeCache();
    }

    /* What a file given to load() is */
    bool load(const std::string &source, const char *file = "test.js")
    {
        return m_JS->LoadScriptContent(source.data(), source.size(), file,
                                       true) == 1;
    }

    /* What an expression evaluates to, as a string */
    std::string eval(const char *expression)
    {
        char *ret = m_JS->LoadScriptContentAndGetResult(
            expression, strlen(expression), "(eval)");
        std::string str = ret ? ret : "";

        free(ret);

        return str;
    }

    /* Writes what waits */
    void flush()
    {
        v8::Isolate *cx = m_JS->getJSContext();

        if (this->cache()) {
            this->cache()->flush(cx, true);
        }
    }

    nl_global *m_Net;
    Nidium::Core::Context *m_Context;
    NidiumJS *m_JS;
};

static std::string TestDir(const char *name)
{
    std::string dir = std::string("codecache-") + name + "-"
                      + std::to_string(getpid()) + "/";

    Nidium::Core::Path::Makedirs(dir.c_str());

    return dir;
}

static std::vector<std::string> Files(const std::string &dir)
{
    std::vector<std::string> files;
    DIR *d = opendir(dir.c_str());

    if (!d) {
        return files;
    }

    while (struct dirent *entry = readdir(d)) {
        if (entry->d_name[0] != '.') {
            files.push_back(dir + entry->d_name);
        }
    }

    closedir(d);

    return files;
}

static void RemoveDir(const std::string &dir)
{
    for (const std::string &file : Files(dir)) {
        remove(file.c_str());
    }

    rmdir(dir.c_str());
}

/* |size| bytes of functions, told apart by |id|, called if |calls| */
static std::string Source(size_t size, int id, bool calls = false)
{
    std::string source = "/* " + std::to_string(id) + " */\n";
    int i              = 0;

    for (; source.size() < size; i++) {
        std::string n = std::to_string(i);

        source += "function f" + n + "(a, b) { var x = a + b * " + n
                  + "; if (x > 10) { return [x, a, b].map(function (v) { "
                    "return v * 2; }); } return { x: x, y: 'n" + n + "' }; }\n";
    }

    for (int j = 0; calls && j < i; j++) {
        source += "f" + std::to_string(j) + "(" + std::to_string(j) + ", 3);";
    }

    return source;
}

static double Micros(std::chrono::steady_clock::time_point since)
{
    return std::chrono::duration<double, std::micro>(
               std::chrono::steady_clock::now() - since)
        .count();
}

/*
    What a miss, a write and a hit cost against compiling, by size of source.
    Run with --gtest_also_run_disabled_tests --gtest_filter=CodeCache.DISABLED_Bench
*/
TEST(CodeCache, DISABLED_Bench)
{
    static const size_t sizes[] = { 200, 500, 1000, 2000, 20000 };

    for (int calls = 0; calls < 2; calls++)
    for (size_t size : sizes) {
        int count       = size >= 20000 ? 50 : 300;
        std::string dir = TestDir("bench");
        double compile = 0, miss = 0, write = 0, hit = 0;

        {
            CodeCacheRun run("");
            v8::HandleScope scope(run.m_JS->getJSContext());

            for (int i = 0; i < count; i++) {
                std::string source = Source(size, i, calls);
                auto t             = std::chrono::steady_clock::now();

                EXPECT_TRUE(run.load(source));
                compile += Micros(t);
            }
        }
        {
            CodeCacheRun run(dir);
            v8::HandleScope scope(run.m_JS->getJSContext());

            for (int i = 0; i < count; i++) {
                std::string source = Source(size, i, calls);
                auto t             = std::chrono::steady_clock::now();

                EXPECT_TRUE(run.load(source));
                miss += Micros(t);
            }

            auto t = std::chrono::steady_clock::now();
            run.cache()->flush(run.m_JS->getJSContext(), true);
            write += Micros(t);
        }
        {
            CodeCacheRun run(dir);
            v8::HandleScope scope(run.m_JS->getJSContext());

            for (int i = 0; i < count; i++) {
                std::string source = Source(size, i, calls);
                auto t             = std::chrono::steady_clock::now();

                EXPECT_TRUE(run.load(source));
                hit += Micros(t);
            }
        }

        printf("%s %6zu bytes: compile %.1f us, miss %.1f us + write %.1f us, "
               "hit %.1f us\n",
               calls ? "called" : "      ", size, compile / count, miss / count, write / count, hit / count);

        RemoveDir(dir);
    }
}

/* A source over JSCodeCache::kMinSize, which sets |result| to |value| */
static std::string Program(const char *value)
{
    std::string source = Source(JSCodeCache::kMinSize + 200, 0, true);

    return source + "\nvar result = f1(1, 2).x + ':' + '" + value + "';\n";
}

static void Truncate(const std::string &file)
{
    FILE *fd = fopen(file.c_str(), "rb");
    ASSERT_TRUE(fd != nullptr);
    std::string bytes(4096, '\0');
    bytes.resize(fread(&bytes[0], 1, bytes.size(), fd));
    fclose(fd);

    fd = fopen(file.c_str(), "wb");
    fwrite(bytes.data(), 1, bytes.size() / 2, fd);
    fclose(fd);
}

static void Alter(const std::string &file)
{
    FILE *fd = fopen(file.c_str(), "r+b");
    ASSERT_TRUE(fd != nullptr);
    fseek(fd, 40, SEEK_SET);
    int c = fgetc(fd);
    fseek(fd, 40, SEEK_SET);
    fputc(c ^ 0x5a, fd);
    fclose(fd);
}

TEST(CodeCache, SecondRunReadsWhatTheFirstWrote)
{
    std::string dir = TestDir("second");

    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("a")));
        EXPECT_EQ(run.eval("result"), "3:a");
        /* Not before it waited for kDelayMs */
        run.cache()->flush(run.m_JS->getJSContext());
        EXPECT_EQ(Files(dir).size(), 0u);
        run.flush();
        EXPECT_EQ(run.cache()->stats().written, 1u);
        EXPECT_EQ(run.cache()->stats().consumed, 0u);
    }
    EXPECT_EQ(Files(dir).size(), 1u);
    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("a")));
        EXPECT_EQ(run.eval("result"), "3:a");
        run.flush();
        EXPECT_EQ(run.cache()->stats().consumed, 1u);
        EXPECT_EQ(run.cache()->stats().written, 0u);
    }

    RemoveDir(dir);
}

TEST(CodeCache, AnEditedSourceRunsItsNewCode)
{
    std::string dir = TestDir("edited");

    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("a")));
        run.flush();
    }
    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("b")));
        EXPECT_EQ(run.eval("result"), "3:b");
        run.flush();
        EXPECT_EQ(run.cache()->stats().consumed, 0u);
        EXPECT_EQ(run.cache()->stats().written, 1u);
    }
    EXPECT_EQ(Files(dir).size(), 2u);

    RemoveDir(dir);
}

/* A file cut, changed, or that V8 refuses : compiled, written again */
TEST(CodeCache, ABadFileIsIgnoredAndMadeAgain)
{
    std::string dir = TestDir("bad");

    for (int bad = 0; bad < 3; bad++) {
        {
            CodeCacheRun run(dir);
            v8::HandleScope scope(run.m_JS->getJSContext());

            if (bad == 2) {
                /* Its own check is right : V8 has to refuse it */
                std::string source = Program("a");

                run.cache()->put(source, 's', std::string(600, 'x'));
            } else {
                EXPECT_TRUE(run.load(Program("a")));
            }
            run.flush();
        }

        std::vector<std::string> files = Files(dir);
        ASSERT_EQ(files.size(), 1u);

        if (bad == 0) {
            Truncate(files[0]);
        } else if (bad == 1) {
            Alter(files[0]);
        }

        {
            CodeCacheRun run(dir);
            v8::HandleScope scope(run.m_JS->getJSContext());

            EXPECT_TRUE(run.load(Program("a")));
            EXPECT_EQ(run.eval("result"), "3:a");
            run.flush();
            EXPECT_EQ(run.cache()->stats().rejected, 1u) << bad;
            EXPECT_EQ(run.cache()->stats().consumed, 0u) << bad;
            EXPECT_EQ(run.cache()->stats().written, 1u) << bad;
        }
        {
            CodeCacheRun run(dir);
            v8::HandleScope scope(run.m_JS->getJSContext());

            EXPECT_TRUE(run.load(Program("a")));
            EXPECT_EQ(run.eval("result"), "3:a");
            EXPECT_EQ(run.cache()->stats().consumed, 1u) << bad;
        }

        RemoveDir(dir);
        Nidium::Core::Path::Makedirs(dir.c_str());
    }

    RemoveDir(dir);
}

/* What can't be written changes nothing for the application */
TEST(CodeCache, AFileThatCantBeWritten)
{
    std::string dir = TestDir("unwritable");
    std::string file;

    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("a")));
        run.flush();
    }

    ASSERT_EQ(Files(dir).size(), 1u);
    file = Files(dir)[0];
    remove(file.c_str());
    /*
        A directory where the file would go, with something in it : on POSIX
        the cache opens it as a file it can't read, and remove() takes an
        empty directory away
    */
    Nidium::Core::Path::Makedirs((file + "/").c_str());

    if (FILE *kept = fopen((file + "/kept").c_str(), "wb")) {
        fclose(kept);
    }

    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.load(Program("a")));
        EXPECT_EQ(run.eval("result"), "3:a");
        run.flush();
        EXPECT_EQ(run.cache()->stats().written, 0u);
    }

    remove((file + "/kept").c_str());
    rmdir(file.c_str());
    RemoveDir(dir);
}

/* Strings that aren't files, and small files */
TEST(CodeCache, WhatIsntKept)
{
    std::string dir = TestDir("strings");

    {
        CodeCacheRun run(dir);
        v8::Isolate *cx = run.m_JS->getJSContext();
        v8::HandleScope scope(cx);
        std::string source = Program("a");

        /* Not a file */
        EXPECT_EQ(run.m_JS->LoadScriptContent(source.data(), source.size(),
                                              "(string)"),
                  1);
        EXPECT_EQ(run.eval((source + "result").c_str()), "3:a");
        /* Too small */
        EXPECT_TRUE(run.load("var small = 1;"));
        run.flush();
        EXPECT_EQ(run.cache()->stats().written, 0u);
    }
    EXPECT_EQ(Files(dir).size(), 0u);

    RemoveDir(dir);
}

/* What is written at once has a limit : the thread of the isolate writes */
TEST(CodeCache, AFlushHasABudget)
{
    std::string dir = TestDir("budget");

    {
        CodeCacheRun run(dir);
        v8::Isolate *cx = run.m_JS->getJSContext();
        v8::HandleScope scope(cx);

        /* Code waits before it's written : nothing is due yet */
        EXPECT_TRUE(run.load(Source(JSCodeCache::kMinSize + 200, 0)));
        EXPECT_FALSE(run.cache()->flush(cx));
        EXPECT_EQ(run.cache()->stats().written, 0u);

        /* Nothing waits anymore, and one write is already over the budget */
        run.cache()->setDelay(0);
        run.cache()->setBudget(0);

        for (int i = 1; i < 5; i++) {
            EXPECT_TRUE(run.load(Source(JSCodeCache::kMinSize + 200, i)));
        }

        /* A file per call, which says that more is left until the last one */
        for (int i = 0; i < 5; i++) {
            EXPECT_EQ(run.cache()->flush(cx), i < 4);
            EXPECT_EQ(run.cache()->stats().written,
                      static_cast<uint64_t>(i + 1));
        }

        EXPECT_FALSE(run.cache()->flush(cx));
        EXPECT_EQ(run.cache()->stats().written, 5u);
    }
    EXPECT_EQ(Files(dir).size(), 5u);

    RemoveDir(dir);
}

/* |size| bytes, written |minutes| ago */
static void MakeFile(const std::string &path, size_t size, int minutes)
{
    std::string bytes(size, 'x');
    FILE *fd = fopen(path.c_str(), "wb");

    ASSERT_TRUE(fd != nullptr);
    fwrite(bytes.data(), 1, bytes.size(), fd);
    fclose(fd);

    std::error_code err;

    std::filesystem::last_write_time(
        std::filesystem::path(path),
        std::filesystem::file_time_type::clock::now()
            - std::chrono::minutes(minutes),
        err);
    ASSERT_FALSE(err);
}

static bool Exists(const std::string &path)
{
    return access(path.c_str(), F_OK) == 0;
}

/* Over its cap, the directory loses the files written the longest ago */
TEST(CodeCache, TheDirectoryHasACap)
{
    std::string dir = TestDir("cap");
    auto file       = [&dir](int i) {
        return dir + "00000000000000000000000000000" + std::to_string(i)
               + "s.v8";
    };

    /* Ten files of the cache of 1000 bytes, the first one the oldest */
    for (int i = 0; i < 10; i++) {
        MakeFile(file(i), 1000, 100 - i);
    }
    /* What a writer that ended left, what one is writing, and another file */
    MakeFile(dir + "left.v8.1.tmp", 10, 60);
    MakeFile(dir + "written.v8.2.tmp", 10, 0);
    MakeFile(dir + "other.txt", 50000, 500);

    /* Under the cap : only what was left goes */
    JSCodeCache::Trim(dir, 10000);
    EXPECT_EQ(Files(dir).size(), 12u);
    EXPECT_FALSE(Exists(dir + "left.v8.1.tmp"));

    /* Over it : the oldest go until three quarters of the cap are left */
    JSCodeCache::Trim(dir, 6000);

    for (int i = 0; i < 10; i++) {
        EXPECT_EQ(Exists(file(i)), i >= 6) << "file " << i;
    }
    EXPECT_TRUE(Exists(dir + "written.v8.2.tmp"));
    EXPECT_TRUE(Exists(dir + "other.txt"));

    /* Nothing more goes once it's under */
    JSCodeCache::Trim(dir, 6000);
    EXPECT_EQ(Files(dir).size(), 6u);

    RemoveDir(dir);
}

/* The files the caches are made of : several threads make the same ones at the same time */
TEST(CacheFiles, WrittenAndReadByThreads)
{
    namespace CacheFiles = Nidium::Core::CacheFiles;

    std::string dir = TestDir("threads");
    std::vector<std::thread> threads;
    std::atomic<int> wrong{ 0 }, read{ 0 };

    EXPECT_EQ(CacheFiles::Directory(dir.c_str()), dir);
    EXPECT_NE(CacheFiles::Name("a", 1, "1", 'g', ".gpu"), CacheFiles::Name("a", 1, "2", 'g', ".gpu"));
    EXPECT_NE(CacheFiles::Name("a", 1, "1", 'g', ".gpu"), CacheFiles::Name("a", 1, "1", 'h', ".gpu"));

    for (int t = 0; t < 4; t++) {
        threads.emplace_back([&] {
            for (int i = 0; i < 100; i++) {
                const std::string key  = "key " + std::to_string(i % 10);
                const std::string file = dir + CacheFiles::Name(key.data(), key.size(), "", 'g', ".gpu");
                const std::string made = key + std::string(5000, 'x');
                std::unique_ptr<uint8_t[]> data;
                size_t length = 0;

                switch (CacheFiles::Read(file, &data, &length)) {
                    case CacheFiles::kRead_Bad:
                        wrong++;
                        break;
                    case CacheFiles::kRead_Done:
                        read++;
                        wrong += std::string(reinterpret_cast<char *>(data.get()), length) != made;
                        break;
                    case CacheFiles::kRead_Missing:
                        break;
                }
                CacheFiles::Write(file, made.data(), made.size());
            }
        });
    }
    for (std::thread &thread : threads) {
        thread.join();
    }

    EXPECT_EQ(wrong, 0);
    EXPECT_GT(read, 0);
    /* Nothing is left of the writes */
    EXPECT_EQ(Files(dir).size(), 10u);

    RemoveDir(dir);
}

TEST(CodeCache, Disabled)
{
    std::string dir = TestDir("disabled");

    setenv("NIDIUM_NO_CODE_CACHE", "1", 1);
    {
        CodeCacheRun run(dir);
        v8::HandleScope scope(run.m_JS->getJSContext());

        EXPECT_TRUE(run.cache() == nullptr);
        EXPECT_TRUE(run.load(Program("a")));
        EXPECT_EQ(run.eval("result"), "3:a");
    }
    unsetenv("NIDIUM_NO_CODE_CACHE");
    EXPECT_EQ(Files(dir).size(), 0u);

    RemoveDir(dir);
}
