/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <algorithm>
#include <cmath>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <signal.h>

#include "Binding/JSUtils.h"
#include "Core/Messages.h"
#include "Core/TaskManager.h"
#include "Core/Utils.h"
#include "Net/HTTPStream.h"
#include "SystemInterface.h"
#include "Frontend/Context.h"
#include "Interface/FrameTrace.h"
#include "Graphics/Animation.h"
#include "Frontend/InputHandler.h"
#include "Graphics/GLHeader.h"
#ifdef _WIN32
#include "Graphics/VideoFrameImage.h"
#endif
#ifdef NIDIUM_WINDOW_RENDERER
#include "Binding/JSCanvas2DContext.h"
#include "Graphics/CanvasHandler.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/WindowRenderer.h"
#include "include/core/SkCanvas.h"
#include "include/core/SkSurface.h"
#else
#include "Graphics/SkiaContext.h"
#endif
#ifndef NIDIUM_GRAPHITE
#include "include/gpu/ganesh/GrDirectContext.h"
#endif
#ifdef NIDIUM_METAL
#include "Graphics/MetalContext.h"
#endif
#ifdef NIDIUM_VULKAN
#include "Graphics/VulkanContext.h"
#endif
#include "Binding/JSWindow.h"
#ifdef NIDIUM_D3D12
#include "Graphics/ANGLEContext.h"
#include "Graphics/Canvas3DContext.h"
#include "Graphics/ShaderLayer.h"
#ifdef NIDIUM_WEBGPU
#include "Binding/JSWebGPU.h"
#endif
#ifdef NIDIUM_AUDIO_ENABLED
#include "AV/Video.h"
#endif
#endif

#define NIDIUM_TITLEBAR_HEIGHT 0
#define NIDIUM_VSYNC 1

uint32_t ttfps = 0;

using Nidium::Core::Path;
using Nidium::Core::TaskManager;
using Nidium::Net::HTTPStream;
using Nidium::Binding::JSWindow;
using Nidium::Frontend::Context;
using Nidium::Frontend::NML;
using Nidium::Frontend::InputEvent;
using Nidium::Frontend::InputHandler;
using Nidium::Frontend::InputTouch;

/* What NL_loop_stop() clears (nl_netlib.c) */
extern "C" int nl_running;

