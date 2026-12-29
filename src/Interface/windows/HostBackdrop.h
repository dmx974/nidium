/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_windows_hostbackdrop_h__
#define interface_windows_hostbackdrop_h__

#include <memory>

namespace Nidium {
namespace Interface {

/*
    What is behind a window, blurred, under what the window draws : a tree of Windows.UI.Composition (Windows 10,
    1903 and later), which can have round corners. The blur SetWindowCompositionAttribute() gives is always a square, and
    lags behind a window that is moved.

    Only for a window whose content is composed too (Direct3D 12 : D3D12Context) : a window has two targets, and
    this one, the lowest, still covers what OpenGL gives the window.

    Everything is for the thread of the window, whose messages the system uses.
*/
class HostBackdrop
{
public:
    /* |window| : a HWND. Null where the system has no such thing */
    static std::unique_ptr<HostBackdrop> Create(void *window);
    ~HostBackdrop();

    /* In pixels. Shown from the first call on */
    void update(int width, int height, int radius);

private:
    struct Tree;

    HostBackdrop();

    std::unique_ptr<Tree> m_Tree;
};

} // namespace Interface
} // namespace Nidium

#endif
