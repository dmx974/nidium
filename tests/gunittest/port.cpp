/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    What nidium asks of POSIX is the same wherever it runs : on Windows these are the
    functions of src/Port/windows, elsewhere the ones of the system, and the same tests
    pass on both.
*/
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <string>

#include "unittest.h"

namespace {

/* A directory of its own, with the '/' that ends it */
std::string TempDir()
{
    char name[] = "/tmp/nidium-port-XXXXXX";
    char *made  = mkdtemp(name);

    return made ? std::string(made) + "/" : std::string();
}

bool WriteFile(const std::string &path, const std::string &content)
{
    FILE *file = fopen(path.c_str(), "wb");

    if (!file) {
        return false;
    }

    bool ok = fwrite(content.data(), 1, content.size(), file) == content.size();

    return fclose(file) == 0 && ok;
}

std::string ReadFile(const std::string &path)
{
    std::string content;
    FILE *file = fopen(path.c_str(), "rb");
    char buffer[256];

    if (!file) {
        return "(no file)";
    }

    for (size_t got; (got = fread(buffer, 1, sizeof(buffer), file)) > 0;) {
        content.append(buffer, got);
    }

    fclose(file);

    return content;
}

} // namespace

TEST(Port, MkdtempMakesADirectoryNobodyHas)
{
    std::string first = TempDir(), second = TempDir();
    struct stat st;

    ASSERT_FALSE(first.empty());
    ASSERT_FALSE(second.empty());
    EXPECT_NE(first, second);
    EXPECT_EQ(first.find("XXXXXX"), std::string::npos);

    /* With and without the '/' that ends it */
    EXPECT_EQ(stat(first.c_str(), &st), 0);
    EXPECT_TRUE(S_ISDIR(st.st_mode));
    EXPECT_EQ(stat(first.substr(0, first.size() - 1).c_str(), &st), 0);
    EXPECT_TRUE(S_ISDIR(st.st_mode));

#if defined(_WIN32) || defined(__linux__)
    /*
        A template that doesn't end with six X is refused, as POSIX allows.
        Not everywhere : the BSDs, macOS included, replace the X there are
        at its end, none here, and make a directory of that name
    */
    char bad[] = "/tmp/nidium-port-XXXXX-";

    errno = 0;
    EXPECT_EQ(mkdtemp(bad), nullptr);
    EXPECT_EQ(errno, EINVAL);
#endif

    EXPECT_EQ(rmdir(first.c_str()), 0);
    EXPECT_EQ(rmdir(second.c_str()), 0);
}

TEST(Port, PreadLeavesThePlaceOfTheFile)
{
    std::string dir  = TempDir();
    std::string path = dir + "file";
    char buffer[8];

    ASSERT_TRUE(WriteFile(path, "0123456789"));

    int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);

    ASSERT_GE(fd, 0);

    ASSERT_EQ(read(fd, buffer, 2), 2);
    EXPECT_EQ(std::string(buffer, 2), "01");

    ASSERT_EQ(pread(fd, buffer, 4, 6), 4);
    EXPECT_EQ(std::string(buffer, 4), "6789");

    /* The next read goes on from where the one before ended */
    ASSERT_EQ(read(fd, buffer, 2), 2);
    EXPECT_EQ(std::string(buffer, 2), "23");

    /* Less than asked at the end, nothing after it */
    ASSERT_EQ(pread(fd, buffer, 4, 8), 2);
    EXPECT_EQ(std::string(buffer, 2), "89");
    EXPECT_EQ(pread(fd, buffer, 4, 10), 0);
    EXPECT_EQ(pread(fd, buffer, 4, 1000), 0);

    ASSERT_EQ(read(fd, buffer, 2), 2);
    EXPECT_EQ(std::string(buffer, 2), "45");

    close(fd);

    errno = 0;
    EXPECT_EQ(pread(-1, buffer, 4, 0), -1);
    EXPECT_EQ(errno, EBADF);

    EXPECT_EQ(unlink(path.c_str()), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}

