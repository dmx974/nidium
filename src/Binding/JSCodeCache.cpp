/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSCodeCache.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <system_error>

#include "Binding/NidiumJS.h"
#include "Core/Path.h"
#include "Core/Utils.h"

namespace Nidium {
namespace Binding {

// {{{ Keys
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
static uint64_t Hash(const char *data, size_t len, uint64_t seed)
{
    uint64_t h = seed ^ (len * 0x9e3779b97f4a7c15ULL);
    size_t i   = 0;

    for (; i + 8 <= len; i += 8) {
        uint64_t w;

        memcpy(&w, data + i, 8);
        w *= 0x87c37b91114253d5ULL;
        w = (w << 31) | (w >> 33);
        w *= 0x4cf5ad432745937fULL;
        h ^= w;
        h = ((h << 27) | (h >> 37)) * 5 + 0x52dce729;
    }

    uint64_t tail = 0;

    memcpy(&tail, data + i, len - i);
    h ^= Mix(tail ^ (len - i));

    return Mix(h);
}

/* The seed of the hash of the content of a file, written after it */
static const uint64_t kCheckSeed = 0x6e6964696d6d6363ULL;

/* What the code depends on besides the source : V8 and its flags */
static const std::string &Salt()
{
    static std::string salt;

    if (salt.empty()) {
        const char *flags = getenv("NIDIUM_V8_FLAGS");
        const char *nojit = getenv("NIDIUM_NO_JIT");

        salt = std::string(v8::V8::GetVersion()) + "\n" + (flags ? flags : "")
               + "\n" + (nojit ? nojit : "");
    }

    return salt;
}
// }}}

// {{{ JSCodeCache
JSCodeCache::JSCodeCache(const std::string &dir) : m_Dir(dir)
{
}

JSCodeCache *JSCodeCache::Create(const char *dir)
{
    if (!dir || !dir[0] || getenv("NIDIUM_NO_CODE_CACHE")) {
        return nullptr;
    }

    std::string path = dir;

    if (path.back() != '/') {
        path += '/';
    }

    Core::Path::Makedirs(path.c_str());

    if (access(path.c_str(), W_OK) != 0) {
        return nullptr;
    }

    return new JSCodeCache(path);
}

JSCodeCache::~JSCodeCache()
{
    if (m_Trimmer.joinable()) {
        m_Trimmer.join();
    }

    for (Pending *pending : m_Pending) {
        delete pending;
    }
}

JSCodeCache *JSCodeCache::Get(v8::Isolate *cx)
{
    NidiumJS *njs = NidiumJS::GetObject(cx);

    return njs ? njs->getCodeCache() : nullptr;
}

bool JSCodeCache::flush(v8::Isolate *cx, bool all)
{
    if (m_Pending.empty()) {
        return false;
    }

    uint64_t start = Core::Utils::GetTick();
    uint64_t now   = start / 1000000;
    size_t handled = 0;
    bool left      = false;
    v8::HandleScope scope(cx);

    for (size_t i = 0; i < m_Pending.size();) {
        Pending *pending = m_Pending[i];

        if (!all && now - pending->since < m_DelayMs) {
            i++;
            continue;
        }

        /* The rest at the next call : the first one is always written */
        if (!all && handled != 0
            && Core::Utils::GetTick() - start >= m_BudgetUs * 1000) {
            left = true;
            break;
        }

        handled++;

        v8::ScriptCompiler::CachedData *data = nullptr;

        if (!pending->script.IsEmpty()) {
            data = v8::ScriptCompiler::CreateCodeCache(pending->script.Get(cx));
        } else if (!pending->module.IsEmpty()) {
            data = v8::ScriptCompiler::CreateCodeCache(pending->module.Get(cx));
        } else if (!pending->function.IsEmpty()) {
            data = v8::ScriptCompiler::CreateCodeCacheForFunction(
                pending->function.Get(cx));
        }

        if (data) {
            this->write(pending->file, data->data, data->length);
            delete data;
        } else if (!pending->value.empty()) {
            this->write(pending->file,
                        reinterpret_cast<const uint8_t *>(pending->value.data()),
                        static_cast<int>(pending->value.size()));
        }

        m_Pending.erase(m_Pending.begin() + i);
        delete pending;
    }

    /*
        Once per run, when it added to the directory and has nothing more to
        add for now. Not by this thread : the directory can have thousands of
        files.
    */
    if (!m_Trimmed && m_Stats.written != 0 && m_Pending.empty()) {
        m_Trimmed = true;

        m_Trimmer = std::thread(
            [dir = m_Dir] { JSCodeCache::Trim(dir, kMaxBytes); });
    }

    return left;
}

void JSCodeCache::Trim(const std::string &dir, uint64_t maxBytes)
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

