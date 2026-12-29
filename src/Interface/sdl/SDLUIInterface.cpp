/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Interface/sdl/SDLUIInterface.h"

#include <cmath>
#include <stdlib.h>
#include <string.h>
#include <utility>

#include <SDL3/SDL.h>
#ifdef NIDIUM_METAL
#include <SDL3/SDL_metal.h>
#endif

#include "Core/Utils.h"
#include "Binding/JSWindow.h"
#include "Frontend/Context.h"
#include "Frontend/InputHandler.h"
#include "Frontend/NML.h"
#include "Graphics/GLHeader.h"
#ifdef NIDIUM_METAL
#include "Graphics/MetalContext.h"
#endif
#ifdef NIDIUM_VULKAN
#include "Graphics/VulkanContext.h"
#endif
#ifdef NIDIUM_D3D12
#include "Graphics/D3D12Context.h"
#endif
#include "Interface/sdl/SDL_keycode_translate.h"

#define NIDIUM_VSYNC 1

using Nidium::Binding::JSWindow;
using Nidium::Frontend::InputEvent;

namespace Nidium {
namespace Interface {

/*
    Whether the system is in its dark appearance. NIDIUM_COLOR_SCHEME=dark (or
    light) says it in its place : to see what an application has for the one
    the system isn't in.
*/
static bool SystemIsDark()
{
    const char *forced = getenv("NIDIUM_COLOR_SCHEME");

    if (forced && strcmp(forced, "dark") == 0) {
        return true;
    }

    if (forced && strcmp(forced, "light") == 0) {
        return false;
    }

    return SDL_GetSystemTheme() == SDL_SYSTEM_THEME_DARK;
}

SDLUIInterface::SDLUIInterface()
{
}

SDLUIInterface::~SDLUIInterface()
{
}

// {{{ The window
void SDLUIInterface::setGLContextAttribute()
{
    SDL_GL_SetAttribute(SDL_GL_RED_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_GREEN_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_BLUE_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 0);
    SDL_GL_SetAttribute(SDL_GL_BUFFER_SIZE, 32);
    /*
        The transparent pixels show what is behind the window. Windows can
        make a window transparent at any time (window.backdrop) : it always
        has an alpha channel there.
    */
#ifdef _WIN32
    SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, 8);
#else
    SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, m_Transparent ? 8 : 0);
#endif
    SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);

    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 2);
}

bool SDLUIInterface::createWindowNow(int width, int height)
{
    /*
        NIDIUM_HIDDEN_WINDOW=1 : the window is never shown, and the
        application neither comes to the front nor has an icon (macOS).
        Everything else runs as if it was : frames are drawn at each
        refresh and the window can be read back. For what runs tests on
        the desktop of somebody.
    */
    const char *hiddenEnv = getenv("NIDIUM_HIDDEN_WINDOW");
    SDL_WindowFlags hidden = hiddenEnv != nullptr && hiddenEnv[0] != '\0' && hiddenEnv[0] != '0'
                                 ? SDL_WINDOW_HIDDEN
                                 : 0;

#ifndef _WIN32
    /*
        NIDIUM_BACKGROUND=1, a window of a tool or of a test, is the same
        thing here : Windows has to show its window for it to be captured,
        and makes it invisible (UIWindowsInterface::onWindowCreated()).
    */
    if (getenv("NIDIUM_BACKGROUND")) {
        hidden = SDL_WINDOW_HIDDEN;
    }
#endif

    if (hidden) {
        SDL_SetHint(SDL_HINT_MAC_BACKGROUND_APP, "1");
    }

    /* Shown by the first frame the application draws (UIInterface::tick()) */
    m_ShowPending = !hidden && this->showsWindowWhenDrawn();
    if (m_ShowPending) {
        hidden = SDL_WINDOW_HIDDEN;
    }
#ifdef __linux__
    /*
        X11 when there's an X server (XWayland included), since that's
        what is tested ; Wayland otherwise. SDL_VIDEODRIVER overrides it.
    */
    SDL_SetHint(SDL_HINT_VIDEO_DRIVER, "x11,wayland");
#endif

    /* A finger is given as it is : UIInterface::finger() makes the mouse of the first one */
    SDL_SetHint(SDL_HINT_TOUCH_MOUSE_EVENTS, "0");

    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS)) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "Can't init SDL:  %s", SDL_GetError());
        return false;
    }
    Core::Utils::StartupMark("SDL_Init");

