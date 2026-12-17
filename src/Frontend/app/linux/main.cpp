/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <libgen.h>
#include <time.h>
#include <locale.h>
#include <sys/types.h>
#include <linux/limits.h>

#ifdef NIDIUM_ENABLE_CRASHREPORTER
#include <client/linux/handler/exception_handler.h>
#endif

#include "X11UIInterface.h"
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
}
namespace App {

char _root[PATH_MAX]; // Using _root to store the location of nidium exec

#ifdef NIDIUM_ENABLE_CRASHREPORTER
static bool dumpCallback(const google_breakpad::MinidumpDescriptor &descriptor,
                         void *context,
                         bool succeeded)
{
    fprintf(stderr,
            "Nidium crash - Sending report - No personal information is "
            "transmited\n");
    char reporter[PATH_MAX];
    snprintf(reporter, PATH_MAX, "%s/nidium-crash-reporter",
             Nidium::App::_root);
    int ret = execl(reporter, "nidium-crash-reporter", descriptor.path(), NULL);
    printf("Crash reporter returned code %d\n", ret);
    return succeeded;
}
#endif

} // namespace App
} // namespace Nidium

int main(int argc, char **argv)
{
    /*
        The locale of the user, but not for numbers : the C library would
        then read and write them with the decimal separator of the language
        ("0,5"), where what nidium parses and prints is CSS and JS ("0.5").
        GTK is told not to set it again (System::initSystemUI()).
    */
    setlocale(LC_ALL, "");
    setlocale(LC_NUMERIC, "C");

    Nidium::Interface::UIX11Interface UI;

#ifdef NIDIUM_ENABLE_CRASHREPORTER
    google_breakpad::MinidumpDescriptor descriptor(UI.getCacheDirectory());
    google_breakpad::ExceptionHandler eh(descriptor, NULL, dumpCallback, NULL,
                                         true, -1);
#endif

    Nidium::Interface::__NidiumUI = &UI;
    _nl_seed = time(NULL) ^ (getpid() << 16);
    // argv[0] may be a bare command resolved by PATH or a desktop launcher.
    ssize_t len = readlink("/proc/self/exe", Nidium::App::_root, PATH_MAX - 1);
    if (len > 0) {
        Nidium::App::_root[len] = '\0';
        dirname(Nidium::App::_root);
    } else {
        getcwd(Nidium::App::_root, PATH_MAX);
    }

    const char *nml = NULL;

    nml = argc > 1 ? argv[1] : "embed://default.nml";

    UI.setArguments(argc, argv);

    if (!UI.runApplication(nml)) {
        return 0;
    }

    UI.runLoop();

    return 0;
}
