/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jscodecache_h__
#define binding_jscodecache_h__

#include <stddef.h>
#include <stdint.h>

#include <string>
#include <thread>
#include <vector>

#include "Binding/JSApi.h"

namespace Nidium {
namespace Binding {

/*
    What V8 compiled of a source, kept on the disk from one run to the next :
    a script, a module or a function is then deserialized instead of parsed
    and compiled again.

    A file per source, in the directory given to Create(), named after
    a hash of the source, of the version of V8 and of its flags
    (NIDIUM_V8_FLAGS, NIDIUM_NO_JIT). V8 checks the data itself, and refuses
    it when it doesn't match : the file is then deleted and made again.

    The code is written some time after the source was first compiled
    (kDelayMs) : it then has the functions that ran in the meantime, which V8
    compiles lazily, not only the top level. Only the context that was given
    one has a cache (NidiumJS::setCodeCache()), the main one of the frontend.

    Only the content of files is given (what load(), require() and import
    read, the scripts of an NML), never a string made at run time (what a
    console or a debugger evaluates, VM.run()) : each would be a file. Nor a
    source under kMinSize bytes : with Windows on an SSD, a miss costs 10 us
    (fopen()), writing the file 250 to 350 us, and a hit beats compiling
    only from 500 bytes of code that runs (from 20 KB of code that doesn't,
    which V8 only preparses) : under 1 KB a hit saves 10 us at best.

    What other code makes of a text and is long to make again (a shader of
    WebGL translated) is kept the same way : get() and put().

    Writing is done by the thread of the isolate, which serializes the code :
    a flush() that isn't asked for everything stops once it took kBudgetUs,
    and says that code is left, to be called again soon (an application that
    starts has some fifty files to write, 250 to 350 us each on Windows).

    A source that is edited leaves the file of what it was. A run that wrote
    something looks at the directory once, from another thread : over
    kMaxBytes, the files written the longest ago go until three quarters of
    it are left (Trim()). One that is still used is among them when it was
    written long ago : it's made again at the next run, and is then the
    newest.

    NIDIUM_NO_CODE_CACHE=1 disables it.
*/
class JSCodeCache
{
public:
    static const uint64_t kDelayMs = 2000;
    /* What a smaller source costs to compile is what a hit costs */
    static const size_t kMinSize = 1024;
    /* What a flush() that isn't asked for everything takes at most */
    static const uint64_t kBudgetUs = 1000;
    /* What the directory can hold */
    static const uint64_t kMaxBytes = 64 * 1024 * 1024;

    /* What the cache did since it was created (for the tests) */
    struct Stats
    {
        /* Code given to V8 and accepted */
        uint64_t consumed = 0;
        /* Files refused : by V8, or altered, or truncated */
        uint64_t rejected = 0;
        uint64_t written  = 0;
    };

    /* |dir| is created if needed. Null : no cache */
    static JSCodeCache *Create(const char *dir);

    ~JSCodeCache();

    /* The cache of the isolate, null when it has none */
    static JSCodeCache *Get(v8::Isolate *cx);

    /*
        A compilation of |len| bytes of UTF-8 at |data| (what the source
        string is made of; null, or under kMinSize : not cached, and no file
        is looked for). |kind| tells apart the ways a source is compiled.
    */
    class Compilation
    {
    public:
        enum Kind
        {
            kKind_Script = 's',
            /* A script with 'use strict' before it (--strict) */
            kKind_StrictScript = 't',
            kKind_Module = 'm',
            kKind_Function = 'f',
            /* A function with an object before the global one */
            kKind_ScopedFunction = 'g',
            /* A function that has arguments : require, exports and module */
            kKind_CommonJS = 'c'
        };

        Compilation(v8::Isolate *cx, const char *data, size_t len, Kind kind);

        /*
            What to give to the source (which owns it then), and the options
            of the compilation
        */
        v8::ScriptCompiler::CachedData *data()
        {
            v8::ScriptCompiler::CachedData *ret = m_Data;

            m_Data = nullptr;

            return ret;
        }

        v8::ScriptCompiler::CompileOptions options() const
        {
            return m_Consuming ? v8::ScriptCompiler::kConsumeCodeCache
                               : v8::ScriptCompiler::kNoCompileOptions;
        }

        /* Once compiled : the code is written later if there was none */
        void done(const v8::ScriptCompiler::Source &source,
                  v8::Local<v8::UnboundScript> script);
        void done(const v8::ScriptCompiler::Source &source,
                  v8::Local<v8::UnboundModuleScript> script);
        void done(const v8::ScriptCompiler::Source &source,
                  v8::Local<v8::Function> function);

        ~Compilation();

    private:
        bool needed(const v8::ScriptCompiler::Source &source);

        v8::Isolate *m_Cx;
        JSCodeCache *m_Cache;
        std::string m_File;
        v8::ScriptCompiler::CachedData *m_Data = nullptr;
        bool m_Consuming                       = false;
    };

    /*
        Writes what waited for long enough, for the time of the budget (all
        of it if |all|). True when code that waited for long enough is left :
        to be called again soon.
    */
    bool flush(v8::Isolate *cx, bool all = false);

    /* For the tests : how long the code waits, and what a flush() can take */
    void setDelay(uint64_t ms)
    {
        m_DelayMs = ms;
    }

    void setBudget(uint64_t us)
    {
        m_BudgetUs = us;
    }

    /*
        Removes the files of the cache of |dir| that were written the longest
        ago, when they are more than |maxBytes| in all, until three quarters
        of it are left, and what a writer that didn't end left there. Only
        files : any thread can call it.
    */
    static void Trim(const std::string &dir, uint64_t maxBytes);

    const Stats &stats() const
    {
        return m_Stats;
    }

    /*
        What was put() for |key| and |kind| (a letter that isn't one of
        Compilation::Kind), from this run or an earlier one. |key| has
        everything the value depends on.
    */
    bool get(const std::string &key, char kind, std::string *value);
    /* Written with the code, at the next flush() */
    void put(const std::string &key, char kind, const std::string &value);

private:
    explicit JSCodeCache(const std::string &dir);

    struct Pending
    {
        std::string file;
        uint64_t since;
        v8::Global<v8::UnboundScript> script;
        v8::Global<v8::UnboundModuleScript> module;
        v8::Global<v8::Function> function;
        /* What put() was given */
        std::string value;
    };

    /* The file of |len| bytes at |data| compiled or made as |kind| */
    std::string fileOf(const char *data, size_t len, char kind) const;
    /* What a file has, checked; false (and the file removed) otherwise */
    bool read(const std::string &file, uint8_t **bytes, int *length);
    void write(const std::string &file, const uint8_t *data, int length);

    std::string m_Dir;
    std::vector<Pending *> m_Pending;
    Stats m_Stats;
    uint64_t m_DelayMs  = kDelayMs;
    uint64_t m_BudgetUs = kBudgetUs;
    /* The directory was looked at by this run : by this thread, which ends */
    bool m_Trimmed = false;
    std::thread m_Trimmer;
};

} // namespace Binding
} // namespace Nidium

#endif