#ifdef NIDIUM_VULKAN
    const char *turn = getenv("NIDIUM_TURN");

    m_Turn = turn != nullptr ? atoi(turn) : 0;

    if (m_Turn != 90 && m_Turn != 180 && m_Turn != 270) {
        m_Turn = 0;
    }
#endif

    bool side = m_Turn == 90 || m_Turn == 270;

    if (this->hasFixedSize()) {
        const SDL_DisplayMode *mode = SDL_GetDesktopDisplayMode(SDL_GetPrimaryDisplay());

        if (mode != nullptr) {
            width  = side ? mode->h : mode->w;
            height = side ? mode->w : mode->h;
        }
    }

#ifndef NIDIUM_NO_OPENGL
    /* Ignored by SDL if it isn't initialized */
    this->setGLContextAttribute();
#endif

    /*
        NIDIUM_BACKGROUND=1 : a window for tests and tools, that never takes
        the focus from the user (invisible on Windows, hidden elsewhere).
        It gets the events of simulateMouse() and others.
    */
    if (getenv("NIDIUM_BACKGROUND")) {
        SDL_SetHint(SDL_HINT_WINDOW_ACTIVATE_WHEN_SHOWN, "0");
    }

#ifdef NIDIUM_METAL
    m_Win = SDL_CreateWindow("nidium", width, height,
                             SDL_WINDOW_METAL | SDL_WINDOW_HIGH_PIXEL_DENSITY | hidden);
#else
#ifdef __linux__
    /*
        TODO: the scale of the display. Until then the window has one
        pixel per point, and a compositor that scales (Wayland) enlarges
        it.
    */
    m_Win = SDL_CreateWindow("nidium", side ? height : width, side ? width : height,
#ifdef NIDIUM_VULKAN
                             SDL_WINDOW_VULKAN | hidden);
#else
                             SDL_WINDOW_OPENGL | hidden);
#endif
#else
    m_Win = SDL_CreateWindow("nidium", width, height,
#ifndef NIDIUM_D3D12
                             SDL_WINDOW_OPENGL |
#endif
                             SDL_WINDOW_HIGH_PIXEL_DENSITY | hidden
                                 | (m_Transparent ? SDL_WINDOW_TRANSPARENT : 0)
#ifdef _WIN32
                                 /* Made invisible, then shown, by onWindowCreated() */
                                 | (getenv("NIDIUM_BACKGROUND") ? SDL_WINDOW_HIDDEN : 0)
#endif
    );
#endif
#endif

    if (m_Win == NULL) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "Can't create window (SDL) : %s", SDL_GetError());
        return false;
    }
    Core::Utils::StartupMark("window created");

    this->setupWindow();

    m_Width  = width;
    m_Height = height;

#ifdef NIDIUM_METAL
    /*
        No OpenGL context : the window is a layer of Metal. Its view is the
        one SDL makes, none of its drawables is ever asked.
    */
    SDL_MetalView view = SDL_Metal_CreateView(m_Win);

    if (!view) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface",
                 "Can't create the Metal view : %s", SDL_GetError());
        return false;
    }

    m_MetalView = view;

    if ((m_Renderer
         = Graphics::MetalContext::Create(SDL_Metal_GetLayer(view), view))
        == NULL) {
        return false;
    }
#elif defined(NIDIUM_VULKAN)
    /* No OpenGL context either */
    if ((m_Renderer = Graphics::VulkanContext::Create(m_Win, m_Turn)) == NULL) {
        return false;
    }
#elif defined(NIDIUM_D3D12)
    /* The swap chain is made with the first image */
    m_Renderer = Graphics::D3D12Context::Create(
        SDL_GetPointerProperty(SDL_GetWindowProperties(m_Win), SDL_PROP_WINDOW_WIN32_HWND_POINTER, nullptr),
        m_Transparent);

    if (!m_Renderer) {
        ndm_log(NDM_LOG_ERROR, "UIInterface", "Can't draw in the window with Direct3D 12");
        return false;
    }
#else
    /*
        OpenGL 4.1 core, what macOS gives for 3.2 : some drivers give
        exactly the version asked (NVIDIA on Windows), and WebGL 2 needs
        3.3 (vertex divisors, samplers, timer queries). The WebGL
        contexts are created with the same attributes
        (createSharedContext()).
    */
    SDL_GLContext main = NULL;

