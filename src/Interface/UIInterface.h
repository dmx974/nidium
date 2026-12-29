/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_uiinterface_h__
#define interface_uiinterface_h__

#include <atomic>
#include <memory>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#include <string>
#include <utility>
#include <vector>

#include "Interface/TouchScroll.h"

#define NIDIUM_WINDOWPOS_UNDEFINED_MASK 0xFFFFFFF0
#define NIDIUM_WINDOWPOS_CENTER_MASK 0xFFFFFFF1

typedef struct _nl_global nl_global;

namespace Nidium {
namespace Frontend {
class Context;
class NML;
}
namespace Binding{
class JSWindow;
}
namespace Graphics {
class WindowRenderer;
class Paragraph;
}

namespace Interface {

class UIInterface;

/* What is typed in a field (startTextInput()) : what a keyboard on the screen is made for */
struct TextInputOptions
{
    /* "text", "email", "url", "tel", "number", "decimal", "search", "password" */
    std::string type = "text";
    /* What the return key says : "enter", "done", "go", "next", "previous", "search", "send" */
    std::string enterKey = "enter";
    /* "none", "sentences", "words", "characters" */
    std::string autocapitalize = "sentences";
    bool autocorrect           = true;
    /* Return makes a new line */
    bool multiline = false;
};

/*
    An OpenGL context of the platform (the SDL_GLContext of SDL), which only
    the platform knows : the others keep it and give it back
*/
typedef struct NativeGLContextState *NativeGLContext;

// {{{ SystemMenuItem
class SystemMenuItem
{
public:
    SystemMenuItem(char *title = NULL, char *id = NULL)
        : m_Next(NULL), m_Id(NULL), m_Title(NULL), m_Enabled(false)
    {
        this->id(id);
        this->title(title);
    }

    ~SystemMenuItem()
    {
        free(m_Title);
        free(m_Id);
    };

    bool enabled(bool val)
    {
        m_Enabled = val;

        return m_Enabled;
    }

    bool enabled() const
    {
        return m_Enabled;
    }

    const char *id() const
    {
        return static_cast<const char *>(m_Id);
    }

    void id(const char *id)
    {
        if (m_Id) {
            free(m_Id);
        }
        m_Id = id ? strdup(id) : NULL;
    }

    const char *title() const
    {
        return m_Title;
    }

    void title(const char *title)
    {
        if (m_Title) {
            free(m_Title);
        }
        m_Title = title ? strdup(title) : NULL;
    }

    SystemMenuItem *m_Next;

private:
    char *m_Id;
    char *m_Title;
    bool m_Enabled;
};
// }}}

// {{{ SystemMenu
class SystemMenu
{
public:
    SystemMenu(UIInterface *ui);
    ~SystemMenu();

    void enable(bool val);
    /* |data| : RGBA pixels, not premultiplied */
    void setIcon(std::vector<uint8_t> data, size_t width, size_t height);
    void addItem(SystemMenuItem *item);
    void deleteItems();
    const uint8_t *getIcon(size_t *len, size_t *width, size_t *height) const
    {
        *len    = m_Icon.data.size();
        *width  = m_Icon.width;
        *height = m_Icon.height;
        return m_Icon.data.data();
    }

    SystemMenuItem *items() const
    {
        return m_Items;
    }

private:
    struct
    {
        std::vector<uint8_t> data;
        size_t width = 0, height = 0;
    } m_Icon;

    SystemMenuItem *m_Items;
    UIInterface *m_UI;
};
// }}}

// {{{ UIInterface
/*
    The window of an application, its graphics contexts and its events, for
    the rest of nidium. Nothing here knows who makes them : a platform derives
    from it (Interface/sdl where SDL does, which Windows, macOS and Linux
    build on), and turns the events of its system into the calls below
    (windowFocused(), mouseMoved(), finger(), keyEvent(), textInput()...).
*/
class UIInterface
{
public:
    friend class SystemMenu;

    /*
        The modifier keys held now (InputEvent::kKeyModifier_*), given to the
        mouse events as shiftKey, ctrlKey, altKey and metaKey
    */
    static int GetKeyModifiers();
    /* The ones the system says are held, for GetKeyModifiers() */
    virtual int keyModifiers() const
    {
        return 0;
    }

    /*
        The modifier keys held by simulated input (window.simulateKey()). While
        the application is driven by simulated input (a simulated event less
        than 1 s ago, or a simulated modifier held), GetKeyModifiers() gives
        them instead of the ones of the real keyboard.
    */
    static void SetSimulatedModifiers(int mod);
    static int GetSimulatedModifiers();
    /* A simulated event (mouse, key or text) was given now */
    static void SimulatedInput();
    /*
        The mouse (its wheel included) and the keyboard of the system are
        ignored while simulated input drives the application : until 1 s
        after the last simulated event. A cursor passing over a window behind
        the others still gets it the wheel (Windows), a key typed in it, ...
    */
    static bool RealInputIgnored();

