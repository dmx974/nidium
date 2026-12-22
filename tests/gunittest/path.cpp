/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <sys/stat.h>
#include <string>

#include <gtest/gtest.h>

#include <Core/Path.h>
#include <IO/NFSStream.h>
#include <IO/FileStream.h>
#include <Net/HTTPStream.h>

#ifdef __APPLE__
#define TEST_DIR "/private/tmp/"
#define TEST_DIR_NAME "private/tmp/"
#define TEST_DIR_DEPTH "../../"
#elif defined(_WIN32)
// /tmp is the directory of the current drive
#define TEST_ROOT "C:/"
#define TEST_DIR "C:/tmp/"
#define TEST_DIR_NAME "tmp/"
#define TEST_DIR_DEPTH "../"
#else
#define TEST_DIR "/tmp/"
#define TEST_DIR_NAME "tmp/"
#define TEST_DIR_DEPTH "../"
#endif

#ifndef TEST_ROOT
#define TEST_ROOT "/"
#endif

#define TEST_DIR_OUTSIDE "/foo/bar/"
#define TEST_HOST "www.example.com"
#define TEST_URL "http://" TEST_HOST "/"
#define TEST_FILE "test_file"
#define TEST_PREFIX "nvfs://"
#define USER_STREAM_BASE_DIR "/tmp/"

#define TEST_ABS_FILE TEST_DIR TEST_FILE
#define TEST_ABS_OUTSIDE_FILE TEST_DIR_OUTSIDE TEST_FILE
#define TEST_REL_FILE TEST_FILE
#define TEST_REL_OUTSIDE_FILE TEST_DIR_DEPTH TEST_FILE
#define TEST_URL_FILE TEST_URL TEST_FILE
#define TEST_URL_DIR TEST_URL "tmp/"
#define TEST_PREFIX_FILE TEST_PREFIX TEST_FILE

using Nidium::Core::Path;

/*
    Class for testing prefixed stream with a base dir different than "/"
*/
class UserStream : public Nidium::IO::FileStream
{
  public:
    explicit UserStream(const char *location) :
        Nidium::IO::FileStream(location)
    {
    }

    static Nidium::IO::Stream *CreateStream(const char *location) {
        return new UserStream(location);
    }

    static bool AllowLocalFileStream() {
        return true;
    }

    static bool AllowSyncStream() {
        return true;
    }

    static const char *GetBaseDir() {
        return USER_STREAM_BASE_DIR;
    }
};

TEST(Path, RegisterScheme)
{
    Path::RegisterScheme(SCHEME_DEFINE("file://",    Nidium::IO::FileStream,    false), true); // default
    Path::RegisterScheme(SCHEME_DEFINE("http://",    Nidium::Net::HTTPStream,   true));
    Path::RegisterScheme(SCHEME_DEFINE("https://",   Nidium::Net::HTTPStream,   true));
    Path::RegisterScheme(SCHEME_DEFINE("nvfs://",    Nidium::IO::NFSStream,     true));
    Path::RegisterScheme(SCHEME_DEFINE("user://",    UserStream,    false));
}

// {{{ Sanitize
TEST(Path, Sanitize)
{
    char *sanitized = Path::Sanitize("dir/../");

    ASSERT_STREQ("", sanitized);

    free(sanitized);
}

TEST(Path, Sanitize2)
{
    char *sanitized = Path::Sanitize("dir//./a/.././file");

    ASSERT_STREQ("dir/file", sanitized);

    free(sanitized);
}

