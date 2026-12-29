# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# The dependencies of nidium, see NidiumDependency.cmake. Each one is an archive of a
# release or of a commit, checked with its SHA-256. To update one : change its version
# (or commit) and the SHA-256 of the new archive (shasum -a 256), cmake does the rest.

include(${CMAKE_CURRENT_LIST_DIR}/NidiumDependency.cmake)

set(patches ${CMAKE_SOURCE_DIR}/patch)

# --- Tools ---------------------------------------------------------------------------

find_package(Python3 3.9 REQUIRED COMPONENTS Interpreter)

if(WIN32)
    # sh, make, patch... are the ones of MozillaBuild (NIDIUM_SHELL). Perl must be a
    # native one (Strawberry Perl) for OpenSSL, the one of MSYS gives paths it can't use.
    set(programs cargo perl nasm nmake llvm-lib)
else()
    set(programs sh make patch curl tar cargo)
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64|amd64)$" AND NIDIUM_FRONTEND)
        # Assembler of FFmpeg
        list(APPEND programs nasm)
    endif()
endif()
set(missing "")
foreach(program ${programs})
    find_program(NIDIUM_PROGRAM_${program} ${program})
    mark_as_advanced(NIDIUM_PROGRAM_${program})
    if(NOT NIDIUM_PROGRAM_${program})
        list(APPEND missing ${program})
    endif()
endforeach()
if(missing)
    list(JOIN missing ", " missing)
    message(FATAL_ERROR
        "Needed to build the dependencies of nidium, and not found: ${missing}\n"
        "cargo builds what nidium has in Rust: the TypeScript transpiler, and on macOS the host\n"
        "of Stylo and the backend of cubeb (macOS: brew install rust)\n"
        "On Windows, run cmake from the environment of tools\\windows\\devenv.cmd\n")
endif()

# The names of the static libraries
if(WIN32)
    set(lib_prefix "")
    set(lib_suffix .lib)
else()
    set(lib_prefix lib)
    set(lib_suffix .a)
endif()

# --- Environment & commands ----------------------------------------------------------

set(make "make -j${NIDIUM_JOBS}")
# The dependencies are always optimized, whatever the configuration of nidium is
set(cmake_configure "'${CMAKE_COMMAND}' -G '${CMAKE_GENERATOR}' -DCMAKE_BUILD_TYPE=Release")
if(CMAKE_MAKE_PROGRAM)
    string(APPEND cmake_configure " -DCMAKE_MAKE_PROGRAM='${CMAKE_MAKE_PROGRAM}'")
endif()
if(WIN32)
    # The C library of SpiderMonkey (the DLL one, also in debug), used by everything
    string(APPEND cmake_configure
        " -DCMAKE_POLICY_DEFAULT_CMP0091=NEW -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreadedDLL")
endif()
# What a configure script that cross-compiles is given (--host)
set(autoconf_host "")
# What the builds of Rust get in their environment besides
set(rust_ios_env "")

if(NIDIUM_IOS)
    # Everything is cross-compiled for iOS or its simulator (arm64). The compiler of each dependency is a
    # script that gives the target and the SDK to the clang of Xcode : autoconf, make, CMake and the
    # crates of Rust (the cc crate) then build for iOS without flags in CFLAGS, which the tools a build
    # makes for itself (and the crates built for the machine) would get too.
    if(CMAKE_OSX_SYSROOT MATCHES "[Ss]imulator")
        set(ios_sdk_name iphonesimulator)
        set(ios_triple arm64-apple-ios${CMAKE_OSX_DEPLOYMENT_TARGET}-simulator)
        set(NIDIUM_RUST_TARGET aarch64-apple-ios-sim)
    else()
        set(ios_sdk_name iphoneos)
        set(ios_triple arm64-apple-ios${CMAKE_OSX_DEPLOYMENT_TARGET})
        set(NIDIUM_RUST_TARGET aarch64-apple-ios)
    endif()
    execute_process(COMMAND xcrun --sdk ${ios_sdk_name} --show-sdk-path
        OUTPUT_VARIABLE ios_sdk OUTPUT_STRIP_TRAILING_WHITESPACE RESULT_VARIABLE result)
    execute_process(COMMAND xcrun --sdk ${ios_sdk_name} --find clang
        OUTPUT_VARIABLE ios_clang OUTPUT_STRIP_TRAILING_WHITESPACE)
    if(NOT result EQUAL 0 OR NOT IS_DIRECTORY "${ios_sdk}")
        message(FATAL_ERROR "The SDK ${ios_sdk_name} isn't there (the whole Xcode with its iOS platform, xcode-select)")
    endif()
    set(ios_toolchain ${NIDIUM_DEPS_DIR}/.toolchain)
    foreach(tool cc c++)
        set(compiler "${ios_clang}")
        if(tool STREQUAL "c++")
            set(compiler "${ios_clang}++")
        endif()
        file(WRITE ${ios_toolchain}/${tool}
            "#!/bin/sh\nexec '${compiler}' -target ${ios_triple} -isysroot '${ios_sdk}' \"$@\"\n")
        file(CHMOD ${ios_toolchain}/${tool} PERMISSIONS
            OWNER_READ OWNER_WRITE OWNER_EXECUTE GROUP_READ GROUP_EXECUTE WORLD_READ WORLD_EXECUTE)
    endforeach()

    # The standard library of Rust for iOS comes with rustup (the Rust of Homebrew has none) : the
    # rustc of the PATH must have it
    execute_process(COMMAND rustc --print sysroot
        OUTPUT_VARIABLE rust_sysroot OUTPUT_STRIP_TRAILING_WHITESPACE RESULT_VARIABLE result)
    if(NOT result EQUAL 0 OR NOT IS_DIRECTORY "${rust_sysroot}/lib/rustlib/${NIDIUM_RUST_TARGET}")
        message(FATAL_ERROR "The Rust of the PATH can't build for iOS : rustup target add ${NIDIUM_RUST_TARGET}\n"
            "(with the rustc and the cargo of rustup first in the PATH : the Rust of Homebrew has no such target)")
    endif()

    set(NIDIUM_DEPS_ENV
        CC=${ios_toolchain}/cc CXX=${ios_toolchain}/c++
        # The ones the crates of Rust use for what they build for the machine that builds
        HOST_CC=/usr/bin/cc HOST_CXX=/usr/bin/c++
        # For the scripts of tools/ (and in the keys of the builds : another target, another build)
        NIDIUM_IOS_TRIPLE=${ios_triple} NIDIUM_IOS_SDK=${ios_sdk} NIDIUM_RUST_TARGET=${NIDIUM_RUST_TARGET})
    string(APPEND cmake_configure " -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_SYSTEM_PROCESSOR=arm64"
        " -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_SYSROOT='${ios_sdk}'"
        " -DCMAKE_OSX_DEPLOYMENT_TARGET=${CMAKE_OSX_DEPLOYMENT_TARGET}")
    # The minimum version for rustc and the cc crate. Only theirs : the clang of Xcode builds for iOS
    # whatever it builds when it's in the environment, the tools a build makes for itself included
    set(rust_ios_env IPHONEOS_DEPLOYMENT_TARGET=${CMAKE_OSX_DEPLOYMENT_TARGET})
    set(autoconf_host " --host=aarch64-apple-darwin")
else()
    set(NIDIUM_DEPS_ENV CC=${CMAKE_C_COMPILER} CXX=${CMAKE_CXX_COMPILER})
    if(APPLE)
        set(min_version -mmacosx-version-min=${CMAKE_OSX_DEPLOYMENT_TARGET})
        list(APPEND NIDIUM_DEPS_ENV
            MACOSX_DEPLOYMENT_TARGET=${CMAKE_OSX_DEPLOYMENT_TARGET}
            CPPFLAGS=${min_version} CXXFLAGS=${min_version} LDFLAGS=${min_version})
    endif()
