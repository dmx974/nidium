/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Core/DB.h"

#include <stdlib.h>
#include <stdbool.h>
#include <string.h>

#include <map>
#include <mutex>

#include <leveldb/db.h>
#include <leveldb/filter_policy.h>

#include "Core/Path.h"

namespace Nidium {
namespace Core {

namespace {

/* The databases that are open, by the path of their directory. Never freed : other threads end late */
struct OpenDatabases
{
    std::mutex lock;
    std::map<std::string, std::weak_ptr<leveldb::DB>> byPath;
};

OpenDatabases &Databases()
{
    static OpenDatabases *databases = new OpenDatabases();

    return *databases;
}

} // namespace

DB::DB(const char *name)
    : m_Database(NULL), m_Status(false), m_Name(strdup(name))
{

    if (name == NULL) {
        m_Status = false;
        return;
    }

    OpenDatabases &databases = Databases();
    std::lock_guard<std::mutex> guard(databases.lock);
    std::weak_ptr<leveldb::DB> &known = databases.byPath[name];

    m_Shared = known.lock();

    if (!m_Shared) {
        static const leveldb::FilterPolicy *filter = leveldb::NewBloomFilterPolicy(8);

        leveldb::DB *opened = nullptr;
        leveldb::Options options;
        options.create_if_missing = true;
        options.filter_policy     = filter;

        if (leveldb::DB::Open(options, name, &opened).ok()) {
            m_Shared.reset(opened);
            known = m_Shared;
        }
    }

    m_Database = m_Shared.get();
    m_Status   = m_Database != nullptr;
}

bool DB::set(const char *key, const uint8_t *data, size_t data_len)
{
    if (m_Database == nullptr) {
        return false;
    }

    leveldb::Slice input(reinterpret_cast<const char *>(data), data_len);
    leveldb::Status status
        = m_Database->Put(leveldb::WriteOptions(), key, input);

    return status.ok();
}

bool DB::set(const char *key, const char *string)
{
    if (m_Database == nullptr) {
        return false;
    }

    leveldb::Slice input(string);
    leveldb::Status status
        = m_Database->Put(leveldb::WriteOptions(), key, input);

    return status.ok();
}

bool DB::set(const char *key, const std::string &string)
{
    if (m_Database == nullptr) {
        return false;
    }

    leveldb::Status status
        = m_Database->Put(leveldb::WriteOptions(), key, string);

    return status.ok();
}

bool DB::get(const char *key, std::string &ret)
{
    if (m_Database == nullptr) {
        return false;
    }

    leveldb::Status status = m_Database->Get(leveldb::ReadOptions(), key, &ret);

    return status.ok();
}

bool DB::del(const char *key)
{
    if (m_Database == nullptr) {
        return false;
    }

    leveldb::Status status = m_Database->Delete(leveldb::WriteOptions(), key);

    return status.ok();
}

bool DB::drop()
{
    this->close();

    /* (locked by the ones that have it open : leveldb refuses then) */
    return leveldb::DestroyDB(m_Name, leveldb::Options()).ok();
}

bool DB::close()
{
    /* The last one closes it, under the lock : the next one that opens it finds it closed */
    std::lock_guard<std::mutex> guard(Databases().lock);

    m_Database = nullptr;
    m_Shared.reset();

    return true;
}

DB::~DB()
{
    this->close();
    free(m_Name);
}

} // namespace Core
} // namespace Nidium
