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

#include <nl_netlib.h>

#include <SDL3/SDL.h>

#include "Core/Messages.h"
#include "Core/Utils.h"
#include "System.h"
#include "Frontend/NML.h"
#include "Frontend/Context.h"
#ifdef NIDIUM_D3D12
#include "Graphics/D3D12Context.h"
#include "HostBackdrop.h"
#endif

namespace Nidium {
namespace Interface {

static constexpr UINT WM_NIDIUM_SIZEMOVE_TICK = WM_APP + 0x4E;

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

/* NIDIUM_BACKGROUND=1 : a window of a test or a tool, that the user doesn't see */
static bool IsBackground()
{
    static const bool background = getenv("NIDIUM_BACKGROUND") != nullptr;

    return background;
}

// }}}

// {{{ UIWindowsInterface
UIWindowsInterface::UIWindowsInterface() : SDLUIInterface()
{
}

// The binding outlives the socket (including a target reload). Only an
// idle inspector offers its port to a new application. Both properties are
// removed with the HWND. Keep automated and interactive runs separate.
static const wchar_t *InspectorProperty(bool idle)
{
    if (!idle) return IsBackground() ? L"Nidium.TestTarget" : L"Nidium.Target";
    return IsBackground() ? L"Nidium.TestInspector" : L"Nidium.Inspector";
}

static void SetInspectorPort(HWND hwnd, const char *file, int port, bool idle)
{
    if (!port) {
        RemovePropW(hwnd, InspectorProperty(idle));
    } else if (file && port >= 1024 && port <= 65535) {
        std::string path(file);
        for (auto &c : path) if (c == '\\') c = '/';
        const std::string suffix("tools/inspector/index.nml");
        if (path.size() >= suffix.size() && path.compare(path.size() - suffix.size(), suffix.size(), suffix) == 0)
            SetPropW(hwnd, InspectorProperty(idle), reinterpret_cast<HANDLE>(static_cast<intptr_t>(port)));
    }
}

void UIWindowsInterface::offerInspector(int port)
{
    if (m_Win) SetInspectorPort(WindowHandle(m_Win), m_FilePath, port, true);
}

void UIWindowsInterface::bindInspector(int port)
{
    if (m_Win) SetInspectorPort(WindowHandle(m_Win), m_FilePath, port, false);
}

static HWND FindInspector(int port)
{
    struct Match { int port; HWND hwnd; } match = { port, nullptr };
    EnumWindows([](HWND hwnd, LPARAM result) -> BOOL {
        auto &query = *reinterpret_cast<Match *>(result);
        const auto candidate = reinterpret_cast<intptr_t>(GetPropW(hwnd, InspectorProperty(!query.port)));
        if (candidate < 1024 || candidate > 65535) return TRUE;
        if (query.port && candidate != query.port) return TRUE;
        DWORD pid;
        if (!GetWindowThreadProcessId(hwnd, &pid) || pid == GetCurrentProcessId()) return TRUE;
        HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
        if (!process) return TRUE;
        wchar_t self[1024], peer[1024];
        DWORD size = 1024;
        const DWORD length = GetModuleFileNameW(nullptr, self, 1024);
        const bool same = length && length < 1024
            && QueryFullProcessImageNameW(process, 0, peer, &size) && !_wcsicmp(self, peer);
        CloseHandle(process);
        if (!same) return TRUE;
        query.hwnd = hwnd;
        return FALSE;
    }, reinterpret_cast<LPARAM>(&match));
    return match.hwnd;
}

int UIWindowsInterface::waitingInspector() const
{
    HWND hwnd = FindInspector(0);
    return hwnd ? static_cast<int>(reinterpret_cast<intptr_t>(GetPropW(hwnd, InspectorProperty(true)))) : 0;
}

bool UIWindowsInterface::focusInspector(int port) const
{
    HWND hwnd = port ? FindInspector(port) : nullptr;
    if (!hwnd) return false;
    if (!IsBackground()) {
        if (IsIconic(hwnd)) ShowWindowAsync(hwnd, SW_RESTORE);
        SetForegroundWindow(hwnd);
    }
    return true;
}

void UIWindowsInterface::runLoop()
{
    /*
        The frames (and the events of the system, read at each of them) are
        paced by the display. The timer takes over when it stops.
    */
    this->startDisplayLink();

    NL_timer_create(m_Gnet, 1, UIInterface::HandleEvents,
                     static_cast<void *>(this));
    NL_loop_run(m_Gnet);
}

void UIWindowsInterface::quitApplication()
{
    this->quit();
}

void UIWindowsInterface::quit()
{
    this->stopDisplayLink();
    this->stopApplication();
    this->shutdownWindowSystem();

    exit(0);
}

void UIWindowsInterface::hitRefresh()
{
    this->restartApplication();
}

/*
    The window is created once the framework is loaded : until then the main
    thread loads the JS of the framework (60 ms) while another one loads the
    OpenGL driver (110 ms with the one of NVIDIA, GLWarmUp.cpp), which the
    window needs. Created first, the window waited for the driver and the
    framework for the window. NIDIUM_NO_LATE_WINDOW=1 : as before (to compare).
*/
bool UIWindowsInterface::createsWindowLate() const
{
    static const bool early = getenv("NIDIUM_NO_LATE_WINDOW") != nullptr;

    return !early;
}

/*
    The window is shown with the first frame of the application. Shown when
    it's created, it was seen empty, with the frame and the title bar of the
    system, for the 100 ms the framework and the layout take to load.
    NIDIUM_SHOW_WINDOW_AT_ONCE=1 shows it as before (to compare).
*/
bool UIWindowsInterface::showsWindowWhenDrawn() const
{
    static const bool atOnce = getenv("NIDIUM_SHOW_WINDOW_AT_ONCE") != nullptr;

    /* NIDIUM_BACKGROUND=1 : shown, invisible, by onWindowCreated() */
    return !atOnce && !IsBackground();
}

void UIWindowsInterface::hideWindow()
{
    if (!m_Hidden) {
        m_Hidden = true;
        SDL_HideWindow(m_Win);

        /* Nothing to draw : no need to wake up at each refresh */
        this->stopDisplayLink();

        NL_timer_setlowresolution(this->m_Gnet, 1);
    }
}

void UIWindowsInterface::showWindow()
{
    if (m_Hidden) {
        m_Hidden = false;
        SDL_ShowWindow(m_Win);

        /* NIDIUM_BACKGROUND=1 : behind the windows of the user, never active */
        if (IsBackground()) {
            SetWindowPos(WindowHandle(m_Win), HWND_BOTTOM, 0, 0, 0, 0,
                         SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }

        NL_timer_setlowresolution(this->m_Gnet, 0);

        this->startDisplayLink();
    }
}

// {{{ Title bar, backdrop and corners
/* The frame on a side of a resizable window, at the DPI of the window */
static int FrameThickness(HWND hwnd, bool vertical)
{
    UINT dpi = GetDpiForWindow(hwnd);

    return GetSystemMetricsForDpi(vertical ? SM_CYFRAME : SM_CXFRAME, dpi)
           + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
}

/*
    Called before the window procedure of SDL, for every window of nidium.

    With a custom title bar, the client area is the whole window
    (WM_NCCALCSIZE) : no frame, no line of the system on the top, a backdrop
    exactly under the window. The style of the window is still the one of a
    window with a caption (snap, animations, menu of the system).
    WM_NCHITTEST gives the edges that resize the window and the part of the
    title bar that drags it.
*/
static LRESULT CALLBACK WindowProc(HWND hwnd,
                                   UINT msg,
                                   WPARAM wParam,
                                   LPARAM lParam,
                                   UINT_PTR id,
                                   DWORD_PTR data)
{
    UIWindowsInterface *ui = reinterpret_cast<UIWindowsInterface *>(data);

    switch (msg) {
        case WM_NCCALCSIZE:
            if (wParam == TRUE && ui->hasCustomTitleBar()) {
                /* Maximized, the window is bigger than the screen by its frame */
                if (IsZoomed(hwnd)) {
                    NCCALCSIZE_PARAMS *params
                        = reinterpret_cast<NCCALCSIZE_PARAMS *>(lParam);
                    int fx = FrameThickness(hwnd, false);
                    int fy = FrameThickness(hwnd, true);

                    params->rgrc[0].left += fx;
                    params->rgrc[0].right -= fx;
                    params->rgrc[0].top += fy;
                    params->rgrc[0].bottom -= fy;
                }

                return 0;
            }
            break;
        /*
            A window with a region (the rounded corners of Windows 10) isn't
            framed by DWM anymore : DefWindowProc() would paint the classic
            title bar, with GDI, over the application when the window is
            activated or its title changes. It paints nothing here.
        */
        case WM_NCACTIVATE:
            if (ui->hasCustomTitleBar()) {
                /* -1 : the state changes, the non client area isn't painted */
                return DefSubclassProc(hwnd, msg, wParam, -1);
            }
            break;
        case WM_NCPAINT:
            if (ui->hasCustomTitleBar() && ui->hasRegion()) {
                return 0;
            }
            break;
        case WM_SETTEXT:
        case WM_SETICON:
            if (ui->hasCustomTitleBar() && ui->hasRegion()) {
                /* Invisible meanwhile, so that the caption isn't painted */
                LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                SetWindowLongPtrW(hwnd, GWL_STYLE, style & ~WS_VISIBLE);
                LRESULT ret = DefSubclassProc(hwnd, msg, wParam, lParam);
                SetWindowLongPtrW(hwnd, GWL_STYLE, style);
                return ret;
            }
            break;
        /*
            SDL gives the sizes of the window with the frame of its style,
            which the window doesn't have : a window that can't be resized
            would be bigger than the application.
        */
        case WM_GETMINMAXINFO:
            if (ui->hasCustomTitleBar() && !IsZoomed(hwnd)) {
                LRESULT ret = DefSubclassProc(hwnd, msg, wParam, lParam);
                ui->removeFrameFromSizes(lParam);
                return ret;
            }
            break;
        case WM_NCHITTEST:
            if (ui->hasCustomTitleBar()) {
                POINT pt = { GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
                ScreenToClient(hwnd, &pt);

                return ui->hitTest(pt.x, pt.y);
            }
            break;
        /*
            The acrylic of Windows 10 makes the window follow the mouse late
            when it's moved or resized : a plain blur meanwhile. Also run a
            16 ms Win32 timer while in the modal size/move loop so animations,
            video playback and live layout never freeze while dragging edges.
        */
        case WM_ENTERSIZEMOVE:
            ui->onSizeMove(true);
            SetTimer(hwnd, 0x4E44, 8, nullptr);
            PostMessageW(hwnd, WM_NIDIUM_SIZEMOVE_TICK, 0, 0);
            break;
        case WM_EXITSIZEMOVE:
            KillTimer(hwnd, 0x4E44);
            ui->onSizeMove(false);
            break;
        case WM_NIDIUM_SIZEMOVE_TICK:
            ui->onSizeMoveTick();
            return 0;
        case WM_TIMER:
            if (wParam == 0x4E44) {
                ui->onSizeMoveTick();
                return 0;
            }
            break;
        case WM_SIZING:
            if (ui->constrainSizingRect(static_cast<int>(wParam), lParam)) {
                return TRUE;
            }
            break;
        case WM_SIZE: {
            LRESULT ret = DefSubclassProc(hwnd, msg, wParam, lParam);
            ui->updateCorners();
            if (wParam != SIZE_MINIMIZED) {
                int w = LOWORD(lParam);
                int h = HIWORD(lParam);
                if (w > 0 && h > 0) {
                    ui->windowResized(w, h);
                }
            }
            return ret;
        }
        case WM_NCDESTROY:
            KillTimer(hwnd, 0x4E44);
            ui->onSizeMove(false);
            RemoveWindowSubclass(hwnd, WindowProc, id);
            break;
    }

    return DefSubclassProc(hwnd, msg, wParam, lParam);
}

void UIWindowsInterface::onWindowCreated()
{
    HWND hwnd = WindowHandle(m_Win);

    if (hwnd) {
        SetWindowSubclass(hwnd, WindowProc, 1, reinterpret_cast<DWORD_PTR>(this));
    }

    /*
        NIDIUM_BACKGROUND=1 : the window was created hidden (createWindow()).
        The user never sees it : it's fully transparent and the mouse goes
        through it (a layered window with an alpha of 0), and it has an
        owner, a hidden window, so it isn't in the taskbar nor in Alt+Tab.
        It's still drawn and composed by DWM : PrintWindow() captures its
        content (screenshot.ps1), and simulateMouse() gives it events.
        A window out of the screens would also be invisible, but DWM then
        doesn't keep its content : PrintWindow() gives a white window.
    */
    if (hwnd && IsBackground()) {
        static HWND owner = CreateWindowExW(WS_EX_TOOLWINDOW, L"STATIC", L"nidium",
                                            WS_POPUP, 0, 0, 0, 0, nullptr, nullptr,
                                            GetModuleHandleW(nullptr), nullptr);
        if (owner) {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(owner));
        }

        SetWindowLongPtrW(hwnd, GWL_EXSTYLE,
                          (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) | WS_EX_NOACTIVATE
                           | WS_EX_LAYERED | WS_EX_TRANSPARENT)
                              & ~WS_EX_APPWINDOW);
        SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);

        SDL_ShowWindow(m_Win);
        SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

void UIWindowsInterface::onNMLLoaded()
{
    const char *backdrop = m_Nml->getMetaBackdrop();
    int cornerRadius     = m_Nml->getMetaCornerRadius();

    /* Enable 8-bit alpha backbuffer BEFORE createWindow() so rounded corners
       and translucent backdrops have crisp per-pixel GPU antialiasing. */
    if ((backdrop && strcmp(backdrop, "none") != 0) || cornerRadius > 0) {
        m_Transparent = true;
    }

    /* What window.customTitleBar tells the framework before the window exists */
    m_CustomTitleBarPending = !m_Initialized && this->createsWindowLate()
                              && m_Nml->getMetaCustomTitleBar();

    SDLUIInterface::onNMLLoaded();

    if (!m_WindowPending) {
        this->applyWindowMeta();
    }
}

void UIWindowsInterface::onLateWindowCreated()
{
    UIInterface::onLateWindowCreated();
    this->applyWindowMeta();
}

/* The title bar, the corners and the backdrop the NML asks for */
void UIWindowsInterface::applyWindowMeta()
{
    const char *backdrop = m_Nml->getMetaBackdrop();
    int cornerRadius     = m_Nml->getMetaCornerRadius();

    m_CustomTitleBarPending = false;

    if (m_Nml->getMetaCustomTitleBar()) {
        this->setCustomTitleBar(true);
    }
    if (cornerRadius >= 0) {
        this->setWindowCornerRadius(cornerRadius);
    }
    if (backdrop && !this->setWindowBackdrop(backdrop)) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface",
                 "The backdrop \"%s\" isn't supported", backdrop);
    }
    Core::Utils::StartupMark("title bar, corners, backdrop");
}

void UIWindowsInterface::removeFrameFromSizes(intptr_t lParam)
{
    HWND hwnd        = WindowHandle(m_Win);
    MINMAXINFO *info = reinterpret_cast<MINMAXINFO *>(lParam);
    RECT frame       = { 0, 0, 0, 0 };
    int maxW = 0, maxH = 0;

    AdjustWindowRectExForDpi(&frame, GetWindowLongW(hwnd, GWL_STYLE), FALSE,
                             GetWindowLongW(hwnd, GWL_EXSTYLE),
                             GetDpiForWindow(hwnd));

    LONG dw = frame.right - frame.left;
    LONG dh = frame.bottom - frame.top;
    bool resizable = SDL_GetWindowFlags(m_Win) & SDL_WINDOW_RESIZABLE;

    SDL_GetWindowMaximumSize(m_Win, &maxW, &maxH);

    /*
        SDL fixes a window that can't be resized to its current size : the
        size it had with its frame while the frame is removed. The user can't
        resize it anyway (hitTest() gives no edge), the limits of the system.
    */
    if (!resizable) {
        info->ptMinTrackSize.x = GetSystemMetrics(SM_CXMINTRACK);
        info->ptMinTrackSize.y = GetSystemMetrics(SM_CYMINTRACK);
        info->ptMaxTrackSize.x = GetSystemMetrics(SM_CXMAXTRACK);
        info->ptMaxTrackSize.y = GetSystemMetrics(SM_CYMAXTRACK);
        return;
    }

    info->ptMinTrackSize.x -= dw;
    info->ptMinTrackSize.y -= dh;

    /* Only what SDL constrained, not the defaults of the system */
    if (maxW && maxH) {
        info->ptMaxTrackSize.x -= dw;
        info->ptMaxTrackSize.y -= dh;
    }
}

intptr_t UIWindowsInterface::hitTest(int x, int y)
{
    HWND hwnd = WindowHandle(m_Win);
    RECT rc;

    GetClientRect(hwnd, &rc);

    /* The edges resize the window, as the frame it doesn't have */
    if (!IsZoomed(hwnd) && (GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_THICKFRAME)) {
        UINT dpi   = GetDpiForWindow(hwnd);
        int edge   = MulDiv(6, dpi, 96);
        /* A corner is easier to catch, and the rounded ones have nothing there */
        int corner = MulDiv(14, dpi, 96) + m_CornerRadius / 2;

        bool left   = x < edge;
        bool right  = x >= rc.right - edge;
        bool top    = y < edge;
        bool bottom = y >= rc.bottom - edge;
        bool nearLeft   = x < corner;
        bool nearRight  = x >= rc.right - corner;
        bool nearTop    = y < corner;
        bool nearBottom = y >= rc.bottom - corner;

        if ((top && nearLeft) || (left && nearTop)) return HTTOPLEFT;
        if ((top && nearRight) || (right && nearTop)) return HTTOPRIGHT;
        if ((bottom && nearLeft) || (left && nearBottom)) return HTBOTTOMLEFT;
        if ((bottom && nearRight) || (right && nearBottom)) return HTBOTTOMRIGHT;
        if (top) return HTTOP;
        if (bottom) return HTBOTTOM;
        if (left) return HTLEFT;
        if (right) return HTRIGHT;
    }

    return this->inTitleBarDragArea(x, y) ? HTCAPTION : HTCLIENT;
}

void UIWindowsInterface::keepResponsive()
{
    /*
        Looking at the queue is enough for the system (IsHungAppWindow()) :
        nothing is removed, so SDL gets every event once the loop runs again.
        The messages sent by other threads are still delivered to the window
        by PeekMessage(), as they are by any wait for messages.
    */
    MSG msg;
    PeekMessageW(&msg, NULL, 0, 0, PM_NOREMOVE);
}

void UIWindowsInterface::setCustomTitleBar(bool custom)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!hwnd || custom == m_CustomTitleBar) {
        return;
    }

    /* The size of the application : the resize below changes m_Width/m_Height */
    int width = m_Width, height = m_Height;

    m_CustomTitleBar = custom;

    /*
        The click that activates the window is given to the application too,
        as the system does for its title bar : a button works at once.
    */
    SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, custom ? "1" : "0");

    /*
        The shadow of the system stays around a window without frame when the
        frame is extended into the client area, by a pixel is enough.
    */
    MARGINS margins = { 0, 0, custom ? 1 : 0, 0 };
    DwmExtendFrameIntoClientArea(hwnd, &margins);

    /* The frame is computed again (WM_NCCALCSIZE) */
    SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                 SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER
                     | SWP_NOACTIVATE);

    /* Back to the size of the application, windowResized() follows */
    this->resizeClientArea(width, height);
    this->updateCorners();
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
        SDLUIInterface::setWindowSize(w, h);
        return;
    }

    /* As SDLUIInterface::setWindowSize() : the caller resizes the root canvas */
    m_Width  = w;
    m_Height = h;

    /* SDL would add a title bar to the size : the frame is what the window has */
    this->resizeClientArea(w, h);
}

