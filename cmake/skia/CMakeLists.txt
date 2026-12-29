# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# Build libskia.a (skia.lib) for macOS, iOS, Windows and Linux without GN, depot_tools nor
# skia's third party dependencies. The lists of files come from skia's own .gni files,
# what is built is skia_component("skia") of skia/BUILD.gn with :
#   - Ganesh on OpenGL and, on Apple platforms, on Metal (Vulkan on Linux) as GPU backends
#   - with SKIA_GRAPHITE, Graphite too : on Metal on Apple platforms, on Dawn (DAWN_SRC) elsewhere
#   - CoreText (macOS), DirectWrite (Windows) or FreeType and fontconfig (Linux) for the fonts
#   - CoreGraphics (macOS) or WIC (Windows) to decode & encode images, or the libpng,
#     libjpeg-turbo and libwebp nidium builds (Linux : IMAGES_SRC is the directory that has
#     the three)
#   - SVG (modules/svg, drawn by SkSVGDOM) with SkXMLParser_nidium.cpp instead of expat
#   - Text modules : skparagraph, skshaper (HarfBuzz, linked from dep::harfbuzz) and
#     skunicode (CoreFoundation + ICU bidi on macOS, system icu.dll on Windows, the ICU
#     of the system loaded at run time on Linux)
#   - no PDF, skottie, ...
#
# usage: cmake -G Ninja -DSKIA_SRC=path/to/skia -DHARFBUZZ_SRC=path/to/harfbuzz
#              -DICU_SRC=path/to/icu/source -DVMA_SRC=path/to/vulkanmemoryallocator (Linux)
#              -DIMAGES_SRC=path/to/the/dependencies (Linux)
#              path/to/this/dir

cmake_minimum_required(VERSION 3.20)
if(APPLE)
    project(skia C CXX OBJCXX)
else()
    project(skia C CXX)
endif()

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

set(SKIA_SRC "" CACHE PATH "Root of the skia sources")
set(HARFBUZZ_SRC "" CACHE PATH "Root of the HarfBuzz sources")
set(VMA_SRC "" CACHE PATH "Root of the sources of the Vulkan Memory Allocator (Linux)")
set(DAWN_SRC "" CACHE PATH "Root of the sources of Dawn, built in out (what Graphite draws with out of Apple platforms)")
option(SKIA_GRAPHITE "Graphite too, next to Ganesh" OFF)
set(ICU_SRC "" CACHE PATH "The source directory of ICU (only its bidi files are built)")

find_package(Python3 REQUIRED COMPONENTS Interpreter)

function(gni_sources OUT)
    execute_process(
        COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/gni_sources.py
                ${SKIA_SRC} ${ARGN}
        OUTPUT_VARIABLE list COMMAND_ERROR_IS_FATAL ANY)
    set(${OUT} ${list} PARENT_SCOPE)
endfunction()

gni_sources(SOURCES
    gn/core.gni:skia_core_sources
    gn/core.gni:skia_encode_srcs
    gn/codec.gni:skia_codec_shared
    gn/codec.gni:skia_codec_decode_bmp
    gn/effects.gni:skia_effects_sources
    gn/effects.gni:skia_colorfilters_sources
    gn/effects_imagefilters.gni:skia_effects_imagefilter_sources
    gn/pathops.gni:skia_pathops_sources
    gn/ports.gni:skia_ports_sources
    gn/utils.gni:skia_utils_private
    gn/utils.gni:skia_clipstack_utils_sources
    gn/sksl.gni:skia_sksl_core_sources
    gn/sksl.gni:skia_sksl_core_module_sources
    gn/sksl.gni:skia_sksl_tracing_sources
    gn/sksl.gni:skia_sksl_pipeline_sources
    gn/sksl.gni:skia_sksl_codegen_sources
    gn/gpu.gni:skia_shared_gpu_sources
    gn/gpu.gni:skia_ganesh_private
    gn/gpu.gni:skia_gpu_gl_private
    modules/skcms/skcms.gni:skcms_public
    modules/skcms/skcms.gni:skcms_TransformBaseline)