namespace Nidium {
namespace Interface {

extern UIInterface *__NidiumUI;

// {{{ UIInterface
UIInterface::UIInterface()
    : m_CurrentCursor(UIInterface::ARROW), m_NidiumCtx(NULL), m_Nml(NULL),
      m_Gnet(NL_init()), m_Width(0), m_Height(0), m_FilePath(NULL),
      m_Initialized(false), m_IsOffscreen(false), m_ReadPixelInBuffer(false),
      m_Hidden(false), m_FBO(0), m_FrameBuffer(NULL), m_Console(NULL),
      m_MainGLCtx(NULL), m_SystemMenu(this)
{
    this->setSignalHandler();
}

static int s_SimulatedModifiers    = 0;
static uint64_t s_SimulatedInputAt = 0;

void UIInterface::SetSimulatedModifiers(int mod)
{
    s_SimulatedModifiers = mod;
    SimulatedInput();
}

int UIInterface::GetSimulatedModifiers()
{
    return s_SimulatedModifiers;
}

void UIInterface::SimulatedInput()
{
    s_SimulatedInputAt = Core::Utils::GetTick(true);
}

bool UIInterface::RealInputIgnored()
{
    return s_SimulatedInputAt && Core::Utils::GetTick(true) - s_SimulatedInputAt < 1000;
}

int UIInterface::GetKeyModifiers()
{
    if (s_SimulatedModifiers
        || (s_SimulatedInputAt && Core::Utils::GetTick(true) - s_SimulatedInputAt < 1000)) {
        return s_SimulatedModifiers;
    }

    /* What the system says */
    return __NidiumUI ? __NidiumUI->keyModifiers() : 0;
}

bool UIInterface::createWindow(int width, int height)
{
    bool wasInitialized = m_Initialized;

    if (!wasInitialized && this->createsWindowLate()) {
        /*
            The window waits until the framework is loaded (ensureWindow()) :
            the JS of the framework and the OpenGL driver, the two long steps
            of the startup, then load at the same time (GLWarmUp.cpp). Until
            then the application has its JS objects and its root canvas, but
            no window nor graphics context : frames aren't run
            (isContextReady()).
        */
        m_Width         = width;
        m_Height        = height;
        m_WindowPending = true;

        m_NidiumCtx->setUIObject(this, false);
        Core::Utils::StartupMark("JS objects, root canvas (the window comes later)");

        return true;
    }

    if (!wasInitialized && !this->createWindowNow(width, height)) {
        return false;
    }

    if (!wasInitialized) {
        this->setWindowSize(width, height);
    } else if (width != this->m_Width || height != this->m_Height) {
        this->setWindowSize(width, height);
    }

    /*
        This will create root canvas, initial size and so on
    */
    m_NidiumCtx->setUIObject(this);
    Core::Utils::StartupMark("JS objects, root canvas");

    return true;
}

/* The window of createWindow(), made later */
void UIInterface::ensureWindow()
{
    if (!m_WindowPending) {
        return;
    }

    m_WindowPending = false;
    Core::Utils::StartupMark("window asked");

    if (!this->createWindowNow(m_Width, m_Height)) {
        this->applicationFailed("no window could be made");
        return;
    }

    this->setWindowSize(m_Width, m_Height);

    m_NidiumCtx->initGraphics();
    Core::Utils::StartupMark("graphics of the root canvas");

    this->onLateWindowCreated();
}

void UIInterface::onLateWindowCreated()
{
    this->setWindowTitle(this->m_Nml->getMetaTitle());
    this->setWindowResizable(this->m_Nml->getMetaResizable(), this->m_Nml->getMetaMinWidth(),
                             this->m_Nml->getMetaMinHeight());
}

/*
    The wheel or the trackpad scrolls by (dx, dy) points (positive: to the right
    and down), with the mouse at (x, y). The canvases get a scroll event, which
    scrolls the one that can (CanvasHandler::handleScroll()), and a mousewheel
    event, which is the "wheel" of the DOM.
*/
void UIInterface::scrollWheel(int x, int y, double dx, double dy, int state, int flags, bool wheel)
{
    if (!m_NidiumCtx) {
        return;
    }

    InputEvent ev(InputEvent::kScroll_type, x, y);

    /* Along one axis at a time, the one that moves the most, as the scroll views of the system */
    ev.m_ScrollX = fabs(dx) > fabs(dy) ? dx : 0;
    ev.m_ScrollY = fabs(dx) > fabs(dy) ? 0 : dy;
    ev.m_data[4] = state;
    ev.m_data[6] = flags;

    m_NidiumCtx->getInputHandler()->pushEvent(ev);

    if (wheel && (dx != 0 || dy != 0)) {
        JSWindow *window = JSWindow::GetObject(m_NidiumCtx->getNJS());

        if (window) {
            /* Positive when the wheel is rolled down or to the right, as the scroll event above */
            window->mouseWheel(dx, dy, x, y);
        }
    }

    m_NidiumCtx->requestFrame();
}

JSWindow *UIInterface::eventWindow()
{
    if (!this->isContextReady()) {
        return nullptr;
    }

    this->makeMainGLCurrent();

    return JSWindow::GetObject(this->m_NidiumCtx->getNJS());
}

void UIInterface::windowFocused(bool focused)
{
    JSWindow *window = this->eventWindow();

    if (!window) {
        return;
    }

    if (focused) {
        window->windowFocus();
    } else {
        window->windowBlur();
    }
}

void UIInterface::windowMouseLeft()
{
    JSWindow *window = this->eventWindow();

    /* No mouse event comes anymore : what was under the mouse isn't */
    if (window) {
        window->windowMouseLeave();
    }
}

void UIInterface::windowExposed()
{
    /* What the window shows may be lost : drawn again whatever changed */
    if (this->isContextReady()) {
        this->m_NidiumCtx->forceDraw();
    }
}

void UIInterface::windowCloseRequested()
{
    JSWindow *window = this->eventWindow();

    if (window && !window->onClose()) {
        return;
    }

    this->quit();
}

void UIInterface::finger(int phase, uint64_t id, float x, float y)
{
    this->pointedBy(true);

    /* The application is told (its listeners can draw), and a press can be let go */
    if (this->isContextReady()) {
        this->makeMainGLCurrent();
    }

    /* The number of the finger for the application : the smallest one that is free, from 1 */
    int number = 0;

    for (auto &known : m_Fingers) {
        if (known.first == id) {
            number = known.second;
        }
    }

    if (number == 0) {
        if (phase != TouchScroll::kDown) {
            return;
        }

        for (number = 1;; number++) {
            bool used = false;

            for (auto &known : m_Fingers) {
                used = used || known.second == number;
            }

            if (!used) {
                break;
            }
        }

        m_Fingers.push_back({ id, number });
    }

    /* The application gets every finger, and may keep it (its touchstart or touchmove prevented, touch-action) */
    bool kept = false;
    int pan   = 0;

    if (JSWindow *window = this->eventWindow()) {
        kept = window->finger(phase, number, x, y - NIDIUM_TITLEBAR_HEIGHT, &pan);
    }

    if (phase == TouchScroll::kUp || phase == TouchScroll::kCancel) {
        for (auto known = m_Fingers.begin(); known != m_Fingers.end(); ++known) {
            if (known->first == id) {
                m_Fingers.erase(known);
                break;
            }
        }
    }

    /*
        The first one is also the mouse, as the web makes one of a touch : it moves where the finger is,
        then presses (TouchScroll::passes() relies on this order, before the finger is told). Moves in
        whole points : a slow one adds up instead of being 0 each time. Taps in a row near each other
        are clicks in a row (a double tap is a dblclick).
    */
    const int wholeX = static_cast<int>(lroundf(x)), wholeY = static_cast<int>(lroundf(y));

    switch (phase) {
        case TouchScroll::kDown:
            if (!m_Primary.down && kept) {
                /* As the web does : a touchstart prevented makes no mouse */
                m_Primary.down = true;
                m_Primary.held = true;
                m_Primary.id   = id;
            } else if (!m_Primary.down) {
                uint64_t now = Core::Utils::GetTick();
                bool again   = now - m_Primary.pressedAt < 500 * 1000000ULL && abs(wholeX - m_Primary.pressedX) <= 20
                               && abs(wholeY - m_Primary.pressedY) <= 20;

                m_Primary.down      = true;
                m_Primary.held      = false;
                m_Primary.id        = id;
                m_Primary.x         = wholeX;
                m_Primary.y         = wholeY;
                m_Primary.clicks    = again ? m_Primary.clicks + 1 : 1;
                m_Primary.pressedAt = now;
                m_Primary.pressedX  = wholeX;
                m_Primary.pressedY  = wholeY;

                this->mouseMoved(wholeX, wholeY, 0, 0, true);
                this->mouseButton(wholeX, wholeY, true, 1, m_Primary.clicks, true);
            }
            break;
        case TouchScroll::kMotion:
            if (m_Primary.down && !m_Primary.held && m_Primary.id == id
                && (wholeX != m_Primary.x || wholeY != m_Primary.y)) {
                int dx = wholeX - m_Primary.x, dy = wholeY - m_Primary.y;

                m_Primary.x = wholeX;
                m_Primary.y = wholeY;
                this->mouseMoved(wholeX, wholeY, dx, dy, true);
            }
            break;
        case TouchScroll::kUp:
        case TouchScroll::kCancel:
            if (m_Primary.down && m_Primary.id == id) {
                m_Primary.down = false;

                if (m_Primary.held) {
                    break;
                }

                if (phase == TouchScroll::kCancel) {
                    this->mouseCancelled(wholeX, wholeY, true);
                } else {
                    this->mouseButton(wholeX, wholeY, false, 1, m_Primary.clicks, true);
                }
            }
            break;
    }

    /* What it does to what scrolls : nothing, when the application keeps it */
    m_TouchScroll.finger(static_cast<TouchScroll::Finger>(phase), id, x, y - NIDIUM_TITLEBAR_HEIGHT);

    if (kept || pan == 3) {
        /* (pan is "none" : it scrolls nothing, and is the mouse) */
        m_TouchScroll.hold(id);
    } else if (pan != 0) {
        m_TouchScroll.pan(id, pan == 1 ? TouchScroll::kPan_Horizontal : TouchScroll::kPan_Vertical);
    }
}

void UIInterface::fingerMomentum(double dx, double dy)
{
    m_TouchScroll.momentum(dx, dy);
}

void UIInterface::fingerMomentumEnded()
{
    m_TouchScroll.momentumEnded();
}

void UIInterface::mouseMoved(int x, int y, float xrel, float yrel, bool byFinger)
{
    if (!byFinger && (xrel != 0 || yrel != 0)) {
        this->pointedBy(false);
    }

    /* The ones made of a finger : not for the application while that finger scrolls */
    if (byFinger && !m_TouchScroll.passes(TouchScroll::kMove)) {
        return;
    }

    JSWindow *window = this->eventWindow();

    if (window) {
        window->mouseMove(x, y - NIDIUM_TITLEBAR_HEIGHT, static_cast<int>(xrel), static_cast<int>(yrel),
                          byFinger);
    }
}

void UIInterface::mouseButton(int x, int y, bool down, int button, int clicks, bool byFinger)
{
    /* The ones made of a finger : not for the application while that finger scrolls */
    if (byFinger && !m_TouchScroll.passes(down ? TouchScroll::kPress : TouchScroll::kRelease)) {
        return;
    }

    /* (a finger is followed out of the window by the system itself) */
    if (!byFinger) {
        this->captureMouse(down);
    }

    JSWindow *window = this->eventWindow();

    if (window) {
        window->mouseClick(x, y - NIDIUM_TITLEBAR_HEIGHT, down ? 1 : 0, button, clicks,
                           byFinger ? JSWindow::kMouse_Touch : 0);
    }
}

void UIInterface::mouseCancelled(int x, int y, bool byFinger)
{
    if (byFinger && !m_TouchScroll.passes(TouchScroll::kRelease)) {
        return;
    }

    if (!byFinger) {
        this->captureMouse(false);
    }

    JSWindow *window = this->eventWindow();

    if (window) {
        window->mouseClick(x, y - NIDIUM_TITLEBAR_HEIGHT, 0, 1, 1,
                           JSWindow::kMouse_Cancelled | (byFinger ? JSWindow::kMouse_Touch : 0));
    }
}

void UIInterface::keyEvent(int code, int location, int mods, bool repeat, bool up)
{
    /* Ctrl+R : the application is loaded again */
    if (code == 82 && (mods & InputEvent::kKeyModifier_Control) && !up) {
        if (!m_PendingRefresh) {
            m_PendingRefresh = true;

            this->hitRefresh();
        }

        return;
    }

    /* Ctrl+D (Cmd+D) or F12 : DevTools */
    if (((code == 68 && (mods & (InputEvent::kKeyModifier_Control | InputEvent::kKeyModifier_Meta)))
         || code == 123)
        && !up && !repeat) {

        if (this->isContextReady() && m_NidiumCtx->getNJS()) {
            static const char kOpenInspector[]
                = "try { require('RemoteDebug').openInspector(); } "
                  "catch (e) { console.error('[DevTools] ' + e); }";

            this->makeMainGLCurrent();
            m_NidiumCtx->getNJS()->LoadScriptContent(kOpenInspector, sizeof(kOpenInspector) - 1,
                                                     "nidium://shortcut/inspector");
        }

        return;
    }

    JSWindow *window = this->eventWindow();

    if (!window) {
        return;
    }

    window->onKeyUpDown(code, location, mods, repeat, up);

    // Legacy method
    window->keyupdown(code, mods, up ? 0 : 1, repeat, location);
}

void UIInterface::textInput(const char *text)
{
    JSWindow *window = this->eventWindow();

    if (window && text && strlen(text) > 0) {
        window->onKeyPress(text);
        window->textInput(text);
    }
}

void UIInterface::textSelect(int start, int end)
{
    if (JSWindow *window = this->eventWindow()) {
        window->textSelect(start, end);
    }
}

bool UIInterface::environmentEvent(const char *type, int a, int b, int c, int d)
{
    if (!strcmp(type, "colorscheme")) {
        this->setColorScheme(a != 0);
    } else if (!strcmp(type, "safearea")) {
        this->setSafeArea(static_cast<float>(a), static_cast<float>(b), static_cast<float>(c),
                          static_cast<float>(d));
    } else if (!strcmp(type, "keyboard")) {
        this->setKeyboardRect(static_cast<float>(a), static_cast<float>(b), static_cast<float>(c),
                              static_cast<float>(d), 0.25);
    } else if (!strcmp(type, "textselect")) {
        this->textSelect(a, b);
#ifdef NIDIUM_WINDOW_RENDERER
    } else if (!strcmp(type, "devicelost")) {
        return m_Renderer && m_Renderer->loseDevice();
#endif
    } else {
        return false;
    }

    return true;
}

void UIInterface::textEditing(const char *text, int start, int length)
{
    JSWindow *window = this->eventWindow();

    if (!window || !text) {
        return;
    }

    if (strlen(text) > 0) {
        window->onCompositionStart();
        window->onCompositionUpdate(text);
        window->onCompositionEnd();
    }

    /* The text being composed (a dead key, an input method), empty once it ends */
    window->textEdit(text, start, length);
}

/* The display link stopped (display asleep...) if it didn't tick for this long */
#define NIDIUM_DISPLAY_TICK_TIMEOUT_NS (100 * 1000000ULL)

void UIInterface::startDisplayPacing()
{
    if (m_DisplayPaced
        || !NL_loop_add_wakeup_callback(m_Gnet, UIInterface::DisplayWakeup,
                                         this)) {
        return;
    }

    m_DisplayPaced = true;

    /* The frames are started by the display : the swap doesn't wait for it */
    if (m_MainGLCtx) {
        this->makeMainGLCurrent();
        this->setGLSwapInterval(0);
    }
}

void UIInterface::stopDisplayPacing()
{
    if (!m_DisplayPaced) {
        return;
    }

    NL_loop_remove_wakeup_callback(m_Gnet, UIInterface::DisplayWakeup, this);

    m_DisplayPaced = false;

    if (m_MainGLCtx) {
        this->makeMainGLCurrent();
        this->setGLSwapInterval(NIDIUM_VSYNC);
    }
}

/* From the thread of the display link */
void UIInterface::displayTick(uint64_t time)
{
    m_DisplayTickTime.store(time);
    FrameTrace::Count(FrameTrace::DisplayTicks);
    FrameTrace::Line(time);

    /* Not handled yet (a long frame) : this refresh is skipped */
    if (!m_DisplayTickPending.exchange(true)) {
        NL_loop_wakeup(m_Gnet);
    }
}

void UIInterface::displayRefresh(uint64_t time)
{
    m_DisplayTickTime.store(time);
    m_LastDisplayTick = Core::Utils::GetTick();

    FrameTrace::Count(FrameTrace::DisplayTicks);
    FrameTrace::Line(time);

    this->tick(time);
}

/* The loop was woken up, maybe by something else */
void UIInterface::DisplayWakeup(nl_global *net, void *arg)
{
    UIInterface *uii = static_cast<UIInterface *>(arg);

    if (!uii->m_DisplayTickPending.exchange(false)) {
        return;
    }

    uii->m_LastDisplayTick = Core::Utils::GetTick();
    FrameTrace::Count(FrameTrace::Woken);

    uii->tick(uii->m_DisplayTickTime.load());
    uii->countIdleTick();
}

int UIInterface::IdleDelay()
{
    const uint64_t next = Graphics::Animation::NextFrame(Core::Utils::GetTick()) / 1000000;

    return static_cast<int>(std::clamp<uint64_t>(next, 1, kIdleDelay));
}

int UIInterface::HandleEvents(void *arg)
{
    UIInterface *uii = static_cast<UIInterface *>(arg);

    if (uii->m_InModalSizeMove.load(std::memory_order_relaxed)) {
        /* Modal Win32 size/move loop owns event pumping via onSizeMoveTick() */
        return 16;
    }

    if (uii->m_Suspended) {
        return 100;
    }

    if (uii->m_DisplayIdle) {
        /* Whatever needs a frame wakes the display : this is in case something didn't */
        uii->m_InEventsTimer = true;
        uii->tick(0);
        uii->m_InEventsTimer = false;

        return uii->m_DisplayIdle ? IdleDelay() : 1;
    }

    if (uii->m_DisplayPaced
        && Core::Utils::GetTick() - uii->m_LastDisplayTick
               < NIDIUM_DISPLAY_TICK_TIMEOUT_NS) {
        /* The display runs tick(), this only watches that it goes on */
        return 50;
    }

    FrameTrace::Count(FrameTrace::TimerTicks);
    /* The display doesn't tick : the lines of the trace are asked from here */
    FrameTrace::Line(Core::Utils::GetTick());
    uii->m_InEventsTimer = true;
    uii->tick(0);
    uii->countIdleTick();
    uii->m_InEventsTimer = false;

    return uii->m_DisplayIdle ? IdleDelay() : 8;
}

void UIInterface::startEventsTimer()
{
    /* From the timer itself, what it returns is when it runs next */
    if (m_InEventsTimer) {
        return;
    }

    if (m_EventsTimer) {
        NL_timer_clearbyid(m_Gnet, m_EventsTimer, 1);
    }

    m_EventsTimer = NL_timer_getid(NL_timer_create(m_Gnet, 1, UIInterface::HandleEvents, this));
}

void UIInterface::countIdleTick()
{
    if (m_DisplayIdle) {
        return;
    }

    bool pending = m_TickRanFrame || m_Held || !this->isContextReady() || m_TouchScroll.busy();

#ifdef NIDIUM_WINDOW_RENDERER
    pending = pending || (m_Renderer && m_Renderer->presentPending());
#endif

    /* NIDIUM_NO_REST=1 : the display always ticks, to compare with */
    static const bool never = getenv("NIDIUM_NO_REST") != nullptr;

    if (pending || never) {
        m_IdleTicks = 0;
    } else if (++m_IdleTicks >= kIdleTicks) {
        m_IdleTicks   = 0;
        m_DisplayIdle = this->restDisplay();
    }
}

void UIInterface::wakeDisplay()
{
    m_IdleTicks = 0;

    if (m_DisplayIdle) {
        m_DisplayIdle = false;
        this->startEventsTimer();
    }
}

int64_t UIInterface::loopTurn(int64_t next)
{
    next = NL_loop_step(m_Gnet, next);

    const uint64_t entries  = Binding::JSAutoEntry::Count();
    const uint64_t messages = Core::Messages::HandledCount();
    const bool ran          = entries != m_TurnEntries || messages != m_TurnMessages;

    m_TurnEntries  = entries;
    m_TurnMessages = messages;

    /* What ran may have changed what is displayed */
    if (m_DisplayIdle && (ran || (this->isContextReady() && m_NidiumCtx->frameRequested()))) {
        this->wakeDisplay();

        return 0;
    }

    return next;
}

void UIInterface::runTurns()
{
    int64_t next = 1000000;

    while (true) {
        while (m_Gnet->is_running && nl_running) {
            next = this->loopTurn(next);
        }

        /* What stops the loop can be refused */
        if (!m_Gnet->is_running || !m_Gnet->kill_handler || !m_Gnet->kill_handler(0, m_Gnet)) {
            break;
        }

        nl_running = 1;
    }
}

#ifdef NIDIUM_D3D12
void UIInterface::recoverDevice()
{
    if (!m_Renderer || !m_Renderer->isLost() || !this->isContextReady()) {
        return;
    }

    const uint64_t now = Core::Utils::GetTick(true);

    if (m_DeviceTries > 0 && now - m_DeviceTriedAt < 1000) {
        return;
    }

    if (m_DeviceTries > 0) {
        /* What has something of the one that was lost can be garbage */
        m_NidiumCtx->getNJS()->gc();
    }

    /* What draws with it before the window that shows it (ANGLE after what uses it), and none of it runs JS */
    Graphics::Canvas3DContext::DropDevice();
    Graphics::ShaderLayer::DropDevice();
    Graphics::ANGLEContext::DropDevice();
#ifdef NIDIUM_WEBGPU
    const bool dropped = Binding::JSWebGPU::DropDevice();
#else
    const bool dropped = true;
#endif
#ifdef NIDIUM_AUDIO_ENABLED
    AV::Video::DropDevice();
#endif

    m_NidiumCtx->loseGraphics();
    m_Renderer->dropDevice();
    Graphics::SkiaContext::DropGrContext();

    if (!dropped) {
        /* A thread still compiles with it : again at the next tick */
        return;
    }

    m_DeviceTries++;

    if (!Graphics::SkiaContext::RemakeGrContext(m_NidiumCtx)) {
        if (m_DeviceTries == 1) {
            ndm_log(NDM_LOG_ERROR, "UIInterface", "Nothing is drawn until the device can be made again");
        }

        m_DeviceTriedAt = Core::Utils::GetTick(true);
        return;
    }

    ndm_logf(NDM_LOG_INFO, "UIInterface", "The device was made again (%d ms)",
             static_cast<int>(Core::Utils::GetTick(true) - now));
    m_DeviceTries = 0;
    m_NidiumCtx->remakeGraphics();
    /* (the layers of the shaders make themselves again) */
    Graphics::ANGLEContext::DeviceRestored();
    Graphics::Canvas3DContext::DeviceRestored();
#ifdef NIDIUM_AUDIO_ENABLED
    AV::Video::DeviceRestored();
#endif
#ifdef NIDIUM_WEBGPU
    /* JS runs */
    Binding::JSWebGPU::DeviceRestored();
#endif
}
#endif

void UIInterface::tick(uint64_t frameTime)
{
    UIInterface *uii = this;

#ifdef NIDIUM_D3D12
    this->recoverDevice();
#endif

    /* The GPU is done with the frame before last (before reading the events : they are displayed sooner) */
    if (uii->isContextReady()) {
        uii->m_NidiumCtx->addGPUWait(uii->waitForGPU());
    }
    FrameTrace::Count(FrameTrace::Ticks);

    bool gotEvents = uii->pollEvents();

    if (!uii->m_UserResize.empty()) {
        std::vector<int> sizes;

        sizes.swap(uii->m_UserResize);

        for (size_t i = 0; i + 1 < sizes.size(); i += 2) {
            uii->applyUserResize(sizes[i], sizes[i + 1]);
        }

        gotEvents = true;
    }

    /* What a finger scrolled goes on once it left */
    uii->m_TouchScroll.tick();

    if (uii->m_DoRefresh) {
        uii->hitRefresh();
        uii->m_DoRefresh = false;
    }

    if (uii->m_DoRefresh) {
        uii->hitRefresh();
        uii->m_DoRefresh = false;
    }

    if (uii->isContextReady()) {
        uii->m_NidiumCtx->getNJS()->maybeGC();
        /* The surfaces of the canvases that were collected */
        uii->m_NidiumCtx->m_ContextCache.sweep(Core::Utils::GetTick(true));
#ifdef _WIN32
        Graphics::D3D11SweepFrames(Core::Utils::GetTick(true));
#endif
    }

    if (uii->m_CursorNeedsUpdate) {
        uii->setSystemCursor(uii->m_FingerPoints ? HIDDEN : uii->m_CurrentCursor);
        uii->m_CursorNeedsUpdate = false;
    }

    if (uii->getConsole()) {
        uii->getConsole()->flush();
    }

    if (uii->isContextReady()) {
        /* Input events are dispatched by the frame, the window can need to be drawn again */
        if (gotEvents) {
            uii->m_NidiumCtx->requestFrame();
        }

        /* Nothing changed : what is displayed is kept */
        if (!uii->m_NidiumCtx->needsFrame()) {
            uii->m_TickRanFrame = false;
            uii->presentPending();
            return;
        }

        uii->m_TickRanFrame = true;

        if (uii->m_DisplayIdle) {
            /* Something needed a frame that didn't wake the display */
            uii->wakeDisplay();
        }

        FrameTrace::Count(FrameTrace::Needed);
        uii->makeMainGLCurrent();
        uii->m_NidiumCtx->setFrameTime(frameTime);
        FrameTrace::Count(FrameTrace::Run);

        if (uii->m_StartupFrames < 3) {
            Core::Utils::StartupMark("frame starts");
        }

        /* This frame is the first one that shows the application */
        if (uii->m_Held
            && (uii->m_NidiumCtx->isApplicationReady()
                || Core::Utils::GetTick() - uii->m_HeldSince > 10000 * 1000000ULL)) {
            uii->m_Held = false;
        }

        if (!uii->m_NidiumCtx->frame(true)) {
            /* The window already shows this frame : nothing to present */
            if (uii->m_StartupFrames < 3) {
                Core::Utils::StartupMark("frame run, nothing to draw");
            }
            uii->presentPending();
            return;
        }

        FrameTrace::Count(FrameTrace::Drawn);

        if (uii->m_StartupFrames < 3) {
            Core::Utils::StartupMark("frame drawn");
        }

        /* The window comes with what the application draws first */
        if (uii->m_ShowPending && uii->m_ApplicationReady) {
            uii->showPendingWindow();
            Core::Utils::StartupMark("window shown");
        }
    }

#ifndef NIDIUM_WINDOW_RENDERER
    if (uii->getFBO() != 0 && uii->m_NidiumCtx) {
        glReadBuffer(GL_COLOR_ATTACHMENT0);

        glReadPixels(0, 0, uii->getWidth(), uii->getHeight(), GL_RGBA,
                     GL_UNSIGNED_BYTE, uii->getFrameBufferData());
        uint8_t *pdata = uii->getFrameBufferData();

        uii->m_NidiumCtx->rendered(pdata, uii->getWidth(), uii->getHeight());
    } else
#endif
    {
        uii->present();
    }

    if (uii->m_StartupFrames < 3 && uii->isContextReady()) {
        uii->m_StartupFrames++;
        Core::Utils::StartupMark("frame presented");
    }

    ttfps++;
}

bool UIInterface::isContextReady()
{
    /* Not while the window is to come (createWindow()) : nothing to draw in */
    return (this->m_NidiumCtx && m_NidiumCtx->peekUI() && m_NidiumCtx->hasGraphics());
}

void UIInterface::initControls()
{
}

void UIInterface::OnNMLLoaded(void *arg)
{
    UIInterface *UI = static_cast<UIInterface *>(arg);
    UI->onNMLLoaded();
}

void UIInterface::applicationFailed(const char *reason, bool told)
{
    if (!told) {
        std::string message = std::string("The application can't be run : ")
                              + (reason ? reason : "unknown error");

        SystemInterface::GetInstance()->alert(message.c_str(),
                                              SystemInterface::ALERT_CRITIC);
    }

    Core::Utils::Exit(1);
}

void UIInterface::onNMLLoaded()
{
    Core::Utils::StartupMark("NML parsed");

    if (!this->createWindow(this->m_Nml->getMetaWidth(),
                            this->m_Nml->getMetaHeight()
                                + NIDIUM_TITLEBAR_HEIGHT)) {
        this->applicationFailed("no window could be made");
        return;
    }

    /* The status bar of a phone (<statusbar>) : kept here, applied by the platform that has one */
    const Frontend::NML::StatusBar statusBar = this->m_Nml->getMetaStatusBar();

    if (statusBar != Frontend::NML::kStatusBar_Default) {
        SystemBars bars = m_SystemBars;

        bars.statusBarHidden = statusBar == Frontend::NML::kStatusBar_Hidden;
        bars.statusBarText   = statusBar == Frontend::NML::kStatusBar_Dark
                                   ? kStatusBarText_Dark
                                   : statusBar == Frontend::NML::kStatusBar_Light
                                         ? kStatusBarText_Light
                                         : kStatusBarText_Auto;
        this->setSystemBars(bars);
    }

    if (m_WindowPending) {
        /* onLateWindowCreated() does it */
        return;
    }

    this->setWindowTitle(this->m_Nml->getMetaTitle());
    this->setWindowResizable(this->m_Nml->getMetaResizable(), this->m_Nml->getMetaMinWidth(),
                             this->m_Nml->getMetaMinHeight());

    if (this->m_Nml->getMetaTitleBarHidden()) {
        this->setTitleBarHidden(this->m_Nml->getMetaButtonsX(), this->m_Nml->getMetaButtonsY());
    }
}

void UIInterface::present()
{
    if (m_Held) {
        return;
    }

#ifdef NIDIUM_WINDOW_RENDERER
    if (m_Renderer) {
        m_Renderer->present(Graphics::SkiaContext::GetGrContext());
    }
#else
    static const bool fence = getenv("NIDIUM_NO_FRAME_FENCE") == nullptr;

    this->makeMainGLCurrent();
    this->copyWindowImage();
    this->swapGLBuffers();

    /* Not before the window and its context exist (the GL functions aren't loaded) */
    if (fence && m_MainGLCtx && isContextReady()) {
        GLsync &slot = reinterpret_cast<GLsync &>(m_FrameFences[m_FrameFenceIdx]);
        if (slot) {
            /* A frame presented without a tick (refresh()) */
            glDeleteSync(slot);
        }
        slot = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
        glFlush();
        m_FrameFenceIdx = (m_FrameFenceIdx + 1) % 2;
    }
#endif
}

#ifndef NIDIUM_NO_OPENGL
void UIInterface::copyWindowImage()
{
    uint32_t fbo;
    int width, height;

    if (!m_NidiumCtx || !m_NidiumCtx->getWindowImage(&fbo, &width, &height)) {
        return;
    }

    /* Skia leaves its scissor, which a blit follows */
    glDisable(GL_SCISSOR_TEST);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, fbo);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
    glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GL_COLOR_BUFFER_BIT,
                      GL_NEAREST);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);

    /* Its framebuffer and its scissor aren't the ones Skia knows */
    Graphics::SkiaContext::GetGrContext()->resetContext();
}
#endif

