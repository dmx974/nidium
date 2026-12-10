/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <process.h>

#include "WindowsUIInterface.h"
#include "System.h"

/* Declared by libapenetwork (C) */
extern "C" {
unsigned long _ape_seed;
}

namespace Nidium {
namespace Interface {
class SystemInterface;
class UIInterface;

SystemInterface *SystemInterface::_interface = new System();
UIInterface *__NidiumUI;
} // namespace Interface
} // namespace Nidium

int main(int argc, char **argv)
{
    Nidium::Interface::UIWindowsInterface UI;

    Nidium::Interface::__NidiumUI = &UI;
    _ape_seed = time(NULL) ^ (_getpid() << 16);

    /* The arguments are UTF-8 : the code page of the process (nidium.manifest) */
    const char *nml = argc > 1 ? argv[1] : "embed://default.nml";

    UI.setArguments(argc, argv);

    if (!UI.runApplication(nml)) {
        return 0;
    }

    UI.runLoop();

    return 0;
}
