/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    Runtime ICU loader for Skia's SkUnicode_icu on Windows, backed by the
    system icu.dll (built into Windows 10 1903+ and Windows 11). Avoids
    bundling a second copy of ICU alongside SpiderMonkey's.
*/
#include "include/core/SkTypes.h"
#include "modules/skunicode/src/SkUnicode_icupriv.h"

#include <windows.h>

std::unique_ptr<SkICULib> SkLoadICULib()
{
    HMODULE dll = LoadLibraryW(L"icu.dll");
    if (!dll) {
        SkDEBUGF("ICU loader: failed to open icu.dll.\n");
        return nullptr;
    }

    bool ok = true;
    auto resolve = [&](const char *name, bool required) -> void * {
        void *addr = reinterpret_cast<void *>(GetProcAddress(dll, name));
        if (!addr && required) {
            ok = false;
        }
        return addr;
    };

    SkICULib lib{};

#define SKICU_FUNC(fname) \
    *reinterpret_cast<void **>(&lib.f_##fname) = resolve(#fname, true);
    SKICU_EMIT_FUNCS
#undef SKICU_FUNC

    *reinterpret_cast<void **>(&lib.f_ubrk_clone_)         = resolve("ubrk_clone", false);
    *reinterpret_cast<void **>(&lib.f_ubrk_safeClone_)     = resolve("ubrk_safeClone", false);
    *reinterpret_cast<void **>(&lib.f_ubrk_getLocaleByType) = resolve("ubrk_getLocaleByType", false);

    if (!ok || (!lib.f_ubrk_clone_ && !lib.f_ubrk_safeClone_)) {
        SkDEBUGF("ICU loader: failed to resolve required symbols from icu.dll.\n");
        FreeLibrary(dll);
        return nullptr;
    }

    return std::make_unique<SkICULib>(lib);
}
