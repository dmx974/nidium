# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# The build of nidium :
#
#   cmake --preset release            Downloads and builds the dependencies (once)
#   cmake --build --preset release    bin/nidium.app and bin/nidium-server
#
# See README.md.

cmake_minimum_required(VERSION 3.25)

# Before project() : it is also the one of the dependencies. The one of iOS (18.0) is given by its presets
set(CMAKE_OSX_DEPLOYMENT_TARGET 11.0 CACHE STRING "Minimum version of macOS (or of iOS)")

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    # Optimized, with the symbols
    set(CMAKE_BUILD_TYPE RelWithDebInfo CACHE STRING "Debug or RelWithDebInfo" FORCE)
endif()

project(nidium VERSION 0.2 LANGUAGES C CXX)
if(APPLE)
    enable_language(OBJC OBJCXX)
endif()

if(CMAKE_CONFIGURATION_TYPES)
    message(FATAL_ERROR "Use a single configuration generator (Ninja), the debug and the "
        "release builds don't have the same dependencies")
endif()
# What CMake gives a release with debug information the options of MSVC for has /Ob1 : only what is declared inline is
# inlined, not the templates of the standard library nor the small functions of a file (an atomic was a call). -O2 elsewhere.
foreach(language C CXX)
    string(REPLACE "/Ob1" "/Ob2" CMAKE_${language}_FLAGS_RELWITHDEBINFO "${CMAKE_${language}_FLAGS_RELWITHDEBINFO}")
endforeach()

if(CMAKE_BUILD_TYPE STREQUAL "Debug")
    set(debug ON)
    set(bin bin-debug)
else()
    set(debug OFF)
    set(bin bin)
endif()

# iOS (the presets ios and ios-sim) : everything is cross-compiled, the dependencies included
# (cmake/Dependencies.cmake), and only the frontend is built
if(CMAKE_SYSTEM_NAME STREQUAL "iOS")
    set(NIDIUM_IOS ON)
    set(not_ios OFF)
else()
    set(NIDIUM_IOS OFF)
    set(not_ios ON)
endif()
if(APPLE AND NOT NIDIUM_IOS)
    set(macos ON)
else()
    set(macos OFF)
endif()

option(NIDIUM_FRONTEND "Build the frontend (nidium.app)" ON)
option(NIDIUM_SERVER "Build nidium-server (not on iOS)" ${not_ios})
option(NIDIUM_AUDIO "Frontend: audio and video" ON)
# What plays the sound (src/AV/AudioOutput.h) : wasapi on Windows, the AudioUnit of the system on iOS,
# cubeb elsewhere, or portaudio
if(WIN32)
    set(_default_audio_backend "wasapi")
elseif(NIDIUM_IOS)
    set(_default_audio_backend "audiounit")
else()
    set(_default_audio_backend "cubeb")
endif()
set(NIDIUM_AUDIO_BACKEND "${_default_audio_backend}" CACHE STRING "Frontend: the library of the audio output (wasapi, cubeb, portaudio ; audiounit on iOS)")
set_property(CACHE NIDIUM_AUDIO_BACKEND PROPERTY STRINGS wasapi cubeb portaudio audiounit)
# cubeb has two backends for macOS : the one in Rust, which is the one Firefox uses and the one that is
# maintained, and the older one in C++, which cubeb keeps for now and which needs neither cargo nor crates
option(NIDIUM_CUBEB_RUST "cubeb: build its backend in Rust (macOS)" ${macos})
if(NOT NIDIUM_AUDIO_BACKEND MATCHES "^(wasapi|cubeb|portaudio|audiounit)$")
    message(FATAL_ERROR "NIDIUM_AUDIO_BACKEND is wasapi, cubeb, portaudio or audiounit, not '${NIDIUM_AUDIO_BACKEND}'")
endif()
if(NIDIUM_AUDIO_BACKEND STREQUAL "wasapi" AND NOT WIN32)
    message(FATAL_ERROR "NIDIUM_AUDIO_BACKEND=wasapi is for Windows")
endif()
if(NIDIUM_AUDIO_BACKEND STREQUAL "audiounit" AND NOT NIDIUM_IOS)
    message(FATAL_ERROR "NIDIUM_AUDIO_BACKEND=audiounit is the one of iOS")
endif()
# The default on Windows : Skia draws with Graphite, on Dawn and Direct3D 12. OpenGL stays available there :
# -DNIDIUM_D3D12=OFF. A build directory configured before keeps what it had :
# cmake --preset release -UNIDIUM_D3D12 -UNIDIUM_GRAPHITE -UNIDIUM_WEBGL_ANGLE
if(WIN32)
    set(d3d12 ON)
else()
    set(d3d12 OFF)
endif()
option(NIDIUM_D3D12 "Frontend: draw with Direct3D 12 instead of OpenGL (Windows only)" ${d3d12})
if(APPLE OR NIDIUM_D3D12)
    set(webgl_angle ON)
else()
    set(webgl_angle OFF)
endif()
option(NIDIUM_WEBGL_ANGLE "WebGL contexts are GLES contexts of ANGLE : on Metal (macOS), on Direct3D 11 with NIDIUM_D3D12 (Windows), on the OpenGL ES of the system with NIDIUM_VULKAN (Linux)" ${webgl_angle})
option(NIDIUM_WEBGL "Frontend: WebGL" ON)
# The default on macOS. OpenGL (the only choice elsewhere) stays available there : -DNIDIUM_METAL=OFF,
# and -DNIDIUM_WEBGL_ANGLE=OFF for WebGL on the OpenGL of the system too, as on Linux
if(APPLE AND (NIDIUM_WEBGL_ANGLE OR NOT NIDIUM_WEBGL))
    set(metal ON)