#ifndef __APPLE__
    static const int glVersions[][2] = { { 4, 1 }, { 3, 3 } };

    for (auto &version : glVersions) {
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, version[0]);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, version[1]);

        if ((main = SDL_GL_CreateContext(m_Win)) != NULL) {
            break;
        }
    }

    if (main == NULL) {
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 2);
    }
#endif
    if (main == NULL && (main = SDL_GL_CreateContext(m_Win)) == NULL) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "Failed to create OpenGL context : %s", SDL_GetError());
        return false;
    }

    m_MainGLCtx = reinterpret_cast<NativeGLContext>(main);
#ifdef _WIN32
    /* What opengl32.dll doesn't export, see Graphics/GLHeader.h */
    if (!Graphics::LoadGLFunctions()) {
        ndm_log(NDM_LOG_ERROR, "UIInterface", "OpenGL 3.2 isn't supported by the driver");
        return false;
    }
#endif
#endif

    Core::Utils::StartupMark("graphics context");

    m_Held      = this->hasFixedSize();
    m_HeldSince = Core::Utils::GetTick();

    this->initControls();

    /*
        Text input isn't enabled by default (SDL3) : without this, only the
        key events are sent. Where the keyboard is on the screen it would
        come now : it comes when a field has the focus instead
        (startTextInput()).
    */
    if (!SDL_HasScreenKeyboardSupport()) {
        SDL_StartTextInput(m_Win);
    }

#ifndef NIDIUM_WINDOW_RENDERER
    /*
        Enable vertical sync
    */
    if (!SDL_GL_SetSwapInterval(m_DisplayPaced ? 0 : NIDIUM_VSYNC)) {
        ndm_log(NDM_LOG_ERROR, "UIInterface", "Can't vsync");
    }

    ndm_logf(NDM_LOG_INFO, "UIInterface", "OpenGL version : %s", glGetString(GL_VERSION));
#endif

    /* Whether the system is dark (prefers-color-scheme), and later when it changes */
    this->setColorScheme(SystemIsDark());

    this->onWindowCreated();
    Core::Utils::StartupMark("window set up");

    if (m_ShowPending) {
        /*
            An application that draws nothing (an error in its scripts, a
            debugger that pauses it), or that takes more than a second to
            start, still gets its window
        */
        NL_timer_create(
            m_Gnet, 1000,
            [](void *arg) -> int {
                static_cast<SDLUIInterface *>(arg)->showPendingWindow();
                return 0;
            },
            this);
    }

    /*
        While the user resizes the window the events are not polled:
        a watcher is called as soon as the size changes
    */
    SDL_AddEventWatch(SDLUIInterface::WatchEvents, this);

    this->m_Initialized = true;

    return true;
}

void SDLUIInterface::onNMLLoaded()
{
    UIInterface::onNMLLoaded();

    if (m_WindowPending) {
        return;
    }

    /*
        A press where the application says so drags the window (canvas.windowDrag) : what a
        window without title bar is moved from. SDL asks at each press.
    */
    SDL_SetWindowHitTest(
        this->m_Win,
        [](SDL_Window *, const SDL_Point *at, void *data) -> SDL_HitTestResult {
            SDLUIInterface *ui = static_cast<SDLUIInterface *>(data);

            return ui->m_Turn == 0 && ui->m_NidiumCtx && ui->m_NidiumCtx->isWindowDragAt(at->x, at->y)
                       ? SDL_HITTEST_DRAGGABLE
                       : SDL_HITTEST_NORMAL;
        },
        this);
}

bool SDLUIInterface::hasFixedSize() const
{
    const char *driver = SDL_GetCurrentVideoDriver();

    return driver != nullptr && strcmp(driver, "kmsdrm") == 0;
}

void SDLUIInterface::revealWindow()
{
    if (m_Win) {
        SDL_ShowWindow(m_Win);
    }
}

void SDLUIInterface::shutdownWindowSystem()
{
#ifdef NIDIUM_METAL
    if (m_MetalView) {
        SDL_Metal_DestroyView(static_cast<SDL_MetalView>(m_MetalView));
        m_MetalView = nullptr;
    }
#endif
    SDL_Quit();
}
// }}}