double UIInterface::waitForGPU()
{
#ifdef NIDIUM_NO_OPENGL
    return 0;
#else
    GLsync &oldest = reinterpret_cast<GLsync &>(m_FrameFences[m_FrameFenceIdx]);

    if (!oldest) {
        return 0;
    }

    uint64_t start = Core::Utils::GetTick();
    /* 100 ms at most : a frame that never ends doesn't freeze the loop */
    glClientWaitSync(oldest, GL_SYNC_FLUSH_COMMANDS_BIT, 100000000);
    glDeleteSync(oldest);
    oldest = nullptr;

    return (Core::Utils::GetTick() - start) / 1000000.;
#endif
}

void UIInterface::presentPending()
{
#ifdef NIDIUM_WINDOW_RENDERER
    /* A frame that was drawn and that the window couldn't take then */
    if (m_Renderer && m_Renderer->presentPending()) {
        this->present();
    }
#endif
}


void UIInterface::setCursor(CURSOR_TYPE type)
{
    if (m_CurrentCursor != type) {
        m_CursorNeedsUpdate = true;
        m_CurrentCursor = type;
        ndm_logf(NDM_LOG_DEBUG, "UIInterface", "Set new cursor %d", type);
    }
}


void UIInterface::quit()
{
    this->stopApplication();
    this->shutdownWindowSystem();
    /* Ends the process */
    this->quitApplication();
}

