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
#include <string>
#include <unordered_map>

#include <dirent.h>
#include <getopt.h>
#include <dlfcn.h>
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
    for (char *c = full; *c; c++) {
        if (*c == '\\') *c = '/';
    }
    if (resolved) {
        memcpy(resolved, full, len + 1);
        return resolved;
    }

    return _strdup(full);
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

extern "C" unsigned int getuid(void)
{
    return 0;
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

// {{{ Memory maps
extern "C" void *mmap(void *, size_t len, int prot, int flags, int fd,
                      long long off)
{
    if (len == 0) {
        errno = EINVAL;
        return MAP_FAILED;
    }

    if (flags & MAP_ANON) {
        void *addr = VirtualAlloc(nullptr, len, MEM_RESERVE | MEM_COMMIT,
                                  (prot & PROT_WRITE) ? PAGE_READWRITE
                                                      : PAGE_READONLY);
        if (!addr) {
            errno = ENOMEM;
            return MAP_FAILED;
        }
        return addr;
    }

    // Files are only mapped to be read
    if (prot & PROT_WRITE) {
        errno = ENOTSUP;
        return MAP_FAILED;
    }

    HANDLE file = reinterpret_cast<HANDLE>(_get_osfhandle(fd));
    if (file == INVALID_HANDLE_VALUE) {
        errno = EBADF;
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
