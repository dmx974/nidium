/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_webgpuplatform_h__
#define binding_webgpuplatform_h__

#include <webgpu/webgpu.h>

namespace Nidium {
namespace Binding {

/*
    What Dawn asks its host for : the threads that compile the pipelines made
    by createRenderPipelineAsync() and createComputePipelineAsync().

    Dawn has two by default, and an application that asks for seventy pipelines
    when it starts waits for them nearly one after the other. Here there is one
    for each processor but one, which the main thread keeps (2 to 8 ;
    NIDIUM_WEBGPU_THREADS=<n> says another number, to compare).

    And a place for what was compiled : webgpu/ in the cache directory of the
    user, a file per shader and per pipeline, 128 MB in all. The compiler of
    Direct3D can take tens of seconds for a long shader : it's then for the
    first run only. NIDIUM_NO_SHADER_CACHE=1 leaves it out, to time what
    compiling costs.

    NIDIUM_WEBGPU_DEBUG=1 writes on stderr what each step of a pipeline took
    (WGSL to the language of the system, its library, its state) with the sum
    since the start.
*/
WGPUInstance CreateGPUInstance();

} // namespace Binding
} // namespace Nidium

#endif
