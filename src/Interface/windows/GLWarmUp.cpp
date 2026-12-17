/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The functions of the pixel formats and of WGL, which the NOGDI of the
    build leaves out. Nothing included <windows.h> before : Port.h never does.
*/
#undef NOGDI
#include <windows.h>

#include <stdlib.h>

namespace Nidium {
namespace Interface {

/*
    Loading the OpenGL driver is the longest step of the startup : 110 ms of
    the 250 with the driver of NVIDIA (its DLL of 40 MB, the check of its
    signature, its threads). The first call that needs the driver pays for it,
    which is the pixel format SDL chooses when it creates the window.

    This thread makes that first call instead, on a window nobody sees, while
    the main thread starts the JS engine and reads the application. What is
    loaded is for the process : the window of the application then gets its
    pixel format and its context in a few milliseconds, or waits for what is
    left of the load.
*/
static DWORD WINAPI LoadDriver(void *)
{
    HWND hwnd = CreateWindowExW(0, L"STATIC", L"", WS_POPUP, 0, 0, 1, 1, nullptr,
                                nullptr, GetModuleHandleW(nullptr), nullptr);

    if (!hwnd) {
        return 0;
    }

    HDC dc = GetDC(hwnd);

    if (dc) {
        PIXELFORMATDESCRIPTOR pfd = {};

        pfd.nSize      = sizeof(pfd);
        pfd.nVersion   = 1;
        pfd.dwFlags    = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
        pfd.iPixelType = PFD_TYPE_RGBA;
        pfd.cColorBits = 32;
        pfd.cDepthBits = 24;

        int format = ChoosePixelFormat(dc, &pfd);

        if (format != 0 && SetPixelFormat(dc, format, &pfd)) {
            HGLRC context = wglCreateContext(dc);

            if (context) {
                /* The driver starts its threads when a context is first made current */
                wglMakeCurrent(dc, context);
                wglMakeCurrent(nullptr, nullptr);
                wglDeleteContext(context);
            }
        }

        ReleaseDC(hwnd, dc);
    }

    DestroyWindow(hwnd);

    return 0;
}

void WarmUpOpenGL()
{
    /* NIDIUM_NO_GL_WARMUP=1 : the main thread loads the driver, as before (to compare) */
    if (getenv("NIDIUM_NO_GL_WARMUP") != nullptr) {
        return;
    }

    HANDLE thread = CreateThread(nullptr, 0, LoadDriver, nullptr, 0, nullptr);

    if (thread) {
        CloseHandle(thread);
    }
}

} // namespace Interface
} // namespace Nidium