/* window.resizeByUser() : the sizes of a drag of an edge, for tests */
void UIWindowsInterface::applyUserResize(int width, int height)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!m_CustomTitleBar || !hwnd || IsZoomed(hwnd)) {
        SDLUIInterface::applyUserResize(width, height);
        return;
    }

    /*
        As in setWindowSize() : SDL would add the frame of the system to the
        size, and the window would be that much bigger than what nidium was
        told (which a maximize and a restore then showed)
    */
    this->resizeClientArea(width, height);
    this->windowResized(width, height);
}

/*
    Rounded corners. Windows 11 rounds the window itself (antialiased, with
    its shadow). Windows 10 can't : a region cuts the corners (the edge isn't
    antialiased and the system draws no shadow around a window with a region).
*/
void UIWindowsInterface::setWindowCornerRadius(int radius)
{
    m_CornerRadius = radius < 0 ? 0 : radius;

    if (!m_Win || !WindowHandle(m_Win)) {
        return;
    }

    /* What is behind the window depends on its corners on Windows 10, and so does its alpha */
    this->setWindowBackdrop(std::string(m_Backdrop).c_str());
}

void UIWindowsInterface::setWindowAspectRatio(float ratio)
{
    m_AspectRatio = (ratio > 0.0f && std::isfinite(ratio)) ? ratio : 0.0f;

    /* Never delegate to SDL_SetWindowAspectRatio on Windows: with our WM_NCCALCSIZE
       custom titlebar, SDL's AdjustWindowRectEx adds a phantom caption height that
       causes runaway vertical growth. We constrain WM_SIZING directly below instead. */
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;
    if (!hwnd || m_AspectRatio <= 0.0f || IsZoomed(hwnd)) {
        return;
    }

    int barH = m_CustomTitleBar
                   ? (m_TitleBarHeight > 0 ? m_TitleBarHeight : 32)
                   : 0;
    MONITORINFO mi = { sizeof(mi) };
    int maxW = 4096, maxH = 2160;
    if (GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mi)) {
        maxW = std::max(320, static_cast<int>(mi.rcWork.right - mi.rcWork.left));
        maxH = std::max(240, static_cast<int>(mi.rcWork.bottom - mi.rcWork.top));
    }
    int maxContentH = std::max(200, maxH - barH);
    int w = std::min(m_Width > 0 ? m_Width : 800, maxW);
    int contentH = static_cast<int>(std::lround(w / m_AspectRatio));
    if (contentH > maxContentH) {
        contentH = maxContentH;
        w = static_cast<int>(std::lround(contentH * m_AspectRatio));
    }
    int targetH = contentH + barH;
    if (w != m_Width || targetH != m_Height) {
        this->setWindowSize(w, targetH);
        if (m_NidiumCtx && this->isContextReady()) {
            m_NidiumCtx->sizeNeedUpdate();
            m_NidiumCtx->sizeChanged(w, targetH);
        }
    }
}