TEST(Port, RenameReplacesTheFileThereIs)
{
    std::string dir = TempDir();
    std::string from = dir + "from", to = dir + "to";
    struct stat st;

    ASSERT_TRUE(WriteFile(from, "new"));
    ASSERT_TRUE(WriteFile(to, "old, and longer"));

    EXPECT_EQ(rename(from.c_str(), to.c_str()), 0);
    EXPECT_EQ(ReadFile(to), "new");
    EXPECT_NE(stat(from.c_str(), &st), 0);

    /* A name nobody has */
    ASSERT_TRUE(WriteFile(from, "another"));
    EXPECT_EQ(rename(from.c_str(), (dir + "free").c_str()), 0);
    EXPECT_EQ(ReadFile(dir + "free"), "another");

    errno = 0;
    EXPECT_EQ(rename((dir + "missing").c_str(), to.c_str()), -1);
    EXPECT_EQ(errno, ENOENT);
    EXPECT_EQ(ReadFile(to), "new");

    EXPECT_EQ(unlink(to.c_str()), 0);
    EXPECT_EQ(unlink((dir + "free").c_str()), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}

TEST(Port, FutimensSetsTheTimesOfAFileOpenedToBeRead)
{
    std::string dir  = TempDir();
    std::string path = dir + "file";
    struct stat st;

    ASSERT_TRUE(WriteFile(path, "content"));

    int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);

    ASSERT_GE(fd, 0);

    /* 2001-09-09 01:46:40 UTC */
    struct timespec times[2];

    times[0].tv_sec  = 1000000000;
    times[0].tv_nsec = 0;
    times[1]         = times[0];

    ASSERT_EQ(futimens(fd, times), 0);
    ASSERT_EQ(fstat(fd, &st), 0);
    EXPECT_EQ(static_cast<long long>(st.st_mtime), 1000000000ll);

    /* Now */
    ASSERT_EQ(futimens(fd, NULL), 0);
    ASSERT_EQ(fstat(fd, &st), 0);
    EXPECT_LE(llabs(static_cast<long long>(st.st_mtime) - static_cast<long long>(time(NULL))), 5ll);

    /* What the file has is what it had */
    close(fd);
    EXPECT_EQ(ReadFile(path), "content");

    ASSERT_EQ(stat(path.c_str(), &st), 0);
    EXPECT_LE(llabs(static_cast<long long>(st.st_mtime) - static_cast<long long>(time(NULL))), 5ll);

    errno = 0;
    EXPECT_EQ(futimens(-1, NULL), -1);
    EXPECT_EQ(errno, EBADF);

    EXPECT_EQ(unlink(path.c_str()), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}

TEST(Port, APrivateMapOfAFileIsACopy)
{
    std::string dir  = TempDir();
    std::string path = dir + "file";

    ASSERT_TRUE(WriteFile(path, "abcdefgh, and what follows"));

    int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);

    ASSERT_GE(fd, 0);

    char *map = static_cast<char *>(mmap(NULL, 8, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, 0));

    ASSERT_NE(map, static_cast<char *>(MAP_FAILED));
    close(fd);

    EXPECT_EQ(std::string(map, 8), "abcdefgh");

    /* Written for the one that mapped it only */
    map[0] = 'X';
    EXPECT_EQ(ReadFile(path), "abcdefgh, and what follows");

    /* The file can be replaced and removed meanwhile : what was mapped stays */
    ASSERT_TRUE(WriteFile(dir + "other", "12345678"));
    EXPECT_EQ(rename((dir + "other").c_str(), path.c_str()), 0);
    EXPECT_EQ(unlink(path.c_str()), 0);
    EXPECT_EQ(std::string(map, 8), "Xbcdefgh");

    EXPECT_EQ(munmap(map, 8), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}

TEST(Port, TruncateCutsAFileOrMakesItLonger)
{
    std::string dir  = TempDir();
    std::string path = dir + "file";
    struct stat st;

    ASSERT_TRUE(WriteFile(path, "0123456789"));

    ASSERT_EQ(truncate(path.c_str(), 4), 0);
    EXPECT_EQ(ReadFile(path), "0123");

    /* What is added is zeros */
    ASSERT_EQ(truncate(path.c_str(), 6), 0);
    EXPECT_EQ(ReadFile(path), std::string("0123\0\0", 6));

    ASSERT_EQ(truncate(path.c_str(), 0), 0);
    ASSERT_EQ(stat(path.c_str(), &st), 0);
    EXPECT_EQ(st.st_size, 0);

    errno = 0;
    EXPECT_EQ(truncate((dir + "missing").c_str(), 0), -1);
    EXPECT_EQ(errno, ENOENT);

    EXPECT_EQ(unlink(path.c_str()), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}

TEST(Port, UtimensatSetsTheTimesOfAPath)
{
    std::string dir  = TempDir();
    std::string path = dir + "file";
    struct stat st;

    ASSERT_TRUE(WriteFile(path, "content"));

    struct timespec times[2];

    times[0].tv_sec  = 1000000000;
    times[0].tv_nsec = 0;
    times[1]         = times[0];

    ASSERT_EQ(utimensat(AT_FDCWD, path.c_str(), times, 0), 0);
    ASSERT_EQ(stat(path.c_str(), &st), 0);
    EXPECT_EQ(static_cast<long long>(st.st_mtime), 1000000000ll);
    EXPECT_EQ(ReadFile(path), "content");

    ASSERT_EQ(utimensat(AT_FDCWD, path.c_str(), NULL, 0), 0);
    ASSERT_EQ(stat(path.c_str(), &st), 0);
    EXPECT_LE(llabs(static_cast<long long>(st.st_mtime) - static_cast<long long>(time(NULL))), 5ll);

    errno = 0;
    EXPECT_EQ(utimensat(AT_FDCWD, (dir + "missing").c_str(), times, 0), -1);
    EXPECT_EQ(errno, ENOENT);

    EXPECT_EQ(unlink(path.c_str()), 0);
    EXPECT_EQ(rmdir(dir.c_str()), 0);
}