TEST(Path, Sanitize3)
{
    char *sanitized = Path::Sanitize("foo/bar/../file");

    ASSERT_STREQ("foo/file", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeOneChar)
{
    char *sanitized = Path::Sanitize("a");

    EXPECT_STREQ(sanitized, "a");

    free(sanitized);
}

TEST(Path, Sanitize4)
{
    char *sanitized = Path::Sanitize("dir/..");

    ASSERT_STREQ("", sanitized);

    free(sanitized);
}

TEST(Path, Sanitize5)
{
    bool external = false;
    char *sanitized = Path::Sanitize("dir/../..", &external);

    ASSERT_STREQ("../", sanitized);
    ASSERT_TRUE(external);

    free(sanitized);
}

TEST(Path, SanitizeEmpty)
{
    char *sanitized = Path::Sanitize("");

    ASSERT_STREQ("", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeDot)
{
    char *sanitized = Path::Sanitize(".");

    ASSERT_STREQ("", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeDotSlash)
{
    char *sanitized = Path::Sanitize("./");

    ASSERT_STREQ("", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeDotFile)
{
    char *sanitized = Path::Sanitize("dir/.config");

    ASSERT_STREQ("dir/.config", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeFileDot)
{
    char *sanitized = Path::Sanitize("dir/config.");

    ASSERT_STREQ("dir/config.", sanitized);

    free(sanitized);
}

TEST(Path, SanitizeNull)
{
    char *sanitized = Path::Sanitize(nullptr);

    ASSERT_STREQ(nullptr, sanitized);

    free(sanitized);
}

TEST(Path, SanitizeAbsoluteInvalid)
{
    char *sanitized = Path::Sanitize(TEST_DIR TEST_DIR_DEPTH "../");

    ASSERT_STREQ(nullptr, sanitized);

    free(sanitized);
}

TEST(Path, SanitizeAbsolute)
{
    // Path is : /tmp/../tmp/file 
    char *sanitized = Path::Sanitize(TEST_DIR TEST_DIR_DEPTH TEST_DIR_NAME TEST_FILE);

    ASSERT_STREQ(TEST_DIR TEST_FILE, sanitized);

    free(sanitized);
}

TEST(Path, SanitizeRelativeOutsideRoot)
{
    char *sanitized = Path::Sanitize("file/../../");

    ASSERT_STREQ("../", sanitized);

    free(sanitized);
}

// }}}

// {{{ Path without Chroot
TEST(Path, InvalidAbsoluteFileNoChroot)
{
    Path path("/absolute/path/file", false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}

TEST(Path, AbsoluteFileNoChroot)
{
    // Writable : Windows doesn't remove a read-only file
    int fd = open(TEST_ABS_FILE, O_RDWR | O_CREAT, S_IRUSR | S_IWUSR | S_IRGRP | S_IROTH);
    ASSERT_NE(fd, -1);
    close(fd);

    Path path(TEST_ABS_FILE, false, false);

    unlink(TEST_ABS_FILE);

    ASSERT_STREQ(TEST_DIR, path.dir());
    ASSERT_STREQ(TEST_ABS_FILE, path.path());
}

TEST(Path, InvalidRelativeFileNoChroot)
{
    Path path("file", false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}

TEST(Path, RelativeFileNoChroot)
{
    // Writable : Windows doesn't remove a read-only file
    int fd = open(TEST_REL_FILE, O_RDWR | O_CREAT, S_IRUSR | S_IWUSR | S_IRGRP | S_IROTH);
    ASSERT_NE(fd, -1);
    char testFilePath [PATH_MAX];
    char *testDirPath = nullptr;

    Path path(TEST_REL_FILE, false, false);

    close(fd);

    if (realpath(TEST_REL_FILE, testFilePath) == nullptr) {
        ASSERT_FALSE("Failed to get realpath of test file : ## TEST_REL_FILE ## \n");
    }

    unlink(TEST_REL_FILE);

    // The directory, with its final slash
    testDirPath = strdup(testFilePath);
    strrchr(testDirPath, '/')[1] = '\0';

    ASSERT_STREQ(testDirPath, path.dir());
    ASSERT_STREQ(testFilePath, path.path());

    free(testDirPath);
}

TEST(Path, HttpNoChroot)
{
    Path path(TEST_URL_FILE, false, false);

    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL_FILE, path.path());
}

// }}}

// {{{ Links
/*
    realpath() follows links, and a directory an application was allowed through a link
    is allowed as it was written and as it's reached : what is asked afterwards is compared
    as it's written.
*/
/*
    A directory an application names in its <access> and that isn't there yet (the
    assets a script of the application downloads) is allowed as it's written : a
    file asked there is one that is missing, which what loads it reports, and it's
    found once the directory was made. A file that isn't there isn't allowed.
*/
TEST(Path, AllowedBeforeItExists)
{
    char here[PATH_MAX];

    ASSERT_NE(realpath(".", here), nullptr);

    std::string base(here);
    if (base.back() != '/') {
        base += '/';
    }

    std::string dir = base + "nidium_path_test_later";

    rmdir(dir.c_str());

    EXPECT_FALSE(Path::InAllowedDir((dir + "/file").c_str()));
    EXPECT_FALSE(Path::AllowFile((dir + "/file").c_str()));
    EXPECT_FALSE(Path::InAllowedDir((dir + "/file").c_str()));

    EXPECT_TRUE(Path::AllowDir(dir.c_str()));
    EXPECT_TRUE(Path::InAllowedDir((dir + "/file").c_str()));
    EXPECT_TRUE(Path::InAllowedDir((dir + "/sub/file").c_str()));
    EXPECT_FALSE(Path::InAllowedDir((dir + "_other/file").c_str()));

    ASSERT_EQ(mkdir(dir.c_str(), 0700), 0);
    EXPECT_TRUE(Path::InAllowedDir((dir + "/file").c_str()));
    rmdir(dir.c_str());

    // A name that isn't absolute names nothing
    EXPECT_FALSE(Path::AllowDir("nidium_path_test_relative_and_missing"));
}

TEST(Path, AllowedThroughALink)
{
    char here[PATH_MAX];

    ASSERT_NE(realpath(".", here), nullptr);

    std::string base(here);
    if (base.back() != '/') {
        base += '/';
    }

    std::string dir  = base + "nidium_path_test_dir";
    std::string link = base + "nidium_path_test_link";

    rmdir(link.c_str());
    unlink(link.c_str());
    rmdir(dir.c_str());

    ASSERT_EQ(mkdir(dir.c_str(), 0700), 0);

    if (symlink(dir.c_str(), link.c_str()) != 0) {
        int error = errno;

        rmdir(dir.c_str());
        ASSERT_EQ(error, EPERM);
        // Windows, for an account that can't make links
        GTEST_SKIP() << "No right to make a symbolic link";
    }

    char resolved[PATH_MAX];
    ASSERT_NE(realpath(link.c_str(), resolved), nullptr);
    EXPECT_STREQ(dir.c_str(), resolved);

    EXPECT_FALSE(Path::InAllowedDir((link + "/file").c_str()));
    EXPECT_FALSE(Path::InAllowedDir((dir + "/file").c_str()));

    EXPECT_TRUE(Path::AllowDir(link.c_str()));

    EXPECT_TRUE(Path::InAllowedDir((link + "/file").c_str()));
    EXPECT_TRUE(Path::InAllowedDir((dir + "/file").c_str()));
    // The directory itself, and nothing that only starts like it
    EXPECT_TRUE(Path::InAllowedDir(link.c_str()));
    EXPECT_FALSE(Path::InAllowedDir((link + "_other/file").c_str()));
    EXPECT_FALSE(Path::InAllowedDir((dir + "_other/file").c_str()));

    // A link to a directory is a directory on Windows, a file elsewhere
    if (rmdir(link.c_str()) != 0) {
        unlink(link.c_str());
    }
    rmdir(dir.c_str());
}
// }}}

// {{{ cd & Chroot (local)
TEST(Path, CdLocal)
{
    Path::CD(TEST_DIR);

    ASSERT_STREQ(TEST_DIR, Path::GetCwd());
}

TEST(Path, ChrootLocal)
{
    Path::Chroot(TEST_DIR);

    ASSERT_STREQ(TEST_DIR, Path::GetRoot());
}
// }}}

// {{{ Relative paths
TEST(Path, RelativeFile)
{
    Path path(TEST_REL_FILE, false, false);

    ASSERT_STREQ(TEST_DIR, path.dir());
    ASSERT_STREQ(TEST_DIR TEST_REL_FILE, path.path());
}

TEST(Path, RelativeFileUTF8)
{
#define UTF8_FILENAME "♥ Nidium"
    Path path(UTF8_FILENAME, false, false);

    ASSERT_STREQ(TEST_DIR, path.dir());
    ASSERT_STREQ(TEST_DIR UTF8_FILENAME, path.path());
#undef UTF8_FILENAME
}

TEST(Path, RelativeFileDot)
{
    Path path("./" TEST_REL_FILE, false, false);

    ASSERT_STREQ(TEST_DIR, path.dir());
    ASSERT_STREQ(TEST_DIR TEST_REL_FILE, path.path());
}

TEST(Path, RelativeFileOutChroot)
{
    Path path(TEST_REL_OUTSIDE_FILE, false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}

TEST(Path, RelativeFileOutChrootAllowAll)
{
    Path path(TEST_REL_OUTSIDE_FILE, true, false);

    ASSERT_STREQ(TEST_ROOT, path.dir());
    ASSERT_STREQ(TEST_ROOT TEST_FILE, path.path());
}
// }}}

// {{{ Absolute paths
TEST(Path, AbsoluteFile)
{
    Path path(TEST_ABS_FILE, false, false);

    ASSERT_STREQ(TEST_DIR, path.dir());
    ASSERT_STREQ(TEST_DIR TEST_FILE, path.path());
}

TEST(Path, AbsoluteFileOutChroot)
{
    Path path(TEST_ABS_OUTSIDE_FILE, false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}

TEST(Path, AbsoluteFileOutChrootAllowAll)
{
    Path path(TEST_ABS_OUTSIDE_FILE, true, false);

    ASSERT_STREQ(TEST_DIR_OUTSIDE, path.dir());
    ASSERT_STREQ(TEST_DIR_OUTSIDE TEST_FILE, path.path());
}
// }}}

// {{{ Http Paths
TEST(Path, WithHttp)
{
    Path path(TEST_URL_FILE);

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL_FILE, path.path());
}

TEST(Path, WithHttpNoFile)
{
    Path path(TEST_URL);

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL, path.path());
}

TEST(Path, WithHttpComplex)
{
    Path path(TEST_URL "foo/../");

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL, path.path());
}

TEST(Path, WithHttpComplex2)
{
    Path path(TEST_URL "/foo/bar/../file");

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL "foo/", path.dir());
    ASSERT_STREQ(TEST_URL "foo/file", path.path());
}

TEST(Path, WithHttpProtoTooMuchSlashes)
{
    Path path("http:///www.example.com/");

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL, path.path());
}

TEST(Path, WithHttpHostWithoutTrailingSlash)
{
    Path path("http://www.example.com");

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL, path.path());
}

TEST(Path, WithInvalidHttp)
{
    Path path(TEST_URL "foo/../../");

    ASSERT_STREQ(nullptr, path.host());
    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());

}
// }}}

// {{{ Prefixed paths
TEST(Path, SanitizePrefixFile)
{
    Path path("nvfs://" TEST_FILE);

    ASSERT_STREQ("nvfs://" TEST_FILE, path.path());
    ASSERT_STREQ("nvfs://", path.dir());
}

TEST(Path, SanitizePrefixDir)
{
    // A path of the NFS, not of the disk : no drive on Windows
    Path path("nvfs:///" TEST_DIR_NAME);

    ASSERT_STREQ("nvfs://" TEST_DIR_NAME, path.path());
    ASSERT_STREQ("nvfs://" TEST_DIR_NAME, path.dir());
}

TEST(Path, SanitizePrefixUser)
{
    Path path("user://foo/bar");

    ASSERT_STREQ(USER_STREAM_BASE_DIR "foo/", path.dir());
    ASSERT_STREQ(USER_STREAM_BASE_DIR "foo/bar", path.path());
}

TEST(Path, SanitizePrefixUserOutside)
{
    Path path("user://foo/../../");

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}
// }}}

// {{{ An application whose files are in the executable
TEST(Path, RelativeFileInPrefixedCwd)
{
    std::string cwd  = Path::GetCwd();
    std::string root = Path::GetRoot();

    Path::Chroot("nvfs://app/");
    Path::CD("nvfs://app/");

    ASSERT_STREQ("nvfs://app/" TEST_FILE, Path(TEST_FILE).path());
    ASSERT_STREQ("nvfs://app/", Path(TEST_FILE).dir());
    ASSERT_STREQ("nvfs://app/img/a.png", Path("./src/../img/a.png").path());
    // The other files of the scheme by their URL only, as an application of the disk with its directory
    ASSERT_STREQ("nvfs://lib/a.js", Path("nvfs://lib/a.js").path());
    ASSERT_STREQ(nullptr, Path("../lib/a.js").path());
    ASSERT_STREQ("nvfs://lib/a.js", Path("../lib/a.js", true).path());
    ASSERT_STREQ(nullptr, Path("../../a.js", true).path());

    // The whole scheme is the application (embed://default.nml)
    Path::Chroot("nvfs://");
    Path::CD("nvfs://");
    ASSERT_STREQ("nvfs://default/a.js", Path("default/a.js").path());
    ASSERT_STREQ(nullptr, Path("../a.js").path());

    Path::Chroot(root.c_str());
    Path::CD(cwd.c_str());
}
// }}}

// {{{ cd subdirectory of Chroot
TEST(Path, CdLocalSubdir)
{
    Path::CD(TEST_DIR "/bar/");

    ASSERT_STREQ(TEST_DIR "/bar/", Path::GetCwd());
}

TEST(Path, RelativeFileDifferentCwd)
{
    Path path(TEST_REL_FILE, false, false);

    ASSERT_STREQ(TEST_DIR "bar/", path.dir());
    ASSERT_STREQ(TEST_DIR "bar/" TEST_REL_FILE, path.path());
}
// }}}

// {{{ cd & Chroot (remote with directory)
TEST(Path, CdRemote)
{
    Path::CD(TEST_URL_DIR);

    ASSERT_STREQ(TEST_URL_DIR, Path::GetCwd());
}

TEST(Path, ChrootRemote)
{
    Path::Chroot(TEST_URL_DIR);

    ASSERT_STREQ(TEST_URL_DIR, Path::GetRoot());
}
// }}}

// {{{ Path with remote Chroot in a directory
TEST(Path, RelativeRemote)
{
    Path path(TEST_FILE, false, false);

    ASSERT_STREQ(TEST_URL_DIR, path.dir());
    ASSERT_STREQ(TEST_URL_DIR TEST_FILE, path.path());
}

TEST(Path, FilePrefixWithRemoteRoot)
{
    Path path("file://foo/bar", false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}

TEST(Path, AbsolutePathRemoteRoot)
{
    Path path("/foo/bar", false, false);

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL "foo/", path.dir());
    ASSERT_STREQ(TEST_URL "foo/bar", path.path());
}

TEST(Path, AbsoluteOtherHost)
{
    Path path("http://www.foo.com/dir/file", false, false);

    ASSERT_STREQ("www.foo.com", path.host());
    ASSERT_STREQ("http://www.foo.com/dir/", path.dir());
    ASSERT_STREQ("http://www.foo.com/dir/file", path.path());
}

TEST(Path, RelativeRemoteOutsideChroot)
{
    Path path("../../", false, false);

    ASSERT_STREQ(nullptr, path.dir());
    ASSERT_STREQ(nullptr, path.path());
}
// }}}

// {{{ cd & Chroot (remote "/")
TEST(Path, CdRemoteSlash)
{
    Path::CD(TEST_URL);

    ASSERT_STREQ(TEST_URL, Path::GetCwd());
}

TEST(Path, ChrootRemoteSlash)
{
    Path::Chroot(TEST_URL);

    ASSERT_STREQ(TEST_URL, Path::GetRoot());
}
// }}}

// {{{ Path with remote Chroot on /
TEST(Path, RelativeRemoteSlash)
{
    Path path(TEST_FILE, false, false);

    ASSERT_STREQ(TEST_URL, path.dir());
    ASSERT_STREQ(TEST_URL TEST_FILE, path.path());
}

TEST(Path, AbsolutePathRemoteRootSlash)
{
    Path path("/foo/bar", false, false);

    ASSERT_STREQ(TEST_HOST, path.host());
    ASSERT_STREQ(TEST_URL "foo/", path.dir());
    ASSERT_STREQ(TEST_URL "foo/bar", path.path());
}
// }}}
