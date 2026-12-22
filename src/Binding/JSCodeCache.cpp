/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSCodeCache.h"

#include <stdio.h>
#include <stdlib.h>

#include <memory>

#include "Binding/NidiumJS.h"
#include "Core/CacheFiles.h"
#include "Core/Utils.h"

namespace Nidium {
namespace Binding {

// {{{ Keys
static const char *kExtension = ".v8";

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

    std::string path = Core::CacheFiles::Directory(dir);

    return path.empty() ? nullptr : new JSCodeCache(path);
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
    Core::CacheFiles::Trim(dir, kExtension, maxBytes);
}

std::string JSCodeCache::fileOf(const char *data, size_t len, char kind) const
{
    return m_Dir + Core::CacheFiles::Name(data, len, Salt(), kind, kExtension);
}

bool JSCodeCache::read(const std::string &file, uint8_t **bytes, int *length)
{
    std::unique_ptr<uint8_t[]> data;
    size_t size = 0;

    if (Core::CacheFiles::Read(file, &data, &size) == Core::CacheFiles::kRead_Bad) {
        m_Stats.rejected++;
    }

    *bytes  = data.release();
    *length = static_cast<int>(size);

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

void JSCodeCache::write(const std::string &file, const uint8_t *data, int length)
{
    if (length > 0 && Core::CacheFiles::Write(file, data, length)) {
        m_Stats.written++;
    }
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