set(PORT_SOURCES
    src/codec/SkAndroidCodec.cpp
    src/codec/SkAndroidCodecAdapter.cpp
    src/codec/SkSampledCodec.cpp
    src/ports/SkDiscardableMemory_none.cpp
    src/ports/SkMemory_malloc.cpp
    src/sfnt/SkOTTable_name.cpp
    src/sfnt/SkOTUtils.cpp)
if(WIN32)
    # "is_win" in BUILD.gn : fontmgr_win (DirectWrite), WIC, WGL
    gni_sources(FONT_SOURCES
        gn/ports.gni:skia_ports_windows_fonts_sources
        gn/ports.gni:skia_ports_windows_sources)
    list(APPEND PORT_SOURCES
        src/gpu/ganesh/gl/win/GrGLMakeNativeInterface_win.cpp
        src/gpu/ganesh/gl/win/GrGLMakeWinInterface.cpp
        src/ports/SkImageGeneratorWIC.cpp
        src/ports/SkLog_win.cpp)
    set(ENCODER SkPngEncoder_WIC.cpp)
elseif(APPLE)
    gni_sources(FONT_SOURCES gn/ports.gni:skia_ports_fontmgr_coretext_sources)
    list(APPEND PORT_SOURCES
        src/ports/SkImageGeneratorCG.cpp
        src/ports/SkLog_stdio.cpp
        src/ports/SkOSFile_posix.cpp)
    if(CMAKE_SYSTEM_NAME STREQUAL "iOS")
        # No OpenGL there : Ganesh is only drawn with Metal
        list(APPEND PORT_SOURCES src/gpu/ganesh/gl/GrGLMakeNativeInterface_none.cpp)
    else()
        list(APPEND PORT_SOURCES src/gpu/ganesh/gl/mac/GrGLMakeNativeInterface_mac.cpp)
    endif()
    set(ENCODER SkPngEncoder_CG.cpp)
else()
    # What "skia_use_freetype", "skia_use_fontconfig", "skia_use_libpng_decode|encode",
    # "skia_use_libjpeg_turbo_decode|encode" and "skia_use_libwebp_decode|encode" add
    # (the defines they make public are in SkUserConfig.h)
    gni_sources(FONT_SOURCES
        gn/ports.gni:skia_ports_freetype_sources
        gn/ports.gni:skia_ports_fontmgr_fontconfig_sources
        gn/ports.gni:skia_ports_typeface_proxy_sources
        gn/codec.gni:skia_codec_png_base
        gn/codec.gni:skia_codec_libpng_srcs
        gn/core.gni:skia_encode_png_base
        gn/core.gni:skia_encode_libpng_srcs
        gn/core.gni:skia_encode_jpeg_srcs
        gn/core.gni:skia_encode_webp_srcs)
    list(APPEND PORT_SOURCES
        src/codec/SkJpegCodec.cpp
        src/codec/SkJpegDecoderMgr.cpp
        src/codec/SkJpegMetadataDecoderImpl.cpp
        src/codec/SkJpegSourceMgr.cpp
        src/codec/SkJpegUtility.cpp
        src/codec/SkWebpCodec.cpp
        src/gpu/ganesh/gl/glx/GrGLMakeGLXInterface.cpp
        src/gpu/ganesh/gl/glx/GrGLMakeNativeInterface_glx.cpp
        src/ports/SkLog_stdio.cpp
        src/ports/SkOSFile_posix.cpp)
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(SYSTEM REQUIRED IMPORTED_TARGET freetype2 fontconfig gl)
    set(ENCODER "")
endif()
list(TRANSFORM PORT_SOURCES PREPEND ${SKIA_SRC}/)

# SVG : "skia_enable_svg" (modules/svg), the primitive shaper (no HarfBuzz nor ICU), the
# resources of skresources and SkDOM/SkXMLWriter of src/xml. SkXMLParser.cpp needs expat :
# SkXMLParser_nidium.cpp implements the same class.
gni_sources(SVG_SOURCES
    modules/svg/svg.gni:skia_svg_renderer_sources
    modules/skshaper/skshaper.gni:skia_shaper_primitive_sources
    modules/skresources/skresources.gni:skia_skresources_sources
    gn/xml.gni:skia_xml_sources)
