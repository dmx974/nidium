/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <windows.h>
#include <shellapi.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <sys/stat.h>

#include <string>

#include "System.h"

namespace Nidium {
namespace Interface {

// {{{ Functions
static std::wstring Widen(const char *str)
{
    int len = MultiByteToWideChar(CP_UTF8, 0, str, -1, nullptr, 0);
    std::wstring ret(len > 0 ? len - 1 : 0, L'\0');

    if (len > 1) {
        MultiByteToWideChar(CP_UTF8, 0, str, -1, ret.data(), len);
    }

    return ret;
}

/* UTF-8, with '/' as separator */
static std::string NarrowPath(const wchar_t *str)
{
    int len = WideCharToMultiByte(CP_UTF8, 0, str, -1, nullptr, 0, nullptr, nullptr);
    std::string ret(len > 0 ? len - 1 : 0, '\0');

    if (len > 1) {
        WideCharToMultiByte(CP_UTF8, 0, str, -1, ret.data(), len, nullptr, nullptr);
    }
    for (char &c : ret) {
        if (c == '\\') c = '/';
    }

    return ret;
}

static std::string EnvironmentPath(const wchar_t *name)
{
    wchar_t value[MAX_PATH];
    DWORD len = GetEnvironmentVariableW(name, value, MAX_PATH);

    return len > 0 && len < MAX_PATH ? NarrowPath(value) : std::string();
}
// }}}

// {{{ System
System::System()
{
    /*
        The window is created with the size the application asks for, in
        pixels : SDL doesn't scale it with the display (no "points" as on macOS)
    */
    m_fBackingStorePixelRatio = 1.0f;

    /* <root>/bin/nidium.exe : the framework is in <root>/src/Embed/ */
    wchar_t exe[MAX_PATH];
    DWORD len = GetModuleFileNameW(nullptr, exe, MAX_PATH);
    if (len > 0 && len < MAX_PATH) {
        std::string path = NarrowPath(exe);
        for (int i = 0; i < 2; i++) {
            size_t pos = path.rfind('/');
            if (pos == std::string::npos) break;
            path.resize(pos);
        }
        path += "/src/Embed/";
        m_EmbedPath = strdup(path.c_str());
    }
}

System::~System()
{
    if (m_InspectorProcess) CloseHandle(m_InspectorProcess);
    free(m_EmbedPath);
}

float System::backingStorePixelRatio()
{
    return m_fBackingStorePixelRatio;
}

const char *System::getEmbedDirectory()
{
    return m_EmbedPath;
}

const char *System::getCacheDirectory()
{
    std::string dir = EnvironmentPath(L"LOCALAPPDATA");

    if (dir.empty()) {
        dir = this->getUserDirectory();
    } else {
        dir += "/";
    }
    dir += "nidium/";

    if (mkdir(dir.c_str(), 0755) == -1 && errno != EEXIST) {
        ndm_logf(NDM_LOG_ERROR, "System", "Can't create cache directory %s", dir.c_str());
        return NULL;
    }

    return strdup(dir.c_str());
}

const char *System::getUserDirectory()
{
    static char home[MAX_PATH * 3];

    std::string dir = EnvironmentPath(L"USERPROFILE");
    snprintf(home, sizeof(home), "%s/", dir.c_str());

    return home;
}

void System::alert(const char *message, AlertType type)
{
    UINT icon = MB_ICONINFORMATION;

    switch (type) {
        case ALERT_WARNING:
            icon = MB_ICONWARNING;
            break;
        case ALERT_CRITIC:
            icon = MB_ICONERROR;
            break;
        default:
            break;
    }

    /*
        NIDIUM_BACKGROUND=1 (tests, tools) : no box. It would be the only
        visible window of the run, and would block it until someone clicks.
    */
    if (getenv("NIDIUM_BACKGROUND")) {
        std::string line = std::string("[alert] ") + message + "\n";
        fwrite(line.data(), 1, line.size(), stderr);
        fflush(stderr);
        return;
    }

    MessageBoxW(nullptr, Widen(message).c_str(), L"nidium", MB_OK | icon);
}

const char *System::cwd()
{
    static char dir[MAX_PATH * 3];

    if (!getcwd(dir, sizeof(dir))) {
        dir[0] = '\0';
    }

    return dir;
}

const char *System::getLanguage()
{
    static char lang[LOCALE_NAME_MAX_LENGTH * 3];
    wchar_t name[LOCALE_NAME_MAX_LENGTH];

    if (GetUserDefaultLocaleName(name, LOCALE_NAME_MAX_LENGTH) == 0) {
        return "en-US";
    }
    WideCharToMultiByte(CP_UTF8, 0, name, -1, lang, sizeof(lang), nullptr, nullptr);

    return lang;
}

void System::openURLInBrowser(const char *url)
{
    ShellExecuteW(nullptr, L"open", Widen(url).c_str(), nullptr, nullptr,
                  SW_SHOWNORMAL);
}

const char *System::execute(const char *cmd)
{
    /*
        cmd.exe /c, as _popen(), but without the console window that _popen()
        opens for an application that has none
    */
    SECURITY_ATTRIBUTES sa = { sizeof(sa), nullptr, TRUE };
    HANDLE readPipe = nullptr, writePipe = nullptr;

    if (!CreatePipe(&readPipe, &writePipe, &sa, 0)) {
        return nullptr;
    }
    SetHandleInformation(readPipe, HANDLE_FLAG_INHERIT, 0);

    HANDLE nul = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                             &sa, OPEN_EXISTING, 0, nullptr);