void UIInterface::pumpModalLoop()
{
    if (m_Gnet) {
        nl_timers_process(m_Gnet);
        Core::Messages::DrainPending();
    }
}

void UIInterface::refresh()
{
#ifdef NIDIUM_WINDOW_RENDERER
    if (this->m_NidiumCtx) {
        this->m_NidiumCtx->forceDraw();
        this->m_NidiumCtx->frame();
    }

    this->present();
#else
    int oswap = this->getGLSwapInterval();

    this->setGLSwapInterval(0);

    if (this->m_NidiumCtx) {
        if (m_InModalSizeMove.load(std::memory_order_relaxed)) {
            this->pumpModalLoop();
        }
        this->makeMainGLCurrent();
        this->m_NidiumCtx->setFrameTime(Core::Utils::GetTick());
        this->m_NidiumCtx->forceDraw();
        this->m_NidiumCtx->frame(true);
        /* Drain any zero-delay resize timers / socket writes */
        if (m_InModalSizeMove.load(std::memory_order_relaxed)) {
            this->pumpModalLoop();
        }
        this->makeMainGLCurrent();
        this->copyWindowImage();
    }

    this->swapGLBuffers();

    this->setGLSwapInterval(oswap);
#endif
}

static void SignalHandler(int sig)
{
    UIInterface *interface = Nidium::Interface::__NidiumUI;

    interface->signalHandler(sig);
}