    /*
        For the tests : an event given to the platform as if it came from
        the system ("move" x y, "wheel" x y dx dy, "keydown"/"keyup" with the
        keycode of SDL in |a|, "text"). False for an unknown type, and where
        the platform has no such events.
    */
    virtual bool systemEvent(const char *type, int a, int b, int c, int d, const char *text)
    {
        return false;
    }

    /*
        What a platform turns the events of its system into. Positions are in
        points, from the top left corner of the window.
    */
    void windowFocused(bool focused);
    /* No mouse event comes anymore (the mouse left the window) */
    void windowMouseLeft();
    /* What the window shows may be lost : it's drawn again whatever changed */
    void windowExposed();
    /* The user closes the window : the application can refuse */
    void windowCloseRequested();
    /*
        A finger on a touch screen (|phase| : a TouchScroll::Finger, |id| what the system calls it),
        which is all a platform gives of it : the application gets each finger (the "finger" event of
        the window, which the DOM makes its pointer and touch events of), the first one is also its
        mouse (mouseMoved(), mouseButton() with |byFinger|), and TouchScroll scrolls with it. A
        platform makes no mouse of a finger itself.
    */
    void finger(int phase, uint64_t id, float x, float y);
    /*
        Where the system scrolls by itself once a finger left (TouchScroll::setSystemMomentum()) :
        how much it moved, in points, and when it stopped
    */
    void fingerMomentum(double dx, double dy);
    void fingerMomentumEnded();
    /* The finger that comes next came down on what the system still moved (TouchScroll::caught()) */
    void fingerCaught()
    {
        m_TouchScroll.caught();
    }
    /* What scrolls doesn't anymore (its end, a finger came down) : the system stops its momentum */
    virtual void stopSystemMomentum()
    {
    }
    /* Something may need a frame : the display ticks again (m_DisplayIdle) */
    virtual void wakeDisplay();
    /* |byFinger| : the mouse finger() makes of the first finger */
    void mouseMoved(int x, int y, float xrel, float yrel, bool byFinger = false);
    void mouseButton(int x, int y, bool down, int button, int clicks, bool byFinger = false);
    /*
        The button that is down is let go without being released by the user : the system took
        the finger that made it (a gesture of its own, a call). Nothing is clicked.
    */
    void mouseCancelled(int x, int y, bool byFinger);
    /*
        |code| and |location| are the keyCode and the location of the DOM,
        |mods| the modifiers held (InputEvent::kKeyModifier_*), the key itself
        included
    */
    void keyEvent(int code, int location, int mods, bool repeat, bool up);
    void textInput(const char *text);
    /* The text being composed (a dead key, an input method), empty once it ends */
    void textEditing(const char *text, int start, int length);
    /*
        The system selected in the field that has the focus, from |start| to |end| (UTF-16 offsets
        of its text) : a correction, the caret moved on the keyboard of the screen
    */
    void textSelect(int start, int end);
    /*
        For the tests : what a platform tells of where the application is shown, as if the system
        said it ("colorscheme" dark, "safearea" top right bottom left, "keyboard" x y width height,
        "textselect" start end). False for anything else.
    */
    bool environmentEvent(const char *type, int a, int b, int c, int d);

    enum CURSOR_TYPE
    {
        ARROW,
        BEAM,
        CROSS,
        CLOSEDHAND,
        OPENHAND,
        POINTING,
        RESIZELEFT,
        RESIZERIGHT,
        RESIZELEFTRIGHT,
        RESIZEUP,
        RESIZEDOWN,
        RESIZEUPDOWN,
        HIDDEN
    } m_CurrentCursor;

    enum OPENFILE_FLAGS
    {
        kOpenFile_CanChooseDir          = 1 << 0,
        kOpenFile_CanChooseFile         = 1 << 1,
        kOpenFile_AlloMultipleSelection = 1 << 2
    };

    inline Frontend::Context *getNidiumContext() const
    {
        return m_NidiumCtx;
    }


    virtual ~UIInterface(){};

    /*
        Start the window main loop
        This call must be the last one upon initialization
        (it blocks by running the event loop)
    */
    virtual void runLoop() = 0;


    /*
        Create the initial window : now, or once the framework is loaded
        (createsWindowLate(), ensureWindow()). The platform makes it in
        createWindowNow(), and ::onWindowCreated() is then called on the
        subclass.
    */
    virtual bool createWindow(int width, int height);

    /*
        Set the system window title
    */
    virtual void setWindowTitle(const char *title)
    {
    }

