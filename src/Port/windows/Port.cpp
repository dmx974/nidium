/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    The functions of POSIX declared by Port.h and the headers of include/, on
    Win32.
*/
#include <windows.h>

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <algorithm>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include <dirent.h>
#include <getopt.h>
#include <grp.h>
#include <dlfcn.h>
#include <pwd.h>
#include <pthread.h>
#include <semaphore.h>
#include <sys/mman.h>
#include <unistd.h>

// {{{ libc
/*
    Files are opened in binary mode, as on POSIX : the text mode of the CRT
    changes "\r\n" to "\n" and stops reading at 0x1A (the header of a PNG
    has both). Set before main() : nothing is opened before.
*/
static const int s_BinaryMode = (_set_fmode(_O_BINARY), 0);

extern "C" char *strndup(const char *str, size_t len)
{
    size_t n = strnlen(str, len);
    char *ret = static_cast<char *>(malloc(n + 1));

    if (ret) {
        memcpy(ret, str, n);
        ret[n] = '\0';
    }

    return ret;
}

extern "C" char *strcasestr(const char *haystack, const char *needle)
{
    size_t len = strlen(needle);

    for (; *haystack; haystack++) {
        if (_strnicmp(haystack, needle, len) == 0) {
            return const_cast<char *>(haystack);
        }
    }

    return len == 0 ? const_cast<char *>(haystack) : nullptr;
}

#undef getcwd
extern "C" char *nidium_getcwd(char *buf, int size)
{
    char *ret = _getcwd(buf, size);

    if (ret) {
        for (char *c = ret; *c; c++) {
            if (*c == '\\') *c = '/';
        }
    }

    return ret;
}

extern "C" char *strsep(char **stringp, const char *delim)
{
    char *start = *stringp;

    if (!start) {
        return nullptr;
    }

    char *end = start + strcspn(start, delim);
    if (*end) {
        *end     = '\0';
        *stringp = end + 1;
    } else {
        *stringp = nullptr;
    }

    return start;
}

extern "C" int asprintf(char **strp, const char *fmt, ...)
{
    va_list ap;

    va_start(ap, fmt);
    int ret = vasprintf(strp, fmt, ap);
    va_end(ap);

    return ret;
}

extern "C" int setenv(const char *name, const char *value, int overwrite)
{
    if (!overwrite && getenv(name)) {
        return 0;
    }

    return _putenv_s(name, value) == 0 ? 0 : -1;
}

/* An empty value removes the variable */
extern "C" int unsetenv(const char *name)
{
    return _putenv_s(name, "") == 0 ? 0 : -1;
}

extern "C" char *realpath(const char *path, char *resolved)
{
    char full[PATH_MAX];
    DWORD len = GetFullPathNameA(path, sizeof(full), full, nullptr);

    if (len == 0 || len >= sizeof(full)) {
        errno = ENAMETOOLONG;
        return nullptr;
    }
    if (GetFileAttributesA(full) == INVALID_FILE_ATTRIBUTES) {
        errno = ENOENT;
        return nullptr;
    }

    /*
        The path the file has once its links are followed (symbolic links, junctions),
        with the names as the disk has them : what tells that two paths are one file,
        which is what realpath() is called for. The file itself is asked, opened for
        nothing but its attributes : that works on a directory, and on a file another
        process locked.
    */
    HANDLE file = CreateFileA(full, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                              nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (file != INVALID_HANDLE_VALUE) {
        char target[PATH_MAX];
        DWORD tlen = GetFinalPathNameByHandleA(file, target, sizeof(target),
                                               FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        CloseHandle(file);

        /*
            "\\?\C:\dir\file" : a file of a drive. What is elsewhere (a share, which
            comes as "\\?\UNC\server\...", a volume without a letter) keeps the path it
            was given : nothing here reads such names.
        */
        if (tlen > 6 && tlen < sizeof(target) && strncmp(target, "\\\\?\\", 4) == 0
            && target[5] == ':' && target[6] == '\\') {
            len = tlen - 4;
            memcpy(full, target + 4, len + 1);
        }
    }

    for (char *c = full; *c; c++) {
        if (*c == '\\') *c = '/';
    }
    if (resolved) {
        memcpy(resolved, full, len + 1);
        return resolved;
    }

    return _strdup(full);
}

extern "C" int symlink(const char *target, const char *linkpath)
{
    /* A relative target is relative to the link, as the system reads it */
    std::string from(target);

    if (!(from.size() > 1 && from[1] == ':') && from[0] != '/' && from[0] != '\\') {
        std::string dir(linkpath);
        size_t slash = dir.find_last_of("/\\");

        from = (slash == std::string::npos ? std::string() : dir.substr(0, slash + 1)) + from;
    }

    DWORD attributes = GetFileAttributesA(from.c_str());
    DWORD flags      = 0x2; /* SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE */

    if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY)) {
        flags |= SYMBOLIC_LINK_FLAG_DIRECTORY;
    }

    /* The target is kept as it was given, but with the separators of Windows */
    std::string kept(target);

    for (char &c : kept) {
        if (c == '/') c = '\\';
    }

    if (CreateSymbolicLinkA(linkpath, kept.c_str(), flags)) {
        return 0;
    }

    switch (GetLastError()) {
        case ERROR_PRIVILEGE_NOT_HELD:
        case ERROR_ACCESS_DENIED:
            errno = EPERM;
            break;
        case ERROR_ALREADY_EXISTS:
        case ERROR_FILE_EXISTS:
            errno = EEXIST;
            break;
        default:
            errno = ENOENT;
            break;
    }

    return -1;
}

extern "C" unsigned int sleep(unsigned int seconds)
{
    Sleep(seconds * 1000);

    return 0;
}

extern "C" int usleep(unsigned int usec)
{
    Sleep((usec + 999) / 1000);

    return 0;
}

namespace {
/* One timer per thread that sleeps, closed when it ends */
struct SleepTimer
{
    HANDLE handle = nullptr;
    ~SleepTimer()
    {
        if (handle) {
            CloseHandle(handle);
        }
    }
};
thread_local SleepTimer g_SleepTimer;
} // namespace