void UIInterface::setSignalHandler()
{
#ifdef SIGHUP
    signal(SIGHUP, SignalHandler);
#endif
}

void UIInterface::signalHandler(int sig)
{
    switch(sig) {
#ifdef SIGHUP
        case SIGHUP:
            this->m_DoRefresh = true;;
            break;
#endif
    }
}

void UIInterface::setSafeArea(float top, float right, float bottom, float left)
{
    const float area[4] = { top, right, bottom, left };

    if (memcmp(area, m_SafeArea, sizeof(area)) == 0) {
        return;
    }

    memcpy(m_SafeArea, area, sizeof(area));

    /* The application is told ("safeareachange") : a document computes the styles that use it again */
    if (JSWindow *window = this->eventWindow()) {
        window->safeAreaChanged(m_SafeArea);
    }

    if (m_NidiumCtx) {
        m_NidiumCtx->requestFrame();
    }
}

void UIInterface::setKeyboardRect(float x, float y, float width, float height, double duration)
{
    const float rect[4] = { x, y, width, height };

    if (memcmp(rect, m_KeyboardRect, sizeof(rect)) == 0) {
        return;
    }

    memcpy(m_KeyboardRect, rect, sizeof(rect));

    if (JSWindow *window = this->eventWindow()) {
        window->keyboardChanged(m_KeyboardRect, duration);
    }
}