    STARTUPINFOW si = {};
    si.cb         = sizeof(si);
    si.dwFlags    = STARTF_USESTDHANDLES;
    si.hStdInput  = nul;
    si.hStdOutput = writePipe;
    si.hStdError  = GetStdHandle(STD_ERROR_HANDLE);

    PROCESS_INFORMATION pi = {};
    std::wstring line      = L"cmd.exe /c " + Widen(cmd);
    BOOL started = CreateProcessW(nullptr, line.data(), nullptr, nullptr, TRUE,
                                  CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);

    CloseHandle(writePipe);
    if (nul != INVALID_HANDLE_VALUE) {
        CloseHandle(nul);
    }

    if (!started) {
        CloseHandle(readPipe);
        return nullptr;
    }

    std::string *result = new std::string();
    char buffer[4096];
    DWORD got = 0;

    while (ReadFile(readPipe, buffer, sizeof(buffer), &got, nullptr) && got > 0) {
        result->append(buffer, got);
    }

    CloseHandle(readPipe);
    WaitForSingleObject(pi.hProcess, INFINITE);
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);

    // FIXME : Memory leak, as on Linux : the caller doesn't free the result
    return result->c_str();
}

/* An argument of a command line, as CommandLineToArgvW() reads it back */
static std::wstring QuoteArgument(const std::string &arg)
{
    std::wstring w = Widen(arg.c_str()), out = L"\"";
    size_t backslashes = 0;

    for (wchar_t c : w) {
        if (c == L'\\') {
            backslashes++;
            continue;
        }
        /* Backslashes before a quote are doubled, the quote escaped */
        out.append(c == L'"' ? backslashes * 2 + 1 : backslashes, L'\\');
        backslashes = 0;
        out += c;
    }
    out.append(backslashes * 2, L'\\');
    out += L'"';

    return out;
}

bool System::launchApplication(const char *path,
    const std::vector<std::string> &args)
{
    wchar_t exe[MAX_PATH];
    DWORD len = GetModuleFileNameW(nullptr, exe, MAX_PATH);

    if (len == 0 || len >= MAX_PATH || !path) {
        return false;
    }

    // JS_openInspector supplies --target. Keep the child handle across VM
    // reloads so two shortcuts cannot race before its first HWND or socket.
    // This is per application process, independent of other Nidium apps.
    const bool inspector = !args.empty() && args.front().rfind("--target=", 0) == 0;
    if (inspector && m_InspectorProcess) {
        if (WaitForSingleObject(m_InspectorProcess, 0) == WAIT_TIMEOUT) return true;
        CloseHandle(m_InspectorProcess);
        m_InspectorProcess = nullptr;
    }

    std::wstring cmd = L"\"" + std::wstring(exe) + L"\" " + QuoteArgument(path);

    for (const std::string &arg : args) {
        cmd += L" " + QuoteArgument(arg);
    }
    STARTUPINFOW si   = {};
    PROCESS_INFORMATION pi;

    si.cb = sizeof(si);

    /* nidium.exe is a console application : no console for the new window, nothing inherited */
    if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, FALSE, DETACHED_PROCESS,
                        nullptr, nullptr, &si, &pi)) {
        return false;
    }

    CloseHandle(pi.hThread);
    if (inspector) m_InspectorProcess = pi.hProcess;
    else CloseHandle(pi.hProcess);

    return true;
}
// }}}

} // namespace Interface
} // namespace Nidium
