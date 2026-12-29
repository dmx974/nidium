# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# The targets of nidium :
#
#   nidiumloop            Loop/ : event loop, timers, sockets, TLS, DNS
#   nidiumcore-server     Core, IO, Net and most of Binding. It is built once for each
#   nidiumcore-frontend   product, because a few files depend on it.
#   nidiumdsp             AV/dsp : the audio effects, C++ and the standard library only
#   nidiumfrontend        The graphical part : Frontend, Graphics, AV, the rest of Binding
#   nidium                The application (Interface and Frontend/app)
#   nidium-server
#
# A file has to be listed here to be built.

set(third_party ${CMAKE_SOURCE_DIR}/third-party)

if(NIDIUM_IOS)
    set(platform ios)
elseif(APPLE)
    set(platform mac)
elseif(WIN32)
    set(platform windows)
else()
    set(platform linux)
endif()

# The revision that is built, given to the applications by JSWindow.cpp
execute_process(COMMAND git rev-parse HEAD WORKING_DIRECTORY ${CMAKE_SOURCE_DIR}
    OUTPUT_VARIABLE revision OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(NOT revision)
    set(revision unknown)
endif()

# --- What everything is built with -----------------------------------------------------

add_library(nidium-options INTERFACE)
target_compile_definitions(nidium-options INTERFACE
    NIDIUM_VERSION_STR="${PROJECT_VERSION}"
    NIDIUM_PLATFORM="${platform}"
    $<$<CONFIG:Debug>:NIDIUM_DEBUG>
    $<$<CONFIG:Debug>:DEBUG>
    $<$<CONFIG:Debug>:_DEBUG>)
if(NIDIUM_SANITIZE)
    target_compile_options(nidium-options INTERFACE -fsanitize=${NIDIUM_SANITIZE} -fno-omit-frame-pointer)
    target_link_options(nidium-options INTERFACE -fsanitize=${NIDIUM_SANITIZE})
endif()

if(WIN32)
    # windows.h without min() and max() macros, nor the old winsock.h,
    # nor the macros of GDI (GetObject(), ERROR...)
    target_compile_definitions(nidium-options INTERFACE NOMINMAX WIN32_LEAN_AND_MEAN NOGDI
        _CRT_SECURE_NO_WARNINGS _CRT_NONSTDC_NO_DEPRECATE)
endif()
add_subdirectory(Loop)

# --- The kernels of the audio effects ---------------------------------------------------

# Nothing of nidium is linked, so that they can't depend on the graph, the engine or a device.
# Built when something links it : the frontend with its audio, the C++ tests
add_library(nidiumdsp STATIC EXCLUDE_FROM_ALL
    AV/dsp/Analyser.cpp
    AV/dsp/Clip.cpp
    AV/dsp/Convolver.cpp
    AV/dsp/Dynamics.cpp
    AV/dsp/Effects.cpp
    AV/dsp/FFT.cpp
    AV/dsp/FilterNodes.cpp
    AV/dsp/Kernel.cpp
    AV/dsp/Modulation.cpp
    AV/dsp/ParamSet.cpp
    AV/dsp/Peaks.cpp
    AV/dsp/Reverb.cpp
    AV/dsp/Spectrum.cpp
    AV/dsp/WorkGraph.cpp)
target_include_directories(nidiumdsp PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(nidiumdsp PRIVATE nidium-options)

# --- libnidiumcore ---------------------------------------------------------------------

set(core_sources
    Binding/JSStylo.cpp
    Binding/JSDataTable.cpp
    Binding/JSStyleNode.cpp
    Binding/JSThread.cpp
    Binding/JSVM.cpp
    Binding/JSWeb.cpp
    Binding/JSDB.cpp
    Binding/JSDebug.cpp
    Binding/JSFS.cpp
    Binding/JSFile.cpp
    Binding/JSHTTP.cpp
    Binding/JSHTTPServer.cpp
    Binding/JSCodeCache.cpp
    Binding/JSModuleLoader.cpp
    Binding/JSNFS.cpp
    Binding/JSOS.cpp
    Binding/JSProcess.cpp
    Binding/JSSocket.cpp
    Binding/JSStream.cpp
    Binding/JSModules.cpp
    Binding/JSInspector.cpp
    Binding/JSProfiler.cpp
    Binding/JSWebSocket.cpp
    Binding/JSWebSocketClient.cpp
    Binding/JSConsole.cpp
    Binding/JSEvents.cpp
    Binding/JSGlobal.cpp
    Binding/JSUtils.cpp
    Binding/NativeProfile.cpp
    Binding/NidiumJS.cpp
    Binding/LoopPlatform.cpp
    Binding/ThreadLocalContext.cpp
    Binding/TypeScript.cpp

    Core/Context.cpp
    Core/CacheFiles.cpp
    Core/DB.cpp
    Core/DataTable.cpp
    Core/Messages.cpp
    Core/Parallel.cpp
    Core/Path.cpp
    Core/SharedMessages.cpp
    Core/TaskManager.cpp
    Core/Utils.cpp

    IO/File.cpp
    IO/FileStream.cpp
    IO/NFS.cpp
    IO/NFSStream.cpp
    IO/Stream.cpp

    Style/Node.cpp
    Style/RuleSet.cpp
    Style/Selector.cpp

    Net/HTTP.cpp
    Net/HTTPCache.cpp
    Net/HTTPParser.cpp
    Net/HTTPServer.cpp
    Net/HTTPStream.cpp
    Net/WebSocket.cpp
    Net/WebSocketClient.cpp

    # Dependencies that have no library
    ${NIDIUM_DEPS_DIR}/ada/ada.cpp
    ${NIDIUM_DEPS_DIR}/jsoncpp/dist/jsoncpp.cpp
    ${NIDIUM_DEPS_DIR}/llhttp/src/api.c
    ${NIDIUM_DEPS_DIR}/llhttp/src/http.c
    ${NIDIUM_DEPS_DIR}/llhttp/src/llhttp.c)

# Native TypeScript transpiler (oxc Rust staticlib in third-party/nidium-ts)
set(nidium_ts_dir ${third_party}/nidium-ts)
set(nidium_ts_cargo cargo build --release --manifest-path ${nidium_ts_dir}/Cargo.toml)
if(WIN32)
    set(nidium_ts_lib ${nidium_ts_dir}/target/release/nidium_ts.lib)
elseif(NIDIUM_IOS)
    # Cross-compiled : the target of Rust and the version of iOS (cmake/Dependencies.cmake), in a
    # directory of the target
    set(nidium_ts_lib ${nidium_ts_dir}/target/${NIDIUM_RUST_TARGET}/release/libnidium_ts.a)
    set(nidium_ts_cargo ${CMAKE_COMMAND} -E env ${rust_ios_env} ${nidium_ts_cargo} --target ${NIDIUM_RUST_TARGET})
else()
    set(nidium_ts_lib ${nidium_ts_dir}/target/release/libnidium_ts.a)
endif()
add_custom_command(
    OUTPUT ${nidium_ts_lib}
    COMMAND ${nidium_ts_cargo}
    DEPENDS ${nidium_ts_dir}/Cargo.toml ${nidium_ts_dir}/src/lib.rs
    COMMENT "Building native TypeScript transpiler (oxc)"
    VERBATIM)
add_custom_target(nidium-ts-lib DEPENDS ${nidium_ts_lib})
add_library(dep::nidium_ts STATIC IMPORTED)
set_target_properties(dep::nidium_ts PROPERTIES
    IMPORTED_LOCATION ${nidium_ts_lib}
    INTERFACE_INCLUDE_DIRECTORIES ${nidium_ts_dir}/include)
if(WIN32)
    target_link_libraries(dep::nidium_ts INTERFACE
        legacy_stdio_definitions kernel32 ntdll userenv ws2_32 dbghelp synchronization)
    # Two Rust staticlibs (SpiderMonkey jsrust.lib + nidium_ts.lib built with the same rustc)
    # both export rust_eh_personality and std::panicking::EMPTY_PANIC.
    target_link_options(dep::nidium_ts INTERFACE /FORCE:MULTIPLE)
elseif(NOT APPLE)
    target_link_options(dep::nidium_ts INTERFACE -Wl,--allow-multiple-definition)
endif()

# nidium_core(<target> <product define>)
function(nidium_core target product)
    add_library(${target} STATIC EXCLUDE_FROM_ALL ${core_sources})
    add_dependencies(${target} nidium-ts-lib)
    target_include_directories(${target} PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
    target_link_libraries(${target} PUBLIC
        nidium-options nidiumloop dep::v8 dep::nidium_ts dep::leveldb dep::llhttp dep::jsoncpp dep::ada)

    target_compile_definitions(${target} PUBLIC ${product} __STDC_LIMIT_MACROS)
    if(APPLE)
        target_compile_definitions(${target} PRIVATE DSO_EXTENSION=".dylib")
    elseif(WIN32)
        target_compile_definitions(${target} PRIVATE DSO_EXTENSION=".dll")
        # What POSIX has (pthreads, dirent, mmap...), on Win32
        target_sources(${target} PRIVATE Port/windows/Port.cpp)
        target_link_libraries(${target} PUBLIC dbghelp)
        target_include_directories(${target} BEFORE PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/Port/windows/include)
        target_compile_options(${target} PUBLIC
            "$<$<COMPILE_LANGUAGE:CXX>:SHELL:/FI ${CMAKE_CURRENT_SOURCE_DIR}/Port/windows/Port.h>")
    else()
        target_compile_definitions(${target} PRIVATE DSO_EXTENSION=".so")
        target_compile_options(${target} PUBLIC -ffunction-sections -fdata-sections)
        target_link_options(${target} PUBLIC -Wl,--gc-sections)
    endif()
    # ctypes calls with the libffi of the system : Windows has none, and no ctypes
    # (it had none with SpiderMonkey either). Not on iOS either, where nothing loads a library
    if(WIN32 OR NIDIUM_IOS)
        target_compile_definitions(${target} PUBLIC NIDIUM_NO_CTYPES)
    else()
        target_sources(${target} PRIVATE Binding/JSCTypes.cpp)
        target_link_libraries(${target} PUBLIC -lffi)
    endif()

    # What uses V8 is built like it : no RTTI. The defines its public headers depend
    # on are in a header its build generates (V8_GN_HEADER, on dep::v8)
    set(cxx "$<COMPILE_LANGUAGE:CXX,OBJCXX>")
    if(MSVC)
        # clang-cl
        target_compile_options(${target} PUBLIC
            "$<${cxx}:/GR->"
            "$<${cxx}:-Wno-invalid-offsetof>"
            "$<${cxx}:-Wno-mismatched-tags>"
            "$<${cxx}:SHELL:/FI ${CMAKE_CURRENT_SOURCE_DIR}/Macros.h>")
    else()
        target_compile_options(${target} PUBLIC
            "$<${cxx}:-fno-rtti>"
            "$<${cxx}:-Wno-invalid-offsetof>"
            "$<${cxx}:-Wno-mismatched-tags>"
            "$<${cxx}:SHELL:-include ${CMAKE_CURRENT_SOURCE_DIR}/Macros.h>")
    endif()
endfunction()

# For nidium-server and the tools : no "window" global
nidium_core(nidiumcore-server NIDIUM_PRODUCT_SERVER)
target_compile_definitions(nidiumcore-server PRIVATE NIDIUM_DISABLE_WINDOW_GLOBAL)

# --- Server ----------------------------------------------------------------------------

if(NIDIUM_SERVER)
    add_executable(nidium-server
        Server/app/main.cpp
        Server/Context.cpp
        Server/REPL.cpp
        Server/Server.cpp)
    if(NOT WIN32)
        target_sources(nidium-server PRIVATE
            ${third_party}/linenoise/linenoise.c
            ${third_party}/setproctitle/setproctitle.c)
        target_include_directories(nidium-server PRIVATE ${third_party}/linenoise)
        target_compile_definitions(nidium-server PRIVATE LINENOISE_INTERRUPTIBLE)
    endif()
    # Windows has no fork() : the JS always runs in the main process
    if(NIDIUM_SERVER_NO_FORK OR WIN32)
        target_compile_definitions(nidium-server PRIVATE NIDIUM_NO_FORK)
    endif()
    target_link_libraries(nidium-server PRIVATE nidiumcore-server)
    if(WIN32)
        # UTF-8 as code page. A stack of 8 MB for the main thread, as the others
        target_sources(nidium-server PRIVATE Port/windows/nidium.manifest)
        target_link_options(nidium-server PRIVATE /STACK:8388608)
    else()
        # The symbols of the executable are used by the native modules
        target_link_options(nidium-server PRIVATE -rdynamic)
        if(NOT APPLE)
            # It only asks for the shared libraries it calls (pkg-config names more) : one
            # that another distribution doesn't have isn't an executable that doesn't start
            target_link_options(nidium-server PRIVATE -Wl,--as-needed)
        endif()
    endif()
endif()

# --- Frontend --------------------------------------------------------------------------

if(NOT NIDIUM_FRONTEND)
    return()
endif()

nidium_core(nidiumcore-frontend NIDIUM_PRODUCT_FRONTEND)
# Some of its files use the headers of the frontend. Skia must stay after SpiderMonkey
# when linking : they have symbols in common.
target_link_libraries(nidiumcore-frontend PUBLIC dep::skia dep::rapidxml)

if(NIDIUM_EMBED)
    # src/Embed in a NFS image, included by IO/NFSStream.cpp as an array. Made by a script :
    # nothing is built for the machine that builds (a build for iOS can't run what it makes),
    # and no shell nor xxd is needed (Windows)
    file(GLOB_RECURSE embed_files CONFIGURE_DEPENDS Embed/*)
    set(embed_header ${CMAKE_CURRENT_BINARY_DIR}/nidium_embed_bin.h)
    add_custom_command(
        OUTPUT ${embed_header}
        COMMAND ${Python3_EXECUTABLE} ${CMAKE_SOURCE_DIR}/tools/dir2nvfs.py
                --c-array embed_bin ${CMAKE_CURRENT_SOURCE_DIR}/Embed ${embed_header}
        DEPENDS ${CMAKE_SOURCE_DIR}/tools/dir2nvfs.py ${embed_files}
        COMMENT "Packaging src/Embed"
        VERBATIM)
    target_sources(nidiumcore-frontend PRIVATE ${embed_header})
    target_compile_definitions(nidiumcore-frontend PUBLIC
        NIDIUM_PACKAGE_EMBED NIDIUM_EMBED_FILE="${embed_header}")
endif()

add_library(nidiumfrontend STATIC EXCLUDE_FROM_ALL
    Binding/JSCanvas.cpp
    Binding/JSCanvas2DContext.cpp
    Binding/JSDocument.cpp
    Binding/JSImage.cpp
    Binding/JSParagraph.cpp
    Binding/JSAnimation.cpp
    Binding/JSBackgroundEffect.cpp
    Binding/JSBoxStyle.cpp
    Binding/JSDisplay.cpp
    Binding/JSNML.cpp
    Binding/JSPath2D.cpp
    Binding/JSTextLayout.cpp
    Binding/JSWindow.cpp

    Frontend/App.cpp
    Frontend/Assets.cpp
    Frontend/Context.cpp
    Frontend/InputHandler.cpp
    Frontend/NML.cpp

    Graphics/Animation.cpp
    Graphics/BackgroundEffect.cpp
    Graphics/BoxBatch.cpp
    Graphics/BoxContext.cpp
    Graphics/YogaMove.cpp
    Graphics/ComputedDisplayStyle.cpp
    Graphics/DisplayTree.cpp
    Graphics/Canvas3DContext.cpp
    Graphics/CanvasContext.cpp
    Graphics/CanvasHandler.cpp
    Graphics/CanvasSurface.cpp
    $<IF:$<BOOL:${NIDIUM_GRAPHITE}>,Graphics/GraphiteContext.cpp,Graphics/SkiaGPU.cpp>
    Graphics/TailwindEngine.cpp
    Graphics/GLResources.cpp
    Graphics/Gradient.cpp
    Graphics/Image.cpp
    Graphics/Paragraph.cpp
    Graphics/SkiaContext.cpp
    Graphics/SurfaceCache.cpp
    Graphics/TextLayout.cpp
    Graphics/TextShaper.cpp

    IO/SystemStream.cpp)
set_source_files_properties(Binding/JSWindow.cpp PROPERTIES
    COMPILE_DEFINITIONS NIDIUM_BUILD="${revision}")
target_include_directories(nidiumfrontend PUBLIC Interface AV)
# Skia is built with its SVG module (cmake/skia) : SVG images, see Graphics/Image.cpp
target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_SVG)
if(WIN32)
    # opengl32.dll only has OpenGL 1.1, see Graphics/GLHeader.h
    target_sources(nidiumfrontend PRIVATE Graphics/ImageGenerator_win.cpp)
    if(NOT NIDIUM_D3D12)
        target_sources(nidiumfrontend PRIVATE Graphics/GLLoader_win.cpp)
    endif()
elseif(NOT NIDIUM_METAL)
    target_compile_definitions(nidiumfrontend PUBLIC GL_GLEXT_PROTOTYPES)
endif()
target_link_libraries(nidiumfrontend PUBLIC
    nidiumcore-frontend
    dep::skia dep::yoga dep::angle dep::libzip dep::rapidxml dep::harfbuzz)
if(NOT NIDIUM_IOS)
    # The window and the events (Interface/sdl)
    target_link_libraries(nidiumfrontend PUBLIC dep::SDL3)
endif()

if(NIDIUM_WEBGL)
    target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_WEBGL_ENABLED)

    # Without it, WebGL uses a context of the OpenGL of the system
    if(NIDIUM_WEBGL_ANGLE)
        if(NOT APPLE AND NOT NIDIUM_VULKAN AND NOT NIDIUM_D3D12)
            message(FATAL_ERROR "NIDIUM_WEBGL_ANGLE : out of macOS, what ANGLE draws is shared with Vulkan (NIDIUM_VULKAN) or Direct3D 12 (NIDIUM_D3D12)")
        endif()
        target_sources(nidiumfrontend PRIVATE Graphics/ANGLEContext.cpp)
        if(APPLE)
            target_sources(nidiumfrontend PRIVATE Graphics/IOSurfaceImage.cpp)
        endif()
        target_compile_definitions(nidiumfrontend PUBLIC NIDIUM_WEBGL_ANGLE)

        # The binding is generated from the IDL of WebGL (tools/webgl/idl) and the functions ANGLE
        # has : see tools/webgl/generate.py, and Binding/JSWebGL.cpp for what is written by hand
        set(webgl_gen ${CMAKE_CURRENT_BINARY_DIR}/gen)
        set(webgl_tool ${CMAKE_SOURCE_DIR}/tools/webgl)
        set(webgl_outputs ${webgl_gen}/Binding/JSWebGLGenerated.cpp ${webgl_gen}/Binding/JSWebGLMethods.inc
                          ${webgl_gen}/Binding/JSWebGLConstants.h ${webgl_gen}/Binding/JSWebGLEntryPoints.h)
        add_custom_command(
            OUTPUT ${webgl_outputs}
            COMMAND ${Python3_EXECUTABLE} -B ${webgl_tool}/generate.py ${webgl_tool}/idl ${NIDIUM_ANGLE_DIR}
                    ${webgl_gen}/Binding
            DEPENDS ${webgl_tool}/generate.py ${webgl_tool}/rules.py ${CMAKE_SOURCE_DIR}/tools/webidl/idl.py
                    ${webgl_tool}/idl/webgl.idl ${webgl_tool}/idl/webgl2.idl ${webgl_tool}/idl/extensions.idl
            COMMENT "Generating the WebGL bindings"
            VERBATIM)
        # Everything that includes Binding/JSWebGL.h needs what is generated
        add_custom_target(nidium-webgl-bindings DEPENDS ${webgl_outputs})
        add_dependencies(nidiumfrontend nidium-webgl-bindings)
        target_sources(nidiumfrontend PRIVATE Binding/JSWebGL.cpp Binding/JSWebGL2.cpp
                                              ${webgl_gen}/Binding/JSWebGLGenerated.cpp)
        target_include_directories(nidiumfrontend PRIVATE ${webgl_gen})
    else()
        # On the OpenGL of the system (Windows/Linux): hand-written WebGL 1 + WebGL 2 binding
        target_sources(nidiumfrontend PRIVATE Binding/JSWebGLLegacy.cpp Binding/JSWebGL2Legacy.cpp)
    endif()
endif()
# WebGPU : Dawn
if(NIDIUM_WEBGPU)
    # The bindings are generated from the IDL of the specification and the description Dawn has
    # of its API : see tools/webgpu/generate.py, and Binding/JSWebGPU.cpp for what isn't
    set(webgpu_gen ${CMAKE_CURRENT_BINARY_DIR}/gen)
    set(webgpu_tool ${CMAKE_SOURCE_DIR}/tools/webgpu)
    set(webgpu_inputs ${NIDIUM_DEPS_DIR}/dawn/third_party/gpuweb/webgpu.idl
                      ${NIDIUM_DEPS_DIR}/dawn/src/dawn/dawn.json)
    add_custom_command(
        OUTPUT ${webgpu_gen}/Binding/JSWebGPUGenerated.cpp ${webgpu_gen}/Binding/JSWebGPUGenerated.h
        COMMAND ${Python3_EXECUTABLE} -B ${webgpu_tool}/generate.py ${webgpu_inputs} ${webgpu_gen}/Binding
        DEPENDS ${webgpu_tool}/generate.py ${CMAKE_SOURCE_DIR}/tools/webidl/idl.py ${webgpu_tool}/rules.py ${webgpu_inputs}
        COMMENT "Generating the WebGPU bindings"
        VERBATIM)

    target_sources(nidiumfrontend PRIVATE Binding/JSWebGPU.cpp Binding/JSWebGPUCanvas.cpp Binding/WebGPUPlatform.cpp
                                          ${webgpu_gen}/Binding/JSWebGPUGenerated.cpp)

    # What a canvas shows : memory that Dawn and Skia both have, which is what each platform has for that
    if(NIDIUM_D3D12)
        target_sources(nidiumfrontend PRIVATE Graphics/GPUSwapChain_d3d12.cpp)
    elseif(WIN32)
        target_sources(nidiumfrontend PRIVATE Graphics/GPUSwapChain_win.cpp)
    else()
        target_sources(nidiumfrontend PRIVATE Graphics/GPUSwapChain.cpp)
        # What ANGLE draws is given to Skia the same way
        if(NOT (NIDIUM_WEBGL AND NIDIUM_WEBGL_ANGLE))
            target_sources(nidiumfrontend PRIVATE Graphics/IOSurfaceImage.cpp)
        endif()
    endif()
    target_include_directories(nidiumfrontend PRIVATE ${webgpu_gen})
    target_link_libraries(nidiumfrontend PUBLIC dep::dawn)
    target_compile_definitions(nidiumfrontend PUBLIC NIDIUM_WEBGPU)
endif()
# Stylo : its host is a part of the executable (Binding/JSStylo.cpp fills StyloLibrary with its functions)
if(NIDIUM_STYLO)
    target_compile_definitions(nidiumcore-frontend PRIVATE NIDIUM_STYLO)
    target_link_libraries(nidiumfrontend PUBLIC dep::stylo-host)
endif()
# The window drawn with the OpenGL of the system : its contexts, and the programs that
# draw the canvases that have one (a shader, deformed vertices). Not with Metal, which
# has no OpenGL at all, as iOS (Vulkan has no OpenGL context either, but still builds them)
if(NOT NIDIUM_METAL AND NOT NIDIUM_D3D12)
    target_sources(nidiumfrontend PRIVATE
        Graphics/GLContext.cpp
        Graphics/GLState.cpp)
endif()
# Skia draws with Graphite, through a device of Dawn on Direct3D 12 : no OpenGL at all
if(NIDIUM_D3D12)
    if(NIDIUM_WEBGL AND NOT NIDIUM_WEBGL_ANGLE)
        message(FATAL_ERROR "NIDIUM_D3D12 : WebGL needs NIDIUM_WEBGL_ANGLE, there is no OpenGL context")
    endif()
    target_sources(nidiumfrontend PRIVATE
        Graphics/D3D12Context.cpp
        Graphics/DawnDevice.cpp
        Graphics/GraphitePipelines.cpp
        Graphics/ShaderLayer.cpp
        Graphics/SharedImage_win.cpp)
    target_compile_definitions(nidiumfrontend PUBLIC
        NIDIUM_D3D12 NIDIUM_NO_OPENGL NIDIUM_WINDOW_RENDERER NIDIUM_GRAPHITE NIDIUM_DAWN)
    # The shader of a 2D canvas is run by ANGLE, whether there is WebGL or not
    if(NOT (NIDIUM_WEBGL AND NIDIUM_WEBGL_ANGLE))
        target_sources(nidiumfrontend PRIVATE Graphics/ANGLEContext.cpp)
    endif()
    # What Dawn compiled is kept with what WebGPU does
    if(NOT NIDIUM_WEBGPU)
        target_sources(nidiumfrontend PRIVATE Binding/WebGPUPlatform.cpp)
    endif()
    target_link_libraries(nidiumfrontend PUBLIC dep::dawn dcomp d3d12 dxgi d3d11)
endif()
# Skia draws with Metal, in a layer of Metal : no OpenGL context at all
if(NIDIUM_METAL)
    if(NOT APPLE)
        message(FATAL_ERROR "NIDIUM_METAL is for macOS and iOS")
    endif()
    if(NIDIUM_WEBGL AND NOT NIDIUM_WEBGL_ANGLE)
        message(FATAL_ERROR "NIDIUM_METAL : WebGL needs NIDIUM_WEBGL_ANGLE, there is no OpenGL context")
    endif()
    target_sources(nidiumfrontend PRIVATE Graphics/MetalContext.mm Graphics/ShaderLayer.cpp)
    # NIDIUM_WINDOW_RENDERER : the window isn't drawn with OpenGL (Graphics/WindowRenderer.h)
    target_compile_definitions(nidiumfrontend PUBLIC NIDIUM_METAL NIDIUM_NO_OPENGL NIDIUM_WINDOW_RENDERER)
    # The shader of a 2D canvas is run by ANGLE, whether there is WebGL or not
    if(NOT (NIDIUM_WEBGL AND NIDIUM_WEBGL_ANGLE))
        target_sources(nidiumfrontend PRIVATE Graphics/ANGLEContext.cpp Graphics/IOSurfaceImage.cpp)
    endif()
endif()
# Skia draws with Vulkan, in an image that is copied to the window : no OpenGL context either
if(NIDIUM_VULKAN)
    if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
        message(FATAL_ERROR "NIDIUM_VULKAN is for Linux")
    endif()
    if(NIDIUM_WEBGL AND NOT NIDIUM_WEBGL_ANGLE)
        message(FATAL_ERROR "NIDIUM_VULKAN : WebGL needs NIDIUM_WEBGL_ANGLE, there is no OpenGL context (or -DNIDIUM_WEBGL=OFF)")
    endif()
    target_sources(nidiumfrontend PRIVATE Graphics/VulkanContext.cpp)
    target_compile_definitions(nidiumfrontend PUBLIC NIDIUM_VULKAN NIDIUM_WINDOW_RENDERER)
    # The headers of Vulkan that Skia was built with
    target_compile_definitions(nidiumfrontend PRIVATE SK_USE_INTERNAL_VULKAN_HEADERS)
    target_include_directories(nidiumfrontend PRIVATE ${NIDIUM_DEPS_DIR}/skia/include/third_party/vulkan)
endif()
if(NIDIUM_GL_DEBUG)
    target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_ENABLE_GL_ERROR)
endif()
if(NIDIUM_AUDIO)
    target_link_libraries(nidiumfrontend PUBLIC nidiumdsp)
    target_sources(nidiumfrontend PRIVATE
        AV/Audio.cpp
        AV/AudioNode.cpp
        AV/AudioNodeDelay.cpp
        AV/AudioNodeGain.cpp
        AV/AV.cpp
        AV/Video.cpp
        AV/AudioInput.cpp
        AV/AudioNodeDSP.cpp
        AV/AudioNodeInput.cpp
        AV/MIDI.cpp
        AV/SoundEngine.cpp

        Binding/JSAudio.cpp
        Binding/JSAudioContext.cpp
        Binding/JSAudioNode.cpp
        Binding/JSAudioNodeDSP.cpp
        Binding/JSAudioNodeInput.cpp
        Binding/JSAudioNodeSoundEngine.cpp
        Binding/JSMIDI.cpp
        Binding/JSSoundEngine.cpp
        Binding/JSAV.cpp
        Binding/JSVideo.cpp

        Graphics/VideoFrameImage.cpp)
    # The same samples as SoundCore.js : a product and a sum aren't made one operation (what arm64 does otherwise)
    if(WIN32)
        set_source_files_properties(AV/SoundEngine.cpp PROPERTIES COMPILE_OPTIONS "/clang:-ffp-contract=off")
    else()
        set_source_files_properties(AV/SoundEngine.cpp PROPERTIES COMPILE_OPTIONS "-ffp-contract=off")
    endif()
    if(WIN32)
        # The frames of D3D11VA, given to who draws the window
        target_sources(nidiumfrontend PRIVATE Graphics/VideoConverter_win.cpp AV/DecodeQueue_win.cpp)
        if(NIDIUM_D3D12)
            target_sources(nidiumfrontend PRIVATE Graphics/VideoFrameImage_d3d12.cpp)
        else()
            target_sources(nidiumfrontend PRIVATE Graphics/VideoTextures_win.cpp Graphics/VideoFrameImage_win.cpp)
        endif()
        # MIDI input (winmm), WASAPI input/output, MMCSS
        target_sources(nidiumfrontend PRIVATE AV/MIDI_win.cpp AV/WasapiOutput.cpp AV/AudioInput_win.cpp)
        target_link_libraries(nidiumfrontend PUBLIC winmm avrt ole32)
    endif()
    # The file of the library that plays the sound
    if(NIDIUM_AUDIO_BACKEND STREQUAL "audiounit")
        # iOS : the output and the microphone are one unit of the system (AV/AudioInput.cpp leaves it the inputs)
        target_sources(nidiumfrontend PRIVATE AV/AudioUnit.mm)
        target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_AUDIO_AUDIOUNIT)
    elseif(NIDIUM_AUDIO_BACKEND STREQUAL "wasapi")
        target_sources(nidiumfrontend PRIVATE AV/AudioOutputWasapi.cpp)
        target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_AUDIO_WASAPI)
    elseif(NIDIUM_AUDIO_BACKEND STREQUAL "cubeb")
        target_sources(nidiumfrontend PRIVATE AV/AudioOutputCubeb.cpp)
    else()
        target_sources(nidiumfrontend PRIVATE AV/AudioOutputPortAudio.cpp)
        target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_AUDIO_PORTAUDIO)
    endif()
    target_compile_definitions(nidiumfrontend PRIVATE NIDIUM_AUDIO_ENABLED)
    target_link_libraries(nidiumfrontend PUBLIC
        dep::audio-output dep::ffmpeg)
endif()

if(NIDIUM_IOS)
    # The application of iOS : a scene of UIKit and its view (Interface/ios), no SDL. A bundle, flat as
    # iOS has them, signed without identity (what the simulator runs : a device needs a team and a profile)
    set(NIDIUM_IOS_BUNDLE_ID "org.nidium.app" CACHE STRING "iOS : the identifier of the application")
    set(app_sources
        Interface/UIInterface.cpp
        Interface/TouchScroll.cpp
        Interface/ios/NidiumTextInput.mm
        Interface/ios/NidiumView.mm
        Interface/ios/UIKitUIInterface.mm
        Interface/ios/System.mm
        Frontend/app/ios/main.mm)
    add_executable(nidium MACOSX_BUNDLE ${app_sources})
    target_include_directories(nidium PRIVATE Interface/ios)

    # An application of its own (-DNIDIUM_APP=<dir> : the directory of its NML, or what Vite built) : its files
    # are in the bundle and run at launch, the <identifier> and the <title> of its NML are the ones of the
    # bundle, its native modules (<dir>/native/*/CMakeLists.txt) are linked, its icon.png (1024 x 1024) is the
    # icon, its PrivacyInfo.xcprivacy replaces nidium's. Without it, the application runs the NML it's given
    # as argument (a development build : NIDIUM_IOS_BUNDLE_ID)
    set(NIDIUM_APP "" CACHE PATH "iOS : the directory of the application the bundle is made of (its NML and its files)")
    set(NIDIUM_APP_NML "index.nml" CACHE STRING "iOS : the NML of NIDIUM_APP that runs at launch")
    set(ios_name nidium)
    set(ios_bundle_id ${NIDIUM_IOS_BUNDLE_ID})
    set(ios_application "")
    set(ios_privacy ${CMAKE_SOURCE_DIR}/resources/ios/PrivacyInfo.xcprivacy)
    if(NIDIUM_APP)
        get_filename_component(app_dir ${NIDIUM_APP} ABSOLUTE)
        set(app_nml ${app_dir}/${NIDIUM_APP_NML})
        if(NOT EXISTS ${app_nml})
            message(FATAL_ERROR "NIDIUM_APP : ${app_nml} isn't there")
        endif()
        set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${app_nml})
        file(READ ${app_nml} nml)
        if(NOT nml MATCHES "<identifier>[ \t\r\n]*([^< \t\r\n]+)[ \t\r\n]*</identifier>")
            message(FATAL_ERROR "NIDIUM_APP : ${app_nml} has no <identifier>, which is the identifier of its bundle")
        endif()
        set(ios_bundle_id ${CMAKE_MATCH_1})
        if(NOT ios_bundle_id MATCHES "^[A-Za-z0-9.-]+$")
            message(FATAL_ERROR "NIDIUM_APP : <identifier>${ios_bundle_id}</identifier> isn't one of a bundle (letters, digits, dots and dashes)")
        endif()
        if(nml MATCHES "<title>([^<]+)</title>")
            string(STRIP "${CMAKE_MATCH_1}" ios_name)
            string(REPLACE "&" "&amp;" ios_name "${ios_name}")
        endif()
        set(ios_application "app/${NIDIUM_APP_NML}")
        if(EXISTS ${app_dir}/PrivacyInfo.xcprivacy)
            set(ios_privacy ${app_dir}/PrivacyInfo.xcprivacy)
        endif()
        # Its native modules, linked as the ones of NIDIUM_MODULES
        file(GLOB app_natives LIST_DIRECTORIES true ${app_dir}/native/*)
        foreach(module ${app_natives})
            if(EXISTS ${module}/CMakeLists.txt)
                if(CMAKE_VERSION VERSION_LESS 3.27)
                    message(FATAL_ERROR "The native modules of NIDIUM_APP need CMake 3.27 or later")
                endif()
                list(APPEND NIDIUM_MODULES ${module})
            endif()
        endforeach()
        message(STATUS "iOS application : ${ios_name} (${ios_bundle_id}), from ${app_dir}")
    endif()

    # The variables of Info.plist
    set(EXECUTABLE_NAME nidium)
    if(NIDIUM_RUST_TARGET MATCHES "sim$")
        set(ios_platform iPhoneSimulator)
    else()
        set(ios_platform iPhoneOS)
    endif()
    configure_file(${CMAKE_SOURCE_DIR}/resources/ios/Info.plist Info.plist)
    set_target_properties(nidium PROPERTIES MACOSX_BUNDLE_INFO_PLIST ${CMAKE_CURRENT_BINARY_DIR}/Info.plist)

    target_link_libraries(nidium PRIVATE nidiumfrontend
        "-framework UIKit" "-framework QuartzCore" "-framework Metal" "-framework IOSurface" "-framework CoreHaptics"
        "-framework CoreVideo" "-framework Foundation")
    # The native modules of the application (NIDIUM_MODULES) : on iOS, the only way to have native code
    nidium_link_modules(nidium)
    # Nothing loads a library there : what nothing refers to goes, and nothing is exported but main
    # (the symbols of everything were 7.4 MB of the stripped executable, which strip can't remove)
    target_link_options(nidium PRIVATE -Wl,-dead_strip -Wl,-exported_symbol,_main)

    # (The certificates of servers : src/Loop/nl_ssl.c)

    # What the bundle has besides the executable, before the signature : the privacy manifest (the reasons of
    # the APIs Apple asks them for), and the application with its icon
    set(bundle $<TARGET_BUNDLE_DIR:nidium>)
    add_custom_command(TARGET nidium POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy ${ios_privacy} ${bundle}/PrivacyInfo.xcprivacy
        VERBATIM)
    if(NIDIUM_APP)
        add_custom_command(TARGET nidium POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E rm -rf ${bundle}/app
            COMMAND ${CMAKE_COMMAND} -E copy_directory ${app_dir} ${bundle}/app
            # Built into the executable, not files of the application
            COMMAND ${CMAKE_COMMAND} -E rm -rf ${bundle}/app/native ${bundle}/app/PrivacyInfo.xcprivacy
            COMMENT "The application ${ios_name} in nidium.app"
            VERBATIM)
        if(EXISTS ${app_dir}/icon.png)
            # Its icon : an asset catalog compiled as Xcode does (actool), what it adds to Info.plist merged in
            set(catalog ${CMAKE_CURRENT_BINARY_DIR}/Assets.xcassets)
            file(WRITE ${catalog}/Contents.json "{ \"info\" : { \"author\" : \"nidium\", \"version\" : 1 } }\n")
            file(WRITE ${catalog}/AppIcon.appiconset/Contents.json "{
  \"images\" : [ { \"filename\" : \"icon.png\", \"idiom\" : \"universal\", \"platform\" : \"ios\", \"size\" : \"1024x1024\" } ],
  \"info\" : { \"author\" : \"nidium\", \"version\" : 1 }
}
")
            if(ios_platform STREQUAL "iPhoneSimulator")
                set(actool_platform iphonesimulator)
            else()
                set(actool_platform iphoneos)
            endif()
            add_custom_command(TARGET nidium POST_BUILD
                COMMAND ${CMAKE_COMMAND} -E copy ${app_dir}/icon.png ${catalog}/AppIcon.appiconset/icon.png
                COMMAND xcrun actool ${catalog} --compile ${bundle} --platform ${actool_platform}
                        --minimum-deployment-target ${CMAKE_OSX_DEPLOYMENT_TARGET} --app-icon AppIcon
                        --target-device iphone --target-device ipad
                        --output-partial-info-plist ${CMAKE_CURRENT_BINARY_DIR}/icon.plist --compress-pngs
                COMMAND /usr/libexec/PlistBuddy -c "Merge ${CMAKE_CURRENT_BINARY_DIR}/icon.plist" ${bundle}/Info.plist
                COMMAND ${CMAKE_COMMAND} -E rm -f ${bundle}/app/icon.png
                COMMENT "The icon of ${ios_name}"
                VERBATIM)
        endif()
    endif()

    # A device runs what a team signed, with a provisioning profile that lists it (Xcode makes them : the
    # wildcard one of the team does, for a development identifier). Without a profile, signed without
    # identity : what the simulator runs
    set(NIDIUM_IOS_PROFILE "" CACHE FILEPATH "iOS : the provisioning profile (.mobileprovision) a device build is signed with")
    set(NIDIUM_IOS_TEAM "" CACHE STRING "iOS : the identifier of the team of the profile")
    set(NIDIUM_IOS_SIGN_IDENTITY "Apple Development" CACHE STRING "iOS : the certificate a device build is signed with")
    if(NIDIUM_IOS_PROFILE)
        if(NOT NIDIUM_IOS_TEAM)
            message(FATAL_ERROR "iOS : NIDIUM_IOS_PROFILE needs NIDIUM_IOS_TEAM")
        endif()
        # What the profile allows : a debugger can attach to a development build, not to one signed for
        # the App Store (an identity "Apple Distribution", which refuses get-task-allow)
        if(NIDIUM_IOS_SIGN_IDENTITY MATCHES "Distribution")
            set(ios_debuggable false)
        else()
            set(ios_debuggable true)
        endif()
        set(ios_entitlements ${CMAKE_CURRENT_BINARY_DIR}/nidium.entitlements)
        file(WRITE ${ios_entitlements} "<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\"><dict>
<key>application-identifier</key><string>${NIDIUM_IOS_TEAM}.${ios_bundle_id}</string>
<key>com.apple.developer.team-identifier</key><string>${NIDIUM_IOS_TEAM}</string>
<key>get-task-allow</key><${ios_debuggable}/>
</dict></plist>
")
        add_custom_command(TARGET nidium POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E copy ${NIDIUM_IOS_PROFILE} $<TARGET_BUNDLE_DIR:nidium>/embedded.mobileprovision
            COMMAND codesign --force --sign ${NIDIUM_IOS_SIGN_IDENTITY} --entitlements ${ios_entitlements}
                    --timestamp=none $<TARGET_BUNDLE_DIR:nidium>
            COMMENT "Signing nidium.app (${NIDIUM_IOS_SIGN_IDENTITY}, team ${NIDIUM_IOS_TEAM})"
            VERBATIM)
    else()
        add_custom_command(TARGET nidium POST_BUILD
            COMMAND codesign --force --sign - --timestamp=none $<TARGET_BUNDLE_DIR:nidium>
            COMMENT "Signing nidium.app (no identity)"
            VERBATIM)
    endif()
    return()
endif()

# The application : the window and the integration with the system. The window and its
# events are made by SDL on Windows, macOS and Linux (Interface/sdl)
set(app_sources Interface/UIInterface.cpp Interface/TouchScroll.cpp Interface/sdl/SDLUIInterface.cpp)
if(APPLE)
    list(APPEND app_sources
        Frontend/app/osx/AppDelegate.mm
        Frontend/app/osx/main.mm
        Interface/osx/CocoaUIInterface.mm
        Interface/osx/DragNSView.mm
        Interface/osx/System.mm
        Interface/osx/UIConsole.mm)
    set(resources ${CMAKE_SOURCE_DIR}/resources/osx)
    set(app_resources ${resources}/nidium.icns)
    set(app_localized ${resources}/en.lproj/InfoPlist.strings)
    set_source_files_properties(${app_resources} PROPERTIES MACOSX_PACKAGE_LOCATION Resources)
    set_source_files_properties(${app_localized} PROPERTIES MACOSX_PACKAGE_LOCATION Resources/en.lproj)

    add_executable(nidium MACOSX_BUNDLE ${app_sources} ${app_resources} ${app_localized})
    target_include_directories(nidium PRIVATE Interface/osx)

    # The variables of Xcode used by Info.plist
    set(EXECUTABLE_NAME nidium)
    set(MACOSX_DEPLOYMENT_TARGET ${CMAKE_OSX_DEPLOYMENT_TARGET})
    configure_file(${resources}/Info.plist Info.plist)
    set_target_properties(nidium PROPERTIES MACOSX_BUNDLE_INFO_PLIST ${CMAKE_CURRENT_BINARY_DIR}/Info.plist)

    target_link_libraries(nidium PRIVATE nidiumfrontend)
    # Metal has no OpenGL at all
    if(NOT NIDIUM_METAL)
        target_link_libraries(nidium PRIVATE "-framework OpenGL")
    endif()
    target_link_options(nidium PRIVATE -Wl,-dead_strip)

    # macOS keeps what the user allowed an application (the files of the Desktop, the microphone) with its
    # signature : without identity that is the hash of the executable, and each build is another application
    set(NIDIUM_SIGN_IDENTITY "" CACHE STRING
        "macOS : the certificate nidium.app is signed with (\"Apple Development\"...), none by default")
    set(sign_identity -)
    if(NIDIUM_SIGN_IDENTITY)
        set(sign_identity ${NIDIUM_SIGN_IDENTITY})
        # Also when only this target is built
        add_custom_command(TARGET nidium POST_BUILD
            COMMAND codesign --force --sign ${sign_identity} --timestamp=none $<TARGET_BUNDLE_DIR:nidium>
            COMMENT "Signing nidium.app (${sign_identity})"
            VERBATIM)
    endif()

    # The rest of the bundle : the interface (a directory once compiled) and the
    # signature, which must be done last
    add_custom_command(
        OUTPUT nidium.app.stamp
        COMMAND ${CMAKE_SOURCE_DIR}/tools/osx_bundle.sh
                $<TARGET_BUNDLE_DIR:nidium> ${resources} ${CMAKE_OSX_DEPLOYMENT_TARGET} ${sign_identity}
        COMMAND ${CMAKE_COMMAND} -E touch nidium.app.stamp
        DEPENDS nidium ${CMAKE_SOURCE_DIR}/tools/osx_bundle.sh
                ${resources}/en.lproj/MainMenu.xib ${resources}/Info.plist
        COMMENT "Finishing nidium.app"
        VERBATIM)
    add_custom_target(nidium-app ALL DEPENDS nidium.app.stamp)
elseif(WIN32)
    list(APPEND app_sources
        Frontend/app/windows/main.cpp
        Interface/windows/GLWarmUp.cpp
        Interface/windows/System.cpp
        Interface/windows/WindowsUIInterface.cpp
        $<$<BOOL:${NIDIUM_D3D12}>:Interface/windows/HostBackdrop.cpp>
        # UTF-8 as code page
        Port/windows/nidium.manifest
        # The icon
        Port/windows/nidium.rc)
    # A Windows application, without console : its logs go to the terminal that
    # started it, or to the pipe or file it was given (Frontend/app/windows/main.cpp)
    add_executable(nidium WIN32 ${app_sources})
    target_include_directories(nidium PRIVATE Interface/windows)
    target_link_libraries(nidium PRIVATE nidiumfrontend dxgi dwmapi comctl32 ole32 shell32)
    if(NIDIUM_D3D12)
        # The Windows Runtime, for HostBackdrop
        target_link_libraries(nidium PRIVATE runtimeobject)
    endif()
    # A stack of 8 MB for the main thread, as the others ; main(), not WinMain()
    target_link_options(nidium PRIVATE /STACK:8388608 /ENTRY:mainCRTStartup)
else()
    list(APPEND app_sources
        Frontend/app/linux/main.cpp
        Interface/linux/System.cpp
        Interface/linux/X11UIInterface.cpp)
    add_executable(nidium ${app_sources})
    target_include_directories(nidium PRIVATE Interface/linux)

    find_package(PkgConfig REQUIRED)
    # libnotify isn't there : it's loaded when a notification is sent (Interface/linux/System.cpp)
    pkg_check_modules(GTK REQUIRED IMPORTED_TARGET gtk+-3.0 fontconfig freetype2 gl)
    target_compile_definitions(nidium PRIVATE NIDIUM_USE_GTK)
    target_link_libraries(nidium PRIVATE nidiumfrontend PkgConfig::GTK -lrt -ldl)
    # Only the shared libraries it calls, as the server
    target_link_options(nidium PRIVATE -Wl,--as-needed)
endif()

set_source_files_properties(Frontend/app/osx/AppDelegate.mm PROPERTIES
    COMPILE_DEFINITIONS NIDIUM_BUILD="${revision}")
if(NOT NIDIUM_UI_CONSOLE)
    target_compile_definitions(nidium PRIVATE NIDIUM_DISABLE_UI_CONSOLE)
endif()
if(NOT WIN32)
    # The symbols of the executable are used by the native modules
    target_link_options(nidium PRIVATE -rdynamic)
endif()
# The native modules linked into the application (NIDIUM_MODULES, cmake/NidiumModule.cmake)
nidium_link_modules(nidium)
