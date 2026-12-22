/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Core/CacheFiles.h"

#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <system_error>
#include <vector>

#include "Core/Path.h"

namespace Nidium {
namespace Core {
namespace CacheFiles {

// {{{ Hash
static inline uint64_t Mix(uint64_t h)
{
    h ^= h >> 33;
    h *= 0xff51afd7ed558ccdULL;
    h ^= h >> 33;
    h *= 0xc4ceb9fe1a85ec53ULL;
    h ^= h >> 33;

    return h;
}

/* Not a hash for security : what tells a source from another, fast */
static uint64_t Hash(const void *bytes, size_t length, uint64_t seed)
{
    const char *data = static_cast<const char *>(bytes);
    uint64_t h       = seed ^ (length * 0x9e3779b97f4a7c15ULL);
    size_t i         = 0;

    for (; i + 8 <= length; i += 8) {
        uint64_t w;

        memcpy(&w, data + i, 8);
        w *= 0x87c37b91114253d5ULL;
        w = (w << 31) | (w >> 33);
        w *= 0x4cf5ad432745937fULL;
        h ^= w;
        h = ((h << 27) | (h >> 37)) * 5 + 0x52dce729;
    }

    uint64_t tail = 0;

    memcpy(&tail, data + i, length - i);
    h ^= Mix(tail ^ (length - i));

    return Mix(h);
}

/* The seed of the hash of the content of a file, written after it */
static const uint64_t kCheckSeed = 0x6e6964696d6d6363ULL;
// }}}

std::string Directory(const char *dir)
{
    if (!dir || !dir[0]) {
        return std::string();
    }

    std::string path = dir;

    if (path.back() != '/') {
        path += '/';
    }

    Path::Makedirs(path.c_str());

    return access(path.c_str(), W_OK) == 0 ? path : std::string();
}

std::string Name(const void *data, size_t length, const std::string &salt, char kind, const char *extension)
{
    const uint64_t seed = Hash(salt.data(), salt.size(), kind);
    char name[64];

    snprintf(name, sizeof(name), "%016llx%016llx%c%s",
             static_cast<unsigned long long>(Hash(data, length, seed)),
             static_cast<unsigned long long>(Hash(data, length, ~seed)), kind, extension);

    return name;
}

ReadResult Read(const std::string &file, std::unique_ptr<uint8_t[]> *data, size_t *length)
{
    FILE *fd = fopen(file.c_str(), "rb");

    data->reset();

    if (!fd) {
        return kRead_Missing;
    }

    long size = -1;

    if (fseek(fd, 0, SEEK_END) == 0) {
        size = ftell(fd);
    }

    if (size > static_cast<long>(sizeof(uint64_t)) && size < INT32_MAX && fseek(fd, 0, SEEK_SET) == 0) {
        std::unique_ptr<uint8_t[]> bytes(new uint8_t[size]);
        const size_t len = size - sizeof(uint64_t);
        uint64_t check   = 0;

        if (fread(bytes.get(), 1, size, fd) == static_cast<size_t>(size)) {
            memcpy(&check, bytes.get() + len, sizeof(check));
        }

        if (check != 0 && check == Hash(bytes.get(), len, kCheckSeed)) {
            *data   = std::move(bytes);
            *length = len;
        }
    }

    fclose(fd);

    if (*data) {
        return kRead_Done;
    }

    /* Made again */
    remove(file.c_str());

    return kRead_Bad;
}

bool Write(const std::string &file, const void *data, size_t length)
{
    /* Two threads can make the same thing at the same time */
    static std::atomic<unsigned int> s_Count{ 0 };

    if (!data || length == 0) {
        return false;
    }

    std::string tmp = file + "." + std::to_string(getpid()) + "-" + std::to_string(s_Count++) + ".tmp";
    FILE *fd        = fopen(tmp.c_str(), "wb");

    if (!fd) {
        return false;
    }

    const uint64_t check = Hash(data, length, kCheckSeed);
    size_t written       = fwrite(data, 1, length, fd);

    written += fwrite(&check, 1, sizeof(check), fd);

    /* Replaces the file there was, on Windows too (Port) */
    if (fclose(fd) != 0 || written != length + sizeof(check) || rename(tmp.c_str(), file.c_str()) != 0) {
        remove(tmp.c_str());
        return false;
    }

    return true;
}

void Trim(const std::string &dir, const char *extension, uint64_t maxBytes)
{
    namespace fs = std::filesystem;

    struct Entry
    {
        fs::path path;
        uint64_t size;
        fs::file_time_type time;
    };

    std::vector<Entry> entries;
    uint64_t total = 0;
    std::error_code ec;
    fs::file_time_type now = fs::file_time_type::clock::now();

    for (fs::directory_iterator it(fs::path(dir), ec), end; !ec && it != end; it.increment(ec)) {
        std::error_code err;

        if (!it->is_regular_file(err) || err) {
            continue;
        }

        fs::path path           = it->path();
        std::string found       = path.extension().string();
        fs::file_time_type time = it->last_write_time(err);

        if (err) {
            continue;
        }

        if (found == ".tmp") {
            /* What Write() makes, of a process that ended before its rename */
            if (now - time > std::chrono::minutes(10)) {
                fs::remove(path, err);
            }
            continue;
        }

        /* Nothing but the files of the cache is looked at */
        if (found != extension) {
            continue;
        }

        uint64_t size = it->file_size(err);

        if (err) {
            continue;
        }

        total += size;
        entries.push_back({ path, size, time });
    }

    if (total <= maxBytes) {
        return;
    }

    std::sort(entries.begin(), entries.end(), [](const Entry &a, const Entry &b) { return a.time < b.time; });

    uint64_t target = maxBytes / 4 * 3;

    for (const Entry &entry : entries) {
        if (total <= target) {
            break;
        }

        std::error_code err;

        /* One that can't be removed (it's being read) stays, and is counted */
        if (fs::remove(entry.path, err) && !err) {
            total -= entry.size;
        }
    }
}

} // namespace CacheFiles
} // namespace Core
} // namespace Nidium
