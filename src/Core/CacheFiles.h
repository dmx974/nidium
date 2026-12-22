/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef core_cachefiles_h__
#define core_cachefiles_h__

#include <stddef.h>
#include <stdint.h>

#include <memory>
#include <string>

namespace Nidium {
namespace Core {

/*
    Files of a directory of the cache of the user, one for each thing that was
    long to make, named after a hash of what it was made from : what V8
    compiled of a source (Binding::JSCodeCache), a shader the system compiled
    (Binding/WebGPUPlatform.cpp).

    A file is written apart then renamed, so several processes and threads
    share a directory, and ends with a hash of what it has : one that was cut
    or altered is removed when it's read. Any thread can call these.
*/
namespace CacheFiles {

enum ReadResult
{
    kRead_Missing,
    /* It was there, and isn't anymore */
    kRead_Bad,
    kRead_Done
};

/* |dir| with its last "/", made if needed. Empty : nothing can be written there */
std::string Directory(const char *dir);

/*
    The name of the file of what is made from |length| bytes at |data|, and
    from |salt| (a version, options). |kind| is a letter that tells apart what
    is made from the same data, |extension| has its dot.
*/
std::string Name(const void *data, size_t length, const std::string &salt, char kind, const char *extension);

ReadResult Read(const std::string &file, std::unique_ptr<uint8_t[]> *data, size_t *length);

/* Replaces the file there was */
bool Write(const std::string &file, const void *data, size_t length);

/*
    Removes the files of |dir| that have this extension and were written the
    longest ago, when they are more than |maxBytes| in all, until three
    quarters of it are left, and what a writer that didn't end left there.
*/
void Trim(const std::string &dir, const char *extension, uint64_t maxBytes);

} // namespace CacheFiles

} // namespace Core
} // namespace Nidium

#endif