extern "C" int nanosleep(const struct timespec *req, struct timespec *rem)
{
    if (!req || req->tv_sec < 0 || req->tv_nsec < 0 || req->tv_nsec >= 1000000000) {
        errno = EINVAL;
        return -1;
    }

    if (!g_SleepTimer.handle) {
        g_SleepTimer.handle = CreateWaitableTimerExW(
            nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
        if (!g_SleepTimer.handle) {
            /* Before Windows 10 1803 */
            g_SleepTimer.handle = CreateWaitableTimerExW(nullptr, nullptr, 0, TIMER_ALL_ACCESS);
        }
    }

    /* In units of 100 ns, negative : relative */
    LARGE_INTEGER due;
    due.QuadPart = -(static_cast<LONGLONG>(req->tv_sec) * 10000000 + req->tv_nsec / 100);
    if (due.QuadPart == 0) {
        due.QuadPart = -1;
    }

    if (!g_SleepTimer.handle || !SetWaitableTimer(g_SleepTimer.handle, &due, 0, nullptr, nullptr, FALSE)) {
        Sleep(static_cast<DWORD>(req->tv_sec * 1000 + (req->tv_nsec + 999999) / 1000000));
    } else {
        WaitForSingleObject(g_SleepTimer.handle, INFINITE);
    }

    if (rem) {
        rem->tv_sec  = 0;
        rem->tv_nsec = 0;
    }

    return 0;
}

// }}}

// {{{ Users and groups
/*
    Windows has no user and group ids : an account is a SID. The id of an account is
    here the last number of its SID (1001 ; 500 for the administrator of a machine, 513
    for the group of its users), which tells apart the accounts of one domain. So an id
    or a name is only looked up in the domain of the user the process runs as (the
    machine, or the domain it logged on) : anywhere else two accounts could have the
    same id.

    A process can't become another user. setuid() and setgid() accept who the process
    already is and refuse anything else (EPERM) : what they do on POSIX for a user that
    isn't root.
*/
namespace {

/* The SID of the user (TokenUser) or of the primary group (TokenPrimaryGroup) of the process */
bool TokenSid(TOKEN_INFORMATION_CLASS what, std::vector<BYTE> &sid)
{
    HANDLE token;

    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
        return false;
    }

    DWORD size = 0;
    GetTokenInformation(token, what, nullptr, 0, &size);

    std::vector<BYTE> info(size);
    bool ok = size && GetTokenInformation(token, what, info.data(), size, &size);

    CloseHandle(token);

    if (!ok) {
        return false;
    }

    PSID found = what == TokenUser
                     ? reinterpret_cast<TOKEN_USER *>(info.data())->User.Sid
                     : reinterpret_cast<TOKEN_PRIMARY_GROUP *>(info.data())->PrimaryGroup;
    BYTE *bytes = static_cast<BYTE *>(found);

    sid.assign(bytes, bytes + GetLengthSid(found));

    return true;
}

unsigned int IdOfSid(PSID sid)
{
    return *GetSidSubAuthority(sid, *GetSidSubAuthorityCount(sid) - 1);
}

bool IsUser(SID_NAME_USE use)
{
    return use == SidTypeUser;
}

/* The primary group of an account can be a group of any kind, or a user (itself) */
bool IsGroup(SID_NAME_USE use)
{
    return use == SidTypeGroup || use == SidTypeAlias || use == SidTypeWellKnownGroup
           || use == SidTypeUser;
}

bool NameOfSid(PSID sid, std::string &name, SID_NAME_USE &use)
{
    char account[512], domain[512];
    DWORD alen = sizeof(account), dlen = sizeof(domain);

    if (!LookupAccountSidA(nullptr, sid, account, &alen, domain, &dlen, &use)) {
        return false;
    }

    name = account;

    return true;
}

/*
    The account that has this id : the one of the process (its user, or its primary
    group when |group| is set), or one of the domain of its user
*/
bool AccountOfId(unsigned int id, bool group, std::string &name)
{
    std::vector<BYTE> sid;
    SID_NAME_USE use;

    if (!TokenSid(group ? TokenPrimaryGroup : TokenUser, sid)) {
        return false;
    }

    if (IdOfSid(sid.data()) != id) {
        if (!TokenSid(TokenUser, sid)) {
            return false;
        }
        *GetSidSubAuthority(sid.data(), *GetSidSubAuthorityCount(sid.data()) - 1) = id;
    }

    return NameOfSid(sid.data(), name, use) && (group ? IsGroup(use) : IsUser(use));
}

/* The id of the account that has this name, with the name as the system writes it */
bool AccountOfName(const char *wanted, bool group, unsigned int &id, std::string &name)
{
    BYTE found[SECURITY_MAX_SID_SIZE];
    char domain[512];
    DWORD flen = sizeof(found), dlen = sizeof(domain);
    SID_NAME_USE use;
    std::vector<BYTE> own, user;

    if (!wanted || !TokenSid(group ? TokenPrimaryGroup : TokenUser, own)
        || !TokenSid(TokenUser, user)) {
        return false;
    }

    /*
        The account of the process first, by its name alone : a user that has the name
        of its machine would be found as the machine
    */
    if (NameOfSid(own.data(), name, use) && _stricmp(name.c_str(), wanted) == 0) {
        id = IdOfSid(own.data());
        return true;
    }

    if (!LookupAccountNameA(nullptr, wanted, found, &flen, domain, &dlen, &use)
        || !(group ? IsGroup(use) : IsUser(use)) || !EqualPrefixSid(found, user.data())) {
        return false;
    }

    id = IdOfSid(found);

    return NameOfSid(found, name, use);
}

thread_local std::string t_UserName, t_UserDir, t_GroupName;
thread_local struct passwd t_User;
thread_local struct group t_Group;
thread_local char t_Empty[1];
thread_local char *t_NoMembers[1];

struct passwd *UserEntry(unsigned int id)
{
    const char *profile = id == getuid() ? getenv("USERPROFILE") : nullptr;

    t_UserDir = profile ? profile : "";

    t_User.pw_name   = &t_UserName[0];
    t_User.pw_passwd = t_Empty;
    t_User.pw_uid    = id;
    /* The group of another user isn't looked up */
    t_User.pw_gid   = id == getuid() ? getgid() : static_cast<unsigned int>(-1);
    t_User.pw_gecos = t_Empty;
    t_User.pw_dir   = &t_UserDir[0];
    t_User.pw_shell = t_Empty;

    return &t_User;
}

struct group *GroupEntry(unsigned int id)
{
    t_Group.gr_name   = &t_GroupName[0];
    t_Group.gr_passwd = t_Empty;
    t_Group.gr_gid    = id;
    t_Group.gr_mem    = t_NoMembers;

    return &t_Group;
}

} // namespace

extern "C" unsigned int getuid(void)
{
    static unsigned int uid = []() {
        std::vector<BYTE> sid;
        return TokenSid(TokenUser, sid) ? IdOfSid(sid.data()) : 0;
    }();

    return uid;
}

extern "C" unsigned int getgid(void)
{
    static unsigned int gid = []() {
        std::vector<BYTE> sid;
        return TokenSid(TokenPrimaryGroup, sid) ? IdOfSid(sid.data()) : 0;
    }();

    return gid;
}

extern "C" int setuid(unsigned int uid)
{
    if (uid != getuid()) {
        errno = EPERM;
        return -1;
    }

    return 0;
}

extern "C" int setgid(unsigned int gid)
{
    if (gid != getgid()) {
        errno = EPERM;
        return -1;
    }

    return 0;
}

/* The groups of a process are the ones of its token, which it can't replace */
extern "C" int setgroups(size_t size, const unsigned int *list)
{
    errno = EPERM;

    return -1;
}

extern "C" int initgroups(const char *user, unsigned int group)
{
    errno = EPERM;

    return -1;
}

/* An account that isn't found leaves errno to 0, as POSIX says */
extern "C" struct passwd *getpwuid(unsigned int uid)
{
    errno = 0;

    return AccountOfId(uid, false, t_UserName) ? UserEntry(uid) : nullptr;
}

extern "C" struct passwd *getpwnam(const char *name)
{
    unsigned int id;

    errno = 0;

    return AccountOfName(name, false, id, t_UserName) ? UserEntry(id) : nullptr;
}

extern "C" struct group *getgrgid(unsigned int gid)
{
    errno = 0;

    return AccountOfId(gid, true, t_GroupName) ? GroupEntry(gid) : nullptr;
}