bool UIWindowsInterface::constrainSizingRect(int edge, intptr_t lParam)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;
    if (!hwnd || m_AspectRatio <= 0.0f || IsZoomed(hwnd)) {
        return false;
    }

    RECT *rc = reinterpret_cast<RECT *>(lParam);
    if (!rc) {
        return false;
    }

    int barH = m_CustomTitleBar
                   ? (m_TitleBarHeight > 0 ? m_TitleBarHeight : 32)
                   : 0;
    int frameX = 0, frameY = 0;
    if (!m_CustomTitleBar) {
        RECT wr, cr;
        GetWindowRect(hwnd, &wr);
        GetClientRect(hwnd, &cr);
        frameX = (wr.right - wr.left) - cr.right;
        frameY = (wr.bottom - wr.top) - cr.bottom;
    }

    MONITORINFO mi = { sizeof(mi) };
    int maxW = 4096, maxH = 2160;
    if (GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mi)) {
        maxW = std::max(320, static_cast<int>(mi.rcWork.right - mi.rcWork.left) - frameX);
        maxH = std::max(240, static_cast<int>(mi.rcWork.bottom - mi.rcWork.top) - frameY);
    }

    const int minW = 320;
    int maxByH = static_cast<int>(std::lround(std::max(1, maxH - barH) * m_AspectRatio));
    int clampedMaxW = std::max(minW, std::min(maxW, maxByH));
    int minH = static_cast<int>(std::lround(minW / m_AspectRatio)) + barH;
    int clampedMaxH = static_cast<int>(std::lround(clampedMaxW / m_AspectRatio)) + barH;

    int curW = static_cast<int>(rc->right - rc->left) - frameX;
    int curH = static_cast<int>(rc->bottom - rc->top) - frameY;

    int newW = curW;
    int newH = curH;

    if (edge == WMSZ_TOP || edge == WMSZ_BOTTOM) {
        newH = std::max(minH, std::min(clampedMaxH, curH));
        newW = static_cast<int>(std::lround(std::max(1, newH - barH) * m_AspectRatio));
    } else {
        newW = std::max(minW, std::min(clampedMaxW, curW));
        newH = static_cast<int>(std::lround(newW / m_AspectRatio)) + barH;
    }

    int totalW = newW + frameX;
    int totalH = newH + frameY;

    if (edge == WMSZ_LEFT || edge == WMSZ_TOPLEFT || edge == WMSZ_BOTTOMLEFT) {
        rc->left = rc->right - totalW;
    } else {
        rc->right = rc->left + totalW;
    }

    if (edge == WMSZ_TOP || edge == WMSZ_TOPLEFT || edge == WMSZ_TOPRIGHT) {
        rc->top = rc->bottom - totalH;
    } else {
        rc->bottom = rc->top + totalH;
    }

    return true;
}