// {{{ Events
void SDLUIInterface::turnEvent(SDL_Event *event) const
{
    if (m_Turn == 0) {
        return;
    }

    /* From the window, |width| x |height|, to the picture. */
    auto point = [this](float *x, float *y, float width, float height) {
        float wx = *x, wy = *y;

        *x = m_Turn == 90 ? height - wy : (m_Turn == 180 ? width - wx : wy);
        *y = m_Turn == 90 ? wx : (m_Turn == 180 ? height - wy : width - wx);
    };
    auto vector = [this](float *x, float *y) {
        float wx = *x, wy = *y;

        *x = m_Turn == 90 ? -wy : (m_Turn == 180 ? -wx : wy);
        *y = m_Turn == 90 ? wx : (m_Turn == 180 ? -wy : -wx);
    };

    bool side = m_Turn == 90 || m_Turn == 270;
    /* The last pixel, not the edge : a position is in the pixel that has it */
    float width  = (side ? m_Height : m_Width) - 1;
    float height = (side ? m_Width : m_Height) - 1;

    switch (event->type) {
        case SDL_EVENT_FINGER_MOTION:
        case SDL_EVENT_FINGER_DOWN:
        case SDL_EVENT_FINGER_UP:
        case SDL_EVENT_FINGER_CANCELED:
            point(&event->tfinger.x, &event->tfinger.y, 1, 1);
            vector(&event->tfinger.dx, &event->tfinger.dy);
            break;
        case SDL_EVENT_MOUSE_MOTION:
            point(&event->motion.x, &event->motion.y, width, height);
            vector(&event->motion.xrel, &event->motion.yrel);
            break;
        case SDL_EVENT_MOUSE_BUTTON_UP:
        case SDL_EVENT_MOUSE_BUTTON_DOWN:
            point(&event->button.x, &event->button.y, width, height);
            break;
        case SDL_EVENT_MOUSE_WHEEL:
            /* How it's turned is how the content goes, whichever way the display is */
            point(&event->wheel.mouse_x, &event->wheel.mouse_y, width, height);
            break;
        default:
            break;
    }
}

bool SDLUIInterface::pollEvents()
{
    SDL_Event event;
    bool gotEvents = false;

    while (SDL_PollEvent(&event)) {
        this->turnEvent(&event);
        this->handleEvent(&event);
        gotEvents = true;
    }

    return gotEvents;
}

