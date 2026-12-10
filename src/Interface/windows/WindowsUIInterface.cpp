/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* COM dialogs and DXGI use the types of GDI */
#undef NOGDI
#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <shobjidl.h>
#include <dxgi.h>

#include "WindowsUIInterface.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <string>
#include <vector>

#include <ape_netlib.h>

#include <SDL3/SDL.h>

#include "Core/Utils.h"
#include "System.h"
#include "Frontend/NML.h"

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
static char *NarrowPath(const wchar_t *str)
{
    int len   = WideCharToMultiByte(CP_UTF8, 0, str, -1, nullptr, 0, nullptr, nullptr);
    char *ret = static_cast<char *>(malloc(len > 0 ? len : 1));

    ret[0] = '\0';
    if (len > 0) {
        WideCharToMultiByte(CP_UTF8, 0, str, -1, ret, len, nullptr, nullptr);
    }
    for (char *c = ret; *c; c++) {
        if (*c == '\\') *c = '/';
    }

    return ret;
}

static HWND WindowHandle(SDL_Window *win)
{
    return static_cast<HWND>(SDL_GetPointerProperty(
        SDL_GetWindowProperties(win), SDL_PROP_WINDOW_WIN32_HWND_POINTER, NULL));
}
// }}}

// {{{ UIWindowsInterface
UIWindowsInterface::UIWindowsInterface() : UIInterface()
{
}

void UIWindowsInterface::runLoop()
{
    /*
        The frames (and the events of the system, read at each of them) are
        paced by the display. The timer takes over when it stops.
    */
    this->startDisplayLink();

    APE_timer_create(m_Gnet, 1, UIInterface::HandleEvents,
                     static_cast<void *>(this));
    APE_loop_run(m_Gnet);
}

void UIWindowsInterface::quitApplication()
{
    this->quit();
}

void UIWindowsInterface::quit()
{
    this->stopDisplayLink();
    this->stopApplication();
    SDL_Quit();

    exit(0);
}

void UIWindowsInterface::hitRefresh()
{
    this->restartApplication();
}

void UIWindowsInterface::hideWindow()
{
    if (!m_Hidden) {
        m_Hidden = true;
        SDL_HideWindow(m_Win);

        /* Nothing to draw : no need to wake up at each refresh */
        this->stopDisplayLink();

        APE_timer_setlowresolution(this->m_Gnet, 1);
    }
}

void UIWindowsInterface::showWindow()
{
    if (m_Hidden) {
        m_Hidden = false;
        SDL_ShowWindow(m_Win);

        APE_timer_setlowresolution(this->m_Gnet, 0);

        this->startDisplayLink();
    }
}

// {{{ Title bar and backdrop
/* The frame on a side of a resizable window, at the DPI of the window */
static int FrameThickness(HWND hwnd, bool vertical)
{
    UINT dpi = GetDpiForWindow(hwnd);

    return GetSystemMetricsForDpi(vertical ? SM_CYFRAME : SM_CXFRAME, dpi)
           + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
}