bool UIWindowsInterface::needsSoftRoundedClip() const
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;
    return hwnd && !m_NativeCorners && m_CustomTitleBar && m_Transparent
           && m_CornerRadius > 0 && !IsZoomed(hwnd);
}

void UIWindowsInterface::updateCorners()
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!hwnd) {
        return;
    }

#ifdef NIDIUM_D3D12
    RECT client = {};

    GetClientRect(hwnd, &client);
    /* (a window in the task bar has no size) */
    if (m_HostBackdrop && client.right > 0 && client.bottom > 0) {
        /* The corners the application is drawn with (needsSoftRoundedClip()) */
        m_HostBackdrop->update(client.right, client.bottom, m_CustomTitleBar && !IsZoomed(hwnd) ? m_CornerRadius : 0);
    }
#endif

    /* DWMWA_WINDOW_CORNER_PREFERENCE (33) : DWMWCP_DONOTROUND, DWMWCP_ROUND */
    int pref = m_CornerRadius > 0 ? 2 : 1;
    m_NativeCorners
        = SUCCEEDED(DwmSetWindowAttribute(hwnd, 33, &pref, sizeof(pref)));

    bool wantsSoftRound = !m_NativeCorners && m_CustomTitleBar && m_Transparent
                          && m_CornerRadius > 0 && !IsZoomed(hwnd);

    if (wantsSoftRound) {
        /* Windows 10: Skia clips the root surface with GPU antialiasing (alpha=0
           outside the curve). Remove any jagged 1-bit SetWindowRgn and disable
           Win10's square DWM shadow frame (margins=0) which otherwise draws a
           90-degree square shadow outside the rounded corners. */
        if (m_HasRegion) {
            SetWindowRgn(hwnd, nullptr, TRUE);
            m_HasRegion = false;
        }
        MARGINS noFrame = { 0, 0, 0, 0 };
        DwmExtendFrameIntoClientArea(hwnd, &noFrame);

        DWM_BLURBEHIND bb = {};
        HRGN emptyRgn     = CreateRectRgn(0, 0, -1, -1);
        bb.dwFlags        = DWM_BB_ENABLE | DWM_BB_BLURREGION;
        bb.fEnable        = TRUE;
        bb.hRgnBlur       = emptyRgn;
        DwmEnableBlurBehindWindow(hwnd, &bb);
        if (emptyRgn) {
            DeleteObject(emptyRgn);
        }
        if (m_NidiumCtx) {
            m_NidiumCtx->forceDraw();
        }
        return;
    }

    bool cut = !m_NativeCorners && m_CustomTitleBar && m_CornerRadius > 0
               && !IsZoomed(hwnd);

    if (!cut) {
        if (m_HasRegion) {
            SetWindowRgn(hwnd, nullptr, TRUE);
            m_HasRegion = false;
        }
        if (m_NidiumCtx) {
            m_NidiumCtx->forceDraw();
        }
        return;
    }

    RECT rc;
    GetWindowRect(hwnd, &rc);

    int d = m_CornerRadius * 2;
    /* The window owns the region once it's given */
    SetWindowRgn(hwnd,
                 CreateRoundRectRgn(0, 0, rc.right - rc.left + 1,
                                    rc.bottom - rc.top + 1, d, d),
                 TRUE);
    m_HasRegion = true;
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