    /*
        Get the system window title
    */
    virtual const char *getWindowTitle() const
    {
        return "";
    }

    /*
        Shutdown the application
    */
    virtual void quitApplication() = 0;

    /*
        Run the NML at the specified path
    */
    virtual bool runApplication(const char *path);
    /*
        The application can't be run (its NML is missing, can't be read or isn't valid, there is no
        window) : |reason| says why, and |told| that an alert already said what is wrong (the error
        of a parser). Here an alert says it, unless one did, and the process ends ; a platform where
        a process that ends looks like a crash (a phone) shows it instead and goes on.
    */
    virtual void applicationFailed(const char *reason, bool told = false);

    /*
        Stop the current running nml application
    */
    virtual void stopApplication();

    /*
        Start a new application
    */
    virtual void restartApplication(const char *path = NULL);

    /*
        document.run() : another application in the place of this one, which is remembered.
        backToApplication() runs the one that ran this one (false : there is none), whose files stay
        out of the reach of the one it ran.
    */
    void replaceApplication(const char *path);
    bool backToApplication();
    bool hasPreviousApplication() const { return !m_PreviousApplications.empty(); }

    // The UI survives document.run() even though its JS global is replaced.
    int inspectorPort = 0;
    virtual int waitingInspector() const { return 0; }
    virtual void offerInspector(int port) {}
    virtual void bindInspector(int port) {}
    virtual bool focusInspector(int port) const { return false; }

    /*
        Refresh the current application
        Internally calls restartApplication with the current NML Path
    */
    virtual void refreshApplication(bool clearConsole = false);

    /*
        Schedule a cursor change
    */
    virtual void setCursor(CURSOR_TYPE);

    virtual void hideCursor(bool state)
    {
    }

    /*
        What points is a finger on a touch screen, or a mouse : a finger has
        no cursor, and the one of the mouse is back when the mouse moves
    */
    void pointedBy(bool finger);

    /*
        Change the window width and height. Here : the size nidium has for
        it, which the platform then gives its window.
    */
    virtual void setWindowSize(int w, int h);

    /*
        Change the window position and size
    */
    virtual void setWindowFrame(int x, int y, int w, int h);

    /*
        A window without title bar : what is drawn fills it, the buttons of the system stay
        (at |buttonsX|, |buttonsY| from its top left corner, -1 : where the system puts them).
        Only where the system has such windows (macOS).
    */
    virtual void setTitleBarHidden(int buttonsX, int buttonsY){};

    /*
        The window alone on its display, without its title bar nor what the desktop has around
        it; or back to what it was. The system tells its new size as it does for any resize.
    */
    virtual void setWindowFullscreen(bool on)
    {
    }
    virtual bool isWindowFullscreen() const
    {
        return false;
    }

    /*
        Let the user resize the window, down to a size (0: the default one)
    */
    virtual void setWindowResizable(bool resizable, int minWidth = 0, int minHeight = 0)
    {
    }

    std::vector<int> m_UserResize;

    /*
        The window has been resized by the user
    */
    void windowResized(int w, int h);

    /*
        A title bar drawn by the application (<titlebar>custom</titlebar>).
        The window keeps its frame and the behaviors of the system (shadow,
        snap, double click, menu) : setTitleBarArea() gives the part of the
        window that drags it, in pixels of the window, without the rectangles
        of |exclude| (the buttons of the application).
    */
    struct WindowRect
    {
        int x, y, width, height;
    };
    virtual void setCustomTitleBar(bool custom)
    {
    }
    bool hasCustomTitleBar() const
    {
        return m_CustomTitleBar;
    }
    /* Also what the application asked for while its window is to come (createWindow()) */
    bool wantsCustomTitleBar() const
    {
        return m_CustomTitleBar || m_CustomTitleBarPending;
    }
    void setTitleBarArea(int height, const std::vector<WindowRect> &exclude);
    bool inTitleBarDragArea(int x, int y) const;

    /*
        What the transparent pixels of the window show (<backdrop>, also
        window.backdrop) : "acrylic", "mica" or "blur" (the blurred desktop),
        "transparent" (the desktop) or "none". False if the system can't.
    */
    virtual bool setWindowBackdrop(const char *backdrop)
    {
        return false;
    }
    const char *getWindowBackdrop() const
    {
        return m_Backdrop.c_str();
    }

    /* Rounded corners of the window (<radius>, window.cornerRadius) */
    virtual void setWindowCornerRadius(int radius)
    {
        m_CornerRadius = radius;
    }
    int getWindowCornerRadius() const
    {
        return m_CornerRadius;
    }
    /* True when the platform needs Skia to antialias-clip the root surface to cornerRadius */
    virtual bool needsSoftRoundedClip() const
    {
        return false;
    }
    /* Locked content aspect ratio (width / contentHeight, <= 0 = unlocked). Here : the ratio is kept */
    virtual void setWindowAspectRatio(float ratio);
    float getWindowAspectRatio() const
    {
        return m_AspectRatio;
    }
    bool isWindowTransparent() const
    {
        return m_Transparent;
    }