/*
    Called before the window procedure of SDL. The client area covers the
    title bar of the system (WM_NCCALCSIZE), the frame on the other sides is
    kept, and so are the behaviors of a window with a caption (snap, shadow,
    animations, menu of the system). WM_NCHITTEST tells which part of the
    client area drags the window (HTCAPTION) or resizes it from the top.
*/
static LRESULT CALLBACK TitleBarProc(HWND hwnd,
                                     UINT msg,
                                     WPARAM wParam,
                                     LPARAM lParam,
                                     UINT_PTR id,
                                     DWORD_PTR data)
{
    UIWindowsInterface *ui = reinterpret_cast<UIWindowsInterface *>(data);

    switch (msg) {
        case WM_NCCALCSIZE:
            if (wParam == TRUE) {
                NCCALCSIZE_PARAMS *params
                    = reinterpret_cast<NCCALCSIZE_PARAMS *>(lParam);
                LONG top = params->rgrc[0].top;

                /* The frame of the system, then the top is given back */
                LRESULT ret = DefSubclassProc(hwnd, msg, wParam, lParam);
                if (ret != 0) {
                    return ret;
                }
                params->rgrc[0].top = top;

                /* Maximized, the frame is out of the screen */
                if (IsZoomed(hwnd)) {
                    params->rgrc[0].top += FrameThickness(hwnd, true);
                }

                return 0;
            }
            break;
        case WM_NCHITTEST: {
            /* The frame on the left, right and bottom */
            LRESULT ret = DefSubclassProc(hwnd, msg, wParam, lParam);
            if (ret != HTCLIENT) {
                return ret;
            }

            POINT pt = { GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
            ScreenToClient(hwnd, &pt);

            /* The top of the window resizes it, as the frame it doesn't have */
            if (!IsZoomed(hwnd)
                && (GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_THICKFRAME)
                && pt.y < FrameThickness(hwnd, true)) {
                RECT rc;
                int corner = FrameThickness(hwnd, false) * 2;

                GetClientRect(hwnd, &rc);
                if (pt.x < corner) {
                    return HTTOPLEFT;
                }
                if (pt.x >= rc.right - corner) {
                    return HTTOPRIGHT;
                }
                return HTTOP;
            }

            return ui->inTitleBarDragArea(pt.x, pt.y) ? HTCAPTION : HTCLIENT;
        }
        case WM_NCDESTROY:
            RemoveWindowSubclass(hwnd, TitleBarProc, id);
            break;
    }

    return DefSubclassProc(hwnd, msg, wParam, lParam);
}

void UIWindowsInterface::onNMLLoaded()
{
    const char *backdrop = m_Nml->getMetaBackdrop();

    /* The window needs an alpha channel from its creation */
    m_Transparent = backdrop && strcmp(backdrop, "none") != 0;

    UIInterface::onNMLLoaded();

    if (m_Transparent && !this->setWindowBackdrop(backdrop)) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "The backdrop %s isn't supported", backdrop);
    }
    if (m_Nml->getMetaCustomTitleBar()) {
        this->setCustomTitleBar(true);
    }
}

void UIWindowsInterface::setCustomTitleBar(bool custom)
{
    HWND hwnd = WindowHandle(m_Win);

    if (!hwnd || custom == m_CustomTitleBar) {
        return;
    }

    if (custom) {
        if (!SetWindowSubclass(hwnd, TitleBarProc, 1,
                               reinterpret_cast<DWORD_PTR>(this))) {
            return;
        }
    } else {
        RemoveWindowSubclass(hwnd, TitleBarProc, 1);
    }

    m_CustomTitleBar = custom;

    /*
        The click that activates the window is given to the application too,
        as the system does for its title bar : a button works at once.
    */
    SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, custom ? "1" : "0");

    /* The size of the application : the resize below changes m_Width/m_Height */
    int width = m_Width, height = m_Height;

    /* The frame is computed again (WM_NCCALCSIZE) */
    SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                 SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER
                     | SWP_NOACTIVATE);

    /*
        The client area grew of the title bar : back to the size of the
        application. windowResized() follows the client area.
    */
    this->resizeClientArea(width, height);
}

/* The size of the client area, whatever frame the window has */
void UIWindowsInterface::resizeClientArea(int w, int h)
{
    HWND hwnd = WindowHandle(m_Win);
    RECT window, client;

    GetWindowRect(hwnd, &window);
    GetClientRect(hwnd, &client);

    SetWindowPos(hwnd, nullptr, 0, 0,
                 w + (window.right - window.left) - client.right,
                 h + (window.bottom - window.top) - client.bottom,
                 SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
}

void UIWindowsInterface::setWindowSize(int w, int h)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!m_CustomTitleBar || !hwnd || IsZoomed(hwnd)) {
        UIInterface::setWindowSize(w, h);
        return;
    }

    /* As UIInterface::setWindowSize() : the caller resizes the root canvas */
    m_Width  = w;
    m_Height = h;

    /* SDL would add a title bar to the size : the frame is what the window has */
    this->resizeClientArea(w, h);
}

/* SetWindowCompositionAttribute() of user32 : undocumented, used by the shell */
struct AccentPolicy
{
    int state;
    int flags;
    DWORD gradientColor; /* AABBGGRR */
    int animationId;
};

struct WindowCompositionAttributeData
{
    int attribute;
    void *data;
    SIZE_T size;
};