enum
{
    ACCENT_DISABLED                   = 0,
    ACCENT_ENABLE_BLURBEHIND          = 3,
    ACCENT_ENABLE_ACRYLICBLURBEHIND   = 4,
    /* What a tree of the window can show of what is behind it (HostBackdrop) */
    ACCENT_ENABLE_HOSTBACKDROP        = 5
};

static bool SetAccent(HWND hwnd, int state)
{
    typedef BOOL(WINAPI * SetWindowCompositionAttributeFn)(
        HWND, WindowCompositionAttributeData *);
    static SetWindowCompositionAttributeFn setAttribute
        = reinterpret_cast<SetWindowCompositionAttributeFn>(GetProcAddress(
            GetModuleHandleW(L"user32.dll"), "SetWindowCompositionAttribute"));

    if (!setAttribute) {
        return false;
    }

    /* Nearly no tint : the application gives it with its own colors */
    AccentPolicy accent = { state, 2, 0x01000000, 0 };
    WindowCompositionAttributeData data
        = { 19 /* WCA_ACCENT_POLICY */, &accent, sizeof(accent) };

    return setAttribute(hwnd, &data) != FALSE;
}

void UIWindowsInterface::onSizeMove(bool started)
{
    m_InModalSizeMove.store(started, std::memory_order_release);
    if (!started) {
        m_SizeMoveTickPosted.store(false, std::memory_order_release);
    }

    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (hwnd && m_Accent == ACCENT_ENABLE_ACRYLICBLURBEHIND) {
        SetAccent(hwnd, started ? ACCENT_ENABLE_BLURBEHIND
                                : ACCENT_ENABLE_ACRYLICBLURBEHIND);
    }
}