list(FILTER SVG_SOURCES EXCLUDE REGEX "SkXMLParser\\.cpp$")
list(APPEND SVG_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/SkXMLParser_nidium.cpp)

# The public headers change with them (SkUserConfig.h)
if(SKIA_GRAPHITE)
    add_compile_definitions(NIDIUM_GRAPHITE)
    if(NOT APPLE)
        add_compile_definitions(NIDIUM_DAWN)
    endif()
endif()

add_library(skia STATIC ${ENCODER} ${SOURCES} ${FONT_SOURCES} ${PORT_SOURCES} ${SVG_SOURCES})
if(NOT WIN32 AND NOT APPLE)
    target_include_directories(skia PRIVATE
        ${IMAGES_SRC}/libpng ${IMAGES_SRC}/libpng/out
        ${IMAGES_SRC}/libjpeg-turbo/src ${IMAGES_SRC}/libjpeg-turbo/out
        ${IMAGES_SRC}/libwebp/src
        $<TARGET_PROPERTY:PkgConfig::SYSTEM,INTERFACE_INCLUDE_DIRECTORIES>)
endif()

# The Metal backend of Ganesh (SK_METAL in SkUserConfig.h) : "skia_use_metal" in BUILD.gn
if(APPLE)
    gni_sources(METAL_SOURCES
        gn/gpu.gni:skia_shared_mtl_sources:objc
        gn/gpu.gni:skia_gpu_metal_private:objc
        gn/gpu.gni:skia_gpu_metal_cpp:objc)
    target_sources(skia PRIVATE ${METAL_SOURCES})
    target_compile_options(skia PRIVATE $<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>)
    set_target_properties(skia PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED ON)
endif()

# Graphite (SK_GRAPHITE in SkUserConfig.h) : "skia_enable_graphite" and "skia_enable_precompile" in BUILD.gn
if(SKIA_GRAPHITE)
    gni_sources(GRAPHITE_SOURCES
        gn/graphite.gni:skia_graphite_sources
        gn/graphite.gni:skia_graphite_precompile_sources
        gn/sksl.gni:skia_sksl_graphite_modules_sources)
    target_sources(skia PRIVATE ${GRAPHITE_SOURCES})
    if(APPLE)
        # Without ARC, which the files of Ganesh are built with (above)
        gni_sources(GRAPHITE_METAL_SOURCES gn/graphite.gni:skia_graphite_mtl_sources:objc)
        set_source_files_properties(${GRAPHITE_METAL_SOURCES} PROPERTIES COMPILE_OPTIONS -fno-objc-arc)
        target_sources(skia PRIVATE ${GRAPHITE_METAL_SOURCES})
    else()
        gni_sources(GRAPHITE_DAWN_SOURCES gn/graphite.gni:skia_graphite_dawn_sources)
        target_sources(skia PRIVATE ${GRAPHITE_DAWN_SOURCES})
        target_include_directories(skia PRIVATE ${DAWN_SRC}/include ${DAWN_SRC}/out/gen/include)
    endif()
endif()

# The Vulkan backend of Ganesh (SK_VULKAN in SkUserConfig.h) : "skia_use_vulkan" and "skia_use_vma" in
# BUILD.gn. The headers of Vulkan are the ones of Skia, and its functions are given by nidium. Linux
# only, as SK_VULKAN and VMA_SRC : Windows draws with OpenGL, and has no allocator to compile it with
if(NOT APPLE AND NOT WIN32)
    gni_sources(VULKAN_SOURCES
        gn/gpu.gni:skia_shared_vk_sources
        gn/gpu.gni:skia_gpu_vk_private
        gn/gpu.gni:skia_vma_sources)
    target_sources(skia PRIVATE ${VULKAN_SOURCES}
        ${SKIA_SRC}/src/gpu/vk/vulkanmemoryallocator/VulkanMemoryAllocatorWrapper.cpp)
    target_compile_definitions(skia PRIVATE SK_USE_INTERNAL_VULKAN_HEADERS)
    target_include_directories(skia PRIVATE ${SKIA_SRC}/include/third_party/vulkan ${VMA_SRC}/include)