void SDLUIInterface::handleEvent(const SDL_Event *event)
{
    /* Whatever an event leads to finds the context of the window current */
    if (this->isContextReady()) {
        this->makeMainGLCurrent();
    }

    switch (event->type) {
        case SDL_EVENT_WINDOW_FOCUS_GAINED:
            this->windowFocused(true);
            break;
        case SDL_EVENT_WINDOW_FOCUS_LOST:
            SDL_CaptureMouse(false);
            this->windowFocused(false);
            break;
        case SDL_EVENT_WINDOW_MOUSE_LEAVE:
            /* Also when the mouse goes to the title bar of the system */
            this->windowMouseLeft();
            break;
        case SDL_EVENT_SYSTEM_THEME_CHANGED:
            this->setColorScheme(SystemIsDark());
            break;
        case SDL_EVENT_WINDOW_DISPLAY_CHANGED:
            this->onDisplayChanged();
            [[fallthrough]];
        case SDL_EVENT_WINDOW_EXPOSED:
        case SDL_EVENT_WINDOW_SHOWN:
        case SDL_EVENT_WINDOW_RESTORED:
        case SDL_EVENT_WINDOW_RESIZED:
        case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
            this->windowExposed();
            break;
        case SDL_EVENT_FINGER_MOTION:
        case SDL_EVENT_FINGER_DOWN:
        case SDL_EVENT_FINGER_UP:
        case SDL_EVENT_FINGER_CANCELED: {
            /*
                A trackpad says where its fingers are too, and isn't a touch
                screen : what they scroll comes as a wheel.
            */
            if (SDL_GetTouchDeviceType(event->tfinger.touchID) != SDL_TOUCH_DEVICE_DIRECT) {
                break;
            }

            /*
                As the rest of the real input while simulated input drives the application : a
                finger that comes down then isn't one. What follows of a finger that is known
                always is, so that it's let go.
            */
            if (event->type == SDL_EVENT_FINGER_DOWN && RealInputIgnored()) {
                break;
            }

            /* SDL says where it is from 0 to 1 across the window, a little out of it at times */
            this->finger(event->type == SDL_EVENT_FINGER_DOWN
                             ? TouchScroll::kDown
                             : (event->type == SDL_EVENT_FINGER_UP
                                    ? TouchScroll::kUp
                                    : (event->type == SDL_EVENT_FINGER_CANCELED ? TouchScroll::kCancel
                                                                               : TouchScroll::kMotion)),
                         event->tfinger.fingerID, nidium_clamp(event->tfinger.x, 0.0f, 1.0f) * m_Width,
                         nidium_clamp(event->tfinger.y, 0.0f, 1.0f) * m_Height);
        } break;
        case SDL_EVENT_TEXT_EDITING:
            if (RealInputIgnored()) {
                break;
            }
            if (event->edit.text) {
                this->textEditing(event->edit.text, event->edit.start, event->edit.length);
            }
            break;
        case SDL_EVENT_TEXT_INPUT:
            if (RealInputIgnored()) {
                break;
            }
            if (event->text.text) {
                this->textInput(event->text.text);
            }
            break;
        case SDL_EVENT_QUIT:
            this->windowCloseRequested();
            break;
        case SDL_EVENT_MOUSE_MOTION:
            /* (a touch makes none : SDL_HINT_TOUCH_MOUSE_EVENTS) */
            if (event->motion.which != SDL_TOUCH_MOUSEID) {
                this->mouseMoved(event->motion.x, event->motion.y, event->motion.xrel, event->motion.yrel, false);
            }
            break;
        case SDL_EVENT_MOUSE_WHEEL: {
            /* As the rest of the mouse (JSWindow::realMouseIgnored()) */
            if (RealInputIgnored()) {
                break;
            }

            /*
                What SDL makes of the wheel: notches (parts of them with a wheel
                that has no notches), positive away from the user and to the
                right. macOS doesn't come here: its events say more, and
                UICocoaInterface reads them itself.

                SDL wheel down is negative. Convert once, here: a positive dy
                increases scrollTop, moving the page up and its thumb down.
                window.scrollDirection = "reverse" reverses the vertical wheel.
            */
            double step      = this->getScrollWheelStep();
            double wy        = -event->wheel.y * step;
            JSWindow *window = this->eventWindow();

            if (window && window->reverseScroll()) {
                wy = -wy;
            }

            this->scrollWheel(event->wheel.mouse_x, event->wheel.mouse_y, event->wheel.x * step, wy,
                              InputEvent::kScrollState_move, 0);
            break;
        }
        case SDL_EVENT_MOUSE_BUTTON_UP:
        case SDL_EVENT_MOUSE_BUTTON_DOWN:
            if (event->button.which != SDL_TOUCH_MOUSEID) {
                this->mouseButton(event->button.x, event->button.y, event->button.down, event->button.button,
                                  event->button.clicks, false);
            }
            break;
        case SDL_EVENT_KEY_DOWN:
        case SDL_EVENT_KEY_UP: {
            if (RealInputIgnored()) {
                break;
            }

            int keyCode = SDLKeycodeToDOMCode(event->key.key);
            int code    = SDL_KEYCODE_GET_CODE(keyCode);
            int mod     = 0;

            if (event->key.mod & SDL_KMOD_SHIFT || code == 16) {
                mod |= InputEvent::kKeyModifier_Shift;
            }
            if (event->key.mod & SDL_KMOD_ALT || code == 18) {
                mod |= InputEvent::kKeyModifier_Alt;
            }
            if (event->key.mod & SDL_KMOD_CTRL || code == 17) {
                mod |= InputEvent::kKeyModifier_Control;
            }
            if (event->key.mod & SDL_KMOD_GUI || code == 91) {
                mod |= InputEvent::kKeyModifier_Meta;
            }

            this->keyEvent(code, SDL_KEYCODE_GET_LOCATION(keyCode), mod, event->key.repeat,
                           event->type == SDL_EVENT_KEY_UP);
            break;
        }
        default:
            break;
    }
}

void SDLUIInterface::captureMouse(bool pressed)
{
    /* Not for what is simulated : the real mouse is ignored meanwhile */
    if (RealInputIgnored()) {
        return;
    }

    if (pressed) {
        SDL_CaptureMouse(true);
    } else if (SDL_GetMouseState(nullptr, nullptr) == 0) {
        /* The last button that was down */
        SDL_CaptureMouse(false);
    }
}

bool SDLUIInterface::WatchEvents(void *arg, SDL_Event *event)
{
    SDLUIInterface *UI = static_cast<SDLUIInterface *>(arg);

    if (event->type == SDL_EVENT_WINDOW_RESIZED && event->window.windowID == SDL_GetWindowID(UI->m_Win)) {

        bool side = UI->m_Turn == 90 || UI->m_Turn == 270;

        UI->windowResized(side ? event->window.data2 : event->window.data1,
                          side ? event->window.data1 : event->window.data2);
    } else if (event->type == SDL_EVENT_WINDOW_EXPOSED && event->window.data1 == 1
               && event->window.windowID == SDL_GetWindowID(UI->m_Win)) {
        /* SDL says so 60 times a second while an edge of the window is dragged */
        UI->liveResizeUpdate();
    }

    return true;
}

