/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_sdl_sdluiinterface_h__
#define interface_sdl_sdluiinterface_h__

#include "Interface/UIInterface.h"

struct SDL_Window;
typedef union SDL_Event SDL_Event;

namespace Nidium {
namespace Interface {

/*
    The window, its contexts and its events where SDL makes them (Windows,
    macOS, Linux) : the events of SDL become the calls of UIInterface
    (windowFocused(), mouseMoved()...). What is the same on every platform is
    in UIInterface, which has no type of SDL : a platform whose window isn't
    made by SDL derives from it directly.
*/
class SDLUIInterface : public UIInterface
{
public:
    void setWindowTitle(const char *title) override;
    const char *getWindowTitle() const override;
    void setWindowSize(int w, int h) override;
    void setWindowPosition(int x, int y) override;
    void getWindowPosition(int *x, int *y) override;
    void centerWindow() override;
    void getScreenSize(int *width, int *height) override;
    void setWindowFullscreen(bool on) override;
    bool isWindowFullscreen() const override;
    void setWindowResizable(bool resizable, int minWidth = 0, int minHeight = 0) override;
    void setWindowAspectRatio(float ratio) override;
    void minimizeWindow() override;
    void maximizeWindow() override;
    void restoreWindow() override;
    bool isWindowMaximized() const override;
    bool hasFixedSize() const override;
    void hideWindow() override;
    void showWindow() override;
    void hideCursor(bool state) override;

    void setClipboardText(const char *text) override;
    char *getClipboardText() override;
    void setTextInputArea(int x, int y, int width, int height) override;
    void startTextInput(const TextInputOptions &options) override;
    void stopTextInput() override;

    bool makeMainGLCurrent() override;
    bool makeGLCurrent(NativeGLContext ctx) override;
    NativeGLContext getCurrentGLContext() override;
    NativeGLContext createSharedContext(bool webgl = false) override;
    void deleteGLContext(NativeGLContext ctx) override;
    void *getGLProcAddress(const char *name) override;
    void swapGLBuffers() override;
    void setGLSwapInterval(int interval) override;
    int getGLSwapInterval() override;

    /* What SDL knows, the keys held when the window got the focus included */
    int keyModifiers() const override;
    bool systemEvent(const char *type, int a, int b, int c, int d, const char *text) override;

    /* Gives an event of SDL to UIInterface */
    virtual void handleEvent(const SDL_Event *ev);

    SDL_Window *getSDLWindow() const
    {
        return m_Win;
    }

protected:
    SDLUIInterface();
    ~SDLUIInterface() override;

    /* Attributes of the OpenGL context of the window */
    virtual void setGLContextAttribute();
    bool createWindowNow(int width, int height) override;
    bool pollEvents() override;
    void applyUserResize(int width, int height) override;
    void revealWindow() override;
    void captureMouse(bool pressed) override;
    void shutdownWindowSystem() override;
    void onNMLLoaded() override;

    /* An event of SDL as if the window wasn't shown turned (m_Turn) */
    void turnEvent(SDL_Event *event) const;
    static bool WatchEvents(void *arg, SDL_Event *event);

    SDL_Window *m_Win = nullptr;
    /* The view of the window where the layer of Metal is (SDL_MetalView) */
    void *m_MetalView = nullptr;
};

} // namespace Interface
} // namespace Nidium

#endif