void UIInterface::setOpenedURL(const char *url)
{
    m_OpenedURL = url ? url : "";

    JSWindow *window = m_OpenedURL.empty() ? nullptr : this->eventWindow();

    if (window) {
        window->urlOpened(m_OpenedURL.c_str());
    }
}

void UIInterface::setColorScheme(bool dark)
{
    if (dark == m_Dark) {
        return;
    }

    m_Dark = dark;

    /* The application is told ("colorschemechange") : a document asks its media queries again */
    if (JSWindow *window = this->eventWindow()) {
        window->colorSchemeChanged(dark);
    }

    if (m_NidiumCtx) {
        m_NidiumCtx->requestFrame();
    }
}

void UIInterface::setWindowSize(int w, int h)
{
    if (this->hasFixedSize()) {
        return;
    }

    this->m_Width  = w;
    this->m_Height = h;
}

void UIInterface::setTitleBarArea(int height,
                                  const std::vector<WindowRect> &exclude)
{
    m_TitleBarHeight  = height;
    m_TitleBarExclude = exclude;
}

bool UIInterface::inTitleBarDragArea(int x, int y) const
{
    if (y < 0 || y >= m_TitleBarHeight) {
        return false;
    }

    for (const WindowRect &rect : m_TitleBarExclude) {
        if (x >= rect.x && x < rect.x + rect.width && y >= rect.y
            && y < rect.y + rect.height) {
            return false;
        }
    }

    return true;
}

void UIInterface::setWindowAspectRatio(float ratio)
{
    m_AspectRatio = (ratio > 0.0f && std::isfinite(ratio)) ? ratio : 0.0f;
}