bool UIWindowsInterface::setWindowBackdrop(const char *backdrop)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!hwnd || !m_Transparent) {
        return false;
    }

    bool mica = strcmp(backdrop, "mica") == 0;
    if (!mica && strcmp(backdrop, "acrylic") != 0) {
        return false;
    }

    /* Windows 11 (22H2) : DWMWA_SYSTEMBACKDROP_TYPE, behind the whole window */
    int type = mica ? 2 /* DWMSBT_MAINWINDOW */ : 3 /* DWMSBT_TRANSIENTWINDOW */;
    if (SUCCEEDED(DwmSetWindowAttribute(hwnd, 38, &type, sizeof(type)))) {
        MARGINS margins = { -1, -1, -1, -1 };
        DwmExtendFrameIntoClientArea(hwnd, &margins);
        return true;
    }

    /* Windows 10 : the accent of the window, acrylic (no mica there) */
    typedef BOOL(WINAPI * SetWindowCompositionAttributeFn)(
        HWND, WindowCompositionAttributeData *);
    SetWindowCompositionAttributeFn setAttribute
        = reinterpret_cast<SetWindowCompositionAttributeFn>(GetProcAddress(
            GetModuleHandleW(L"user32.dll"), "SetWindowCompositionAttribute"));

    if (!setAttribute) {
        return false;
    }

    /* ACCENT_ENABLE_ACRYLICBLURBEHIND, nearly no tint : the application gives it */
    AccentPolicy accent = { 4, 2, 0x01000000, 0 };
    WindowCompositionAttributeData data
        = { 19 /* WCA_ACCENT_POLICY */, &accent, sizeof(accent) };

    return setAttribute(hwnd, &data) != FALSE;
}
// }}}

void UIWindowsInterface::startDisplayLink()
{
    if (m_DisplayLinkRunning || getenv("NIDIUM_NO_DISPLAY_LINK") != nullptr) {
        return;
    }

    this->onDisplayChanged();
    this->startDisplayPacing();

    if (!this->isPacedByDisplay()) {
        return;
    }

    m_DisplayLinkRunning = true;
    m_DisplayLink = std::thread(&UIWindowsInterface::displayLinkThread, this);
}

void UIWindowsInterface::stopDisplayLink()
{
    if (!m_DisplayLinkRunning) {
        return;
    }

    /* The thread waits for one refresh at most */
    m_DisplayLinkRunning = false;
    m_DisplayLink.join();

    this->stopDisplayPacing();
}

/* The display link follows the display the window is on */
void UIWindowsInterface::onDisplayChanged()
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!hwnd) {
        return;
    }

    m_Monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);

    const SDL_DisplayMode *mode
        = SDL_GetCurrentDisplayMode(SDL_GetDisplayForWindow(m_Win));
    if (mode && mode->refresh_rate > 0) {
        m_RefreshPeriod = static_cast<uint64_t>(1e9 / mode->refresh_rate);
    }
}

/* The DXGI output of a monitor (the first one if it isn't found) */
static IDXGIOutput *FindOutput(IDXGIFactory1 *factory, HMONITOR monitor)
{
    IDXGIOutput *first = nullptr;
    IDXGIAdapter1 *adapter;

    for (UINT i = 0; factory->EnumAdapters1(i, &adapter) != DXGI_ERROR_NOT_FOUND; i++) {
        IDXGIOutput *output;

        for (UINT j = 0; adapter->EnumOutputs(j, &output) != DXGI_ERROR_NOT_FOUND; j++) {
            DXGI_OUTPUT_DESC desc;

            if (SUCCEEDED(output->GetDesc(&desc)) && desc.Monitor == monitor) {
                if (first) first->Release();
                adapter->Release();
                return output;
            }
            if (!first) {
                first = output;
            } else {
                output->Release();
            }
        }
        adapter->Release();
    }

    return first;
}

/* Called on the thread of the display link */
void UIWindowsInterface::displayLinkThread()
{
    IDXGIFactory1 *factory = nullptr;
    IDXGIOutput *output    = nullptr;
    void *monitor          = nullptr;

    if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1),
                                  reinterpret_cast<void **>(&factory)))) {
        factory = nullptr;
    }

    while (m_DisplayLinkRunning) {
        if (factory && (!output || monitor != m_Monitor.load())) {
            if (output) output->Release();
            monitor = m_Monitor.load();
            output  = FindOutput(factory, static_cast<HMONITOR>(monitor));
        }

        uint64_t before = Core::Utils::GetTick();

        /*
            No display (asleep, disconnected) : the HandleEvents timer runs
            the frames until it comes back
        */
        if (!output || FAILED(output->WaitForVBlank())) {
            if (output) {
                output->Release();
                output = nullptr;
            }
            Sleep(100);
            continue;
        }

        uint64_t now = Core::Utils::GetTick();

        /* Never faster than the display, whatever WaitForVBlank() does */
        if (now - before < 1000000) {
            Sleep(1);
            continue;
        }

        /* The frame drawn now is displayed at the next vertical blank */
        this->displayTick(now + m_RefreshPeriod.load());
    }

    if (output) output->Release();
    if (factory) factory->Release();
}