void SDLUIInterface::applyUserResize(int width, int height)
{
    /*
        The window is given a size nidium doesn't have : the event that comes
        (WatchEvents()) is the one of a resize by the user
    */
    SDL_SetWindowSize(m_Win, width, height);
    SDL_SyncWindow(m_Win);
    this->windowResized(width, height);
}

bool SDLUIInterface::systemEvent(const char *type, int a, int b, int c, int d, const char *text)
{
    SDL_Event ev;

    memset(&ev, 0, sizeof(ev));

    if (!strcmp(type, "move")) {
        ev.type     = SDL_EVENT_MOUSE_MOTION;
        ev.motion.x = static_cast<float>(a);
        ev.motion.y = static_cast<float>(b);
    } else if (!strcmp(type, "wheel")) {
        ev.type          = SDL_EVENT_MOUSE_WHEEL;
        ev.wheel.mouse_x = static_cast<float>(a);
        ev.wheel.mouse_y = static_cast<float>(b);
        ev.wheel.x       = static_cast<float>(c);
        ev.wheel.y       = static_cast<float>(d);
    } else if (!strcmp(type, "keydown") || !strcmp(type, "keyup")) {
        ev.type     = type[3] == 'd' ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
        ev.key.key  = static_cast<SDL_Keycode>(a);
        ev.key.mod  = static_cast<SDL_Keymod>(b);
        ev.key.down = ev.type == SDL_EVENT_KEY_DOWN;
        // A system shortcut such as Ctrl+R can destroy the current JS
        // context. Dispatch it from the SDL loop after the test call returns.
        if (b) return SDL_PushEvent(&ev);
    } else if (!strcmp(type, "text") && text) {
        ev.type      = SDL_EVENT_TEXT_INPUT;
        ev.text.text = text;
    } else {
        return false;
    }

    this->handleEvent(&ev);

    return true;
}

int SDLUIInterface::keyModifiers() const
{
    SDL_Keymod state = SDL_GetModState();
    int mod          = 0;

    if (state & SDL_KMOD_SHIFT) {
        mod |= InputEvent::kKeyModifier_Shift;
    }
    if (state & SDL_KMOD_ALT) {
        mod |= InputEvent::kKeyModifier_Alt;
    }
    if (state & SDL_KMOD_CTRL) {
        mod |= InputEvent::kKeyModifier_Control;
    }
    if (state & SDL_KMOD_GUI) {
        mod |= InputEvent::kKeyModifier_Meta;
    }

    return mod;
}
// }}}

// {{{ OpenGL
bool SDLUIInterface::makeMainGLCurrent()
{
    if (!m_MainGLCtx) return false;
    return SDL_GL_MakeCurrent(this->m_Win, reinterpret_cast<SDL_GLContext>(m_MainGLCtx));
}

NativeGLContext SDLUIInterface::getCurrentGLContext()
{
    return reinterpret_cast<NativeGLContext>(SDL_GL_GetCurrentContext());
}

bool SDLUIInterface::makeGLCurrent(NativeGLContext ctx)
{
    return SDL_GL_MakeCurrent(this->m_Win, reinterpret_cast<SDL_GLContext>(ctx));
}

NativeGLContext SDLUIInterface::createSharedContext(bool webgl)
{
    SDL_GL_SetAttribute(SDL_GL_SHARE_WITH_CURRENT_CONTEXT, 1);

    if (webgl && !getenv("NIDIUM_NO_ROBUST_GL")) {
        /*
            The context of an application : a draw whose count or indices
            go past the end of a buffer, which the binding doesn't check,
            must not read out of it. With the driver of NVIDIA an empty
            buffer was read at address 0. A driver without robust buffer
            access gives no such context : the usual one then.
        */
        int flags = 0;

        SDL_GL_GetAttribute(SDL_GL_CONTEXT_FLAGS, &flags);
        SDL_GL_SetAttribute(SDL_GL_CONTEXT_FLAGS, flags | SDL_GL_CONTEXT_ROBUST_ACCESS_FLAG);

        SDL_GLContext robust = SDL_GL_CreateContext(this->m_Win);

        SDL_GL_SetAttribute(SDL_GL_CONTEXT_FLAGS, flags);

        if (robust) {
            return reinterpret_cast<NativeGLContext>(robust);
        }
    }

    return reinterpret_cast<NativeGLContext>(SDL_GL_CreateContext(this->m_Win));
}