extern "C" struct group *getgrnam(const char *name)
{
    unsigned int id;

    errno = 0;

    return AccountOfName(name, true, id, t_GroupName) ? GroupEntry(id) : nullptr;
}
// }}}

// {{{ Threads
namespace {

/* What a thread and the one joining it share. The last one frees it */
struct ThreadStart
{
    void *(*start)(void *);
    void *arg;
    void *retval;
    HANDLE handle;
    volatile LONG refs;
};

SRWLOCK g_ThreadsLock = SRWLOCK_INIT;
std::unordered_map<DWORD, ThreadStart *> *g_Threads;

void ReleaseThreadStart(ThreadStart *ts)
{
    if (InterlockedDecrement(&ts->refs) == 0) {
        delete ts;
    }
}

unsigned __stdcall ThreadMain(void *data)
{
    ThreadStart *ts = static_cast<ThreadStart *>(data);

    ts->retval = ts->start(ts->arg);
    ReleaseThreadStart(ts);

    return 0;
}

ThreadStart *TakeThread(pthread_t thread)
{
    ThreadStart *ts = nullptr;

    AcquireSRWLockExclusive(&g_ThreadsLock);
    if (g_Threads) {
        auto it = g_Threads->find(thread);
        if (it != g_Threads->end()) {
            ts = it->second;
            g_Threads->erase(it);
        }
    }
    ReleaseSRWLockExclusive(&g_ThreadsLock);

    return ts;
}

} // namespace

extern "C" int pthread_create(pthread_t *thread, const pthread_attr_t *,
                              void *(*start)(void *), void *arg)
{
    ThreadStart *ts = new ThreadStart{start, arg, nullptr, nullptr, 2};
    unsigned int id;

    // As the 8 MB of Linux : the JS engine of a thread uses 1 or 2 MB
    ts->handle = reinterpret_cast<HANDLE>(
        _beginthreadex(nullptr, 8 * 1024 * 1024, ThreadMain, ts,
                       CREATE_SUSPENDED | STACK_SIZE_PARAM_IS_A_RESERVATION, &id));
    if (!ts->handle) {
        delete ts;
        return EAGAIN;
    }

    AcquireSRWLockExclusive(&g_ThreadsLock);
    if (!g_Threads) {
        g_Threads = new std::unordered_map<DWORD, ThreadStart *>();
    }
    (*g_Threads)[id] = ts;
    ReleaseSRWLockExclusive(&g_ThreadsLock);

    *thread = id;
    ResumeThread(ts->handle);

    return 0;
}

extern "C" int pthread_join(pthread_t thread, void **retval)
{
    ThreadStart *ts = TakeThread(thread);

    if (!ts) {
        return ESRCH;
    }

    WaitForSingleObject(ts->handle, INFINITE);
    CloseHandle(ts->handle);
    if (retval) {
        *retval = ts->retval;
    }
    ReleaseThreadStart(ts);

    return 0;
}

extern "C" int pthread_detach(pthread_t thread)
{
    ThreadStart *ts = TakeThread(thread);

    if (!ts) {
        return ESRCH;
    }

    CloseHandle(ts->handle);
    ReleaseThreadStart(ts);

    return 0;
}

extern "C" pthread_t pthread_self(void)
{
    return GetCurrentThreadId();
}

extern "C" int pthread_equal(pthread_t a, pthread_t b)
{
    return a == b;
}
// }}}

// {{{ Mutexes & conditions
static PSRWLOCK SRW(pthread_mutex_t *mutex)
{
    return reinterpret_cast<PSRWLOCK>(&mutex->lock);
}

extern "C" int pthread_mutexattr_init(pthread_mutexattr_t *attr)
{
    attr->type = PTHREAD_MUTEX_DEFAULT;

    return 0;
}

extern "C" int pthread_mutexattr_destroy(pthread_mutexattr_t *)
{
    return 0;
}

extern "C" int pthread_mutexattr_settype(pthread_mutexattr_t *attr, int type)
{
    attr->type = type;

    return 0;
}

extern "C" int pthread_mutex_init(pthread_mutex_t *mutex,
                                  const pthread_mutexattr_t *attr)
{
    InitializeSRWLock(SRW(mutex));
    mutex->owner = 0;
    mutex->count = 0;
    mutex->type  = attr ? attr->type : PTHREAD_MUTEX_DEFAULT;

    return 0;
}

extern "C" int pthread_mutex_destroy(pthread_mutex_t *)
{
    return 0;
}

extern "C" int pthread_mutex_lock(pthread_mutex_t *mutex)
{
    DWORD self = GetCurrentThreadId();

    if (mutex->owner == self) {
        if (mutex->type != PTHREAD_MUTEX_RECURSIVE) {
            return EDEADLK;
        }
        mutex->count++;
        return 0;
    }

    AcquireSRWLockExclusive(SRW(mutex));
    mutex->owner = self;
    mutex->count = 1;

    return 0;
}

extern "C" int pthread_mutex_trylock(pthread_mutex_t *mutex)
{
    DWORD self = GetCurrentThreadId();

    if (mutex->owner == self) {
        if (mutex->type != PTHREAD_MUTEX_RECURSIVE) {
            return EBUSY;
        }
        mutex->count++;
        return 0;
    }

    if (!TryAcquireSRWLockExclusive(SRW(mutex))) {
        return EBUSY;
    }
    mutex->owner = self;
    mutex->count = 1;

    return 0;
}

extern "C" int pthread_mutex_unlock(pthread_mutex_t *mutex)
{
    if (mutex->owner != GetCurrentThreadId()) {
        return EPERM;
    }
    if (--mutex->count > 0) {
        return 0;
    }
    mutex->owner = 0;
    ReleaseSRWLockExclusive(SRW(mutex));

    return 0;
}

extern "C" int pthread_cond_init(pthread_cond_t *cond, const pthread_condattr_t *)
{
    InitializeConditionVariable(reinterpret_cast<PCONDITION_VARIABLE>(&cond->cv));

    return 0;
}

extern "C" int pthread_cond_destroy(pthread_cond_t *)
{
    return 0;
}

extern "C" int pthread_cond_wait(pthread_cond_t *cond, pthread_mutex_t *mutex)
{
    DWORD self = GetCurrentThreadId();
    unsigned int count = mutex->count;

    if (mutex->owner != self) {
        return EPERM;
    }

    // The lock is released while waiting : it has no owner
    mutex->owner = 0;
    SleepConditionVariableSRW(reinterpret_cast<PCONDITION_VARIABLE>(&cond->cv),
                              SRW(mutex), INFINITE, 0);
    mutex->owner = self;
    mutex->count = count;

    return 0;
}

extern "C" int pthread_cond_signal(pthread_cond_t *cond)
{
    WakeConditionVariable(reinterpret_cast<PCONDITION_VARIABLE>(&cond->cv));

    return 0;
}

extern "C" int pthread_cond_broadcast(pthread_cond_t *cond)
{
    WakeAllConditionVariable(reinterpret_cast<PCONDITION_VARIABLE>(&cond->cv));

    return 0;
}
// }}}

// {{{ Thread specific data
static BOOL CALLBACK RunOnce(PINIT_ONCE once, PVOID routine, PVOID *context)
{
    reinterpret_cast<void (*)(void)>(routine)();

    return TRUE;
}