endif()

if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    target_compile_definitions(skia PRIVATE SKCMS_DISABLE_HSW SKCMS_DISABLE_SKX)
elseif(MSVC)
    # clang-cl : the flags of "is_win" in BUILD.gn
    foreach(opt "gn/opts.gni:ml3|/arch:AVX2"
                "gn/opts.gni:ml4|/arch:AVX512"
                "modules/skcms/skcms.gni:skcms_TransformHsw|-mavx2 -mf16c"
                "modules/skcms/skcms.gni:skcms_TransformSkx|-mavx512f -mavx512dq -mavx512cd -mavx512bw -mavx512vl")
        string(REGEX MATCH "^([^|]+)\\|(.+)$" _ ${opt})
        set(flags ${CMAKE_MATCH_2})
        gni_sources(files ${CMAKE_MATCH_1})
        set_source_files_properties(${files} PROPERTIES COMPILE_FLAGS "${flags}")
        target_sources(skia PRIVATE ${files})
    endforeach()
else()
    foreach(opt "gn/opts.gni:ml3|-march=x86-64-v3"
                "gn/opts.gni:ml4|-march=x86-64-v4 -mprefer-vector-width=512"
                "modules/skcms/skcms.gni:skcms_TransformHsw|-mavx2 -mf16c"
                "modules/skcms/skcms.gni:skcms_TransformSkx|-mavx512f -mavx512dq -mavx512cd -mavx512bw -mavx512vl")
        string(REGEX MATCH "^([^|]+)\\|(.+)$" _ ${opt})
        set(flags ${CMAKE_MATCH_2})
        gni_sources(files ${CMAKE_MATCH_1})
        set_source_files_properties(${files} PROPERTIES COMPILE_FLAGS "${flags}")
        target_sources(skia PRIVATE ${files})
    endforeach()
endif()

target_compile_features(skia PRIVATE cxx_std_20)
if(MSVC)
    # clang-cl. The definitions of gn/skia/BUILD.gn for Windows
    target_compile_options(skia PRIVATE /w /GR- /EHs-c- /clang:-ffp-contract=off)
    target_compile_definitions(skia PRIVATE
        _CRT_SECURE_NO_WARNINGS _HAS_EXCEPTIONS=0 WIN32_LEAN_AND_MEAN NOMINMAX)
else()
    target_compile_options(skia PRIVATE -w -ffp-contract=off -fno-exceptions -fno-rtti
        -fvisibility=hidden -fvisibility-inlines-hidden)
endif()

# The definitions that change the public headers are in
# config/include/config/SkUserConfig.h, which replaces the one of skia and is shared with
# nidium
target_compile_definitions(skia PRIVATE
    SKIA_IMPLEMENTATION=1
    SK_GAMMA_APPLY_TO_A8
    SK_ENABLE_AVX512_OPTS
    GL_SILENCE_DEPRECATION)
target_include_directories(skia PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/config
    ${SKIA_SRC})

# Text : skparagraph, skshaper (HarfBuzz linked externally via dep::harfbuzz),
# and skunicode (CoreFoundation + ICU bidi on macOS, system icu.dll on Windows).
# Note: skia_shaper_primitive_sources is already included in SVG_SOURCES above.
gni_sources(TEXT_SOURCES
    modules/skparagraph/skparagraph.gni:skparagraph_core_sources
    modules/skshaper/skshaper.gni:skia_shaper_harfbuzz_sources
    modules/skshaper/skshaper.gni:skia_shaper_skunicode_sources
    modules/skunicode/skunicode.gni:skia_unicode_sources
    modules/skunicode/skunicode.gni:skia_unicode_icu_bidi_sources)