static void PumpLoopSocketsOnce(nl_global *net)
{
    if (!net) {
        return;
    }

    int nfd = events_poll(&net->events, 0);
    if (nfd <= 0) {
        return;
    }

    for (int i = 0; i < nfd; i++) {
        nl_event_descriptor *evd = events_get_current_evd(&net->events, i);
        if (!evd) {
            continue;
        }

        int bitev = events_revent(&net->events, i);
        int fd    = evd->fd;

        switch (evd->type) {
            case NL_EVENT_SOCKET: {
                nl_socket *cursocket = NL_EVENT_SOCKET_PTR(evd);
                if (cursocket->states.type == NL_SOCKET_TP_SERVER) {
                    if (bitev & EVENT_READ) {
                        if (cursocket->states.proto == NL_SOCKET_PT_TCP
                            || cursocket->states.proto == NL_SOCKET_PT_SSL) {
                            nl_socket_accept(cursocket);
                        } else {
                            nl_socket_read_udp(cursocket);
                        }
                    }
                } else if (cursocket->states.type == NL_SOCKET_TP_CLIENT) {
                    if (bitev & EVENT_WRITE) {
                        cursocket->states.flags &= ~NL_SOCKET_WOULD_BLOCK;
                    }
                    if (cursocket->states.proto != NL_SOCKET_PT_UDP
                        && (bitev & EVENT_READ)
                        && nl_socket_read(cursocket) == -1) {
                        break;
                    } else if (cursocket->states.proto == NL_SOCKET_PT_UDP
                               && (bitev & EVENT_READ)) {
                        nl_socket_read_udp(cursocket);
                    }
                    if (bitev & EVENT_WRITE) {
                        if (cursocket->states.state == NL_SOCKET_ST_ONLINE
                            && !(cursocket->states.flags & NL_SOCKET_WOULD_BLOCK)) {
                            if (nl_socket_do_jobs(cursocket) == 1
                                && cursocket->callbacks.on_drain != NULL) {
                                cursocket->callbacks.on_drain(
                                    cursocket, net, cursocket->callbacks.arg);
                            }
                        } else if (cursocket->states.state == NL_SOCKET_ST_PROGRESS) {
                            int serror           = 0;
                            socklen_t serror_len = sizeof(serror);
                            if (getsockopt(fd, SOL_SOCKET, SO_ERROR,
                                           reinterpret_cast<char *>(&serror),
                                           &serror_len) == 0
                                && serror == 0) {
                                cursocket->states.state = NL_SOCKET_ST_ONLINE;
                                nl_socket_connected(cursocket);
                            } else {
                                nl_socket_destroy(cursocket);
                            }
                        }
                    }
                }
                break;
            }
            case NL_EVENT_DELEGATE:
                ((struct _nl_fd_delegate *)evd)
                    ->on_io(fd, bitev, ((struct _nl_fd_delegate *)evd)->data, net);
                break;
            case NL_EVENT_WAKEUP:
                if (net->events.wakeup_ack) {
                    net->events.wakeup_ack(&net->events);
                }
                break;
            default:
                break;
        }
    }
}