extern "C" int pthread_once(pthread_once_t *once, void (*routine)(void))
{
    static_assert(sizeof(pthread_once_t) == sizeof(INIT_ONCE),
                  "pthread_once_t must hold an INIT_ONCE");

    return InitOnceExecuteOnce(reinterpret_cast<PINIT_ONCE>(once), RunOnce,
                               reinterpret_cast<PVOID>(routine), nullptr)
               ? 0
               : EINVAL;
}

extern "C" int pthread_key_create(pthread_key_t *key, void (*destructor)(void *))
{
    /*
        FLS callbacks are called when the thread exits, for the slots that
        aren't null, like the destructors of pthread (__stdcall is the C
        convention on x64)
    */
    DWORD index = FlsAlloc(reinterpret_cast<PFLS_CALLBACK_FUNCTION>(destructor));

    if (index == FLS_OUT_OF_INDEXES) {
        return EAGAIN;
    }
    *key = index;

    return 0;
}

extern "C" int pthread_key_delete(pthread_key_t key)
{
    return FlsFree(key) ? 0 : EINVAL;
}

extern "C" int pthread_setspecific(pthread_key_t key, const void *value)
{
    return FlsSetValue(key, const_cast<void *>(value)) ? 0 : EINVAL;
}

extern "C" void *pthread_getspecific(pthread_key_t key)
{
    return FlsGetValue(key);
}
// }}}

// {{{ Semaphores
extern "C" int sem_init(sem_t *sem, int, unsigned int value)
{
    sem->handle = CreateSemaphoreW(nullptr, static_cast<LONG>(value), LONG_MAX,
                                   nullptr);

    return sem->handle ? 0 : -1;
}

extern "C" int sem_destroy(sem_t *sem)
{
    CloseHandle(sem->handle);
    sem->handle = nullptr;

    return 0;
}

extern "C" int sem_wait(sem_t *sem)
{
    return WaitForSingleObject(sem->handle, INFINITE) == WAIT_OBJECT_0 ? 0 : -1;
}

extern "C" int sem_post(sem_t *sem)
{
    return ReleaseSemaphore(sem->handle, 1, nullptr) ? 0 : -1;
}
// }}}

// {{{ Directories
struct nidium_DIR
{
    HANDLE find;
    WIN32_FIND_DATAA data;
    bool pending; /* data holds an entry not returned yet */
    std::string pattern;
    struct dirent entry;
};

static bool FindFirst(DIR *dir)
{
    dir->find    = FindFirstFileExA(dir->pattern.c_str(), FindExInfoBasic,
                                    &dir->data, FindExSearchNameMatch, nullptr,
                                    FIND_FIRST_EX_LARGE_FETCH);
    dir->pending = dir->find != INVALID_HANDLE_VALUE;

    return dir->pending || GetLastError() == ERROR_FILE_NOT_FOUND;
}

extern "C" DIR *opendir(const char *path)
{
    DWORD attrs = GetFileAttributesA(path);

    if (attrs == INVALID_FILE_ATTRIBUTES) {
        errno = ENOENT;
        return nullptr;
    }
    if (!(attrs & FILE_ATTRIBUTE_DIRECTORY)) {
        errno = ENOTDIR;
        return nullptr;
    }

    DIR *dir     = new DIR();
    dir->pattern = path;
    if (!dir->pattern.empty() && dir->pattern.back() != '/'
        && dir->pattern.back() != '\\') {
        dir->pattern += '/';
    }
    dir->pattern += '*';

    if (!FindFirst(dir)) {
        delete dir;
        errno = EACCES;
        return nullptr;
    }

    return dir;
}