    /*
        The loop is held (a debugger paused in JS) : tells the system the
        application is alive, without handling any event (Windows marks a
        window that hasn't looked at its messages for 5 s as not responding)
    */
    virtual void keepResponsive(){};

    virtual void minimizeWindow()
    {
    }
    virtual void maximizeWindow()
    {
    }
    virtual void restoreWindow()
    {
    }
    virtual bool isWindowMaximized() const
    {
        return false;
    }

    /*
        While the user drags an edge of the window the system keeps the loop : nothing calls
        tick(). SDL says 60 times a second that the window can be drawn (an "exposed" event
        that its watchers get) : a frame runs then if one is needed, so what moves goes on
        moving, whether the size changes or not.
    */
    void liveResizeUpdate();

    /*
        For tests : the window takes these sizes (a width, a height, a width...) one after the
        other as it does when the user drags its edge, at the next tick. The system then
        tells the size at each step, a frame is drawn from there (windowResized()), and
        nothing else runs between two steps : the loop waits until the mouse is released.
    */
    void resizeByUser(std::vector<int> sizes)
    {
        m_UserResize = std::move(sizes);
    }

    virtual void
    setTitleBarRGBAColor(uint8_t r, uint8_t g, uint8_t b, uint8_t a){};
    virtual void setWindowControlsOffset(double x, double y){};
    virtual void setClipboardText(const char *text)
    {
    }
    /* Where text is typed in the window : the windows of the input methods open next to it */
    virtual void setTextInputArea(int x, int y, int width, int height)
    {
    }
    /*
        A field that text is typed in has the focus, or doesn't anymore : where the keyboard is on
        the screen (a touch screen) it's shown, or hidden. Where there's a keyboard, text is typed
        whether a field has the focus or not.
    */
    virtual void startTextInput(const TextInputOptions &options)
    {
    }
    virtual void stopTextInput()
    {
    }
    /*
        The field that has the focus : its text (UTF-8) and its selection (UTF-16 offsets). Where
        the system edits a copy of it (iOS), the copy is this again.
    */
    virtual void setTextInputState(const char *text, int start, int end)
    {
    }
    /*
        Where the text of that field is drawn : |paragraph| (its offsets are the ones of the text)
        at |x|, |y| in the canvas whose identifier is |canvas|, which is the field (0 : not known).
        Where the system shows the selection itself, with its handles, its magnifier and its menu
        (iOS), it asks the paragraph where the text is. True when the system draws the caret and
        the selection : the field doesn't. |caretColor| is the one of its caret (caret-color,
        0xRRGGBBAA), -1 for the one of the system.
    */
    virtual bool setTextInputLayout(uint64_t canvas,
                                    std::shared_ptr<Graphics::Paragraph> paragraph,
                                    float x,
                                    float y,
                                    int64_t caretColor = -1)
    {
        return false;
    }
    /* The text of the clipboard, to free(), or null */
    virtual char *getClipboardText()
    {
        return nullptr;
    }
    virtual void
    openFileDialog(const char *files[],
                   void (*cb)(void *nof, const char *lst[], uint32_t len),
                   void *arg,
                   int flags = 0)
        = 0;

    virtual void getScreenSize(int *width, int *height)
    {
        if (width) *width = 0;
        if (height) *height = 0;
    }
    /* |x|, |y| : a position, NIDIUM_WINDOWPOS_UNDEFINED_MASK or NIDIUM_WINDOWPOS_CENTER_MASK */
    virtual void setWindowPosition(int x, int y)
    {
    }
    virtual void getWindowPosition(int *x, int *y)
    {
        if (x) *x = 0;
        if (y) *y = 0;
    }
    virtual void centerWindow()
    {
    }

    virtual void refresh();

    virtual void setSignalHandler();
    virtual void signalHandler(int sign);

    void setArguments(int argc, char **argv)
    {
        m_Argc = argc;
        m_Argv = argv;
    }

    int getWidth() const
    {
        return this->m_Width;
    }

    int getHeight() const
    {
        return this->m_Height;
    }

    /* Without window system the window is the display, whatever size is asked */
    virtual bool hasFixedSize() const
    {
        return false;
    }

    /*
        What the system covers at the edges of the window (the status bar, the camera, the bar to
        go home...), in points : top, right, bottom, left. What env(safe-area-inset-*) and
        window.safeAreaInsets give. Set by the platform that has such things (iOS), 0 elsewhere.
    */
    void setSafeArea(float top, float right, float bottom, float left);
    const float *getSafeArea() const
    {
        return m_SafeArea;
    }

