# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# Build HarfBuzz as a static library from its amalgamation (src/harfbuzz.cc, one
# translation unit) : the text shaper alone, with its own Unicode tables. No
# dependency (FreeType, ICU, glib...), no integration with the text API of a system :
# the same code shapes on every platform, from the tables of the fonts that
# nidium gives it (see Graphics/TextShaper.cpp).
#
# usage: cmake -G Ninja -DHARFBUZZ_SRC=path/to/harfbuzz path/to/this/dir

cmake_minimum_required(VERSION 3.20)
project(harfbuzz CXX)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

set(HARFBUZZ_SRC "" CACHE PATH "Root of the HarfBuzz sources")

if(NOT EXISTS ${HARFBUZZ_SRC}/src/harfbuzz.cc)
    message(FATAL_ERROR "No src/harfbuzz.cc in ${HARFBUZZ_SRC}")
endif()

add_library(harfbuzz STATIC ${HARFBUZZ_SRC}/src/harfbuzz.cc)
target_compile_features(harfbuzz PRIVATE cxx_std_17)
set_target_properties(harfbuzz PROPERTIES
    CXX_EXTENSIONS OFF POSITION_INDEPENDENT_CODE ON CXX_VISIBILITY_PRESET hidden)
target_include_directories(harfbuzz PRIVATE ${HARFBUZZ_SRC}/src)

# What nidium doesn't use. The shapers of every script, the fonts of Apple (AAT)
# and the variable fonts are kept.
target_compile_definitions(harfbuzz PRIVATE
    HB_DISABLE_DEPRECATED
    HB_NO_ATEXIT
    HB_NO_BUFFER_MESSAGE
    HB_NO_BUFFER_SERIALIZE
    HB_NO_BUFFER_VERIFY
    HB_NO_COLOR
    HB_NO_DRAW
    HB_NO_PAINT
    HB_NO_GETENV
    HB_NO_SETLOCALE
    HB_NO_MATH
    HB_NO_META
    HB_NO_NAME
    HB_NO_OPEN
    HB_NO_MMAP
    HB_NO_STYLE
    HB_NO_VERTICAL
    HB_NO_LAYOUT_COLLECT_GLYPHS
    HB_NO_LAYOUT_FEATURE_PARAMS
    HB_NO_LAYOUT_UNUSED
    HB_NO_OT_FONT_GLYPH_NAMES)

# HarfBuzz uses neither exceptions nor RTTI
if(MSVC)
    # clang-cl
    target_compile_options(harfbuzz PRIVATE /w /O2 /EHs-c- /GR- /Gy /bigobj
        /FI${CMAKE_CURRENT_SOURCE_DIR}/msvc_nan.h)
    target_compile_definitions(harfbuzz PRIVATE _CRT_SECURE_NO_WARNINGS _HAS_EXCEPTIONS=0)
else()
    target_compile_options(harfbuzz PRIVATE
        -w -O2 -fno-exceptions -fno-rtti -fno-threadsafe-statics
        -ffunction-sections -fdata-sections)
endif()