if(APPLE)
    # The boundaries of CoreFoundation, and the bidi files of ICU built below. Their
    # names get a suffix : V8 has a whole ICU of its own in the executable
    gni_sources(UNICODE_SOURCES
        modules/skunicode/skunicode.gni:skia_unicode_apple_sources
        modules/skunicode/skunicode.gni:skia_unicode_bidi_subset_sources)
    set(ICU_DEFINES
        U_USING_ICU_NAMESPACE=0
        U_DISABLE_RENAMING=0
        U_DISABLE_VERSION_SUFFIX=1
        U_HAVE_LIB_SUFFIX=1
        U_LIB_SUFFIX_C_NAME=_skia)
elseif(WIN32)
    gni_sources(UNICODE_SOURCES
        modules/skunicode/skunicode.gni:skia_unicode_icu_sources
        modules/skunicode/skunicode.gni:skia_unicode_bidi_full_sources)
    list(APPEND UNICODE_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/SkUnicode_icu_win.cpp)
    set(ICU_DEFINES U_USING_ICU_NAMESPACE=0 U_DISABLE_RENAMING=1)
else()
    # The ICU of the system, loaded at run time (SkUnicode_icu_runtime_linux.cpp). Only the
    # headers of ICU_SRC are used, for the types
    gni_sources(UNICODE_SOURCES
        modules/skunicode/skunicode.gni:skia_unicode_icu_sources
        modules/skunicode/skunicode.gni:skia_unicode_bidi_full_sources)
    list(APPEND UNICODE_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/SkUnicode_icu_runtime_linux.cpp)
    set(ICU_DEFINES U_USING_ICU_NAMESPACE=0)
endif()

add_library(skiatext OBJECT ${TEXT_SOURCES} ${UNICODE_SOURCES})
target_compile_features(skiatext PRIVATE cxx_std_20)
if(MSVC)
    target_compile_options(skiatext PRIVATE /w /GR- /EHs-c- /clang:-ffp-contract=off)
    target_compile_definitions(skiatext PRIVATE
        _CRT_SECURE_NO_WARNINGS _HAS_EXCEPTIONS=0 WIN32_LEAN_AND_MEAN NOMINMAX)
else()
    target_compile_options(skiatext PRIVATE -w -ffp-contract=off -fno-exceptions -fno-rtti
        -fvisibility=hidden -fvisibility-inlines-hidden)
endif()
target_compile_definitions(skiatext PRIVATE
    SKSHAPER_IMPLEMENTATION=1
    SKUNICODE_IMPLEMENTATION=1
    ${ICU_DEFINES})
target_include_directories(skiatext PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/config
    ${SKIA_SRC}
    ${SKIA_SRC}/third_party/harfbuzz
    ${HARFBUZZ_SRC}/src
    ${ICU_SRC}/common
    ${ICU_SRC}/i18n)

# third_party("icu_bidi") of skia/third_party/icu_bidi/BUILD.gn (macOS)
if(APPLE)
    set(ICU_BIDI_SOURCES cmemory.cpp cstring.cpp ubidi.cpp ubidi_props.cpp ubidiln.cpp
        ubidiwrt.cpp uchar.cpp ucptrie.cpp udataswp.cpp uinvchar.cpp ustring.cpp
        ustrtrns.cpp utf_impl.cpp utrie2.cpp utypes.cpp)
    list(TRANSFORM ICU_BIDI_SOURCES PREPEND ${ICU_SRC}/common/)
    add_library(icu_bidi OBJECT ${ICU_BIDI_SOURCES})
    target_compile_features(icu_bidi PRIVATE cxx_std_17)
    target_compile_options(icu_bidi PRIVATE -w -fvisibility=hidden -fvisibility-inlines-hidden)
    target_compile_definitions(icu_bidi PRIVATE
        U_COMMON_IMPLEMENTATION U_STATIC_IMPLEMENTATION U_I18N_IMPLEMENTATION
        ${ICU_DEFINES})
    target_include_directories(icu_bidi PRIVATE ${ICU_SRC}/common ${ICU_SRC}/i18n)
    target_sources(skia PRIVATE $<TARGET_OBJECTS:skiatext> $<TARGET_OBJECTS:icu_bidi>)
else()
    target_sources(skia PRIVATE $<TARGET_OBJECTS:skiatext>)
endif()