void UIWindowsInterface::openFileDialog(const char *files[],
                                        void (*cb)(void *nof,
                                                   const char *lst[],
                                                   uint32_t len),
                                        void *arg,
                                        int flags)
{
    std::vector<char *> paths;
    IFileOpenDialog *dialog = nullptr;
    bool coInit = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));

    if (SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr,
                                   CLSCTX_INPROC_SERVER,
                                   IID_PPV_ARGS(&dialog)))) {
        FILEOPENDIALOGOPTIONS options = 0;
        dialog->GetOptions(&options);
        options |= FOS_FORCEFILESYSTEM;
        if ((flags & kOpenFile_CanChooseDir)
            && !(flags & kOpenFile_CanChooseFile)) {
            options |= FOS_PICKFOLDERS;
        }
        if (flags & kOpenFile_AlloMultipleSelection) {
            options |= FOS_ALLOWMULTISELECT;
        }
        dialog->SetOptions(options);

        /* The extensions accepted : "*.png;*.jpg" */
        std::wstring spec;
        for (int i = 0; files && files[i]; i++) {
            if (!spec.empty()) spec += L";";
            spec += L"*." + Widen(files[i]);
        }
        if (!spec.empty() && !(options & FOS_PICKFOLDERS)) {
            COMDLG_FILTERSPEC filter = { spec.c_str(), spec.c_str() };
            dialog->SetFileTypes(1, &filter);
        }

        IShellItemArray *items = nullptr;
        if (SUCCEEDED(dialog->Show(WindowHandle(m_Win)))
            && SUCCEEDED(dialog->GetResults(&items))) {
            DWORD count = 0;
            items->GetCount(&count);

            for (DWORD i = 0; i < count; i++) {
                IShellItem *item;
                PWSTR name;

                if (FAILED(items->GetItemAt(i, &item))) continue;
                if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &name))) {
                    paths.push_back(NarrowPath(name));
                    CoTaskMemFree(name);
                }
                item->Release();
            }
            items->Release();
        }
        dialog->Release();
    }

    if (coInit) {
        CoUninitialize();
    }

    this->makeMainGLCurrent();

    cb(arg, paths.empty() ? nullptr : const_cast<const char **>(paths.data()),
       static_cast<uint32_t>(paths.size()));

    for (char *path : paths) {
        free(path);
    }
}

void UIWindowsInterface::setSystemCursor(CURSOR_TYPE cursorvalue)
{
    static SDL_Cursor *cursors[SDL_SYSTEM_CURSOR_COUNT];
    SDL_SystemCursor id;

    if (cursorvalue == UIInterface::HIDDEN) {
        this->hideCursor(true);
        return;
    }

    this->hideCursor(false);

    switch (cursorvalue) {
        case UIInterface::BEAM:
            id = SDL_SYSTEM_CURSOR_TEXT;
            break;
        case UIInterface::CROSS:
            id = SDL_SYSTEM_CURSOR_CROSSHAIR;
            break;
        case UIInterface::POINTING:
            id = SDL_SYSTEM_CURSOR_POINTER;
            break;
        case UIInterface::CLOSEDHAND:
        case UIInterface::OPENHAND:
            id = SDL_SYSTEM_CURSOR_MOVE;
            break;
        case UIInterface::RESIZELEFT:
            id = SDL_SYSTEM_CURSOR_W_RESIZE;
            break;
        case UIInterface::RESIZERIGHT:
            id = SDL_SYSTEM_CURSOR_E_RESIZE;
            break;
        case UIInterface::RESIZELEFTRIGHT:
            id = SDL_SYSTEM_CURSOR_EW_RESIZE;
            break;
        case UIInterface::RESIZEUP:
            id = SDL_SYSTEM_CURSOR_N_RESIZE;
            break;
        case UIInterface::RESIZEDOWN:
            id = SDL_SYSTEM_CURSOR_S_RESIZE;
            break;
        case UIInterface::RESIZEUPDOWN:
            id = SDL_SYSTEM_CURSOR_NS_RESIZE;
            break;
        default:
            id = SDL_SYSTEM_CURSOR_DEFAULT;
            break;
    }

    if (!cursors[id]) {
        cursors[id] = SDL_CreateSystemCursor(id);
    }
    if (cursors[id]) {
        SDL_SetCursor(cursors[id]);
    }
}
// }}}

} // namespace Interface
} // namespace Nidium
