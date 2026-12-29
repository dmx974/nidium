/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswebgpu_h__
#define binding_jswebgpu_h__

#include "Binding/JSApi.h"

namespace Nidium {
namespace Binding {

/*
    WebGPU, on Dawn. Most of it is generated at build time from the IDL of the
    specification and the description Dawn has of its API (tools/webgpu) :
    JSWebGPU.cpp has the rest, and tells how the two fit.
*/
class JSWebGPU
{
public:
    /*
        The classes (GPUDevice, GPUBuffer...), the constants (GPUBufferUsage...)
        and the entry point, |__nidium__.gpu| : what |navigator.gpu| is in a
        standard application. Main context only, once its window exists.
    */
    static bool RegisterObject(v8::Isolate *cx);

    /* Before the engine of the application goes : what it asked and wasn't answered is forgotten */
    static void Shutdown();

    /*
        The device of the window is lost, and with it the ones of WebGPU, on the same GPU : Direct3D 12 has one
        device per GPU and process, and makes another one once nothing refers to it. So everything Dawn has is
        released, and the objects of JS stay, as the ones of a device that is lost. No JS runs. False when
        something still has the device (a pipeline that is being compiled) : to call again later.
    */
    static bool DropDevice();
    /*
        There is a device again : the |lost| promises are resolved, what waited is answered, and an adapter
        that was asked meanwhile is requested. JS runs.
    */
    static void DeviceRestored();
};

} // namespace Binding
} // namespace Nidium

#endif