void SDLUIInterface::deleteGLContext(NativeGLContext ctx)
{
    SDL_GL_DestroyContext(reinterpret_cast<SDL_GLContext>(ctx));
}

void *SDLUIInterface::getGLProcAddress(const char *name)
{
    /*
        Skia also asks for eglQueryString(), to read the extensions of EGL
        when it gets one. GLX (through libglvnd) never says that it doesn't
        know a name : it makes a function for it, which does nothing and
        returns what the register had. On x86_64 that was a pointer Skia
        then read (a crash when the first context is made); on arm64 it was
        the display given, null. The functions of EGL are only the ones of a
        context of EGL.
    */
    if (strncmp(name, "egl", 3) == 0 && !SDL_EGL_GetCurrentDisplay()) {
        return nullptr;
    }

    return reinterpret_cast<void *>(SDL_GL_GetProcAddress(name));
}

void SDLUIInterface::swapGLBuffers()
{
    SDL_GL_SwapWindow(m_Win);
}

void SDLUIInterface::setGLSwapInterval(int interval)
{
    SDL_GL_SetSwapInterval(interval);
}

int SDLUIInterface::getGLSwapInterval()
{
    int interval = 0;

    SDL_GL_GetSwapInterval(&interval);

    return interval;
}
// }}}

// {{{ What the window is asked
void SDLUIInterface::setWindowTitle(const char *name)
{
    SDL_SetWindowTitle(m_Win, (name == NULL || *name == '\0' ? "nidium" : name));
}

const char *SDLUIInterface::getWindowTitle() const
{
    return SDL_GetWindowTitle(m_Win);
}

void SDLUIInterface::setClipboardText(const char *text)
{
    SDL_SetClipboardText(text);
}

char *SDLUIInterface::getClipboardText()
{
    return SDL_GetClipboardText();
}

void SDLUIInterface::startTextInput(const TextInputOptions &options)
{
    /* With a keyboard, text input is always on (createWindowNow()) */
    if (!m_Win || !SDL_HasScreenKeyboardSupport()) {
        return;
    }

    SDL_TextInputType type = SDL_TEXTINPUT_TYPE_TEXT;

    if (options.type == "email") {
        type = SDL_TEXTINPUT_TYPE_TEXT_EMAIL;
    } else if (options.type == "password") {
        type = SDL_TEXTINPUT_TYPE_TEXT_PASSWORD_HIDDEN;
    } else if (options.type == "number" || options.type == "decimal" || options.type == "tel") {
        type = SDL_TEXTINPUT_TYPE_NUMBER;
    }

    SDL_Capitalization capitalize = SDL_CAPITALIZE_SENTENCES;

    if (options.autocapitalize == "none") {
        capitalize = SDL_CAPITALIZE_NONE;
    } else if (options.autocapitalize == "words") {
        capitalize = SDL_CAPITALIZE_WORDS;
    } else if (options.autocapitalize == "characters") {
        capitalize = SDL_CAPITALIZE_LETTERS;
    }

    SDL_PropertiesID props = SDL_CreateProperties();

    SDL_SetNumberProperty(props, SDL_PROP_TEXTINPUT_TYPE_NUMBER, type);
    SDL_SetNumberProperty(props, SDL_PROP_TEXTINPUT_CAPITALIZATION_NUMBER, capitalize);
    SDL_SetBooleanProperty(props, SDL_PROP_TEXTINPUT_AUTOCORRECT_BOOLEAN, options.autocorrect);
    SDL_SetBooleanProperty(props, SDL_PROP_TEXTINPUT_MULTILINE_BOOLEAN, options.multiline);

    SDL_StartTextInputWithProperties(m_Win, props);
    SDL_DestroyProperties(props);
}

void SDLUIInterface::stopTextInput()
{
    if (m_Win && SDL_HasScreenKeyboardSupport()) {
        SDL_StopTextInput(m_Win);
    }
}

void SDLUIInterface::setTextInputArea(int x, int y, int width, int height)
{
    SDL_Rect rect = { x, y, width, height };

    if (m_Win) {
        SDL_SetTextInputArea(m_Win, &rect, 0);
    }
}

void SDLUIInterface::centerWindow()
{
    SDL_SetWindowPosition(this->m_Win, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED);
}