void UIInterface::liveResizeUpdate()
{
    FrameTrace::Count(FrameTrace::LiveUpdates);

    if (!m_NidiumCtx || !this->isContextReady()) {
        return;
    }

    if (!m_NidiumCtx->needsFrame()) {
        return;
    }

    FrameTrace::Count(FrameTrace::Needed);
    this->makeMainGLCurrent();
    /* Not known : the time it is */
    m_NidiumCtx->setFrameTime(0);
    FrameTrace::Count(FrameTrace::Run);

    if (m_NidiumCtx->frame(true)) {
        FrameTrace::Count(FrameTrace::Drawn);
        this->present();
    }
}

void UIInterface::windowResized(int w, int h)
{
    /*
        Nothing to do when the size was set by setWindowSize() or re-entering
    */
    static thread_local bool s_InResize = false;
    if (s_InResize || !m_NidiumCtx || !this->isContextReady()
        || (w == m_Width && h == m_Height) || w < 1 || h < 1) {
        return;
    }

    s_InResize = true;
    m_Width    = w;
    m_Height   = h;
    FrameTrace::Count(FrameTrace::Resizes);

    /* Resize the root canvas, fire JS resize events, compute the layout and draw live */
    m_NidiumCtx->sizeNeedUpdate();
    m_NidiumCtx->sizeChanged(w, h);
    s_InResize = false;
}

void UIInterface::setWindowFrame(int x, int y, int w, int h)
{
    this->setWindowSize(w, h);
    this->setWindowPosition(x, y);
}

void UIInterface::toggleOfflineBuffer(bool val)
{
#if !defined(NIDIUM_OPENGLES) && !defined(NIDIUM_WINDOW_RENDERER)
    if (val && !m_ReadPixelInBuffer) {
        this->initPBOs();
    } else if (!val && m_ReadPixelInBuffer) {

        glDeleteBuffers(NUM_PBOS, m_PBOs.pbo);
        free(m_FrameBuffer);
        m_FrameBuffer     = nullptr;
        m_FrameBufferSize = 0;
    }
    m_ReadPixelInBuffer = val;
#endif
}

void UIInterface::initPBOs()
{
    if (m_ReadPixelInBuffer) {
        return;
    }

#ifdef NIDIUM_WINDOW_RENDERER
    return;
#endif

    /* The size readScreenPixel() reads */
    float pixelRatio = SystemInterface::GetInstance()->backingStorePixelRatio();
    int width = m_Width * pixelRatio;
    int height = m_Height * pixelRatio;
    uint32_t screenPixelSize = static_cast<uint32_t>(width) * height * 4;

    glGenBuffers(NUM_PBOS, m_PBOs.pbo);
    for (int i = 0; i < NUM_PBOS; i++) {
        glBindBuffer(GL_PIXEL_PACK_BUFFER, m_PBOs.pbo[i]);
        glBufferData(GL_PIXEL_PACK_BUFFER, screenPixelSize, 0, GL_DYNAMIC_READ);
    }

    glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);

    m_PBOs.vram2sys = 0;
    m_PBOs.gpu2vram = NUM_PBOS - 1;

    m_FrameBuffer     = static_cast<uint8_t *>(malloc(screenPixelSize));
    m_FrameBufferSize = m_FrameBuffer ? screenPixelSize : 0;
}

uint8_t *UIInterface::readScreenPixel(int *readWidth, int *readHeight)
{
    /*
        The context of a WebGL canvas can be the current one (e.g. the GC
        just finalized it) : the screen is in the main one
    */
    this->makeMainGLCurrent();

    float pixelRatio = SystemInterface::GetInstance()->backingStorePixelRatio();
    int width = m_Width * pixelRatio;
    int height = m_Height * pixelRatio;

    if (readWidth) {
        *readWidth = width;
    }
    if (readHeight) {
        *readHeight = height;
    }

#ifdef NIDIUM_WINDOW_RENDERER
    /* The last image of the window is kept by the renderer */
    size_t size = static_cast<size_t>(width) * height * 4;

    if (size != m_FrameBufferSize) {
        free(m_FrameBuffer);
        m_FrameBuffer     = static_cast<uint8_t *>(calloc(1, size));
        m_FrameBufferSize = m_FrameBuffer ? size : 0;
    }

    if (!m_FrameBuffer || !m_Renderer
        || !m_Renderer->readPixels(Graphics::SkiaContext::GetGrContext(),
                                   m_FrameBuffer, width, height)) {
        ndm_log(NDM_LOG_ERROR, "UIInterface", "Failed to read the window");
        return NULL;
    }

    return m_FrameBuffer;
#else
    if (m_ReadPixelInBuffer && m_FrameBufferSize != static_cast<size_t>(width) * height * 4) {
        /* The buffers have the size the window had : it was resized since */
        this->toggleOfflineBuffer(false);
    }

    if (!m_ReadPixelInBuffer) {
        this->toggleOfflineBuffer(true);
    }

    if (!m_FrameBuffer) {
        return NULL;
    }

    /* The window is drawn in an image, which has what it shows (copyWindowImage()) */
    uint32_t imageFBO;
    int imageWidth, imageHeight;
    bool image = m_NidiumCtx && m_NidiumCtx->getWindowImage(&imageFBO, &imageWidth, &imageHeight);

    if (image) {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, imageFBO);
    }

    glReadBuffer(GL_COLOR_ATTACHMENT0);

    glBindBuffer(GL_PIXEL_PACK_BUFFER, m_PBOs.pbo[m_PBOs.gpu2vram]);

    glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, 0);

    if (image) {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
        /* Its framebuffer isn't the one Skia knows */
        Graphics::SkiaContext::GetGrContext()->resetContext();
    }

    glBindBuffer(GL_PIXEL_PACK_BUFFER, m_PBOs.pbo[m_PBOs.vram2sys]);
    uint8_t *ret = (uint8_t *)glMapBuffer(GL_PIXEL_PACK_BUFFER, GL_READ_ONLY);
    if (!ret) {
        uint32_t err = glGetError();
        ndm_logf(NDM_LOG_ERROR, "UIInterface", "Failed to map buffer: Error %d", err);
        return NULL;
    }

    /* Flip Y pixels (row by row) */
    for (uint32_t i = 0; i < height; i++) {
        memcpy(m_FrameBuffer + i * width * 4,
                &ret[(height - i - 1) * width * 4],
                width * 4);
    }

    glUnmapBuffer(GL_PIXEL_PACK_BUFFER);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);

    int temp = m_PBOs.pbo[0];
    for (int i = 1; i < NUM_PBOS; i++)
        m_PBOs.pbo[i - 1]    = m_PBOs.pbo[i];
    m_PBOs.pbo[NUM_PBOS - 1] = temp;

    return m_FrameBuffer;