    /*
        The system gave the application a link to open (nidium://..., the camera of a phone over a
        QR code) : kept until the application takes it, which can be started by it or replaced
        since (window.openedURL, "openurl")
    */
    void setOpenedURL(const char *url);
    void clearOpenedURL()
    {
        m_OpenedURL.clear();
    }
    const std::string &getOpenedURL() const
    {
        return m_OpenedURL;
    }

    /*
        Whether the system is dark (its appearance : prefers-color-scheme, window.colorScheme). Set
        by the platform when it knows, and each time it changes.
    */
    void setColorScheme(bool dark);
    bool isDark() const
    {
        return m_Dark;
    }

    /*
        What the window does while the keyboard of the screen comes or goes
        (window.keyboardResize) : its height follows the keyboard at each frame, or changes once,
        when it starts to move, or doesn't change (the keyboard is over the application, which
        knows where : keyboardRect). For the platform that has such a keyboard.
    */
    enum KeyboardResize
    {
        kKeyboardResize_Animated,
        kKeyboardResize_Once,
        kKeyboardResize_None
    };
    void setKeyboardResize(KeyboardResize mode)
    {
        m_KeyboardResize = mode;
    }
    KeyboardResize getKeyboardResize() const
    {
        return m_KeyboardResize;
    }

    /*
        Where the keyboard of the screen goes, in the points of the window : x, y, width, height,
        all 0 when it isn't there, and how long it takes to get there, in seconds. Told by the
        platform when the keyboard starts to move ; the application is told ("keyboardchange").
    */
    void setKeyboardRect(float x, float y, float width, float height, double duration);
    const float *getKeyboardRect() const
    {
        return m_KeyboardRect;
    }

    /*
        The bars of the system over the window, on a phone (window.statusBarText...) : the color of
        the text of the status bar (dark for a light application, light for a dark one, or the one
        of the appearance of the system), whether it's hidden, whether the indicator of home hides
        itself, and whether a swipe from an edge goes to the application before the system (a game).
        The platform that has them overrides setSystemBars() to apply them ; nothing elsewhere,
        where they are only kept.
    */
    enum StatusBarText
    {
        kStatusBarText_Auto,
        kStatusBarText_Dark,
        kStatusBarText_Light
    };
    struct SystemBars
    {
        StatusBarText statusBarText = kStatusBarText_Auto;
        bool statusBarHidden        = false;
        bool homeIndicatorHidden    = false;
        bool edgeGesturesDeferred   = false;
    };
    virtual void setSystemBars(const SystemBars &bars)
    {
        m_SystemBars = bars;
    }
    const SystemBars &getSystemBars() const
    {
        return m_SystemBars;
    }

    /*
        Haptic feedback (window.haptic()) : what the system has, an impact (with its intensity, 0
        to 1), a notification or a selection that changes ; or a pattern of taps (duration 0) and
        continuous buzzes, each with its time, duration (seconds), intensity and sharpness (0 to
        1). False where there is none (a desktop, a phone without the engine of haptics).
    */
    enum Haptic
    {
        kHaptic_Light,
        kHaptic_Medium,
        kHaptic_Heavy,
        kHaptic_Soft,
        kHaptic_Rigid,
        kHaptic_Success,
        kHaptic_Warning,
        kHaptic_Error,
        kHaptic_Selection
    };
    struct HapticEvent
    {
        double time     = 0;
        double duration = 0;
        float intensity = 1;
        float sharpness = 0.5;
    };
    virtual bool haptic(Haptic kind, float intensity)
    {
        return false;
    }
    virtual bool hapticPattern(const std::vector<HapticEvent> &events)
    {
        return false;
    }

    virtual void hideWindow();
    virtual void showWindow();

    /*
        The application is loaded and its layout is made (NML) : what the
        next frame draws is what it shows first
    */
    void applicationReady()
    {
        m_ApplicationReady = true;
    }
    /* Shows a window that waits for what the application draws first (showsWindowWhenDrawn()) */
    void showPendingWindow();
    /*
        Creates the window that createWindow() left for later
        (createsWindowLate()), with its graphics context and what the NML
        asks for it. Frontend::Context::getUI() calls it : whatever needs
        the window gets it.
    */
    void ensureWindow();