extern "C" struct dirent *readdir(DIR *dir)
{
    if (!dir->pending) {
        if (dir->find == INVALID_HANDLE_VALUE
            || !FindNextFileA(dir->find, &dir->data)) {
            return nullptr;
        }
    }
    dir->pending = false;

    strncpy(dir->entry.d_name, dir->data.cFileName,
            sizeof(dir->entry.d_name) - 1);
    dir->entry.d_name[sizeof(dir->entry.d_name) - 1] = '\0';
    dir->entry.d_type = (dir->data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
                            ? DT_DIR
                            : DT_REG;

    return &dir->entry;
}

extern "C" void rewinddir(DIR *dir)
{
    if (dir->find != INVALID_HANDLE_VALUE) {
        FindClose(dir->find);
    }
    FindFirst(dir);
}

extern "C" int closedir(DIR *dir)
{
    if (dir->find != INVALID_HANDLE_VALUE) {
        FindClose(dir->find);
    }
    delete dir;

    return 0;
}
// }}}

// {{{ Shared libraries
static thread_local char g_DLError[512];

static void SetDLError(const char *what)
{
    char msg[256] = "";

    FormatMessageA(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
                   nullptr, GetLastError(), 0, msg, sizeof(msg), nullptr);
    snprintf(g_DLError, sizeof(g_DLError), "%s : %s", what, msg);
}

extern "C" void *dlopen(const char *path, int)
{
    HMODULE module = LoadLibraryA(path);

    if (!module) {
        SetDLError(path);
    }

    return module;
}

extern "C" void *dlsym(void *handle, const char *symbol)
{
    FARPROC proc = GetProcAddress(static_cast<HMODULE>(handle), symbol);

    if (!proc) {
        SetDLError(symbol);
    }

    return reinterpret_cast<void *>(proc);
}

extern "C" int dlclose(void *handle)
{
    return FreeLibrary(static_cast<HMODULE>(handle)) ? 0 : -1;
}

extern "C" const char *dlerror(void)
{
    if (!g_DLError[0]) {
        return nullptr;
    }

    return g_DLError;
}
// }}}

// {{{ Files
/*
    The handle of a file of the CRT, INVALID_HANDLE_VALUE and EBADF for what open() gives
    when it fails. A number that isn't an open file ends the process with its stack, as it
    does for read() and close() (OnInvalidParameter()).
*/
static HANDLE HandleOf(int fd)
{
    HANDLE file = fd < 0 ? INVALID_HANDLE_VALUE : reinterpret_cast<HANDLE>(_get_osfhandle(fd));

    if (file == INVALID_HANDLE_VALUE) {
        errno = EBADF;
    }

    return file;
}

extern "C" ssize_t pread(int fd, void *buf, size_t count, long long offset)
{
    HANDLE file = HandleOf(fd);

    if (file == INVALID_HANDLE_VALUE) {
        return -1;
    }
    if (offset < 0) {
        errno = EINVAL;
        return -1;
    }

    /* ReadFile() at a place moves the place of the file : pread() doesn't */
    long long place = _lseeki64(fd, 0, SEEK_CUR);

    OVERLAPPED at = {};
    at.Offset     = static_cast<DWORD>(offset & 0xffffffff);
    at.OffsetHigh = static_cast<DWORD>(static_cast<unsigned long long>(offset) >> 32);

    DWORD got = 0;
    BOOL ok   = ReadFile(file, buf, static_cast<DWORD>(count > 0x7fffffff ? 0x7fffffff : count), &got, &at);
    DWORD err = ok ? 0 : GetLastError();

    if (place >= 0) {
        _lseeki64(fd, place, SEEK_SET);
    }

    if (!ok) {
        if (err == ERROR_HANDLE_EOF) {
            return 0;
        }
        errno = EIO;
        return -1;
    }

    return static_cast<ssize_t>(got);
}

/* 100 ns since 1601, from seconds and nanoseconds since 1970 */
static FILETIME FileTimeOf(long long seconds, long nanoseconds)
{
    unsigned long long ticks = (static_cast<unsigned long long>(seconds) + 11644473600ull) * 10000000ull
                               + static_cast<unsigned long long>(nanoseconds) / 100;
    FILETIME time;

    time.dwLowDateTime  = static_cast<DWORD>(ticks & 0xffffffff);
    time.dwHighDateTime = static_cast<DWORD>(ticks >> 32);

    return time;
}

/* Sets the times of the file of |setter| (now without |times|) and closes it */
static int SetTimesAndClose(HANDLE setter, const struct timespec times[2])
{
    if (setter == INVALID_HANDLE_VALUE) {
        errno = EACCES;
        return -1;
    }

    FILETIME read, written;

    if (times == nullptr) {
        GetSystemTimeAsFileTime(&read);
        written = read;
    } else {
        read    = FileTimeOf(times[0].tv_sec, times[0].tv_nsec);
        written = FileTimeOf(times[1].tv_sec, times[1].tv_nsec);
    }

    BOOL ok = SetFileTime(setter, nullptr, &read, &written);

    CloseHandle(setter);

    if (!ok) {
        errno = EACCES;
        return -1;
    }

    return 0;
}

extern "C" int futimens(int fd, const struct timespec times[2])
{
    HANDLE file = HandleOf(fd);

    if (file == INVALID_HANDLE_VALUE) {
        return -1;
    }

    /*
        A handle that was opened to read the file can't set its times : another one of the
        same file can, whoever has it open
    */
    return SetTimesAndClose(ReOpenFile(file, FILE_WRITE_ATTRIBUTES,
                                       FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 0),
                            times);
}

/* Relative to the current directory only (AT_FDCWD), and a link is followed */
extern "C" int utimensat(int dirfd, const char *path, const struct timespec times[2], int flags)
{
    if (dirfd != AT_FDCWD || flags != 0) {
        errno = ENOTSUP;
        return -1;
    }

    /* FILE_FLAG_BACKUP_SEMANTICS : a directory can be opened */
    HANDLE setter = CreateFileA(path, FILE_WRITE_ATTRIBUTES,
                                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);

    if (setter == INVALID_HANDLE_VALUE) {
        DWORD err = GetLastError();

        errno = err == ERROR_FILE_NOT_FOUND || err == ERROR_PATH_NOT_FOUND ? ENOENT : EACCES;
        return -1;
    }

    return SetTimesAndClose(setter, times);
}

/* The file gets this size : cut, or longer with zeros */
extern "C" int truncate(const char *path, long long length)
{
    int fd = _open(path, _O_WRONLY | _O_BINARY);

    if (fd < 0) {
        return -1;
    }

    errno_t err = length < 0 ? EINVAL : _chsize_s(fd, length);

    _close(fd);

    if (err != 0) {
        errno = err;
        return -1;
    }

    return 0;
}

extern "C" int nidium_rename(const char *from, const char *to)
{
    /* The paths are UTF-8, as the code page of the process */
    if (MoveFileExA(from, to, MOVEFILE_REPLACE_EXISTING)) {
        return 0;
    }

    switch (GetLastError()) {
        case ERROR_FILE_NOT_FOUND:
        case ERROR_PATH_NOT_FOUND:
        case ERROR_INVALID_NAME:
            errno = ENOENT;
            break;
        case ERROR_NOT_SAME_DEVICE:
            errno = EXDEV;
            break;
        case ERROR_DISK_FULL:
            errno = ENOSPC;
            break;
        default:
            /* The new name is a directory, or a file somebody has open, or read-only */
            errno = EACCES;
            break;
    }

    return -1;
}

extern "C" char *mkdtemp(char *tmpl)
{
    static const char letters[] = "abcdefghijklmnopqrstuvwxyz0123456789";
    size_t len                  = tmpl ? strlen(tmpl) : 0;

    if (len < 6 || strcmp(tmpl + len - 6, "XXXXXX") != 0) {
        errno = EINVAL;
        return nullptr;
    }

    LARGE_INTEGER counter;
    QueryPerformanceCounter(&counter);

    unsigned long long seed = static_cast<unsigned long long>(counter.QuadPart)
                              ^ (static_cast<unsigned long long>(GetCurrentProcessId()) << 32)
                              ^ GetCurrentThreadId();

    for (int tries = 0; tries < 100; tries++) {
        for (int i = 0; i < 6; i++) {
            /* xorshift : a name nobody has, not a secret */
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            tmpl[len - 6 + i] = letters[seed % (sizeof(letters) - 1)];
        }

        if (_mkdir(tmpl) == 0) {
            return tmpl;
        }
        if (errno != EEXIST) {
            return nullptr;
        }
    }

    errno = EEXIST;
    return nullptr;
}
// }}}

// {{{ Memory maps
extern "C" void *mmap(void *, size_t len, int prot, int flags, int fd,
                      long long off)
{
    if (len == 0) {
        errno = EINVAL;
        return MAP_FAILED;
    }

    if (flags & MAP_ANON) {
        /*
            Committed pages count against the memory of the system at once
            (no overcommit) : PROT_NONE only reserves the addresses, and
            mprotect() commits what is used.
        */
        void *addr = prot == PROT_NONE
                         ? VirtualAlloc(nullptr, len, MEM_RESERVE, PAGE_NOACCESS)
                         : VirtualAlloc(nullptr, len, MEM_RESERVE | MEM_COMMIT,
                                        (prot & PROT_WRITE) ? PAGE_READWRITE
                                                            : PAGE_READONLY);
        if (!addr) {
            errno = ENOMEM;
            return MAP_FAILED;
        }
        return addr;
    }

    /*
        A private mapping that is written is a copy of the file nobody else sees : the file
        is read in anonymous memory, at once, and isn't kept (a file that is mapped can't be
        removed nor replaced here). What is after the end of the file is zeros, as in a
        mapping. munmap() frees it like any anonymous memory.
    */
    if (prot & PROT_WRITE) {
        if (!(flags & MAP_PRIVATE)) {
            // A file is only mapped MAP_SHARED to be read
            errno = ENOTSUP;
            return MAP_FAILED;
        }

        char *copy = static_cast<char *>(VirtualAlloc(nullptr, len, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE));

        if (!copy) {
            errno = ENOMEM;
            return MAP_FAILED;
        }

        for (size_t done = 0; done < len;) {
            ssize_t got = pread(fd, copy + done, len - done, off + static_cast<long long>(done));

            if (got < 0) {
                // errno is the one of pread()
                VirtualFree(copy, 0, MEM_RELEASE);
                return MAP_FAILED;
            }
            if (got == 0) {
                break;
            }

            done += static_cast<size_t>(got);
        }

        return copy;
    }

    HANDLE file = HandleOf(fd);
    if (file == INVALID_HANDLE_VALUE) {
        return MAP_FAILED;
    }

    HANDLE mapping = CreateFileMappingW(file, nullptr, PAGE_READONLY, 0, 0, nullptr);
    if (!mapping) {
        errno = EACCES;
        return MAP_FAILED;
    }

    // The view keeps the mapping
    void *addr = MapViewOfFile(mapping, FILE_MAP_READ,
                               static_cast<DWORD>(off >> 32),
                               static_cast<DWORD>(off & 0xffffffff), len);
    CloseHandle(mapping);
    if (!addr) {
        errno = EACCES;
        return MAP_FAILED;
    }

    return addr;
}

/* Anonymous memory only : commits the pages (decommits them for PROT_NONE) */
extern "C" int mprotect(void *addr, size_t len, int prot)
{
    if (prot == PROT_NONE) {
        if (!VirtualFree(addr, len, MEM_DECOMMIT)) {
            errno = EINVAL;
            return -1;
        }
        return 0;
    }

    if (!VirtualAlloc(addr, len, MEM_COMMIT,
                      (prot & PROT_WRITE) ? PAGE_READWRITE : PAGE_READONLY)) {
        errno = ENOMEM;
        return -1;
    }

    return 0;
}

extern "C" int munmap(void *addr, size_t)
{
    MEMORY_BASIC_INFORMATION info;

    if (!VirtualQuery(addr, &info, sizeof(info))) {
        errno = EINVAL;
        return -1;
    }
    if (info.Type == MEM_MAPPED) {
        return UnmapViewOfFile(addr) ? 0 : -1;
    }

    return VirtualFree(addr, 0, MEM_RELEASE) ? 0 : -1;
}
// }}}

// {{{ getopt
/*
    Options are only read until the first argument that isn't one (as
    POSIXLY_CORRECT) : what follows the script belongs to it.
*/
extern "C" {
char *optarg;
int optind = 1, opterr = 1, optopt;
}

static int g_OptPos = 1; /* in a group of short options : -abc */

static int ParseShort(int argc, char *const argv[], const char *optstring)
{
    char *arg     = argv[optind];
    char c        = arg[g_OptPos++];
    const char *s = c != ':' ? strchr(optstring, c) : nullptr;
    bool last     = arg[g_OptPos] == '\0';

    optopt = c;
    if (!s) {
        if (opterr) fprintf(stderr, "%s: invalid option -- '%c'\n", argv[0], c);
        if (last) { optind++; g_OptPos = 1; }
        return '?';
    }
    if (s[1] != ':') {
        if (last) { optind++; g_OptPos = 1; }
        return c;
    }

    // An argument : the rest of this one, or the next one
    if (!last) {
        optarg = &arg[g_OptPos];
    } else if (s[2] == ':') {
        optarg = nullptr;
    } else if (optind + 1 < argc) {
        optarg = argv[++optind];
    } else {
        if (opterr) fprintf(stderr, "%s: option requires an argument -- '%c'\n", argv[0], c);
        optind++;
        g_OptPos = 1;
        return optstring[0] == ':' ? ':' : '?';
    }
    optind++;
    g_OptPos = 1;

    return c;
}

extern "C" int getopt_long(int argc, char *const argv[], const char *optstring,
                           const struct option *longopts, int *longindex)
{
    optarg = nullptr;
    if (optind >= argc) {
        return -1;
    }

    char *arg = argv[optind];
    if (g_OptPos == 1) {
        if (arg[0] != '-' || arg[1] == '\0') {
            return -1;
        }
        if (strcmp(arg, "--") == 0) {
            optind++;
            return -1;
        }
    }

    if (g_OptPos > 1 || arg[1] != '-' || !longopts) {
        return ParseShort(argc, argv, optstring);
    }

    const char *name = arg + 2;
    const char *eq   = strchr(name, '=');
    size_t len       = eq ? static_cast<size_t>(eq - name) : strlen(name);

    optind++;
    for (int i = 0; longopts[i].name; i++) {
        const struct option *o = &longopts[i];

        if (strncmp(o->name, name, len) != 0 || o->name[len] != '\0') {
            continue;
        }
        if (longindex) {
            *longindex = i;
        }
        if (eq) {
            if (o->has_arg == no_argument) {
                if (opterr) fprintf(stderr, "%s: option '--%s' doesn't allow an argument\n", argv[0], o->name);
                return '?';
            }
            optarg = const_cast<char *>(eq + 1);
        } else if (o->has_arg == required_argument) {
            if (optind >= argc) {
                if (opterr) fprintf(stderr, "%s: option '--%s' requires an argument\n", argv[0], o->name);
                return optstring[0] == ':' ? ':' : '?';
            }
            optarg = argv[optind++];
        }
        if (o->flag) {
            *o->flag = o->val;
            return 0;
        }
        return o->val;
    }

    if (opterr) fprintf(stderr, "%s: unrecognized option '%s'\n", argv[0], arg);

    return '?';
}

extern "C" int getopt(int argc, char *const argv[], const char *optstring)
{
    return getopt_long(argc, argv, optstring, nullptr, nullptr);
}
// }}}

// {{{ Crashes
/*
    A crash (an exception nobody handles, abort()) prints the stack with the
    names of the functions (from the .pdb next to the executable), as the
    sanitizers do : there is no core file to read afterwards.
    NIDIUM_NO_CRASH_HANDLER=1 leaves it to the system (to attach a debugger).
*/
#include <dbghelp.h>
#include <mmsystem.h>
#include <signal.h>

static void PrintStack(CONTEXT *ctx, const char *reason)
{
    HANDLE process = GetCurrentProcess();
    void *frames[64];
    USHORT count;

    fprintf(stderr, "\n[crash] %s\n", reason);

    SymSetOptions(SYMOPT_LOAD_LINES | SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS);
    SymInitialize(process, nullptr, TRUE);

    if (ctx) {
        // The stack of the exception, not the one of this handler
        STACKFRAME64 frame = {};
        CONTEXT copy       = *ctx;

        /*
            A call through a null (or wild) pointer : the address isn't in any
            module, so StackWalk64() finds no frame. The call pushed the return
            address : the walk starts from the caller.
        */
        if (copy.Rip == 0 || SymGetModuleBase64(process, copy.Rip) == 0) {
            DWORD64 ret = 0;
            SIZE_T read = 0;
            if (ReadProcessMemory(process, reinterpret_cast<void *>(copy.Rsp), &ret,
                                  sizeof(ret), &read)
                && read == sizeof(ret) && ret != 0) {
                fprintf(stderr, "  (no code at 0x%llx : called by the first frame below)\n",
                        static_cast<unsigned long long>(copy.Rip));
                copy.Rip = ret;
                copy.Rsp += 8;
            }
        }

        frame.AddrPC.Offset    = copy.Rip;
        frame.AddrPC.Mode      = AddrModeFlat;
        frame.AddrFrame.Offset = copy.Rbp;
        frame.AddrFrame.Mode   = AddrModeFlat;
        frame.AddrStack.Offset = copy.Rsp;
        frame.AddrStack.Mode   = AddrModeFlat;

        for (count = 0; count < 64; count++) {
            if (!StackWalk64(IMAGE_FILE_MACHINE_AMD64, process,
                             GetCurrentThread(), &frame, &copy, nullptr,
                             SymFunctionTableAccess64, SymGetModuleBase64,
                             nullptr)
                || frame.AddrPC.Offset == 0) {
                break;
            }
            frames[count] = reinterpret_cast<void *>(frame.AddrPC.Offset);
        }
    } else {
        count = CaptureStackBackTrace(1, 64, frames, nullptr);
    }

    char buffer[sizeof(SYMBOL_INFO) + 256];
    SYMBOL_INFO *symbol  = reinterpret_cast<SYMBOL_INFO *>(buffer);

    for (USHORT i = 0; i < count; i++) {
        DWORD64 addr = reinterpret_cast<DWORD64>(frames[i]);
        DWORD64 offset = 0;
        DWORD lineOffset = 0;
        IMAGEHLP_LINE64 line = { sizeof(line) };

        symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
        symbol->MaxNameLen   = 255;

        if (SymFromAddr(process, addr, &offset, symbol)) {
            if (SymGetLineFromAddr64(process, addr, &lineOffset, &line)) {
                fprintf(stderr, "  #%-2u %s+0x%llx %s:%lu\n", i, symbol->Name,
                        offset, line.FileName, line.LineNumber);
            } else {
                fprintf(stderr, "  #%-2u %s+0x%llx\n", i, symbol->Name, offset);
            }
        } else {
            fprintf(stderr, "  #%-2u 0x%llx\n", i, addr);
        }
    }

    /*
        A jump to an address that has no code (a function pointer or a vtable
        of an object that was freed) leaves nothing to walk when the return
        address isn't where the stack pointer is. What the stack has that
        looks like a return address is then printed : not a stack, but the
        functions that were running are among them, the callers first.
    */
    if (ctx && count <= 1 && SymGetModuleBase64(process, ctx->Rip) == 0) {
        fprintf(stderr, "  thread %lu, rsp %p : addresses of code found on the stack\n",
                GetCurrentThreadId(), reinterpret_cast<void *>(ctx->Rsp));

        /* The ones of the executable are what tells : a few of the others (a driver) */
        DWORD64 self = SymGetModuleBase64(
            process, reinterpret_cast<DWORD64>(GetModuleHandleW(nullptr)));
        int found  = 0;
        int others = 0;
        for (int i = 0; i < 16384 && found < 48; i++) {
            DWORD64 value = 0;
            SIZE_T read   = 0;

            if (!ReadProcessMemory(process, reinterpret_cast<void *>(ctx->Rsp + i * 8),
                                   &value, sizeof(value), &read)
                || read != sizeof(value)) {
                break;
            }

            DWORD64 base = value ? SymGetModuleBase64(process, value) : 0;
            if (base == 0 || (base != self && ++others > 8)) {
                continue;
            }

            DWORD64 offset = 0;
            DWORD lineOffset = 0;
            IMAGEHLP_LINE64 line = { sizeof(line) };

            symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
            symbol->MaxNameLen   = 255;

            if (!SymFromAddr(process, value, &offset, symbol)) {
                continue;
            }
            if (SymGetLineFromAddr64(process, value, &lineOffset, &line)) {
                fprintf(stderr, "  ?%-2d [rsp+0x%x] %s+0x%llx %s:%lu\n", found, i * 8,
                        symbol->Name, offset, line.FileName, line.LineNumber);
            } else {
                fprintf(stderr, "  ?%-2d [rsp+0x%x] %s+0x%llx\n", found, i * 8,
                        symbol->Name, offset);
            }
            found++;
        }
    }
    fflush(stderr);
}

/*
    The thread that started the process, which runs the loop : when another one
    crashes (a thread of the OpenGL driver, which runs the calls of the main
    thread later), its stack is what tells what nidium was doing.
*/
static HANDLE g_MainThread  = nullptr;
static DWORD g_MainThreadId = 0;

/*
    The frames of the main thread, from its context. Called while it's stopped,
    and it may have been stopped with the lock of the heap or of stderr : this
    only reads the unwind tables and the stack, and neither allocates nor
    prints. A stack that can't be read ends the walk (SEH : no C++ object here).
*/
static int CollectFrames(CONTEXT *ctx, DWORD64 *frames, int max)
{
    int count = 0;

    __try {
        while (count < max && ctx->Rip != 0) {
            frames[count++] = ctx->Rip;

            DWORD64 base          = 0;
            PRUNTIME_FUNCTION fn = RtlLookupFunctionEntry(ctx->Rip, &base, nullptr);

            if (!fn) {
                /* A leaf function : its return address is where the stack pointer is */
                ctx->Rip = *reinterpret_cast<DWORD64 *>(ctx->Rsp);
                ctx->Rsp += 8;
            } else {
                void *handlerData   = nullptr;
                DWORD64 establisher = 0;

                RtlVirtualUnwind(UNW_FLAG_NHANDLER, base, ctx->Rip, fn, ctx,
                                 &handlerData, &establisher, nullptr);
            }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) {
    }

    return count;
}

static void PrintMainThreadStack()
{
    if (!g_MainThread || GetCurrentThreadId() == g_MainThreadId) {
        return;
    }

    CONTEXT copy = {};
    DWORD64 frames[64];
    int count = 0;

    copy.ContextFlags = CONTEXT_FULL;

    if (SuspendThread(g_MainThread) == static_cast<DWORD>(-1)) {
        return;
    }
    if (GetThreadContext(g_MainThread, &copy)) {
        count = CollectFrames(&copy, frames, 64);
    }
    /* It runs again before anything is printed : see CollectFrames() */
    ResumeThread(g_MainThread);

    if (count == 0) {
        return;
    }

    fprintf(stderr, "  main thread (%lu) :\n", g_MainThreadId);

    HANDLE process = GetCurrentProcess();
    char buffer[sizeof(SYMBOL_INFO) + 256];
    SYMBOL_INFO *symbol = reinterpret_cast<SYMBOL_INFO *>(buffer);

    for (int i = 0; i < count; i++) {
        DWORD64 addr     = frames[i];
        DWORD64 offset   = 0;
        DWORD lineOffset = 0;
        IMAGEHLP_LINE64 line = { sizeof(line) };

        symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
        symbol->MaxNameLen   = 255;

        if (!SymFromAddr(process, addr, &offset, symbol)) {
            fprintf(stderr, "  m%-2d 0x%llx\n", i, addr);
        } else if (SymGetLineFromAddr64(process, addr, &lineOffset, &line)) {
            fprintf(stderr, "  m%-2d %s+0x%llx %s:%lu\n", i, symbol->Name, offset,
                    line.FileName, line.LineNumber);
        } else {
            fprintf(stderr, "  m%-2d %s+0x%llx\n", i, symbol->Name, offset);
        }
    }
    fflush(stderr);
}

static LONG WINAPI OnUnhandledException(EXCEPTION_POINTERS *info)
{
    char reason[96];

    if (info->ExceptionRecord->ExceptionCode == EXCEPTION_ACCESS_VIOLATION
        && info->ExceptionRecord->NumberParameters >= 2) {
        // What was done (0 : read, 1 : write, 8 : execute) and to which address
        ULONG_PTR what = info->ExceptionRecord->ExceptionInformation[0];

        snprintf(reason, sizeof(reason), "exception 0x%08lx at %p (%s %p)",
                 info->ExceptionRecord->ExceptionCode,
                 info->ExceptionRecord->ExceptionAddress,
                 what == 0 ? "reads" : what == 1 ? "writes" : "runs",
                 reinterpret_cast<void *>(
                     info->ExceptionRecord->ExceptionInformation[1]));
    } else {
        snprintf(reason, sizeof(reason), "exception 0x%08lx at %p",
                 info->ExceptionRecord->ExceptionCode,
                 info->ExceptionRecord->ExceptionAddress);
    }
    PrintStack(info->ContextRecord, reason);
    PrintMainThreadStack();

    return EXCEPTION_CONTINUE_SEARCH;
}

static void OnAbort(int)
{
    PrintStack(nullptr, "abort()");
}

// A function of the CRT was given an invalid argument (a closed fd...)
static void OnInvalidParameter(const wchar_t *, const wchar_t *,
                               const wchar_t *, unsigned int, uintptr_t)
{
    PrintStack(nullptr, "invalid parameter given to the CRT");
    TerminateProcess(GetCurrentProcess(), 3);
}

static void OnPureCall()
{
    PrintStack(nullptr, "pure virtual function call");
    TerminateProcess(GetCurrentProcess(), 3);
}

static struct CrashHandler
{
    CrashHandler()
    {
        const char *off = getenv("NIDIUM_NO_CRASH_HANDLER");

        if (off && *off && strcmp(off, "0") != 0) {
            return;
        }
        g_MainThreadId = GetCurrentThreadId();
        DuplicateHandle(GetCurrentProcess(), GetCurrentThread(), GetCurrentProcess(),
                        &g_MainThread, 0, FALSE, DUPLICATE_SAME_ACCESS);

        SetUnhandledExceptionFilter(OnUnhandledException);
        signal(SIGABRT, OnAbort);
        _set_invalid_parameter_handler(OnInvalidParameter);
        _set_purecall_handler(OnPureCall);
        // No dialog box : the message goes to stderr
        _set_abort_behavior(0, _WRITE_ABORT_MSG | _CALL_REPORTFAULT);

        /* To test the handler : NIDIUM_CRASH_TEST=null-call calls a null function at startup */
        const char *test = getenv("NIDIUM_CRASH_TEST");
        if (test && strcmp(test, "null-call") == 0) {
            CallNullForTest();
        }
    }

    /* Not inlined : it is the caller that the stack must show */
    static __declspec(noinline) void CallNullForTest()
    {
        void (*volatile fn)() = nullptr;
        fn();
    }
} g_CrashHandler;
// }}}

// {{{ Samples of the main thread
/*
    NIDIUM_NATIVE_SAMPLES=<seconds>[,<first>] : where the main thread is, a thousand times a second for so many
    seconds, from <first> seconds after the start (2 by default), written on stderr : the functions that were running,
    their lines, and the functions that were on the stack. The profiler of nidium (require("Profiler")) tells what the
    JS does, this one what is under it, the frame first.
*/
static void SampleMainThread(double seconds, double first)
{
    struct Stack
    {
        DWORD64 frames[48];
        int count;
    };
    std::vector<Stack> stacks;
    LARGE_INTEGER now, frequency;

    stacks.reserve(static_cast<size_t>(seconds * 1000) + 1);
    Sleep(static_cast<DWORD>(first * 1000));
    timeBeginPeriod(1);
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);

    for (LONGLONG end = now.QuadPart + static_cast<LONGLONG>(seconds * frequency.QuadPart);
         now.QuadPart < end && stacks.size() < stacks.capacity(); QueryPerformanceCounter(&now)) {
        CONTEXT context = {};
        Stack stack     = {};

        Sleep(1);
        context.ContextFlags = CONTEXT_FULL;
        if (SuspendThread(g_MainThread) == static_cast<DWORD>(-1)) {
            break;
        }
        if (GetThreadContext(g_MainThread, &context)) {
            stack.count = CollectFrames(&context, stack.frames, 48);
        }
        /* Nothing is allocated nor written until it runs again : see CollectFrames() */
        ResumeThread(g_MainThread);
        stacks.push_back(stack);
    }
    timeEndPeriod(1);

    HANDLE process = GetCurrentProcess();
    std::unordered_map<DWORD64, std::pair<std::string, std::string>> known;
    std::unordered_map<std::string, int> functions, callers, lines, total;

    SymSetOptions(SYMOPT_LOAD_LINES | SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS);
    SymInitialize(process, nullptr, TRUE);

    auto nameOf = [&](DWORD64 address) -> const std::pair<std::string, std::string> & {
        auto found = known.find(address);

        if (found != known.end()) {
            return found->second;
        }

        char buffer[sizeof(SYMBOL_INFO) + 512];
        SYMBOL_INFO *symbol  = reinterpret_cast<SYMBOL_INFO *>(buffer);
        IMAGEHLP_LINE64 line = { sizeof(line) };
        IMAGEHLP_MODULE64 module = { sizeof(module) };
        DWORD64 offset       = 0;
        DWORD lineOffset     = 0;
        std::string name = "(compiled JS)", place;

        symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
        symbol->MaxNameLen   = 511;

        if (SymGetModuleInfo64(process, address, &module)) {
            /* The names of a library without symbols are the ones it exports : the closest, not the one */
            name = SymFromAddr(process, address, &offset, symbol) && offset < 65536
                       ? std::string(symbol->Name)
                       : std::string("?");
            if (module.SymType != SymPdb) {
                name = std::string(module.ModuleName) + "!" + name;
            }
        }
        if (SymGetLineFromAddr64(process, address, &lineOffset, &line)) {
            const char *file = strrchr(line.FileName, '\\');

            place = std::string(file ? file + 1 : line.FileName) + ":" + std::to_string(line.LineNumber);
        }

        return known[address] = { name, place };
    };

    for (const Stack &stack : stacks) {
        std::vector<std::string> seen;

        for (int i = 0; i < stack.count; i++) {
            /* The address a call returns to is the one after it */
            const auto &[name, place] = nameOf(stack.frames[i] - (i ? 1 : 0));

            if (i == 0) {
                functions[name]++;
                if (stack.count > 1) {
                    callers[name + "  <  " + nameOf(stack.frames[1] - 1).first]++;
                }
                if (!place.empty()) {
                    lines[place + "  " + name]++;
                }
            }
            if (std::find(seen.begin(), seen.end(), name) == seen.end()) {
                seen.push_back(name);
                total[name]++;
            }
        }
    }

    auto print = [&](const char *title, const std::unordered_map<std::string, int> &counts, size_t most) {
        std::vector<std::pair<std::string, int>> sorted(counts.begin(), counts.end());

        std::sort(sorted.begin(), sorted.end(), [](const auto &a, const auto &b) { return a.second > b.second; });
        fprintf(stderr, "[samples] %s\n", title);
        for (size_t i = 0; i < sorted.size() && i < most; i++) {
            fprintf(stderr, "[samples] %5.1f %%  %s\n", 100. * sorted[i].second / stacks.size(), sorted[i].first.c_str());
        }
    };

    fprintf(stderr, "[samples] %zu of the main thread in %.1f s\n", stacks.size(), seconds);
    print("what was running", functions, 45);
    print("who called it", callers, 60);
    print("its lines", lines, 45);
    print("what was on the stack", total, 60);
    fflush(stderr);
}

static struct NativeSamples
{
    NativeSamples()
    {
        const char *wanted = getenv("NIDIUM_NATIVE_SAMPLES");

        /* The handle of the thread comes with the crash handler, which is made before */
        if (!wanted || !g_MainThread) {
            return;
        }

        char *end      = nullptr;
        double seconds = strtod(wanted, &end), first = *end == ',' ? strtod(end + 1, nullptr) : 2;

        if (seconds > 0) {
            std::thread(SampleMainThread, std::min(seconds, 60.), std::max(first, 0.)).detach();
        }
    }
} g_NativeSamples;
// }}}