endif()
set(cmake_build "'${CMAKE_COMMAND}' --build . --parallel ${NIDIUM_JOBS}")

function(cmake_options out value)
    set(options "")
    foreach(option ${ARGN})
        string(APPEND options " -D${option}=${value}")
    endforeach()
    set(${out} "${options}" PARENT_SCOPE)
endfunction()

# --- Network (src/Loop) ---------------------------------------------------------------

set(zlib_url https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.gz)
set(zlib_sha256 02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584)
if(WIN32)
    set(zlib_library out/libzs.lib)
    nidium_dependency(zlib VERSION 1.4
        URL ${zlib_url}
        SHA256 ${zlib_sha256}
        BUILD_DIR out
        BUILD "${cmake_configure} -DZLIB_BUILD_SHARED=OFF -DZLIB_BUILD_TESTING=OFF -DZLIB_INSTALL=OFF .."
              "${cmake_build}"
        INCLUDES .
        LIBRARIES ${zlib_library})
else()
    set(zlib_library libz.a)
    nidium_dependency(zlib VERSION 1.4
        URL ${zlib_url}
        SHA256 ${zlib_sha256}
        BUILD "./configure --static"
              "${make}"
        INCLUDES .
        LIBRARIES ${zlib_library})
endif()

# Compression of the "tcp-lz4" sockets
set(lz4_url https://github.com/lz4/lz4/releases/download/v1.10.0/lz4-1.10.0.tar.gz)
set(lz4_sha256 537512904744b35e232912055ccf8ec66d768639ff3abe5788d90d792ec5f48b)
if(WIN32)
    nidium_dependency(lz4 VERSION 1.10.0
        URL ${lz4_url}
        SHA256 ${lz4_sha256}
        BUILD_DIR out
        BUILD "${cmake_configure} -DLZ4_BUILD_CLI=OFF -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON ../build/cmake"
              "${cmake_build}"
        INCLUDES lib
        LIBRARIES out/lz4.lib)
else()
    nidium_dependency(lz4 VERSION 1.10.0
        URL ${lz4_url}
        SHA256 ${lz4_sha256}
        BUILD "${make} -C lib liblz4.a"
        INCLUDES lib
        LIBRARIES lib/liblz4.a)
endif()

set(cares_url https://github.com/c-ares/c-ares/releases/download/v1.34.9/c-ares-1.34.9.tar.gz)
set(cares_sha256 9364b70a12eb59a06830fb488d9357f90100dff0d98b23ea3593a183d43e6f2f)
if(WIN32)
    nidium_dependency(c-ares VERSION 1.34.9
        URL ${cares_url}
        SHA256 ${cares_sha256}
        BUILD_DIR out
        BUILD "${cmake_configure} -DCARES_STATIC=ON -DCARES_SHARED=OFF -DCARES_BUILD_TOOLS=OFF -DCARES_INSTALL=OFF .."
              "${cmake_build}"
        INCLUDES include out
        LIBRARIES out/lib/cares.lib
        LINK ws2_32 advapi32 iphlpapi)
    target_compile_definitions(dep::c-ares INTERFACE CARES_STATICLIB)
else()
    nidium_dependency(c-ares VERSION 1.34.9
        URL ${cares_url}
        SHA256 ${cares_sha256}
        BUILD "./configure --enable-shared=no --disable-tests${autoconf_host}"
              "${make}"
        INCLUDES include
        LIBRARIES src/lib/.libs/libcares.a)
endif()
if(APPLE)
    target_link_libraries(dep::c-ares INTERFACE -lresolv)
endif()

# no-deprecated : only the current API is built, see OPENSSL_NO_DEPRECATED
set(openssl_options "no-shared no-tests no-docs no-deprecated")
set(openssl_url https://github.com/openssl/openssl/releases/download/openssl-4.1.1/openssl-4.1.1.tar.gz)
set(openssl_sha256 cb6a1080edd2f71fd0cf785d57df479fe67998aa166151f407cb50e50db8fc62)
if(WIN32)
    # The perl of Windows (not the one of MozillaBuild) and the makefile of nmake
    nidium_dependency(openssl VERSION 4.1.1
        URL ${openssl_url}
        SHA256 ${openssl_sha256}
        BUILD "'${NIDIUM_PROGRAM_perl}' Configure VC-WIN64A ${openssl_options}"
              "nmake -nologo build_libs"
        INCLUDES include
        LIBRARIES libssl.lib libcrypto.lib
        LINK ws2_32 crypt32 user32 advapi32)
else()
    if(NOT APPLE)
        string(APPEND openssl_options " -fPIC")
    endif()
    # Its target, where it isn't the machine that builds (the compiler is the one of NIDIUM_DEPS_ENV)
    set(openssl_target "")
    if(NIDIUM_IOS AND NIDIUM_RUST_TARGET MATCHES "sim$")
        set(openssl_target "iossimulator-arm64-xcrun ")
    elseif(NIDIUM_IOS)
        set(openssl_target "ios64-xcrun ")
    endif()
    nidium_dependency(openssl VERSION 4.1.1
        URL ${openssl_url}
        SHA256 ${openssl_sha256}
        BUILD "./Configure ${openssl_target}${openssl_options}"
              "${make} build_libs"
        INCLUDES include
        LIBRARIES libssl.a libcrypto.a)
endif()

# --- Core ----------------------------------------------------------------------------

# V8 has no release and no archive : fetch.sh gets a commit with git (the branch of Chrome 159,
# as Skia, ANGLE and Dawn) and what its DEPS file names of the other repositories, build.sh
# builds it with its own build files (GN) and the compiler of the system. The debug
# configuration of nidium has a debug build of the engine : the checks of its API.
set(v8 ${CMAKE_SOURCE_DIR}/tools/v8)
if(NIDIUM_IOS AND NIDIUM_RUST_TARGET MATCHES "sim$")
    # For iOS : without anything that compiles to machine code, see build.sh
    set(v8_variant ios-sim)
elseif(NIDIUM_IOS)
    set(v8_variant ios)
elseif(CMAKE_BUILD_TYPE STREQUAL "Debug")
    set(v8_variant debug)
else()
    set(v8_variant release)
endif()
nidium_dependency(v8 VERSION 15.9.128
    FETCH "'${v8}/fetch.sh' ac27cdef9f6b34eb0df0842974001cc4fcca4dbc"
    FETCH_WATCH ${v8}/fetch.sh
    PATCHES ${patches}/v8_sha256.patch
    VARIANT ${v8_variant}
    BUILD "'${v8}/build.sh' ${v8_variant}"
    WATCH ${v8}/build.sh ${v8}/cc.sh
    # The second one has v8-gn.h : what the library was built with, for its headers
    INCLUDES include out/${v8_variant}/gen/include
    LIBRARIES out/${v8_variant}/obj/${lib_prefix}v8_monolith${lib_suffix})
target_compile_definitions(dep::v8 INTERFACE V8_GN_HEADER)
if(APPLE)
    # The time zones of abseil, which comes with V8
    target_link_libraries(dep::v8 INTERFACE "-framework CoreFoundation")
    if(NIDIUM_IOS)
        # From iOS 17.4 V8 calls the write protection of the code of BrowserEngineCore (a framework of
        # the SDK). Without JIT it makes no code, but it links them
        target_link_libraries(dep::v8 INTERFACE "-framework BrowserEngineCore")
    endif()
elseif(WIN32)
    # What the library doesn't name itself (/DEFAULTLIB): the symbols of the stack
    # traces, and timeGetTime()
    target_link_libraries(dep::v8 INTERFACE winmm dbghelp)
else()
    target_link_libraries(dep::v8 INTERFACE -lpthread -ldl -latomic)
endif()

cmake_options(leveldb_options OFF
    LEVELDB_BUILD_TESTS LEVELDB_BUILD_BENCHMARKS LEVELDB_INSTALL
    HAVE_SNAPPY HAVE_CRC32C HAVE_TCMALLOC BUILD_SHARED_LIBS)
nidium_dependency(leveldb VERSION 1.23
    URL https://github.com/google/leveldb/archive/99b3c03b3284f5886f9ef9a4ef703d57373e61be.tar.gz
    SHA256 bc87b9bbc5674c91246a89813355e78401759761342cc049e1c3d56350a8a9d1
    BUILD_DIR out
    BUILD "${cmake_configure} -DCMAKE_POLICY_VERSION_MINIMUM=3.5 ${leveldb_options} .."
          "${cmake_build} --target leveldb"
    INCLUDES include
    LIBRARIES out/${lib_prefix}leveldb${lib_suffix})

# The parser of HTTP : its release branch has the generated sources, which are
# compiled in libnidiumcore
nidium_dependency(llhttp VERSION 9.5.0
    URL https://github.com/nodejs/llhttp/archive/ef74aca5c673d6f682214a63ec9f5d23aff977f4.tar.gz
    SHA256 00f3865dca2eefc444a0ba8fa030bc91a0b314e1de79b0463429261f41252822
    INCLUDES include
    FILES src/api.c src/http.c src/llhttp.c)

# The parser of URLs (the one of Node, https://github.com/ada-url/ada) : the
# two files of its releases, also compiled in libnidiumcore
nidium_dependency(ada VERSION 4.1.1
    URL https://github.com/ada-url/ada/releases/download/v4.1.1/singleheader.zip
    SHA256 d87de673260243306f2a20d3a761de7cca8119b9491ac6b4ccdb3c88d731ef5c
    INCLUDES .
    FILES ada.cpp)

# Also compiled in libnidiumcore
nidium_dependency(jsoncpp VERSION 1.9.8
    URL https://github.com/open-source-parsers/jsoncpp/archive/8519b8381f3c741ad1421f88237b1deda0b11412.tar.gz
    SHA256 d9008556c83a4be2827e126643e5037a09dede2f6c312bd6a8da7a7d3b1d0298
    BUILD "'${Python3_EXECUTABLE}' amalgamate.py"
    INCLUDES dist
    FILES dist/jsoncpp.cpp)

if(NIDIUM_UNIT_TESTS)
    # googletest and the tests share the code of the standard containers (a std::vector<int> of a
    # test is the one googletest uses), and the address sanitizer changes it : both are built with it.
    set(gtest_out out)
    set(gtest_variant "")
    set(gtest_flags "")
    if(NIDIUM_SANITIZE MATCHES "address")
        set(gtest_out out-asan)
        set(gtest_variant VARIANT asan)
        set(gtest_flags " -DCMAKE_CXX_FLAGS=-fsanitize=address")
    endif()
    nidium_dependency(gtest VERSION 1.17.0
        URL https://github.com/google/googletest/releases/download/v1.17.0/googletest-1.17.0.tar.gz
        SHA256 65fab701d9829d38cb77c14acdc431d2108bfdbf8979e40eb8ae567edf10b27c
        ${gtest_variant}
        BUILD_DIR ${gtest_out}
        BUILD "${cmake_configure}${gtest_flags} -DBUILD_GMOCK=OFF -DINSTALL_GTEST=OFF -Dgtest_force_shared_crt=ON .."
              "${cmake_build}"
        INCLUDES googletest/include
        LIBRARIES ${gtest_out}/lib/${lib_prefix}gtest_main${lib_suffix} ${gtest_out}/lib/${lib_prefix}gtest${lib_suffix})
endif()

if(NOT NIDIUM_FRONTEND)
    return()
endif()

# --- Frontend ------------------------------------------------------------------------

nidium_dependency(rapidxml VERSION 1.13
    URL https://downloads.sourceforge.net/project/rapidxml/rapidxml/rapidxml%201.13/rapidxml-1.13.zip
    SHA256 c3f0b886374981bb20fabcf323d755db4be6dba42064599481da64a85f5b3571
    PATCHES ${patches}/rapidxml.patch ${patches}/rapidxml_nml2.patch ${patches}/rapidxml_nested_template.patch
    INCLUDES .)

# cmake/harfbuzz : the shaper alone, from its amalgamation (used by both Graphics/TextShaper.cpp
# and Skia's skshaper/skparagraph)
nidium_dependency(harfbuzz VERSION 15.2.0
    URL https://github.com/harfbuzz/harfbuzz/releases/download/15.2.0/harfbuzz-15.2.0.tar.xz
    SHA256 e2ec49090744383cdbe7df808c1cedaafba06a97be8dc4211fe546ba585f12cb
    BUILD_DIR out
    BUILD "${cmake_configure} -DHARFBUZZ_SRC='${NIDIUM_DEPS_DIR}/harfbuzz' '${CMAKE_SOURCE_DIR}/cmake/harfbuzz'"
          "${cmake_build}"
    WATCH ${CMAKE_SOURCE_DIR}/cmake/harfbuzz
    INCLUDES src
    LIBRARIES out/${lib_prefix}harfbuzz${lib_suffix})

# The allocator of the Vulkan backend of Skia (Linux), at the commit Skia m159 uses : a header,
# cmake/skia compiles it in libskia.a
set(skia_vulkan)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    nidium_dependency(vulkanmemoryallocator VERSION eb744ea7
        URL https://github.com/GPUOpen-LibrariesAndSDKs/VulkanMemoryAllocator/archive/eb744ea7a2b17040121b4bbb4d6f9e8a77e3cae7.tar.gz
        SHA256 882fcdc62506062c8f7b1e05194ac9d71b7df52ddf10d51d6bd31ce1eb8717a2)
    set(skia_vulkan vulkanmemoryallocator)
endif()

# Skia and ANGLE : the same branch of Chrome (m159 is chromium/8154), from their mirrors
# on GitHub because the archives of googlesource.com aren't stable.
set(skia_url https://github.com/google/skia/archive/0cd6a16081498b2188f2ddb680e7d17f2e951fe5.tar.gz)
set(skia_sha256 7b00ec4c7dfd46a070572df7a5b397a569641bceb36c7c009d1a800e8ee79480)
# With the address sanitizer the headers of Skia add a member to its arrays
# (SK_SANITIZE_ADDRESS) : nidium needs a Skia built with it too, kept next to the
# normal one.
set(skia_out out/Static)
set(skia_variant "")
set(skia_flags "")
if(NIDIUM_SANITIZE MATCHES "address")
    set(skia_out out/Static-asan)
    set(skia_variant VARIANT asan)
    foreach(lang C CXX OBJC OBJCXX)
        string(APPEND skia_flags " -DCMAKE_${lang}_FLAGS=-fsanitize=address")
    endforeach()
endif()
set(skia_patches ${patches}/skia_tokenizer.patch)
set(skia_images "")
if(NIDIUM_IOS)
    # What AppKit brings on macOS : fonts, images
    set(skia_link "-framework Metal" "-framework Foundation" "-framework CoreText" "-framework CoreGraphics"
        "-framework ImageIO" "-framework CoreFoundation" "-framework MobileCoreServices")
elseif(APPLE)
    set(skia_link "-framework Metal" "-framework Foundation")
elseif(WIN32)
    # DirectWrite is loaded at run time, WIC is created by COM
    set(skia_link opengl32 ole32 oleaut32 user32 usp10)
    list(APPEND skia_patches ${patches}/skia_windows.patch)
else()
    # The libraries Skia decodes and encodes images with on Linux (CoreGraphics does it on macOS).
    # Not the ones of the system : their names differ from a distribution to the other
    # (libjpeg.so.8 for Debian and Ubuntu, libjpeg.so.62 for the others), and an executable
    # linked with one doesn't start where the other is.
    set(image_options "-DCMAKE_POSITION_INDEPENDENT_CODE=ON -DBUILD_SHARED_LIBS=OFF")
    nidium_dependency(libpng VERSION 1.6.59
        URL https://github.com/pnggroup/libpng/archive/cd952f49f95bb27154ae77dbb103032d95f6e580.tar.gz
        SHA256 ef1bccad2b2a58eb3c09e06ffe3b72b8604abda8b5011e4c4bb5391989040f26
        DEPENDS zlib
        BUILD_DIR out
        BUILD "${cmake_configure} ${image_options} -DPNG_SHARED=OFF -DPNG_TESTS=OFF -DPNG_TOOLS=OFF -DZLIB_INCLUDE_DIR='${NIDIUM_DEPS_DIR}/zlib' -DZLIB_LIBRARY='${NIDIUM_DEPS_DIR}/zlib/libz.a' .."
              "${cmake_build} --target png_static"
        INCLUDES . out
        LIBRARIES out/libpng16.a
        LINK dep::zlib -lm)
    nidium_dependency(libjpeg-turbo VERSION 3.2.2
        URL https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.2.2/libjpeg-turbo-3.2.2.tar.gz
        SHA256 6d47c2b56790451c118a7a5d6a905c7a0f0ca51ba7adeaf5321f576d95ed385a
        BUILD_DIR out
        BUILD "${cmake_configure} ${image_options} -DENABLE_SHARED=OFF -DWITH_TURBOJPEG=OFF -DWITH_TOOLS=OFF -DWITH_TESTS=OFF .."
              "${cmake_build} --target jpeg-static"
        INCLUDES src out
        LIBRARIES out/libjpeg.a)
    cmake_options(webp_options OFF
        WEBP_BUILD_ANIM_UTILS WEBP_BUILD_CWEBP WEBP_BUILD_DWEBP WEBP_BUILD_GIF2WEBP WEBP_BUILD_IMG2WEBP
        WEBP_BUILD_VWEBP WEBP_BUILD_WEBPINFO WEBP_BUILD_WEBPMUX WEBP_BUILD_EXTRAS)
    nidium_dependency(libwebp VERSION 1.6.0
        URL https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz
        SHA256 e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564
        BUILD_DIR out
        BUILD "${cmake_configure} ${image_options} ${webp_options} .."
              "${cmake_build}"
        INCLUDES src
        LIBRARIES out/libwebpmux.a out/libwebpdemux.a out/libwebp.a out/libsharpyuv.a
        LINK -lm)
    set(skia_images libpng libjpeg-turbo libwebp)

    # What cmake/skia builds it with on Linux besides : FreeType and fontconfig for the
    # fonts, GLX for OpenGL, and the ICU of the system, which it loads (dlopen)
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(SKIA_SYSTEM REQUIRED IMPORTED_TARGET freetype2 fontconfig gl)
    set(skia_link dep::libpng dep::libjpeg-turbo dep::libwebp PkgConfig::SKIA_SYSTEM ${CMAKE_DL_LIBS})
endif()
# cmake/skia replaces GN : no depot_tools, no third party sources.
# The ICU whose bidi files it compiles (macOS), or whose headers it reads (Windows, Linux :
# the library is the one of the system), is the one that comes with V8 (third_party/icu,
# the ICU of Chromium, which is also the one Skia's own build takes). Fetched above ; not a
# dependency of the build, which would build Skia again for each variant of V8
string(CONCAT skia_text " -DHARFBUZZ_SRC='${NIDIUM_DEPS_DIR}/harfbuzz'"
    " -DICU_SRC='${NIDIUM_DEPS_DIR}/v8/third_party/icu/source'")
if(skia_vulkan)
    string(APPEND skia_text " -DVMA_SRC='${NIDIUM_DEPS_DIR}/vulkanmemoryallocator'")
endif()
if(skia_images)
    string(APPEND skia_text " -DIMAGES_SRC='${NIDIUM_DEPS_DIR}'")
endif()
# With Graphite it's another library, in a directory of its own (skia-graphite) : its sources have two patches more,
# and a build with Ganesh can be next to it. dep::skia is the one nidium is built with
set(skia_name skia)
set(skia_depends harfbuzz ${skia_vulkan} ${skia_images})
if(NIDIUM_FRONTEND AND NIDIUM_GRAPHITE)
    set(skia_name skia-graphite)
    string(APPEND skia_text " -DSKIA_GRAPHITE=ON")
    list(APPEND skia_patches ${patches}/skia_graphite_dependencies.patch
                             ${patches}/skia_graphite_small_paths.patch)
    if(NIDIUM_D3D12)
        # Its headers, built (webgpu.h is generated)
        string(APPEND skia_text " -DDAWN_SRC='${NIDIUM_DEPS_DIR}/dawn'")
        list(APPEND skia_depends dawn)
    endif()
endif()
macro(nidium_skia)
    nidium_dependency(${skia_name} VERSION m159
        URL ${skia_url}
        SHA256 ${skia_sha256}
        PATCHES ${skia_patches}
        ${skia_variant}
        BUILD_DIR ${skia_out}
        BUILD "${cmake_configure}${skia_flags} -DSKIA_SRC='${NIDIUM_DEPS_DIR}/${skia_name}'${skia_text} '${CMAKE_SOURCE_DIR}/cmake/skia'"
              "${cmake_build}"
        DEPENDS ${skia_depends}
        WATCH ${CMAKE_SOURCE_DIR}/cmake/skia
        LIBRARIES ${skia_out}/${lib_prefix}skia${lib_suffix}
        LINK ${skia_link})
    # The first directory has the SkUserConfig.h of nidium, which replaces the one of Skia
    target_include_directories(dep::${skia_name} INTERFACE
        ${CMAKE_SOURCE_DIR}/cmake/skia/config ${NIDIUM_DEPS_DIR}/${skia_name})
    if(NOT skia_name STREQUAL "skia")
        add_library(dep::skia INTERFACE IMPORTED GLOBAL)
        target_link_libraries(dep::skia INTERFACE dep::${skia_name})
        target_compile_definitions(dep::skia INTERFACE NIDIUM_GRAPHITE)
        if(NIDIUM_D3D12)
            target_compile_definitions(dep::skia INTERFACE NIDIUM_DAWN)
            target_link_libraries(dep::skia INTERFACE dep::dawn)
        endif()
    endif()
endmacro()
# On Dawn it's built after it (below)
if(NOT (NIDIUM_FRONTEND AND NIDIUM_D3D12))
    nidium_skia()
endif()

# The shader translator, and the GLES implementation (EGL_Xxx() and GL_Xxx() functions, with a
# WebGL mode) : on Metal on macOS, on the OpenGL ES of the system on Linux, see cmake/angle
#
# With the address sanitizer, ANGLE is built with it too : the containers of the C++
# library are annotated by the code that fills them, and the functions of
# std::vector<> of nidium and ANGLE are the same ones once linked ("container-overflow"
# reported in EGL_Initialize() otherwise).
set(angle_out out/Release)
set(angle_variant)
set(angle_flags)
if(NIDIUM_FRONTEND AND "${NIDIUM_SANITIZE}" MATCHES "address")
    set(angle_out out/Release-asan)
    set(angle_variant VARIANT asan)
    foreach(lang C CXX OBJCXX)
        string(APPEND angle_flags " -DCMAKE_${lang}_FLAGS=-fsanitize=address")
    endforeach()
endif()
if(NIDIUM_IOS)
    set(angle_metal ${angle_out}/libangle_metal.a)
    set(angle_metal_includes ${angle_out}/include)
    set(angle_link LINK "-framework Metal" "-framework IOSurface" "-framework QuartzCore"
                        "-framework UIKit")
elseif(APPLE)
    set(angle_metal ${angle_out}/libangle_metal.a)
    set(angle_metal_includes ${angle_out}/include)
    set(angle_link LINK "-framework Metal" "-framework IOSurface" "-framework QuartzCore"
                        "-framework Cocoa" "-framework IOKit")
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    # The GLES implementation on the OpenGL ES of the system, whose EGL it loads (dlopen)
    set(angle_metal ${angle_out}/libangle_gl.a)
    set(angle_metal_includes ${angle_out}/include)
    set(angle_link LINK ${CMAKE_DL_LIBS})
else()
    set(angle_metal)
    set(angle_metal_includes)
    set(angle_link)
endif()
# With Direct3D 12 the contexts are the ones of ANGLE, on Direct3D 11 : in a directory of its own (its sources have a
# patch), as the Skia of Graphite. NIDIUM_ANGLE_DIR is where the sources of the one that is used are
set(angle_name angle)
set(angle_patches)
if(NIDIUM_FRONTEND AND NIDIUM_D3D12)
    set(angle_name angle-d3d11)
    set(angle_patches PATCHES ${patches}/angle_d3d_opaque_surface.patch)
    string(APPEND angle_flags " -DANGLE_D3D11=ON")
    set(angle_metal ${angle_out}/angle_d3d11.lib)
    set(angle_metal_includes ${angle_out}/include)
    set(angle_link LINK d3d11 dxgi dxguid user32 gdi32 setupapi synchronization)
endif()
set(NIDIUM_ANGLE_DIR ${NIDIUM_DEPS_DIR}/${angle_name})
nidium_dependency(${angle_name} VERSION chromium/8154
    URL https://github.com/google/angle/archive/a7c669049dfa4981aa817c3132148d7e765645e2.tar.gz
    SHA256 7f361057b062512e26ab17a5b0a2f1b6d4a7003c76cbeab02fd504c28bec7090
    ${angle_patches}
    BUILD_DIR ${angle_out}
    BUILD "${cmake_configure}${angle_flags} -DANGLE_SRC='${NIDIUM_ANGLE_DIR}' -DZLIB_INCLUDE='${NIDIUM_DEPS_DIR}/zlib' '${CMAKE_SOURCE_DIR}/cmake/angle'"
          "${cmake_build}"
    DEPENDS zlib
    WATCH ${CMAKE_SOURCE_DIR}/cmake/angle
    ${angle_variant}
    INCLUDES include ${angle_metal_includes}
    LIBRARIES ${angle_metal} ${angle_out}/${lib_prefix}translator${lib_suffix}
              ${angle_out}/${lib_prefix}preprocessor${lib_suffix}
              ${angle_out}/${lib_prefix}angle_common${lib_suffix}
    ${angle_link})
if(NOT angle_name STREQUAL "angle")
    add_library(dep::angle INTERFACE IMPORTED GLOBAL)
    target_link_libraries(dep::angle INTERFACE dep::${angle_name})
endif()

# WebGPU : Dawn, at the head of its branch for the release of Chrome that Skia and ANGLE
# are the ones of (chromium/8154, Chrome 159). Fetched with git (tools/dawn/fetch.sh) :
# it has no archive, and its third party sources are other repositories. Built with its
# own CMake files as one static library (Tint, the WGSL compiler, and abseil are in it),
# with the backend of the platform only, Metal on macOS and Direct3D 12 on Windows : no
# SPIR-V, no other shading language, no tool. On Windows its shaders are compiled by FXC, the
# d3dcompiler_47.dll of the system : DXC, the compiler Chrome ships, isn't built.
# Its abseil gets a namespace of its own (absl::dawn_absl) : V8 has abseil too, another
# build of the same names, and the linker would keep one function of each for both
# (the baseline compiler of V8 then crashed in a hash table of the other).
if(NIDIUM_FRONTEND AND (NIDIUM_WEBGPU OR NIDIUM_D3D12))
    if(NOT APPLE AND NOT WIN32)
        message(FATAL_ERROR "NIDIUM_WEBGPU is for macOS and Windows")
    endif()
    cmake_options(dawn_off OFF
        DAWN_ENABLE_NULL DAWN_ENABLE_VULKAN DAWN_ENABLE_DESKTOP_GL DAWN_ENABLE_OPENGLES
        DAWN_ENABLE_WEBGPU_ON_WEBGPU DAWN_ENABLE_SPIRV_VALIDATION DAWN_BUILD_SAMPLES
        DAWN_BUILD_TESTS DAWN_BUILD_PROTOBUF DAWN_USE_GLFW DAWN_ENABLE_INSTALL DAWN_ENABLE_PIC
        DAWN_FETCH_DEPENDENCIES
        TINT_BUILD_TESTS TINT_BUILD_CMD_TOOLS TINT_BUILD_SPV_READER TINT_BUILD_SPV_WRITER
        TINT_BUILD_GLSL_WRITER TINT_BUILD_GLSL_VALIDATOR TINT_BUILD_HLSL_WRITER
        TINT_BUILD_IR_BINARY BUILD_SHARED_LIBS)
    cmake_options(dawn_on ON DAWN_ENABLE_METAL TINT_BUILD_WGSL_READER TINT_BUILD_MSL_WRITER)
    set(dawn ${CMAKE_SOURCE_DIR}/tools/dawn)
    if(APPLE)
        if(NIDIUM_IOS)
            set(dawn_link "-framework Metal" "-framework IOSurface" "-framework QuartzCore" "-framework UIKit")
            # Dawn gives no vendor to a GPU of iOS (0, no name, and none of what it does for Apple's GPUs) : every
            # one is Apple's. Only on iOS, so that the desktop doesn't fetch and build Dawn again for nothing
            set(dawn_patches PATCHES ${patches}/dawn_ios_vendor.patch)
        else()
            set(dawn_link "-framework Metal" "-framework IOSurface" "-framework QuartzCore"
                "-framework Cocoa" "-framework IOKit")
            set(dawn_patches "")
        endif()
        nidium_dependency(dawn VERSION chromium/8154
            FETCH "'${dawn}/fetch.sh' 0628d9c29036aa59b0a6a27b9586ae8bf5340719"
            FETCH_WATCH ${dawn}/fetch.sh
            ${dawn_patches}
            BUILD_DIR out
            BUILD "perl -pi -e 's/^(#define ABSL_OPTION_USE_INLINE_NAMESPACE) 0/$1 1/' ../third_party/abseil-cpp/absl/base/options.h"
                  "perl -pi -e 's/^(#define ABSL_OPTION_INLINE_NAMESPACE_NAME) head/$1 dawn_absl/' ../third_party/abseil-cpp/absl/base/options.h"
                  "${cmake_configure} ${dawn_off} ${dawn_on} -DDAWN_BUILD_MONOLITHIC_LIBRARY=STATIC .."
                  "${cmake_build} --target webgpu_dawn"
            INCLUDES include out/gen/include
            LIBRARIES out/src/dawn/native/libwebgpu_dawn.a
            FILES src/dawn/dawn.json third_party/gpuweb/webgpu.idl
            LINK ${dawn_link})
    else()
        # The Direct3D 12 backend is written for the headers of a recent Windows SDK (the feature
        # structures and the shader models that came since) : the ones Microsoft publishes apart
        # are given to Dawn before the ones of the SDK, which then can be an older one (10.0.20348,
        # the one of the Build Tools). Only declarations : what an older Windows doesn't know
        # is asked at run time and refused there.
        nidium_dependency(directx-headers VERSION 1.721.2
            URL https://github.com/microsoft/DirectX-Headers/archive/6064ae312901a77e8700e84a2341470d050fcbca.tar.gz
            SHA256 65419b6c8af46d2a8d7db65769cb6bc3c60e02dc0cf9d6f25b437d825778cceb
            INCLUDES include/directx)
        set(dawn_directx "-DCMAKE_CXX_STANDARD_INCLUDE_DIRECTORIES='${NIDIUM_DEPS_DIR}/directx-headers/include/directx'")
        # sed and not perl : the one of Windows is a native Perl, which doesn't edit in place without a backup
        # DAWN_SUPPORTS_CXX_MODULES is what Dawn finds out by compiling a module : clang-cl compiles
        # one, and CMake then refuses the target made of it (it can't scan what clang-cl imports)
        cmake_options(dawn_win_off OFF
            DAWN_ENABLE_METAL DAWN_ENABLE_D3D11 DAWN_USE_BUILT_DXC DAWN_USE_WINDOWS_UI TINT_BUILD_MSL_WRITER
            DAWN_SUPPORTS_CXX_MODULES)
        # DAWN_FORCE_SYSTEM_COMPONENT_LOAD : the libraries Dawn loads (d3d12, dxgi, d3dcompiler_47) are
        # the ones of System32, which Windows keeps up to date. Without it Dawn wants the
        # d3dcompiler_47.dll of the SDK next to the executable, and the one of the SDK of the
        # Build Tools is from 2021 : nothing has to be shipped with nidium this way.
        cmake_options(dawn_win_on ON DAWN_ENABLE_D3D12 DAWN_FORCE_SYSTEM_COMPONENT_LOAD
            TINT_BUILD_WGSL_READER TINT_BUILD_HLSL_WRITER)
        nidium_dependency(dawn VERSION chromium/8154
            FETCH "'${dawn}/fetch.sh' 0628d9c29036aa59b0a6a27b9586ae8bf5340719"
            FETCH_WATCH ${dawn}/fetch.sh
            # A device that was removed gives back what it has of Direct3D 12 when it's destroyed, whatever still
            # refers to it : no other one can be made before (UIInterface::recoverDevice())
            PATCHES ${patches}/dawn_d3d12_lost_device.patch
            BUILD_DIR out
            BUILD "sed -i -E 's/^(#define ABSL_OPTION_USE_INLINE_NAMESPACE) 0/\\1 1/' ../third_party/abseil-cpp/absl/base/options.h"
                  "sed -i -E 's/^(#define ABSL_OPTION_INLINE_NAMESPACE_NAME) head/\\1 dawn_absl/' ../third_party/abseil-cpp/absl/base/options.h"
                  "${cmake_configure} ${dawn_off} ${dawn_win_off} ${dawn_win_on} ${dawn_directx} -DDAWN_BUILD_MONOLITHIC_LIBRARY=STATIC .."
                  "${cmake_build} --target webgpu_dawn"
            DEPENDS directx-headers
            INCLUDES include out/gen/include
            LIBRARIES out/src/dawn/native/webgpu_dawn.lib
            FILES src/dawn/dawn.json third_party/gpuweb/webgpu.idl
            # What its own build files link it with (onecore_apiset has CompareObjectHandles()),
            # and Direct3D 11 for the texture a canvas shares with it
            LINK user32 onecore_apiset dxguid dxgi d3d11)
    endif()
endif()

if(NIDIUM_FRONTEND AND NIDIUM_D3D12)
    nidium_skia()
endif()

# Stylo, behind the C interface of its host (tools/stylo-host, Rust) : built by cargo as a static library, with
# the crates its Cargo.lock names (--locked : these versions and checksums, or nothing), which are downloaded
# when cmake configures. Its sources are the ones of nidium : nothing is fetched but the crates.
if(NIDIUM_FRONTEND AND NIDIUM_STYLO)
    set(stylo_host ${CMAKE_SOURCE_DIR}/tools/stylo-host)
    set(stylo_cargo "--release --locked --manifest-path '${stylo_host}/Cargo.toml'")
    if(NIDIUM_IOS)
        message(FATAL_ERROR "NIDIUM_STYLO isn't built for iOS yet (its host, tools/stylo-host)")
    endif()
    nidium_dependency(stylo-host VERSION 1660a7f
        FETCH "mkdir -p target"
        BUILD "cargo fetch --locked --manifest-path '${stylo_host}/Cargo.toml'"
              "cargo rustc ${stylo_cargo} --lib --crate-type staticlib --target-dir target"
        # One unit for the whole library : what the C interface doesn't reach isn't kept. The executable exports
        # its symbols (-rdynamic, for the native modules), so its linker would keep everything : 13.7 MB of the
        # executable without this, 7 with.
        ENV CARGO_PROFILE_RELEASE_LTO=fat
        WATCH ${stylo_host}/src ${stylo_host}/Cargo.toml ${stylo_host}/Cargo.lock
        LIBRARIES target/release/libnidium_stylo.a)
    if(NOT APPLE)
        target_link_libraries(dep::stylo-host INTERFACE ${CMAKE_DL_LIBS} -lpthread -lm)
    endif()
endif()

# cmake/yoga : upstream builds with -Werror
# (YOGA_SRC is relative to the build directory, for NIDIUM_DEPS_OWN)
nidium_dependency(yoga VERSION d2023f77
    URL https://github.com/facebook/yoga/archive/d2023f775376c1e8bf7895983a0f2d34052d22c1.tar.gz
    SHA256 877cb6235d68c0e491a78ae1b97733777a2b8a6ff4bf4ee77742e468b7600fdc
    PATCHES ${patches}/yoga_flex_items.patch ${patches}/yoga_round_laid_out.patch
    BUILD_DIR out
    BUILD "${cmake_configure} -DYOGA_SRC=.. '${CMAKE_SOURCE_DIR}/cmake/yoga'"
          "${cmake_build}"
    WATCH ${CMAKE_SOURCE_DIR}/cmake/yoga
    INCLUDES .
    LIBRARIES out/${lib_prefix}yogacore${lib_suffix})

cmake_options(libzip_options OFF
    BUILD_SHARED_LIBS BUILD_TOOLS BUILD_REGRESS BUILD_OSSFUZZ BUILD_EXAMPLES BUILD_DOC
    ENABLE_BZIP2 ENABLE_LZMA ENABLE_ZSTD
    ENABLE_COMMONCRYPTO ENABLE_GNUTLS ENABLE_MBEDTLS ENABLE_OPENSSL ENABLE_WINDOWS_CRYPTO)
set(zlib ${NIDIUM_DEPS_DIR}/zlib)
nidium_dependency(libzip VERSION 1.12.1
    URL https://libzip.org/download/libzip-1.12.1.tar.gz
        https://github.com/nih-at/libzip/releases/download/v1.12.1/libzip-1.12.1.tar.gz
    SHA256 3b66fe92cbc768d8d4d16e1427bfb7399e15d9c2795c2fc482e7b30a6332a422
    DEPENDS zlib
    BUILD_DIR out
    BUILD "${cmake_configure} ${libzip_options} -DZLIB_INCLUDE_DIR='${zlib}' -DZLIB_LIBRARY='${zlib}/${zlib_library}' .."
          "${cmake_build} --target zip"
    INCLUDES lib out
    LIBRARIES out/lib/${lib_prefix}zip${lib_suffix})

# Window, events and OpenGL context only. Not on iOS, where the window is the one of UIKit (Interface/ios)
if(NOT NIDIUM_IOS)
cmake_options(sdl_options OFF
    SDL_SHARED SDL_TEST_LIBRARY SDL_TESTS SDL_EXAMPLES SDL_INSTALL
    SDL_AUDIO SDL_CAMERA SDL_JOYSTICK SDL_HAPTIC SDL_HIDAPI SDL_SENSOR SDL_GPU)
if(WIN32)
    set(sdl_library SDL3-static.lib)
else()
    set(sdl_library libSDL3.a)
endif()
nidium_dependency(SDL3 VERSION 3.4.22
    URL https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22.tar.gz
    SHA256 60311d7eb782ba4db8dcf29c01c25e04071973a464a31dd96016dcdbe3ec9427
    BUILD_DIR out
    BUILD "${cmake_configure} -DSDL_STATIC=ON ${sdl_options} .."
          "${cmake_build}"
    INCLUDES include
    LIBRARIES out/${sdl_library})
if(APPLE)
    foreach(framework Carbon ForceFeedback UniformTypeIdentifiers Metal QuartzCore IOKit Cocoa)
        target_link_libraries(dep::SDL3 INTERFACE "-framework ${framework}")
    endforeach()
    target_link_libraries(dep::SDL3 INTERFACE -liconv)
elseif(WIN32)
    target_link_libraries(dep::SDL3 INTERFACE
        user32 gdi32 winmm imm32 ole32 oleaut32 version uuid advapi32 setupapi shell32)
endif()
endif()

if(NOT NIDIUM_AUDIO)
    return()
endif()

# --- Audio & video -------------------------------------------------------------------

# What plays the sound, see src/AV/AudioOutput.h. Only the one that is chosen is fetched
if(NIDIUM_AUDIO_BACKEND STREQUAL "audiounit")
    # iOS : the AudioUnit of the system and the session of the application (AV/AudioUnit.mm), nothing to fetch
    add_library(nidium-audiounit INTERFACE)
    target_link_libraries(nidium-audiounit INTERFACE
        "-framework AudioToolbox" "-framework AVFoundation" "-framework CoreAudio")
    add_library(dep::audio-output ALIAS nidium-audiounit)
elseif(NIDIUM_AUDIO_BACKEND STREQUAL "wasapi")
    # Windows native WASAPI + MMCSS (AV/WasapiOutput.cpp), no external audio library
    add_library(dep::wasapi INTERFACE IMPORTED)
    target_link_libraries(dep::wasapi INTERFACE winmm avrt ole32)
    add_library(dep::audio-output ALIAS dep::wasapi)
elseif(NIDIUM_AUDIO_BACKEND STREQUAL "cubeb")
    # The audio output of Firefox. It has no release : a commit of its master branch (December 2026).
    # The resampler of speex comes with it.
    #
    # On macOS its backend is the one in Rust (NIDIUM_CUBEB_RUST), a repository of its own that cubeb
    # has as a submodule : it's fetched at the commit cubeb names, copied where cubeb expects it and
    # built by cargo, which downloads the crates its Cargo.lock names (one of them, coreaudio-sys,
    # generates its bindings with bindgen : it needs the libclang of Xcode). Without private APIs of
    # CoreAudio. The backend in C++, which cubeb says it will remove, is built too : cubeb falls back
    # on it if the first one can't start, and it's the only one with -DNIDIUM_CUBEB_RUST=OFF.
    #
    # On Linux : PulseAudio, ALSA, JACK or sndio, the ones whose headers are there, loaded when it
    # starts (LAZY_LOAD_LIBS). Its PulseAudio backend in Rust isn't built yet (never tried) :
    # https://github.com/mozilla/cubeb-pulse-rs at e5e0b0ba8b02f1d017ee2f3e2ec47c33da865131, the same way.
    cmake_options(cubeb_off OFF BUILD_SHARED_LIBS BUILD_TESTS BUILD_TOOLS USE_SANITIZERS)
    cmake_options(cubeb_on ON BUNDLE_SPEEX LAZY_LOAD_LIBS)
    set(cubeb_steps "")
    set(cubeb_depends "")
    # The two builds are kept next to each other
    set(cubeb_out out)
    set(cubeb_libraries "")
    if(NIDIUM_CUBEB_RUST AND APPLE)
        nidium_dependency(cubeb-coreaudio-rs VERSION 840f69c
            URL https://github.com/mozilla/cubeb-coreaudio-rs/archive/840f69c1b3f95accd582555e10abcef8ee67514b.tar.gz
            SHA256 e80092c428a7d0bd4dc010f879d9e1d7352b7b92c72c3af95cf4fbe598098283)
        set(cubeb_rust ../src/cubeb-coreaudio-rs)
        # --locked : the versions and the checksums of Cargo.lock, or nothing
        list(APPEND cubeb_steps
            "rm -rf ${cubeb_rust} && cp -R '${NIDIUM_DEPS_DIR}/cubeb-coreaudio-rs' ${cubeb_rust}"
            "cargo fetch --locked --manifest-path ${cubeb_rust}/Cargo.toml")
        string(APPEND cubeb_on " -DBUILD_RUST_LIBS=ON -DNO_PRIVATE_APIS_IN_COREAUDIO=ON")
        set(cubeb_depends DEPENDS cubeb-coreaudio-rs VARIANT rust)
        set(cubeb_out out-rust)
        list(APPEND cubeb_libraries src/cubeb-coreaudio-rs/target/release/libcubeb_coreaudio.a)
    else()
        string(APPEND cubeb_off " -DBUILD_RUST_LIBS=OFF")
    endif()
    nidium_dependency(cubeb VERSION a68c257
        URL https://github.com/mozilla/cubeb/archive/a68c2574424a06f2058936b3e9aaca0c6cc655d3.tar.gz
        SHA256 9fd956fccebeb1b89aa3f446ee4dc2e39a9da8d8649435745375892d142ae4f7
        # Its PulseAudio backend ended the process when the server told a negative latency
        PATCHES ${patches}/cubeb_pulse_latency.patch
        BUILD_DIR ${cubeb_out}
        BUILD ${cubeb_steps}
              "${cmake_configure}${cubeb_off}${cubeb_on} .."
              "${cmake_build} --target cubeb"
        ${cubeb_depends}
        INCLUDES include ${cubeb_out}/exports
        LIBRARIES ${cubeb_out}/${lib_prefix}cubeb${lib_suffix} ${cubeb_libraries})
    if(APPLE)
        foreach(framework AudioUnit AudioToolbox CoreAudio CoreServices CoreFoundation)
            target_link_libraries(dep::cubeb INTERFACE "-framework ${framework}")
        endforeach()
    elseif(WIN32)
        target_link_libraries(dep::cubeb INTERFACE avrt ksuser ole32 user32 winmm)
    else()
        target_link_libraries(dep::cubeb INTERFACE ${CMAKE_DL_LIBS} -lpthread)
    endif()
    add_library(dep::audio-output ALIAS dep::cubeb)
else()
    # Its last release is from 2021
    set(portaudio_url https://files.portaudio.com/archives/pa_stable_v190700_20210406.tgz)
    set(portaudio_sha256 47efbf42c77c19a05d22e627d42873e991ec0c1357219c0d74ce6a2948cb2def)
    if(WIN32)
        cmake_options(portaudio_options OFF
            PA_BUILD_SHARED PA_LIBNAME_ADD_SUFFIX PA_DLL_LINK_WITH_STATIC_RUNTIME PA_USE_ASIO PA_USE_WDMKS)
        nidium_dependency(portaudio VERSION 19.7.0
            URL ${portaudio_url}
            SHA256 ${portaudio_sha256}
            BUILD_DIR out
            BUILD "${cmake_configure} -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DPA_BUILD_STATIC=ON -DPA_DISABLE_INSTALL=ON${portaudio_options} .."
                  "${cmake_build}"
            INCLUDES include
            LIBRARIES out/portaudio.lib
            LINK winmm ole32 uuid setupapi)
    else()
        set(portaudio_options
            "--disable-shared --enable-static --without-jack --without-asihpi --without-winapi")
        if(APPLE)
            string(APPEND portaudio_options " --disable-mac-universal")
        endif()
        nidium_dependency(portaudio VERSION 19.7.0
            URL ${portaudio_url}
            SHA256 ${portaudio_sha256}
            BUILD "sed -i.bak 's/ -Werror//' configure"
                  "./configure ${portaudio_options}"
                  "make -j1 lib/libportaudio.la"
            INCLUDES include
            LIBRARIES lib/.libs/libportaudio.a)
        if(APPLE)
            foreach(framework CoreAudio CoreAudioKit AudioToolbox AudioUnit)
                target_link_libraries(dep::portaudio INTERFACE "-framework ${framework}")
            endforeach()
        else()
            target_link_libraries(dep::portaudio INTERFACE -lasound)
        endif()
    endif()
    add_library(dep::audio-output ALIAS dep::portaudio)
endif()

# Installed in out/ : the root of its sources can't be an include directory, its
# VERSION file would be included as <version> by the C++ library.
set(ffmpeg_decoders
    ac3 aac mp3 vorbis
    pcm_s16be_planar pcm_s16le pcm_s16le_planar pcm_s24be pcm_s24daud pcm_s24le pcm_s24le_planar
    pcm_s32be pcm_s32le pcm_s32le_planar pcm_s8 pcm_s8_planar
    pcm_u16be pcm_u16le pcm_u24be pcm_u24le pcm_u32be pcm_u32le pcm_u8
    h264 mpeg4 mpeg2video
    wmv1 wmv2 wmv3 wmv3image wmalossless wmapro wmav1 wmav2 wmavoice vc1 vc1image)
set(ffmpeg_parsers vorbis mpegaudio mpegvideo mpeg4video h264 vp8 aac vc1)
set(ffmpeg_demuxers
    matroska mp3 ogg
    pcm_alaw pcm_f32be pcm_f32le pcm_f64be pcm_f64le pcm_mulaw
    pcm_s16be pcm_s16le pcm_s24be pcm_s24le pcm_s32be pcm_s32le pcm_s8
    pcm_u16be pcm_u16le pcm_u24be pcm_u24le pcm_u32be pcm_u32le pcm_u8
    h264 mpegvideo aac mov avi wav asf)
list(JOIN ffmpeg_decoders "," ffmpeg_decoders)
list(JOIN ffmpeg_parsers "," ffmpeg_parsers)
list(JOIN ffmpeg_demuxers "," ffmpeg_demuxers)
string(JOIN " " ffmpeg_options
    "--prefix='${NIDIUM_DEPS_DIR}/ffmpeg/out'"
    "--disable-shared --disable-programs --disable-doc --disable-avdevice --disable-avfilter"
    "--disable-vaapi --disable-vdpau --disable-lzma --disable-bzlib"
    "--enable-decoder=${ffmpeg_decoders}"
    "--enable-parser=${ffmpeg_parsers}"
    "--enable-demuxer=${ffmpeg_demuxers}")
if(NIDIUM_IOS)
    # The compiler of NIDIUM_DEPS_ENV, for the target ; what FFmpeg builds for itself with the one of the machine
    string(APPEND ffmpeg_options " --enable-cross-compile --target-os=darwin --arch=aarch64"
        " --cc='${ios_toolchain}/cc' --cxx='${ios_toolchain}/c++' --host-cc=/usr/bin/cc")
endif()
if(APPLE)
    string(APPEND ffmpeg_options " --disable-autodetect --enable-videotoolbox --enable-audiotoolbox")
elseif(WIN32)
    # clang-cl through the msvc toolchain of the configure (-MD : the C library of the
    # other dependencies). Only what is listed is built (the default is everything,
    # an hour in the shell of MozillaBuild), and the formats the others have.
    # H.264, HEVC, VP9 and AV1 are decoded by the GPU when it can (D3D11VA, d3d11.dll
    # is loaded at run time), the rest by the CPU. AV1 only by the GPU (no dav1d).
    # Video::open() gives FFmpeg the path or the URL: the protocols the others have
    # (http without TLS, which FFmpeg has no library for on any platform).
    string(JOIN "," ffmpeg_windows_decoders ${ffmpeg_decoders}
        adpcm_ima_wav adpcm_ms adpcm_ima_qt alac eac3 mp2 mjpeg pcm_s16be
        mp3float opus flac theora vp3 hevc vp8 vp9 av1 pcm_f32le pcm_f32be pcm_f64le pcm_f64be pcm_alaw pcm_mulaw)
    set(ffmpeg_windows_hwaccels h264_d3d11va h264_d3d11va2 hevc_d3d11va hevc_d3d11va2
        vp9_d3d11va vp9_d3d11va2 av1_d3d11va av1_d3d11va2)
    list(JOIN ffmpeg_windows_hwaccels "," ffmpeg_windows_hwaccels)
    string(JOIN " " ffmpeg_options
        "--prefix='${NIDIUM_DEPS_DIR}/ffmpeg/out'"
        "--toolchain=msvc --cc=clang-cl --cxx=clang-cl --extra-cflags=-MD"
        "--disable-shared --disable-programs --disable-doc --disable-avdevice --disable-avfilter"
        "--disable-autodetect --disable-debug --disable-everything"
        "--enable-d3d11va --enable-hwaccel=${ffmpeg_windows_hwaccels}"
        "--enable-decoder=${ffmpeg_windows_decoders}"
        "--enable-parser=${ffmpeg_parsers},opus,flac,vp3,hevc,vp9,av1"
        "--enable-demuxer=${ffmpeg_demuxers},flac,hevc,ivf,aiff,caf,ac3,eac3"
        "--enable-protocol=file,http,tcp")
else()
    # Nothing of the system it would find by itself (libdrm, xlib, ALSA...)
    string(APPEND ffmpeg_options " --disable-autodetect")
endif()
nidium_dependency(ffmpeg VERSION 9.1
    URL https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz
    SHA256 1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
    BUILD "./configure ${ffmpeg_options}"
          "${make}"
          "make install"
    INCLUDES out/include
    LIBRARIES out/lib/${lib_prefix}swresample${lib_suffix} out/lib/${lib_prefix}swscale${lib_suffix}
              out/lib/${lib_prefix}avformat${lib_suffix} out/lib/${lib_prefix}avcodec${lib_suffix}
              out/lib/${lib_prefix}avutil${lib_suffix})
if(APPLE)
    foreach(framework CoreVideo CoreMedia VideoToolbox AudioToolbox Security)
        target_link_libraries(dep::ffmpeg INTERFACE "-framework ${framework}")
    endforeach()
elseif(WIN32)
    # bcrypt : av_random_bytes()
    target_link_libraries(dep::ffmpeg INTERFACE bcrypt)
endif()