    /*
        The OpenGL contexts, which the platform makes : the one of the window
        (the "main" one) and the ones that share its objects. Nothing of it
        where the window isn't drawn with OpenGL (NIDIUM_WINDOW_RENDERER).
    */
    virtual bool makeMainGLCurrent()
    {
        return false;
    }
    virtual bool makeGLCurrent(NativeGLContext ctx)
    {
        return false;
    }
    virtual NativeGLContext getCurrentGLContext()
    {
        return nullptr;
    }
    /* The function of OpenGL of this name, for the context that is current */
    virtual void *getGLProcAddress(const char *name)
    {
        return nullptr;
    }
    /* Shows what was drawn in the framebuffer of the window */
    virtual void swapGLBuffers()
    {
    }
    /* 0 : a swap doesn't wait for the display */
    virtual void setGLSwapInterval(int interval)
    {
    }
    virtual int getGLSwapInterval()
    {
        return 0;
    }
    virtual int useOffScreenRendering(bool val);
    virtual void toggleOfflineBuffer(bool val);
    virtual void enableSysTray(){};
    virtual void disableSysTray(){};

    /* See UIInterface.cpp: |state| is an InputEvent::ScrollState, |flags| InputEvent::ScrollFlags */
    /* |wheel| : false when it isn't a wheel for the application (its "wheel" event), only what scrolls */
    void scrollWheel(int x, int y, double dx, double dy, int state, int flags, bool wheel = true);

    virtual void quit();

    /*
        The window as it's shown, in RGBA : |width| and |height| are told what was read (the
        pixels of the window, which is what the buffer has room for : who copies it asks)
    */
    uint8_t *readScreenPixel(int *readWidth = nullptr, int *readHeight = nullptr);

    void initPBOs();

    bool hasPixelBuffer() const
    {
        return m_ReadPixelInBuffer;
    }

    NativeGLContext getGLContext()
    {
        return m_MainGLCtx;
    }

    /* What draws the window, null when it is OpenGL */
    Graphics::WindowRenderer *getWindowRenderer() const
    {
        return m_Renderer;
    }

    /* Show the frame that was drawn */
    void present();
#ifdef NIDIUM_WINDOW_RENDERER
    /*
        The device of the GPU was lost (its driver was updated or crashed) :
        it's made again with all that was made with it, now or, as long as it
        can't be, once a second. Meanwhile no frame runs, everything else
        does. Between two turns of the loop : nothing may be drawing.
    */
    void recoverDevice();
#endif
#ifndef NIDIUM_NO_OPENGL
    /*
        The image of the window (Frontend::Context::getWindowImage()) copied
        to its framebuffer, before a swap
    */
    void copyWindowImage();
#endif

    /*
        OpenGL : at most 2 frames in flight. A fence follows each frame
        presented, and the loop waits for the one of the frame before last at
        the start of each tick, before reading the events of the system
        (the "wait" step of the next frame record). Without it, the driver
        lets the CPU get a few frames ahead of a busy GPU and stops it in
        whatever GL call fills its queue (in the JS of a frame), and the
        input of a frame is displayed later. NIDIUM_NO_FRAME_FENCE=1 disables
        it. Returns the milliseconds waited (0 with Metal).
    */
    double waitForGPU();
    /* Show the one that couldn't be (WindowRenderer::presentPending()), if any */
    void presentPending();

    /* |webgl| : the context of an application, which must not read out of its buffers */
    virtual NativeGLContext createSharedContext(bool webgl = false)
    {
        return nullptr;
    }

    virtual void deleteGLContext(NativeGLContext ctx)
    {
    }

    int getFBO() const
    {
        return m_FBO;
    }

    uint8_t *getFrameBufferData()
    {
        return m_FrameBuffer;
    }

    bool isWindowHidden() const
    {
        return m_Hidden;
    }

    SystemMenu &getSystemMenu()
    {
        return m_SystemMenu;
    }

    static int HandleEvents(void *arg);

    /*
        Frame pacing. A display link of the platform calls displayTick() at
        each refresh of the display, from any thread : the loop is woken up
        and runs tick() (events, then a frame if one is needed) for this
        refresh. The buffers are then swapped without waiting for the
        display, which would block the loop.
        Without it (or when it stops, display asleep), the HandleEvents
        timer runs tick() every 8ms and the swap waits for the display.
    */
    void displayTick(uint64_t time /* Utils::GetTick() clock */);
    /*
        The same, from a display link on the thread of the loop (a platform whose system owns that
        thread) : the frame runs now, with no wake up of the loop in between
    */
    void displayRefresh(uint64_t time /* Utils::GetTick() clock */);
    bool isPacedByDisplay() const
    {
        return m_DisplayPaced;
    }

    static void OnNMLLoaded(void *arg);

    class UIConsole
    {
    public:
        virtual void log(const char *str) = 0;
        virtual void show() = 0;
        virtual void hide() = 0;
        virtual void clear() = 0;
        virtual void flush() = 0;
        virtual bool hidden() = 0;
    };
    virtual UIConsole *getConsole(bool create = false, bool *created = NULL)
        = 0;