else()
    set(metal OFF)
endif()
option(NIDIUM_METAL "Frontend: draw with Metal instead of OpenGL (macOS, and iOS where it's the only way)" ${metal})
option(NIDIUM_VULKAN "Frontend: draw with Vulkan instead of OpenGL (Linux only; WebGL then needs NIDIUM_WEBGL_ANGLE)" OFF)
# The renderer of Skia that replaces Ganesh : with Metal, and the only one with Direct3D 12
option(NIDIUM_GRAPHITE "Frontend: Skia draws with Graphite instead of Ganesh (with NIDIUM_METAL or NIDIUM_D3D12)" ${NIDIUM_D3D12})
if(NIDIUM_D3D12 AND NOT WIN32)
    message(FATAL_ERROR "NIDIUM_D3D12 is for Windows")
endif()
if(NIDIUM_D3D12 AND NOT NIDIUM_GRAPHITE)
    message(FATAL_ERROR "NIDIUM_D3D12 : Skia only draws with Direct3D 12 through Graphite (NIDIUM_GRAPHITE)")
endif()
if(NIDIUM_GRAPHITE AND NOT NIDIUM_METAL AND NOT NIDIUM_D3D12)
    message(FATAL_ERROR "NIDIUM_GRAPHITE needs NIDIUM_METAL (macOS, iOS) or NIDIUM_D3D12 (Windows)")
endif()
# WebGPU is Dawn, the implementation of Chrome : on Metal on macOS, on Direct3D 12 on Windows. Not on
# Linux yet (it needs the Vulkan backend of Dawn, and a way to give its textures to Skia)
if(APPLE OR WIN32)
    set(webgpu ON)
else()
    set(webgpu OFF)
endif()
option(NIDIUM_WEBGPU "Frontend: WebGPU (macOS and Windows)" ${webgpu})
# Stylo is the style engine of Servo and Firefox : what styles a document nidium displays itself
# (NIDIUM_DISPLAY=stylo). Its host (tools/stylo-host) is built by cargo and linked in the
# frontend. Not tried on Linux yet, and not built for iOS.
option(NIDIUM_STYLO "Frontend: the style engine of Servo, for the documents nidium displays itself" ${macos})
option(NIDIUM_UI_CONSOLE "Frontend: console window" ON)
option(NIDIUM_EMBED "Frontend: package src/Embed in the executable, instead of reading it at run time" ${NIDIUM_IOS})
option(NIDIUM_GL_DEBUG "Frontend: check the errors of OpenGL after each call" ${debug})
option(NIDIUM_SERVER_NO_FORK "Server: run the JS in the main process, to debug it" OFF)
option(NIDIUM_ASAN "Build nidium with the address sanitizer (same as NIDIUM_SANITIZE=address)" OFF)
set(NIDIUM_SANITIZE "" CACHE STRING
    "Sanitizers nidium is built with, as given to -fsanitize : address,undefined or thread. The dependencies aren't instrumented")
if(NIDIUM_ASAN AND NOT NIDIUM_SANITIZE)
    set(NIDIUM_SANITIZE address)
endif()
option(NIDIUM_UNIT_TESTS "Build the C++ unit tests (gtest)" OFF)
# For a profiler that samples (perf on Linux) to name the JS the engine compiled : run with IONPERF=func and
# PERF_SPEW_DIR=<a directory>, the engine then writes jit-<pid>.dump there as it compiles. It's another build of
# the engine, beside the one of release
option(NIDIUM_JS_PERF "The JS engine tells perf the names of the code it compiles (IONPERF=func), release only" OFF)

# The frontend looks for src/Embed next to the directory of its bundle : the
# executables must be in a directory of the root of the sources
set(NIDIUM_BIN_DIR "${CMAKE_SOURCE_DIR}/${bin}" CACHE PATH "Where the executables are built")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${NIDIUM_BIN_DIR}")

# What the headers of V8 need
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_OBJCXX_STANDARD 20)
set(CMAKE_OBJCXX_STANDARD_REQUIRED ON)
set(CMAKE_OBJCXX_EXTENSIONS OFF)

if(NIDIUM_IOS)
    if(NOT NIDIUM_FRONTEND OR NIDIUM_SERVER OR NIDIUM_UNIT_TESTS)
        message(FATAL_ERROR "iOS : only the frontend (nidium-server forks, the tests are executables)")
    endif()
    if(NOT NIDIUM_METAL OR NIDIUM_VULKAN)
        message(FATAL_ERROR "iOS : Metal only, there is no OpenGL")
    endif()
    if(NOT NIDIUM_EMBED)
        message(FATAL_ERROR "iOS : NIDIUM_EMBED, src/Embed has to be in the application")
    endif()
    if(NIDIUM_AUDIO AND NOT NIDIUM_AUDIO_BACKEND STREQUAL "audiounit")
        message(FATAL_ERROR "iOS : NIDIUM_AUDIO_BACKEND=audiounit (cubeb and PortAudio don't build for iOS)")
    endif()
    if(NIDIUM_STYLO)
        message(FATAL_ERROR "iOS : NIDIUM_STYLO isn't built there yet")
    endif()
endif()

include(cmake/Dependencies.cmake)
include(cmake/NidiumModule.cmake)
add_subdirectory(src)
if(NIDIUM_UNIT_TESTS)
    add_subdirectory(tests/gunittest)
endif()
