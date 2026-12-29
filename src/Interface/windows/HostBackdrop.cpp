/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "HostBackdrop.h"

#include <windows.h>
#include <DispatcherQueue.h>
#include <roapi.h>
#include <windows.ui.composition.h>
#include <windows.ui.composition.desktop.h>
#include <windows.ui.composition.interop.h>
#include <wrl/client.h>
#include <wrl/wrappers/corewrappers.h>

#include "Core/Utils.h"

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Wrappers::HStringReference;
using namespace ABI::Windows::UI::Composition;

namespace Nidium {
namespace Interface {

struct HostBackdrop::Tree
{
    ComPtr<Desktop::IDesktopWindowTarget> target;
    ComPtr<IVisual> visual;
    ComPtr<ICompositionRoundedRectangleGeometry> shape;
    int width = -1, height = -1, radius = -1;
};

/* The one of the thread, kept : it's made once whatever number of windows and of backdrops there are */
static ICompositor *GetCompositor()
{
    static ComPtr<ICompositor> compositor;
    static bool tried = false;

    if (tried) {
        return compositor.Get();
    }

    tried = true;

    /* What the compositor asks of its thread : a queue, which the messages of the window run */
    static ComPtr<ABI::Windows::System::IDispatcherQueueController> controller;
    typedef HRESULT(WINAPI * CreateController)(DispatcherQueueOptions, ABI::Windows::System::IDispatcherQueueController **);

    HMODULE library = LoadLibraryExW(L"CoreMessaging.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    CreateController create
        = library ? reinterpret_cast<CreateController>(GetProcAddress(library, "CreateDispatcherQueueController")) : nullptr;

    if (!create) {
        return nullptr;
    }

    /* It fails when the thread has one already, which does */
    create({ sizeof(DispatcherQueueOptions), DQTYPE_THREAD_CURRENT, DQTAT_COM_NONE }, &controller);

    ComPtr<IInspectable> object;
    HRESULT result = RoActivateInstance(HStringReference(RuntimeClass_Windows_UI_Composition_Compositor).Get(), &object);

    if (SUCCEEDED(result)) {
        result = object.As(&compositor);
    }

    if (FAILED(result)) {
        ndm_logf(NDM_LOG_INFO, "HostBackdrop", "No compositor (0x%08lx)", static_cast<unsigned long>(result));
    }

    return compositor.Get();
}

HostBackdrop::HostBackdrop() : m_Tree(std::make_unique<Tree>())
{
}

HostBackdrop::~HostBackdrop()
{
    ComPtr<ICompositionTarget> target;

    if (m_Tree->target && SUCCEEDED(m_Tree->target.As(&target))) {
        target->put_Root(nullptr);
    }
}

std::unique_ptr<HostBackdrop> HostBackdrop::Create(void *window)
{
    ComPtr<ICompositor> compositor = GetCompositor();
    std::unique_ptr<HostBackdrop> self(new HostBackdrop());
    Tree &tree = *self->m_Tree;

    ComPtr<ICompositor3> brushes;
    ComPtr<ICompositor5> shapes;
    ComPtr<ICompositor6> clips;
    ComPtr<ABI::Windows::UI::Composition::Desktop::ICompositorDesktopInterop> desktop;

    if (!compositor || FAILED(compositor.As(&brushes)) || FAILED(compositor.As(&shapes))
        || FAILED(compositor.As(&clips)) || FAILED(compositor.As(&desktop))) {
        return nullptr;
    }

    ComPtr<ICompositionTarget> target;
    ComPtr<ISpriteVisual> sprite;
    ComPtr<ICompositionBackdropBrush> backdrop;
    ComPtr<ICompositionBrush> brush;
    ComPtr<ICompositionGeometry> geometry;
    ComPtr<ICompositionGeometricClip> geometric;
    ComPtr<ICompositionClip> clip;
    HRESULT result = desktop->CreateDesktopWindowTarget(static_cast<HWND>(window), FALSE, &tree.target);

    auto then = [&](HRESULT next) { result = next; return SUCCEEDED(next); };

    if (FAILED(result) || !then(tree.target.As(&target)) || !then(compositor->CreateSpriteVisual(&sprite))
        || !then(sprite.As(&tree.visual)) || !then(brushes->CreateHostBackdropBrush(&backdrop))
        || !then(backdrop.As(&brush)) || !then(sprite->put_Brush(brush.Get()))
        || !then(shapes->CreateRoundedRectangleGeometry(&tree.shape)) || !then(tree.shape.As(&geometry))
        || !then(clips->CreateGeometricClipWithGeometry(geometry.Get(), &geometric)) || !then(geometric.As(&clip))
        || !then(tree.visual->put_Clip(clip.Get())) || !then(target->put_Root(tree.visual.Get()))) {
        ndm_logf(NDM_LOG_INFO, "HostBackdrop", "Not supported (0x%08lx)", static_cast<unsigned long>(result));
        return nullptr;
    }

    return self;
}

void HostBackdrop::update(int width, int height, int radius)
{
    Tree &tree = *m_Tree;

    if (width == tree.width && height == tree.height && radius == tree.radius) {
        return;
    }

    tree.width  = width;
    tree.height = height;
    tree.radius = radius;

    const ABI::Windows::Foundation::Numerics::Vector2 size
        = { static_cast<float>(width), static_cast<float>(height) },
        corner = { static_cast<float>(radius), static_cast<float>(radius) };

    tree.visual->put_Size(size);
    tree.shape->put_Size(size);
    tree.shape->put_CornerRadius(corner);
}

} // namespace Interface
} // namespace Nidium