    Frontend::Context *m_NidiumCtx;
    Frontend::NML *m_Nml;
    nl_global *m_Gnet;
    int m_Argc    = 0;
    char **m_Argv = nullptr;

protected:
    UIInterface();
    bool isContextReady();
    virtual void initControls();
    virtual void setupWindow(){};
    virtual void onWindowCreated(){};
    virtual void onNMLLoaded();
    virtual void setSystemCursor(CURSOR_TYPE cursor)=0;
    /* How many points a notch of the wheel scrolls, where the system doesn't say */
    virtual double getScrollWheelStep()
    {
        return 40;
    }

    /*
        Ctrl+R action
        OSX: does nothing, this is handled by the menu action
    */
    virtual void hitRefresh()
    {
    }

    /*
        What a platform has to do for the code that is the same everywhere
    */
    /* Makes the window, its graphics context (m_MainGLCtx or m_Renderer) and what gives its events */
    virtual bool createWindowNow(int width, int height) = 0;
    /* Gives the events the system has for the window to the calls above. True if there was any */
    virtual bool pollEvents()
    {
        return false;
    }
    /* The window takes this size as it does when the user drags its edge (resizeByUser()) */
    virtual void applyUserResize(int width, int height)
    {
        this->windowResized(width, height);
    }
    /* Shows a window that was created hidden (showPendingWindow()) */
    virtual void revealWindow()
    {
    }
    /*
        A button of the mouse was pressed or released, and the application is
        about to be told : where the system can, the window keeps the mouse
        while a button is down (a drag goes on out of the window)
    */
    virtual void captureMouse(bool pressed)
    {
    }
    /* The application ends : what the platform opened to make windows is closed */
    virtual void shutdownWindowSystem()
    {
    }

    /* The window of JS the events are for, with its graphics context current. Null while there is none */
    Binding::JSWindow *eventWindow();

    /*
        On a display without window system, what was there (the picture of
        the boot) stays until the application has something to show : its
        files are loaded, and a frame was drawn since. For 10 s at most.
    */
    bool m_Held          = false;
    /* Core::Utils::GetTick() */
    uint64_t m_HeldSince = 0;

    int m_Width;
    int m_Height;
    /*
        NIDIUM_TURN=90, 180 or 270 : the window is shown turned by these
        degrees, counterclockwise, for a display mounted on its side that no
        compositor turns. m_Width and m_Height are the ones of the picture.
        Only with NIDIUM_VULKAN.
    */
    int m_Turn = 0;
    char *m_FilePath;
    std::vector<std::string> m_PreviousApplications;
    bool m_Initialized;
    bool m_IsOffscreen;
    bool m_ReadPixelInBuffer;
    bool m_Hidden;
    /* The frames presented since the window was created, up to 3 (NIDIUM_STARTUP_TIMING) */
    int m_StartupFrames = 0;
    /*
        true : the window is created hidden and shown with the first frame
        the application draws, so it's never seen empty, nor with the frame
        of the system before it gets its own. Windows only so far.
    */
    virtual bool showsWindowWhenDrawn() const
    {
        return false;
    }
    /* The window is hidden until the application has drawn (showPendingWindow()) */
    bool m_ShowPending      = false;
    bool m_ApplicationReady = false;
    /*
        true : the window of a new application is only created once the
        framework is loaded (createWindow(), ensureWindow()). Windows only
        so far.
    */
    virtual bool createsWindowLate() const
    {
        return false;
    }
    /* What onNMLLoaded() does to the window, for a window that was created late */
    virtual void onLateWindowCreated();
    bool m_WindowPending         = false;
    bool m_CustomTitleBarPending = false;
    /* The window has an alpha channel (a backdrop) : set before it's created */
    bool m_Transparent    = false;
    bool m_CustomTitleBar = false;
    std::string m_Backdrop = "none";
    int m_CornerRadius     = 0;
    float m_AspectRatio    = 0.0f;
    int m_TitleBarHeight  = 0;
    std::vector<WindowRect> m_TitleBarExclude;

    /* Events, then a frame if needed. |frameTime| : 0 if it's not known */
    void tick(uint64_t frameTime);

    /* Called by the platform once its display link exists (and before it's destroyed) */
    void startDisplayPacing();
    void stopDisplayPacing();
    /* The window is on another display */
    virtual void onDisplayChanged() {}

    static void DisplayWakeup(nl_global *net, void *arg);

    /* {{{ An application at rest (m_DisplayIdle) */
    /*
        The display stops once this many ticks in a row drew nothing : soon enough for a caret that blinks,
        and not between the changes of what moves 20 times a second (to stop and start again costs more)
    */
    static const int kIdleTicks = 10;
    /* What HandleEvents() waits then, in ms */
    static const int kIdleDelay = 500;
    /* The same, or less : an animation that waits for its delay needs a frame when it's over */
    static int IdleDelay();

