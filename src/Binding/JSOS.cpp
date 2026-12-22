/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "JSOS.h"

#include "JSUtils.h"
#include "JSModules.h"
#include "Binding/JSModuleLoader.h"
#include <algorithm>
#include <string>
#include <thread>
#include <vector>
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <psapi.h>
#else
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach/mach.h>
#include <sys/sysctl.h>
#elif defined(__linux__)
#include <sys/sysinfo.h>
#include <cstdio>
#endif
#endif
#ifdef NIDIUM_PRODUCT_FRONTEND
#include "Interface/SystemInterface.h"
#endif

namespace Nidium {
namespace Binding {

// Cumulative counters only. Each observer chooses its interval, and there is
// no sampler or allocation in the frame loop when the inspector is closed.
static bool SystemStats(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    if (obj.IsEmpty()) return false;
    bool ok = true;
    auto put = [&](const char *key, double n) {
        v8::Local<v8::Value> value = v8::Number::New(cx, n);
        ok = ok && JSUtils::SetProperty(cx, obj, key, value);
    };
    put("cores", std::thread::hardware_concurrency());
#ifdef _WIN32
    auto ticks = [](FILETIME t) {
        return static_cast<double>(t.dwHighDateTime) * 4294967296.0 + t.dwLowDateTime;
    };
    HANDLE process = GetCurrentProcess();
    put("pid", GetCurrentProcessId());
    put("uptime", GetTickCount64() / 1000.0);
    FILETIME idle, kernel, user, start, end;
    if (GetSystemTimes(&idle, &kernel, &user)) {
        // Windows includes idle time in kernel time.
        put("totalTicks", ticks(kernel) + ticks(user));
        put("idleTicks", ticks(idle));
    }
    if (GetProcessTimes(process, &start, &end, &kernel, &user)) {
        put("processMs", (ticks(kernel) + ticks(user)) / 10000.0);
    }
    MEMORYSTATUSEX memory = {};
    memory.dwLength = sizeof(memory);
    if (GlobalMemoryStatusEx(&memory)) {
        put("totalBytes", static_cast<double>(memory.ullTotalPhys));
        put("availableBytes", static_cast<double>(memory.ullAvailPhys));
    }
    PROCESS_MEMORY_COUNTERS_EX usage = {};
    if (GetProcessMemoryInfo(process, reinterpret_cast<PROCESS_MEMORY_COUNTERS *>(&usage), sizeof(usage))) {
        put("rss", static_cast<double>(usage.WorkingSetSize));
        put("peakRss", static_cast<double>(usage.PeakWorkingSetSize));
        put("privateBytes", static_cast<double>(usage.PrivateUsage));
        put("pageFaults", usage.PageFaultCount);
    }
    IO_COUNTERS io;
    if (GetProcessIoCounters(process, &io)) {
        put("readBytes", static_cast<double>(io.ReadTransferCount));
        put("writeBytes", static_cast<double>(io.WriteTransferCount));
    }
    DWORD handles;
    if (GetProcessHandleCount(process, &handles)) put("handles", handles);
#else
    put("pid", getpid());
    struct rusage usage;
    if (getrusage(RUSAGE_SELF, &usage) == 0) {
        put("processMs", (usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) * 1000.0
                         + (usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1000.0);
        put("pageFaults", usage.ru_majflt + usage.ru_minflt);
#ifdef __APPLE__
        put("peakRss", usage.ru_maxrss);
#else
        put("peakRss", usage.ru_maxrss * 1024.0);
#endif
    }
#ifdef __APPLE__
    const auto host = mach_host_self();
    host_cpu_load_info_data_t cpu;
    mach_msg_type_number_t count = HOST_CPU_LOAD_INFO_COUNT;
    if (host_statistics(host, HOST_CPU_LOAD_INFO, reinterpret_cast<host_info_t>(&cpu), &count) == KERN_SUCCESS) {
        double total = 0;
        for (auto tick : cpu.cpu_ticks) total += tick;
        put("totalTicks", total);
        put("idleTicks", cpu.cpu_ticks[CPU_STATE_IDLE]);
    }
    vm_statistics64_data_t vm;
    count = HOST_VM_INFO64_COUNT;
    if (host_statistics64(host, HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&vm), &count) == KERN_SUCCESS) {
        put("availableBytes", static_cast<double>(vm.free_count + vm.inactive_count) * vm_page_size);
    }
    mach_port_deallocate(mach_task_self(), host);
    uint64_t bytes;
    size_t len = sizeof(bytes);
    if (sysctlbyname("hw.memsize", &bytes, &len, nullptr, 0) == 0) put("totalBytes", bytes);
    mach_task_basic_info_data_t task;
    count = MACH_TASK_BASIC_INFO_COUNT;
    if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO, reinterpret_cast<task_info_t>(&task), &count) == KERN_SUCCESS)
        put("rss", task.resident_size);
#elif defined(__linux__)
    struct sysinfo info;
    if (sysinfo(&info) == 0) {
        put("uptime", info.uptime);
        put("totalBytes", static_cast<double>(info.totalram) * info.mem_unit);
    }
    if (FILE *f = fopen("/proc/stat", "r")) {
        double u, n, k, idle, wait, irq, soft, steal;
        if (fscanf(f, "cpu %lf %lf %lf %lf %lf %lf %lf %lf", &u, &n, &k, &idle, &wait, &irq, &soft, &steal) == 8) {
            put("totalTicks", u + n + k + idle + wait + irq + soft + steal);
            put("idleTicks", idle + wait);
        }
        fclose(f);
    }
    if (FILE *f = fopen("/proc/meminfo", "r")) {
        char line[128];
        double kb;
        while (fgets(line, sizeof(line), f)) {
            if (sscanf(line, "MemAvailable: %lf", &kb) == 1) { put("availableBytes", kb * 1024); break; }
        }
        fclose(f);
    }
    if (FILE *f = fopen("/proc/self/statm", "r")) {
        double size, rss;
        if (fscanf(f, "%lf %lf", &size, &rss) == 2) put("rss", rss * sysconf(_SC_PAGESIZE));
        fclose(f);
    }
#endif
#endif
    args.rval().setObject(obj);
    return ok;
}


