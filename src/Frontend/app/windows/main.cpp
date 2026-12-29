/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <process.h>
#include <stdlib.h>

#include <windows.h>

#include "Core/Utils.h"
#include "WindowsUIInterface.h"
#include "System.h"

/* Declared by the loop (C, src/Loop) */
extern "C" {
unsigned long _nl_seed;
}

namespace Nidium {
namespace Interface {
class SystemInterface;
class UIInterface;

SystemInterface *SystemInterface::_interface = new System();
UIInterface *__NidiumUI;

/* GLWarmUp.cpp */
void WarmUpOpenGL();
} // namespace Interface
} // namespace Nidium

/* A handle given by the parent : a pipe, a file, a console */
static bool HasStdHandle(DWORD which)
{
    HANDLE handle = GetStdHandle(which);

    return handle && handle != INVALID_HANDLE_VALUE
           && GetFileType(handle) != FILE_TYPE_UNKNOWN;
}

/*
    nidium.exe is a Windows application : opened from the desktop, it has no
    console. Its logs go where the parent sends them (a pipe, a file), else to the
    console of the parent (a terminal), else nowhere. --console (or
    NIDIUM_CONSOLE=1) opens a console for them when there is none.
*/
static void SetupConsole(int argc, char **argv)
{
    bool hasOut = HasStdHandle(STD_OUTPUT_HANDLE);
    bool hasErr = HasStdHandle(STD_ERROR_HANDLE);

    /*
        A file or a pipe is fully buffered by the CRT: what a process that is killed (or
        crashes) printed last would be lost. The logs are written at once.
    */
    if (hasOut) {
        setvbuf(stdout, nullptr, _IONBF, 0);
    }

    if (hasOut && hasErr) {
        return;
    }

    bool wanted = getenv("NIDIUM_CONSOLE") != nullptr;

    for (int i = 1; i < argc && !wanted; i++) {
        wanted = strcmp(argv[i], "--console") == 0;
    }

    if (!AttachConsole(ATTACH_PARENT_PROCESS)) {
        if (!wanted || !AllocConsole()) {
            return;
        }
        SetConsoleTitleW(L"nidium");
    }

    SetConsoleOutputCP(CP_UTF8);

    if (!hasOut && freopen("CONOUT$", "w", stdout)) {
        setvbuf(stdout, nullptr, _IONBF, 0);
    }
    if (!hasErr && freopen("CONOUT$", "w", stderr)) {
        setvbuf(stderr, nullptr, _IONBF, 0);
    }
}

int main(int argc, char **argv)
{
#ifndef NIDIUM_NO_OPENGL
    /* First : the driver loads while everything else starts */
    Nidium::Interface::WarmUpOpenGL();
#endif

    SetupConsole(argc, argv);
    Nidium::Core::Utils::StartupMark("main()");

    Nidium::Interface::UIWindowsInterface UI;
    Nidium::Core::Utils::StartupMark("interface");

    Nidium::Interface::__NidiumUI = &UI;
    _nl_seed = time(NULL) ^ (_getpid() << 16);

    /* The arguments are UTF-8 : the code page of the process (nidium.manifest) */
    const char *nml = argc > 1 ? argv[1] : "embed://default.nml";

    UI.setArguments(argc, argv);

    if (!UI.runApplication(nml)) {
        return 0;
    }

    UI.runLoop();

    return 0;
}