void SDLUIInterface::getScreenSize(int *width, int *height)
{
    SDL_Rect bounds;
    memset(&bounds, 0, sizeof(bounds));

    SDL_GetDisplayBounds(SDL_GetDisplayForWindow(this->m_Win), &bounds);

    if (width) *width = bounds.w;
    if (height) *height = bounds.h;
}

/* A position of nidium, for SDL */
static int SDLWindowPos(int pos)
{
    if (pos == NIDIUM_WINDOWPOS_UNDEFINED_MASK) {
        return SDL_WINDOWPOS_UNDEFINED_MASK;
    }

    if (pos == NIDIUM_WINDOWPOS_CENTER_MASK) {
        return SDL_WINDOWPOS_CENTERED;
    }

    return pos;
}

void SDLUIInterface::setWindowPosition(int x, int y)
{
    /* Nowhere in particular : the window stays where it is */
    if (x == NIDIUM_WINDOWPOS_UNDEFINED_MASK && y == NIDIUM_WINDOWPOS_UNDEFINED_MASK) {
        return;
    }

    SDL_SetWindowPosition(this->m_Win, SDLWindowPos(x), SDLWindowPos(y));
}

void SDLUIInterface::getWindowPosition(int *x, int *y)
{
    SDL_GetWindowPosition(this->m_Win, x, y);
}

void SDLUIInterface::setWindowSize(int w, int h)
{
    if (this->hasFixedSize()) {
        return;
    }

    UIInterface::setWindowSize(w, h);

    if (m_Turn == 90 || m_Turn == 270) {
        std::swap(w, h);
    }

    SDL_SetWindowSize(this->m_Win, w, h);
}

void SDLUIInterface::setWindowResizable(bool resizable, int minWidth, int minHeight)
{
    if (this->hasFixedSize()) {
        return;
    }

    if (m_Turn == 90 || m_Turn == 270) {
        std::swap(minWidth, minHeight);
    }

    SDL_SetWindowResizable(this->m_Win, resizable);

    if (resizable) {
        // Even when unchanged SDL_SetWindowMinimumSize reapplies the outer
        // size. On a custom Windows titlebar this adds the standard frame
        // to the client area on every reload.
        /* What the application says it needs (<minsize>), or a size nothing is readable under */
        const int wantW = minWidth > 0 ? minWidth : 320;
        const int wantH = minHeight > 0 ? minHeight : 240;
        int w = 0, h = 0;
        SDL_GetWindowMinimumSize(this->m_Win, &w, &h);
        if (w != wantW || h != wantH) SDL_SetWindowMinimumSize(this->m_Win, wantW, wantH);
    }
}

void SDLUIInterface::setWindowAspectRatio(float ratio)
{
    UIInterface::setWindowAspectRatio(ratio);

    if (this->m_Win) {
        SDL_SetWindowAspectRatio(this->m_Win, m_AspectRatio, m_AspectRatio);
    }
}

void SDLUIInterface::setWindowFullscreen(bool on)
{
    if (m_Win != nullptr && !SDL_SetWindowFullscreen(m_Win, on)) {
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "The window can't be %s : %s",
                 on ? "made full screen" : "taken out of full screen", SDL_GetError());
    }
}

bool SDLUIInterface::isWindowFullscreen() const
{
    return m_Win != nullptr && (SDL_GetWindowFlags(m_Win) & SDL_WINDOW_FULLSCREEN) != 0;
}

void SDLUIInterface::minimizeWindow()
{
    SDL_MinimizeWindow(m_Win);
}

void SDLUIInterface::maximizeWindow()
{
    SDL_MaximizeWindow(m_Win);
}

void SDLUIInterface::restoreWindow()
{
    SDL_RestoreWindow(m_Win);
}

bool SDLUIInterface::isWindowMaximized() const
{
    return m_Win && (SDL_GetWindowFlags(m_Win) & SDL_WINDOW_MAXIMIZED);
}

void SDLUIInterface::hideWindow()
{
    if (!m_Hidden) {
        SDL_HideWindow(m_Win);
    }

    UIInterface::hideWindow();
}

void SDLUIInterface::showWindow()
{
    if (m_Hidden) {
        SDL_ShowWindow(m_Win);
    }

    UIInterface::showWindow();
}

void SDLUIInterface::hideCursor(bool state)
{
    if (state) {
        SDL_HideCursor();
    } else {
        SDL_ShowCursor();
    }
}
// }}}

} // namespace Interface
} // namespace Nidium