/*
    addresses() : the IPv4 addresses of this machine on its networks, not the loopback, which is what
    another device connects to. In the order of the system.
*/
static bool SystemAddresses(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<std::string> found;
    auto add = [&found](const struct sockaddr_in *addr) {
        char text[INET_ADDRSTRLEN] = { 0 };
        const uint32_t ip          = ntohl(addr->sin_addr.s_addr);

        /* 127.x is this machine, 169.254.x an interface nobody gave an address */
        if ((ip >> 24) == 127 || (ip >> 16) == 0xA9FE || ip == 0
            || !inet_ntop(AF_INET, &addr->sin_addr, text, sizeof(text))) {
            return;
        }
        if (std::find(found.begin(), found.end(), text) == found.end()) {
            found.push_back(text);
        }
    };

#ifdef _WIN32
    /* The name of the machine has all its addresses there. The loop started Winsock */
    char name[256] = { 0 };
    struct addrinfo hints = {}, *list = nullptr;

    hints.ai_family = AF_INET;
    if (gethostname(name, sizeof(name) - 1) == 0 && getaddrinfo(name, nullptr, &hints, &list) == 0) {
        for (struct addrinfo *it = list; it; it = it->ai_next) {
            add(reinterpret_cast<const struct sockaddr_in *>(it->ai_addr));
        }
        freeaddrinfo(list);
    }
#else
    struct ifaddrs *list = nullptr;

    if (getifaddrs(&list) == 0) {
        for (struct ifaddrs *it = list; it; it = it->ifa_next) {
            if (it->ifa_addr && it->ifa_addr->sa_family == AF_INET && (it->ifa_flags & IFF_UP)
                && !(it->ifa_flags & (IFF_LOOPBACK | IFF_POINTOPOINT))) {
                add(reinterpret_cast<const struct sockaddr_in *>(it->ifa_addr));
            }
        }
        freeifaddrs(list);
    }
#endif

    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::Array> array     = v8::Array::New(cx, static_cast<int>(found.size()));

    for (size_t i = 0; i < found.size(); i++) {
        if (array->Set(context, static_cast<uint32_t>(i), JSUtils::NewString(cx, found[i].c_str())).IsNothing()) {
            return false;
        }
    }
    args.rval().setObject(array);

    return true;
}

void JSOS::RegisterObject(v8::Isolate *cx)
{
    JSModuleLoader::RegisterNative("OS", JSOS::RegisterModule);
}

v8::Local<v8::Object> JSOS::RegisterModule(v8::Isolate *cx)
{
    v8::Local<v8::Object> exports = JSOS::ExposeObject(cx, "OS");
    if (exports.IsEmpty()
        || !JSUtils::DefineFunction(cx, exports, "stats", JSNativeCall<SystemStats>, 0)
        || !JSUtils::DefineFunction(cx, exports, "addresses", JSNativeCall<SystemAddresses>, 0)) {
        return v8::Local<v8::Object>();
    }

    // Platform
    v8::Local<v8::String> platformStr = JSUtils::NewStringWithEncoding(cx,
                                      NIDIUM_PLATFORM, strlen(NIDIUM_PLATFORM), "utf8");
    v8::Local<v8::Value> platform = v8::Local<v8::Value>(platformStr);

    JSUtils::DefineProperty(cx, exports, "platform", platform,
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE);

    // Language
#ifdef NIDIUM_PRODUCT_FRONTEND
    Interface::SystemInterface* interface = Interface::SystemInterface::GetInstance();
    const char *clang = interface->getLanguage();
    v8::Local<v8::String> langStr = JSUtils::NewStringWithEncoding(cx,
                                      clang, strlen(clang), "utf8");
    v8::Local<v8::Value> lang = v8::Local<v8::Value>(langStr);

    JSUtils::DefineProperty(cx, exports, "language", lang,
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE);
#endif

    return exports;
}

} // namespace Binding
} // namespace Nidium

