/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_windows_windowsuiinterface_h__
#define interface_windows_windowsuiinterface_h__

#include <atomic>
#include <memory>
#include <thread>
#include <stdint.h>

#include "Interface/sdl/SDLUIInterface.h"
#ifdef NIDIUM_D3D12
#include "HostBackdrop.h"
#endif

namespace Nidium {
namespace Interface {

// {{{ UIWindowsInterface
class UIWindowsInterface : public SDLUIInterface
{
public:
    UIWindowsInterface();

    void runLoop() override;
    void quitApplication() override;
    void quit() override;
    void openFileDialog(const char *files[],
                        void (*cb)(void *nof, const char *lst[], uint32_t len),
                        void *arg,
                        int flags = 0) override;

    /* The console is the one of the process (stdout) */
    UIConsole *getConsole(bool create = false, bool *created = NULL) override
    {
        return nullptr;
    }

    void hideWindow() override;
    void showWindow() override;
    bool showsWindowWhenDrawn() const override;
    bool createsWindowLate() const override;
    void onLateWindowCreated() override;
    void applyWindowMeta();

    void setCustomTitleBar(bool custom) override;
    void keepResponsive() override;
    int waitingInspector() const override;
    void offerInspector(int port) override;
    void bindInspector(int port) override;
    bool focusInspector(int port) const override;
    bool setWindowBackdrop(const char *backdrop) override;
    void setWindowCornerRadius(int radius) override;
    void setWindowAspectRatio(float ratio) override;
    bool needsSoftRoundedClip() const override;
    /* The size of the client area, also without the title bar of the system */
    void setWindowSize(int w, int h) override;

    /* Called by the procedure of the window */
    /* A HTxxx value of WM_NCHITTEST */
    intptr_t hitTest(int x, int y);
    void onSizeMove(bool started);
    void onSizeMoveTick();
    void pumpModalLoop() override;
    bool constrainSizingRect(int edge, intptr_t lParam);
    /* lParam of WM_GETMINMAXINFO */
    void removeFrameFromSizes(intptr_t lParam);
    void updateCorners();
    bool hasRegion() const
    {
        return m_HasRegion;
    }

protected:
    void setSystemCursor(CURSOR_TYPE cursor) override;
    /* A notch of the wheel scrolls 64 points on Windows, as it did before the steps were doubles */
    double getScrollWheelStep() override
    {
        return 64;
    }
    void hitRefresh() override;
    void onDisplayChanged() override;
    void onNMLLoaded() override;
    void onWindowCreated() override;
    /* The size of the client area there too */
    void applyUserResize(int width, int height) override;
    void resizeClientArea(int w, int h);

private:
    /*
        The display link of Windows : a thread waits for the vertical blank of
        the display the window is on (IDXGIOutput::WaitForVBlank()) and calls
        UIInterface::displayTick()
    */
    void startDisplayLink();
    void stopDisplayLink();
    void displayLinkThread();

    std::thread m_DisplayLink;
    std::atomic<bool> m_DisplayLinkRunning{ false };
    std::atomic<bool> m_SizeMoveTickPosted{ false };
    /* HMONITOR of the window, and the duration of a refresh in ns */
    std::atomic<void *> m_Monitor{ nullptr };
    std::atomic<uint64_t> m_RefreshPeriod{ 16666667 };

    /* The accent of Windows 10 at rest (ACCENT_xxx) */
    int m_Accent         = 0;
    /* Windows 11 rounds the window, Windows 10 needs a region */
    bool m_NativeCorners = false;
    bool m_HasRegion     = false;
#ifdef NIDIUM_D3D12
    /* What the window shows behind it, on Windows 10 */
    std::unique_ptr<HostBackdrop> m_HostBackdrop;
#endif
};
// }}}

} // namespace Interface
} // namespace Nidium

#endif