    /* After a tick() */
    void countIdleTick();
    /*
        Stops what calls tick() at each refresh : from now on an event of the system calls wakeDisplay().
        False when the platform can't tell that one waits (Windows for now), it's then asked as before.
    */
    virtual bool restDisplay()
    {
        return false;
    }
    /* (Re)starts the HandleEvents timer, which runs at the next turn of the loop */
    void startEventsTimer();
    /* One turn of the loop, which waits |next| ns at most. Returns what the next one can wait */
    virtual int64_t loopTurn(int64_t next);
    /* NL_loop_run(), with loopTurn() */
    void runTurns();

    int m_IdleTicks        = 0;
    uint64_t m_EventsTimer = 0;
    bool m_InEventsTimer   = false;
    /* What had run at the end of the last turn : JSAutoEntry::Count() and Messages::HandledCount() */
    uint64_t m_TurnEntries  = 0;
    uint64_t m_TurnMessages = 0;
    /* }}} */

    std::atomic<uint64_t> m_DisplayTickTime{ 0 };
    std::atomic<bool> m_DisplayTickPending{ false };
    /* Called during OS modal size/move loops to keep sockets, timers & messages alive */
    virtual void pumpModalLoop();

    /* True while the OS owns a modal size/move loop on the main thread */
    std::atomic<bool> m_InModalSizeMove{ false };
    /* Time of the last tick handled by the loop */
    uint64_t m_LastDisplayTick = 0;
    bool m_DisplayPaced        = false;
    int m_FBO;
    uint8_t *m_FrameBuffer;
    bool m_PendingRefresh = false;

#define NUM_PBOS 1

    struct
    {
        uint32_t pbo[NUM_PBOS];
        int vram2sys;
        int gpu2vram;
    } m_PBOs;


    UIConsole *m_Console;
    NativeGLContext m_MainGLCtx;
    Graphics::WindowRenderer *m_Renderer = nullptr;
    /* recoverDevice() : when it was tried the last time, and how many times */
    uint64_t m_DeviceTriedAt = 0;
    int m_DeviceTries        = 0;
    /* The fingers of a touch screen */
    TouchScroll m_TouchScroll{ this };
    /* The finger that is the mouse (finger()) : the first one that came down */
    struct
    {
        bool down;
        /* The application kept it (touchstart prevented) : no mouse */
        bool held;
        uint64_t id;
        int x, y;
        /* Taps in a row near each other are clicks in a row */
        int clicks;
        uint64_t pressedAt;
        int pressedX, pressedY;
    } m_Primary = {};
    /* The fingers that are down, and the number the application knows each by (from 1) */
    std::vector<std::pair<uint64_t, int>> m_Fingers;
    /* top, right, bottom, left (setSafeArea()) */
    float m_SafeArea[4] = { 0, 0, 0, 0 };
    /* x, y, width, height (setKeyboardRect()) */
    float m_KeyboardRect[4]         = { 0, 0, 0, 0 };
    KeyboardResize m_KeyboardResize = kKeyboardResize_Animated;
    SystemBars m_SystemBars;
    bool m_Dark                     = false;
    std::string m_OpenedURL;
    /*
        Nothing is to be drawn (an application of a phone in the background, where the GPU can't be
        used) : the HandleEvents timer doesn't run frames, and the platform stops its display link.
        No platform of this tree sets it yet.
    */
    bool m_Suspended = false;
    /*
        The display doesn't tick : nothing was drawn for a while, the platform stopped asking (for
        the battery). HandleEvents() ticks seldom then, in case native code needs a
        frame without waking it ; whatever wakes it up calls wakeDisplay().
    */
    bool m_DisplayIdle = false;
    /* The last tick() ran a frame */
    bool m_TickRanFrame = false;
    /* Size of m_FrameBuffer, in bytes */
    size_t m_FrameBufferSize = 0;
    SystemMenu m_SystemMenu;

    bool m_CursorNeedsUpdate = false;
    /* The last thing that pointed is a finger, and when (ns) */
    bool m_FingerPoints = false;
    uint64_t m_FingerAt = 0;

private:
    bool m_DoRefresh = false;

    /* waitForGPU() : the fences (GLsync) of the last 2 frames presented */
    void *m_FrameFences[2]   = { nullptr, nullptr };
    unsigned m_FrameFenceIdx = 0;
};
// }}}

/* The interface of the window of the process (set by its main()) */
extern UIInterface *__NidiumUI;

} // namespace Interface
} // namespace Nidium

#endif
