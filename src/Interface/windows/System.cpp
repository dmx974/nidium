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
    char buffer[128];
    FILE *fp;
    std::string *result = new std::string();

    fp = _popen(cmd, "r");
    if (fp == nullptr) {
        delete result;
        return nullptr;
    }

    while (fgets(buffer, sizeof(buffer), fp) != nullptr) {
        result->append(buffer);
    }

    _pclose(fp);

    // FIXME : Memory leak, as on Linux : the caller doesn't free the result
    return result->c_str();
}

bool System::launchApplication(const char *path)
{
    wchar_t exe[MAX_PATH];
    DWORD len = GetModuleFileNameW(nullptr, exe, MAX_PATH);

    if (len == 0 || len >= MAX_PATH || !path) {
        return false;
    }

    std::wstring cmd = L"\"" + std::wstring(exe) + L"\" \"" + Widen(path) + L"\"";
    STARTUPINFOW si   = {};
    PROCESS_INFORMATION pi;

    si.cb = sizeof(si);

    /* nidium.exe is a console application : no console for the new window, nothing inherited */
    if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, FALSE, DETACHED_PROCESS,
                        nullptr, nullptr, &si, &pi)) {
        return false;
    }

    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);

    return true;
}
// }}}

} // namespace Interface
} // namespace Nidium