void UIWindowsInterface::pumpModalLoop()
{
    if (!m_Gnet) {
        return;
    }
    PumpLoopSocketsOnce(m_Gnet);
    nl_timers_process(m_Gnet);
    Core::Messages::DrainPending();
    /* Flush any socket writes produced by timers/callbacks right away */
    PumpLoopSocketsOnce(m_Gnet);
}

void UIWindowsInterface::onSizeMoveTick()
{
    m_SizeMoveTickPosted.store(false, std::memory_order_release);

    static thread_local bool s_InTick = false;
    if (s_InTick || !m_NidiumCtx || !this->isContextReady()) {
        return;
    }
    s_InTick = true;

    /* Pump network sockets (CDP WebSockets, HTTP, WS), loop timers (JS timers,
       AV::Video::onTimer) and cross-thread Messages (audio/video/workers)
       while Win32 holds the main thread inside its modal size/move loop. */
    this->pumpModalLoop();

    if (m_NidiumCtx && this->isContextReady() && m_NidiumCtx->needsFrame()) {
#ifdef NIDIUM_WINDOW_RENDERER
        m_NidiumCtx->setFrameTime(Core::Utils::GetTick());
        if (m_NidiumCtx->frame(true)) {
            this->present();
        }
#else
        int oswap = 0;
        SDL_GL_GetSwapInterval(&oswap);
        SDL_GL_SetSwapInterval(0);

        this->makeMainGLCurrent();
        m_NidiumCtx->setFrameTime(Core::Utils::GetTick());
        if (m_NidiumCtx->frame(true)) {
            this->makeMainGLCurrent();
            this->copyWindowImage();
            SDL_GL_SwapWindow(m_Win);
        }

        SDL_GL_SetSwapInterval(oswap);
#endif
    }

    s_InTick = false;
}