#endif
}

int UIInterface::useOffScreenRendering(bool val)
{
#ifdef NIDIUM_WINDOW_RENDERER
    /* Nothing uses it */
    return 0;
#endif
    if (!val && m_IsOffscreen) {
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        m_IsOffscreen = false;
        m_FBO = 0;
        free(m_FrameBuffer);
        m_FrameBuffer = NULL;
        // TODO : delete fbo & renderbuffer
        return 0;
    }

    if (val && !m_IsOffscreen) {
        GLuint fbo, render_buf;
        glGenFramebuffers(1, &fbo);
        glGenRenderbuffers(1, &render_buf);

        glBindRenderbuffer(GL_RENDERBUFFER, render_buf);
        glRenderbufferStorage(GL_RENDERBUFFER, GL_RGBA4, m_Width, m_Height);

        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, fbo);
        glFramebufferRenderbuffer(GL_DRAW_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                                  GL_RENDERBUFFER, render_buf);

        m_FBO = fbo;

        m_FrameBuffer = (uint8_t *)malloc(m_Width * m_Height * 4);

        this->hideWindow();

        return fbo;
    }

    return 0;
}

void UIInterface::refreshApplication(bool clearConsole)
{

    if (clearConsole) {
        UIConsole *console = this->getConsole();
        if (console && !console->hidden()) {
            console->clear();
        }
    }

    /* Trigger GC before refreshing */
    if (m_NidiumCtx && m_NidiumCtx->getNJS()) {
        m_NidiumCtx->getNJS()->gc();
    }

    this->restartApplication();
}

bool UIInterface::runApplication(const char *path)
{
    if (path != this->m_FilePath) {
        if (this->m_FilePath) {
            free(this->m_FilePath);
        }
        this->m_FilePath = strdup(path);
    }
    if (path == NULL || strlen(path) < 5) {
        return false;
    }
    //    FILE *main = fopen("index.nml", "r");
    //    const char *ext = &path[strlen(path)-4];

    m_ApplicationReady = false;
    m_NidiumCtx = new Context(this->m_Gnet);
    Core::Utils::StartupMark("JS engine and context");
    m_Nml = new NML(this->m_Gnet);
    m_Nml->setNJS(m_NidiumCtx->getNJS());

    m_Nml->loadFile(path, UIInterface::OnNMLLoaded, this);

    /* The current directory is now the one of the application : a relative path wouldn't find it again */
    if (m_Nml && !m_Nml->getPath().empty()) {
        std::string full = m_Nml->getPath();

        free(m_FilePath);
        m_FilePath = strdup(full.c_str());
    }

    return true;
}

void UIInterface::stopApplication()
{
    if (this->m_Nml) {
        delete this->m_Nml;
        this->m_Nml = NULL;
    }
    if (this->m_NidiumCtx) {
        delete this->m_NidiumCtx;
        this->m_NidiumCtx = NULL;
    }

    m_PendingRefresh = false;
    this->setWindowAspectRatio(0.0f);

#ifdef NIDIUM_WINDOW_RENDERER
    if (m_Renderer) {
        SkiaGPU *gr = Graphics::SkiaContext::GetGrContext();
        /* The surfaces of the application that ended are gone : a new one */
        sk_sp<SkSurface> surface = m_Renderer->nextSurface(gr);

        if (surface) {
            surface->getCanvas()->clear(0xffffffff);
            m_Renderer->present(gr);
        }
    }
#else
    glClearColor(1, 1, 1, 1);
    glClear(GL_COLOR_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);
    /* Also clear the front buffer */
    this->swapGLBuffers();
    glClear(GL_COLOR_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);
#endif
}

void UIInterface::restartApplication(const char *path)
{
    this->stopApplication();
    this->runApplication(path == NULL ? this->m_FilePath : path);
}

void UIInterface::replaceApplication(const char *path)
{
    const std::string from = m_FilePath ? m_FilePath : "";

    /*
        Relative to the application that asks, which goes with its directory : once it's stopped a
        relative path would be one of the directory the process was started in. Anywhere on the disk :
        another application isn't a file this one reads.
    */
    Core::Path full(path, true);

    this->restartApplication(full.path() ? full.path() : path);

    /* The same one is only loaded again (the dev mode) */
    if (!from.empty() && m_FilePath && from != m_FilePath) {
        m_PreviousApplications.push_back(from);
    }
}

bool UIInterface::backToApplication()
{
    if (m_PreviousApplications.empty()) {
        return false;
    }

    const std::string path = m_PreviousApplications.back();

    m_PreviousApplications.pop_back();

    /* It isn't in the directory of the application that goes, which is all that one can name */
    this->stopApplication();
    this->runApplication(path.c_str());

    return true;
}

void UIInterface::showPendingWindow()
{
    if (!m_ShowPending) {
        return;
    }

    m_ShowPending = false;

    /* Not if the application hid its window meanwhile (hideWindow()) */
    if (!m_Hidden) {
        this->revealWindow();
    }
}

void UIInterface::hideWindow()
{
    if (!m_Hidden) {
        m_Hidden = true;

        NL_timer_setlowresolution(this->m_Gnet, 1);
    }
}

void UIInterface::showWindow()
{
    if (m_Hidden) {
        m_Hidden = false;

        NL_timer_setlowresolution(this->m_Gnet, 0);
    }
}

void UIInterface::pointedBy(bool finger)
{
    uint64_t now = Core::Utils::GetTick();

    if (finger) {
        m_FingerAt = now;
    } else if (m_FingerPoints && now - m_FingerAt < 1000 * 1000000ULL) {
        /*
            Where a finger is, the system may move its pointer : what it
            says of the mouse around a touch isn't a hand on the mouse
        */
        return;
    }

    if (m_FingerPoints != finger) {
        m_FingerPoints      = finger;
        m_CursorNeedsUpdate = true;
    }
}

// }}}

// {{{ SystemMenu
void SystemMenu::addItem(SystemMenuItem *item)
{
    item->m_Next = m_Items;
    m_Items      = item;
}

void SystemMenu::deleteItems()
{
    SystemMenuItem *tmp = NULL, *cur = m_Items;
    while (cur != NULL) {
        tmp = cur->m_Next;
        delete cur;
        cur = tmp;
    }

    m_Items = NULL;
}

void SystemMenu::setIcon(std::vector<uint8_t> data, size_t width, size_t height)
{
    m_Icon.data   = std::move(data);
    m_Icon.width  = width;
    m_Icon.height = height;
}

SystemMenu::SystemMenu(UIInterface *ui) : m_UI(ui)
{
    m_Items = NULL;
}

SystemMenu::~SystemMenu()
{
    this->deleteItems();
}
// }}}

} // namespace Interface
} // namespace Nidium