    for (fs::directory_iterator it(fs::path(dir), ec), end; !ec && it != end;
         it.increment(ec)) {
        std::error_code err;

        if (!it->is_regular_file(err) || err) {
            continue;
        }

        fs::path path           = it->path();
        std::string extension   = path.extension().string();
        fs::file_time_type time = it->last_write_time(err);

        if (err) {
            continue;
        }

        if (extension == ".tmp") {
            /* What write() makes, of a process that ended before its rename */
            if (now - time > std::chrono::minutes(10)) {
                fs::remove(path, err);
            }
            continue;
        }

        /* Nothing but the files of the cache is looked at */
        if (extension != ".v8") {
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

    std::sort(entries.begin(), entries.end(),
              [](const Entry &a, const Entry &b) { return a.time < b.time; });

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

std::string JSCodeCache::fileOf(const char *data, size_t len, char kind) const
{
    const std::string &salt = Salt();
    uint64_t seed           = Hash(salt.data(), salt.size(), kind);
    char name[64];

    snprintf(name, sizeof(name), "%016llx%016llx%c.v8",
             static_cast<unsigned long long>(Hash(data, len, seed)),
             static_cast<unsigned long long>(Hash(data, len, ~seed)), kind);

    return m_Dir + name;
}

bool JSCodeCache::read(const std::string &file, uint8_t **bytes, int *length)
{
    FILE *fd = fopen(file.c_str(), "rb");

    *bytes = nullptr;

    if (!fd) {
        return false;
    }

    long size = -1;

    if (fseek(fd, 0, SEEK_END) == 0) {
        size = ftell(fd);
    }

    if (size > static_cast<long>(sizeof(uint64_t)) && size < INT32_MAX
        && fseek(fd, 0, SEEK_SET) == 0) {
        uint8_t *data  = new uint8_t[size];
        int len        = static_cast<int>(size - sizeof(uint64_t));
        uint64_t check = 0;

        if (fread(data, 1, size, fd) == static_cast<size_t>(size)) {
            memcpy(&check, data + len, sizeof(check));
        }

        if (check != 0
            && check == Hash(reinterpret_cast<const char *>(data), len,
                             kCheckSeed)) {
            *bytes  = data;
            *length = len;
        } else {
            delete[] data;
        }
    }

    fclose(fd);

    /* Made again */
    if (!*bytes) {
        m_Stats.rejected++;
        remove(file.c_str());
    }

    return *bytes != nullptr;
}

bool JSCodeCache::get(const std::string &key, char kind, std::string *value)
{
    std::string file = this->fileOf(key.data(), key.size(), kind);

    for (Pending *pending : m_Pending) {
        if (pending->file == file) {
            *value = pending->value;
            return true;
        }
    }

    uint8_t *bytes;
    int length;

    if (!this->read(file, &bytes, &length)) {
        return false;
    }

    value->assign(reinterpret_cast<const char *>(bytes), length);
    delete[] bytes;

    return true;
}

void JSCodeCache::put(const std::string &key, char kind, const std::string &value)
{
    std::string file = this->fileOf(key.data(), key.size(), kind);

    if (value.empty()) {
        return;
    }

    for (Pending *pending : m_Pending) {
        if (pending->file == file) {
            return;
        }
    }

    /* Nothing to wait for : written at the next flush() */
    Pending *pending = new Pending{ file, 0 };

    pending->value = value;
    m_Pending.push_back(pending);
}

/* Written apart then renamed : another process can read it meanwhile */
void JSCodeCache::write(const std::string &file, const uint8_t *data, int length)
{
    if (!data || length <= 0) {
        return;
    }

    std::string tmp = file + "." + std::to_string(getpid()) + ".tmp";
    FILE *fd        = fopen(tmp.c_str(), "wb");

    if (!fd) {
        return;
    }

    /* V8 only checks the length of what it's given, not its content */
    uint64_t check = Hash(reinterpret_cast<const char *>(data), length,
                          kCheckSeed);
    size_t written = fwrite(data, 1, length, fd);

    written += fwrite(&check, 1, sizeof(check), fd);

    if (fclose(fd) != 0
        || written != static_cast<size_t>(length) + sizeof(check)) {
        remove(tmp.c_str());
        return;
    }

    if (rename(tmp.c_str(), file.c_str()) != 0) {
        /* Windows doesn't replace a file that exists */
        remove(file.c_str());

        if (rename(tmp.c_str(), file.c_str()) != 0) {
            remove(tmp.c_str());
            return;
        }
    }

    m_Stats.written++;
}
// }}}

// {{{ Compilation
JSCodeCache::Compilation::Compilation(v8::Isolate *cx,
                                      const char *data,
                                      size_t len,
                                      Kind kind)
    : m_Cx(cx), m_Cache(JSCodeCache::Get(cx))
{
    /* No file is looked for */
    if (!m_Cache || !data || len < kMinSize) {
        m_Cache = nullptr;
        return;
    }

    m_File = m_Cache->fileOf(data, len, static_cast<char>(kind));

    uint8_t *bytes;
    int length;

    if (m_Cache->read(m_File, &bytes, &length)) {
        m_Data = new v8::ScriptCompiler::CachedData(
            bytes, length, v8::ScriptCompiler::CachedData::BufferOwned);
        m_Consuming = true;
    }
}

JSCodeCache::Compilation::~Compilation()
{
    delete m_Data;
}

/* Whether the code has to be written : there was none, or V8 refused it */
bool JSCodeCache::Compilation::needed(const v8::ScriptCompiler::Source &source)
{
    if (!m_Cache) {
        return false;
    }

    if (m_Consuming) {
        const v8::ScriptCompiler::CachedData *data = source.GetCachedData();

        if (!data || !data->rejected) {
            m_Cache->m_Stats.consumed++;
            return false;
        }

        m_Cache->m_Stats.rejected++;
        remove(m_File.c_str());
    }

    /*
        Once per file : a script given to load() a thousand times before it's
        written waits here once (and is read from its file once it is). A
        list, scanned : it only has what was compiled in the last seconds.
    */
    for (Pending *pending : m_Cache->m_Pending) {
        if (pending->file == m_File) {
            return false;
        }
    }

    return true;
}

void JSCodeCache::Compilation::done(const v8::ScriptCompiler::Source &source,
                                    v8::Local<v8::UnboundScript> script)
{
    if (script.IsEmpty() || !this->needed(source)) {
        return;
    }

    Pending *pending = new Pending{ m_File, Core::Utils::GetTick(true) };

    pending->script.Reset(m_Cx, script);
    m_Cache->m_Pending.push_back(pending);
}

void JSCodeCache::Compilation::done(const v8::ScriptCompiler::Source &source,
                                    v8::Local<v8::UnboundModuleScript> script)
{
    if (script.IsEmpty() || !this->needed(source)) {
        return;
    }

    Pending *pending = new Pending{ m_File, Core::Utils::GetTick(true) };

    pending->module.Reset(m_Cx, script);
    m_Cache->m_Pending.push_back(pending);
}

void JSCodeCache::Compilation::done(const v8::ScriptCompiler::Source &source,
                                    v8::Local<v8::Function> function)
{
    if (function.IsEmpty() || !this->needed(source)) {
        return;
    }

    Pending *pending = new Pending{ m_File, Core::Utils::GetTick(true) };

    pending->function.Reset(m_Cx, function);
    m_Cache->m_Pending.push_back(pending);
}
// }}}

} // namespace Binding
} // namespace Nidium