/*
    "acrylic", "mica", "blur", "transparent" or "none". Any but "none" makes
    the window transparent where the application draws nothing (per pixel
    alpha, enabled by DwmEnableBlurBehindWindow(), which blurs nothing since
    Windows 8), then the system blurs what is behind.
*/
bool UIWindowsInterface::setWindowBackdrop(const char *backdrop)
{
    HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;

    if (!hwnd || !backdrop) {
        return false;
    }

    bool none    = strcmp(backdrop, "none") == 0;
    bool acrylic = strcmp(backdrop, "acrylic") == 0;
    bool mica    = strcmp(backdrop, "mica") == 0;
    bool blur    = strcmp(backdrop, "blur") == 0;

    if (!none && !acrylic && !mica && !blur
        && strcmp(backdrop, "transparent") != 0) {
        return false;
    }

    /* Windows 11 (22H2) : DWMWA_SYSTEMBACKDROP_TYPE (38), DWMSBT_NONE */
    int type = 1;
    if (mica) {
        type = 2; /* DWMSBT_MAINWINDOW */
    } else if (acrylic) {
        type = 3; /* DWMSBT_TRANSIENTWINDOW */
    }
    bool system = (acrylic || mica)
                  && SUCCEEDED(DwmSetWindowAttribute(hwnd, 38, &type, sizeof(type)));
    if (!system) {
        DwmSetWindowAttribute(hwnd, 38, &type, sizeof(type));
    }

    if (system) {
        /* Windows 11 native backdrop: sheet-of-glass + dark mode, without legacy
           DwmEnableBlurBehindWindow which breaks DWMWCP_ROUND corner clipping. */
        DWM_BLURBEHIND bb = {};
        bb.dwFlags        = DWM_BB_ENABLE;
        bb.fEnable        = FALSE;
        DwmEnableBlurBehindWindow(hwnd, &bb);

        int dark = 1;
        DwmSetWindowAttribute(hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */,
                              &dark, sizeof(dark));
        MARGINS margins = { -1, -1, -1, -1 };
        DwmExtendFrameIntoClientArea(hwnd, &margins);
    } else {
        /* Per pixel alpha on Windows 10 (no legacy blur region -> transparent alpha) */
        DWM_BLURBEHIND bb = {};
        HRGN region       = (none && m_CornerRadius <= 0) ? nullptr : CreateRectRgn(0, 0, -1, -1);
        bb.dwFlags        = DWM_BB_ENABLE | DWM_BB_BLURREGION;
        bb.fEnable        = !(none && m_CornerRadius <= 0);
        bb.hRgnBlur       = region;
        DwmEnableBlurBehindWindow(hwnd, &bb);
        if (region) {
            DeleteObject(region);
        }
    }

    /* Windows 10 : SetWindowCompositionAttribute ignores rounded regions and
       paints a square blur box outside corners. Only enable it when corners
       are square; rounded Windows 10 windows use Skia antialiased clipRRect. */
    m_Accent = ACCENT_DISABLED;
#ifdef NIDIUM_D3D12
    /* Blurred by a tree of the window, whatever its corners are */
    if (!system && (acrylic || mica || blur)) {
        if (!m_HostBackdrop) {
            m_HostBackdrop = HostBackdrop::Create(hwnd);
        }
        if (m_HostBackdrop) {
            m_Accent = ACCENT_ENABLE_HOSTBACKDROP;
        }
    } else {
        m_HostBackdrop.reset();
    }
#endif
    bool allowWin10Accent = !system && m_Accent == ACCENT_DISABLED && (!m_CustomTitleBar || m_CornerRadius <= 0);
    if (allowWin10Accent && (acrylic || mica)) {
        m_Accent = ACCENT_ENABLE_ACRYLICBLURBEHIND;
    } else if (allowWin10Accent && blur) {
        m_Accent = ACCENT_ENABLE_BLURBEHIND;
    }
    if (!SetAccent(hwnd, m_Accent) && m_Accent != ACCENT_DISABLED) {
        return false;
    }

    m_Transparent = !none || (!m_NativeCorners && m_CustomTitleBar && m_CornerRadius > 0);
    m_Backdrop    = backdrop;

#ifdef NIDIUM_D3D12
    if (m_Renderer) {
        static_cast<Graphics::D3D12Context *>(m_Renderer)->setTransparent(m_Transparent);
    }
#endif

    this->updateCorners();

    /* Cleared transparent or white from now on */
    if (m_NidiumCtx) {
        m_NidiumCtx->forceDraw();
    }

    return true;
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

        /* During Win32 modal size/move, NL_loop is blocked inside DefWindowProc.
           Post a normal-priority coalesced tick message so animations & video
           keep running at full monitor refresh rate without WM_TIMER starvation. */
        if (m_InModalSizeMove.load(std::memory_order_acquire)
            && !m_SizeMoveTickPosted.exchange(true, std::memory_order_acq_rel)) {
            HWND hwnd = m_Win ? WindowHandle(m_Win) : nullptr;
            if (hwnd) {
                PostMessageW(hwnd, WM_NIDIUM_SIZEMOVE_TICK, 0, 0);
            } else {
                m_SizeMoveTickPosted.store(false, std::memory_order_release);
            }
        }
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
