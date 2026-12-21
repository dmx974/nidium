#!/bin/bash

# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

# Build V8 as one static library. Must be executed from its sources (fetch.sh).
#
# V8 is built by its own build files (GN), with the compiler and the C++ library of the
# system instead of the ones Chromium downloads : nidium and V8 must agree on the
# layout of what the headers of V8 have of the standard library. gn is built first,
# from its sources.
#
# There is a build directory for each configuration, out/release and out/debug.
# What nidium needs :
#   include, out/<configuration>/gen/include    the headers (the second has v8-gn.h :
#                                               what the library was built with, read
#                                               by the headers when V8_GN_HEADER is defined)
#   out/<configuration>/obj/libv8_monolith.a    V8, its platform, and what it is made
#                                               with (ICU and its data, abseil...)
#                                               (obj/v8_monolith.lib on Windows)
#
# On Windows it runs in the bash of MozillaBuild, in the environment of
# tools/windows/devenv.cmd (Visual Studio x64, the LLVM of the system first in the
# PATH): tools/windows/mozbash.cmd. V8 is then built with clang-cl and lld-link,
# against the C++ library of Visual Studio and the dynamic CRT (/MD), as nidium is.
#
# usage: build.sh [release|debug|ios|ios-sim]
#
# ios and ios-sim : a release build for the devices and the simulator of iOS (arm64), which
# compiles nothing to machine code at run time (jitless : an application of the App Store
# may not make memory executable), without WebAssembly (which needs it). On a Mac, with the
# clang of Xcode and the llvm-ar of an LLVM (brew install llvm, or NIDIUM_LLVM_AR).

set -e

TOOLS=$(cd "$(dirname "$0")" && pwd -P)
SRC=$(pwd -P)
MODE=${1:-release}
OUT=out/$MODE

case $(uname -s) in
    MINGW* | MSYS* | CYGWIN*) windows=1 ;;
    *) windows= ;;
esac

# The flags of the other dependencies are not wanted
unset CFLAGS CXXFLAGS CPPFLAGS LDFLAGS CC CXX

if [ ! -x gn/out/gn ]; then
    (
        cd gn
        # Without CXX its script wants the toolchain of Chromium, which it downloads
        if [ -n "$windows" ]; then
            CXX=clang-cl LD=lld-link AR=llvm-lib python3 build/gen.py \
                --no-last-commit-position --allow-warnings
        else
            CXX=clang++ python3 build/gen.py --no-last-commit-position --allow-warnings
        fi
        # What it makes from the history of its repository, which isn't there
        {
            echo '#ifndef OUT_LAST_COMMIT_POSITION_H_'
            echo '#define OUT_LAST_COMMIT_POSITION_H_'
            echo '#define LAST_COMMIT_POSITION_NUM 0'
            echo '#define LAST_COMMIT_POSITION "0"'
            echo '#endif'
        } > out/last_commit_position.h
        ninja -C out gn${windows:+.exe}
    )
fi

# A header that uses size_t with what <new> declares of it : the C++ library of clang
# does, the one of GCC only has std::size_t there
header=third_party/partition_alloc/src/partition_alloc/internal_allocator_forward.h
grep -q '<cstddef>' $header || perl -pi -e 's/^#include <new>$/#include <cstddef>\n#include <new>/' $header

case $MODE in
    ios | ios-sim)
        # The tools made for the Mac while building for iOS (mksnapshot, torque) are linked with
        # lld, which Xcode doesn't have : with its linker, as the build for the Mac is. A change
        # of the sources, made once ; a line that isn't there anymore (V8 was updated) stops
        # the build instead of building without it
        toolchain=build/toolchain/mac/BUILD.gn
        if ! grep -qF 'use_lld = false  # nidium' $toolchain; then
            perl -0pi -e 's/^(\s*)use_lld = (true|false)$/$1use_lld = false  # nidium/m' $toolchain
            if ! grep -qF 'use_lld = false  # nidium' $toolchain; then
                echo "build.sh : $toolchain isn't what was expected, the change doesn't apply" >&2
                exit 1
            fi
        fi
        ;;
esac

# What gclient writes from DEPS (gclient_gn_args), only read for Android
{
    ndk=$(sed -nE "s/^  'android_ndk_version': Str\('([^']*)'\),.*/\1/p" DEPS)
    echo "android_ndk_version = \"$ndk\""
    echo "checkout_src_internal = false"
} > build/config/gclient_args.gni

# The compiler : <base>/bin/clang++, and its runtime library in <base>/lib/clang/<version>
resource=$(clang -print-resource-dir)
if [ -n "$windows" ]; then
    resource=$(cygpath -u "$resource")
fi
clang_version=$(basename "$resource")
clang_base=$(cd "$resource/../../.." && pwd -P)
if [ -n "$windows" ]; then
    test -x "$clang_base/bin/clang-cl.exe"
    # What GN gives to the commands: a path of Windows
    clang_base=$(cygpath -m "$clang_base")
else
    test -x "$clang_base/bin/clang++"
fi

if [ -n "$windows" ]; then
    # The Visual Studio and the Windows SDK of the system (the environment of
    # devenv.cmd), not the ones depot_tools downloads
    export DEPOT_TOOLS_WIN_TOOLCHAIN=0
    sdk=${WindowsSDKVersion%\\}
    sdk=${sdk%/}
    [ -n "$sdk" ] || { echo "No Windows SDK: run in the environment of devenv.cmd" >&2; exit 1; }
    # The SDK the build files ask for is the one of the toolchain of Chromium: the one
    # installed is given to vcvarsall.bat instead. The check of a newer one is for
    # an interface of DirectComposition that Chrome uses, not V8.
    perl -pi -e "s/^SDK_VERSION = '[0-9.]+'/SDK_VERSION = '$sdk'/" \
        build/vs_toolchain.py build/toolchain/win/setup_toolchain.py
    perl -pi -e 's/^(\s*)if not SDKIncludesIDCompositionDevice4\(\):/$1if False:/' \
        build/vs_toolchain.py
    # The dynamic CRT (/MD), as nidium and every dependency: a static build of
    # Chromium has the static one
    perl -0pi -e 's/(# Desktop Windows: static CRT.\n\s*configs = \[ ":)static_crt/$1dynamic_crt/' \
        build/config/win/BUILD.gn
    if grep -A1 '# Desktop Windows: static CRT.' build/config/win/BUILD.gn | grep -q static_crt; then
        echo "build/config/win/BUILD.gn: the static CRT is still chosen" >&2
        exit 1
    fi
    # The release one also for a debug build (its checks are the ones of V8): nidium
    # and its dependencies have it in every configuration, and the C++ library of
    # Visual Studio has another layout with the debug one
    perl -0pi -e 's/(config\("dynamic_crt"\) \{\n\s*if \()is_debug\)/$1false)/' \
        build/config/win/BUILD.gn
    # The version of Windows the headers are for: the newest the SDK knows, when it
    # doesn't know the one the build files ask for
    sdkddkver="$(cygpath -u "$WindowsSdkDir")Include/$sdk/shared/sdkddkver.h"
    ntddi=$(sed -nE 's/^#define WDK_NTDDI_VERSION +([A-Z0-9_]+).*/\1/p' "$sdkddkver")
    asked=$(sed -nE 's/.*"NTDDI_VERSION=(NTDDI_[A-Z0-9_]+)".*/\1/p' build/config/win/BUILD.gn)
    if [ -n "$asked" ] && ! grep -qE "^#define $asked " "$sdkddkver"; then
        [ -n "$ntddi" ] || { echo "No WDK_NTDDI_VERSION in $sdkddkver" >&2; exit 1; }
        perl -pi -e "s/\"NTDDI_VERSION=$asked\"/\"NTDDI_VERSION=$ntddi\"/" build/config/win/BUILD.gn
    fi
    # The debugger of the SDK is copied beside the executables (mksnapshot...): an
    # SDK without the "Debugging Tools for Windows" has none, and they don't need it
    perl -pi -e 's/^(\s*)_CopyDebugger\(target_dir, target_cpu\)$/$1pass/' build/vs_toolchain.py
    # What the "lastchange" hook of gclient writes, read for the time stamp of the
    # executables: the time the sources were fetched
    if [ ! -f build/util/LASTCHANGE.committime ]; then
        echo "LASTCHANGE=0-refs/heads/main@{#0}" > build/util/LASTCHANGE
        date -r DEPS +%s > build/util/LASTCHANGE.committime
    fi
fi

if [ "$(uname -s)" = "Linux" ]; then
    # A directory laid out as the clang of Chromium, made of links to the compiler of
    # the system :
    # - the build files look for its runtime library in lib/<target>/libclang_rt.builtins.a,
    #   and the one of a distribution is lib/linux/libclang_rt.builtins-<cpu>.a ;
    # - assembly files are compiled without the wrapper (cc.sh) : clang and clang++
    #   are scripts that go through it.
    builtins=$(clang --rtlib=compiler-rt -print-libgcc-file-name)
    test -f "$builtins"
    layout=$SRC/out/clang
    rtdir=$layout/lib/clang/$clang_version/lib/$(uname -m)-unknown-linux-gnu
    rm -rf "$layout"
    mkdir -p "$rtdir" "$layout/bin"
    ln -s "$builtins" "$rtdir/libclang_rt.builtins.a"
    for tool in "$clang_base"/bin/*; do
        name=$(basename "$tool")
        case $name in
            clang | clang++)
                printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$TOOLS/cc.sh" "$tool" > "$layout/bin/$name"
                chmod +x "$layout/bin/$name"
                ;;
            *) ln -s "$tool" "$layout/bin/$name" ;;
        esac
    done
    clang_base=$layout
fi

if [ "$(uname -s)" = "Darwin" ] && [ "$MODE" != "${MODE#ios}" ]; then
    # For iOS the build files archive with llvm-ar, which Xcode doesn't have : the clang
    # of Xcode, and the llvm-ar of an LLVM (brew install llvm, or NIDIUM_LLVM_AR)
    llvm_ar=${NIDIUM_LLVM_AR:-$(command -v llvm-ar || echo /opt/homebrew/opt/llvm/bin/llvm-ar)}
    if [ ! -x "$llvm_ar" ]; then
        echo "V8 for iOS needs llvm-ar : brew install llvm, or NIDIUM_LLVM_AR=/path/to/llvm-ar" >&2
        exit 1
    fi
    layout=$SRC/out/clang-xcode
    rm -rf "$layout"
    mkdir -p "$layout/bin"
    for tool in "$clang_base"/bin/*; do
        ln -s "$tool" "$layout/bin/$(basename "$tool")"
    done
    ln -sf "$llvm_ar" "$layout/bin/llvm-ar"
    ln -s "$clang_base/lib" "$layout/lib"
    clang_base=$layout
fi

mkdir -p "$OUT"
{
    if [ "$MODE" = "debug" ]; then
        # The checks of the API (a handle without scope, the wrong thread, the wrong
        # isolate...) and the verification of the heap
        echo 'is_debug = true'
        echo 'v8_enable_verify_heap = true'
        echo 'symbol_level = 1'
    else
        echo 'is_debug = false'
        echo 'symbol_level = 0'
    fi

    case $MODE in
        ios | ios-sim)
            echo 'target_os = "ios"'
            echo 'target_cpu = "arm64"'
            if [ "$MODE" = "ios" ]; then
                echo 'target_environment = "device"'
            else
                echo 'target_environment = "simulator"'
            fi
            # The version nidium is built for : arm64-apple-ios18.0[-simulator]
            ios_target=${NIDIUM_IOS_TRIPLE#arm64-apple-ios}
            ios_target=${ios_target%-simulator}
            echo "ios_deployment_target = \"${ios_target:-18.0}\""
            # A library, not an application : nothing to sign
            echo 'ios_enable_code_signing = false'
            # Ignition only : no Sparkplug, Maglev nor Turbofan, nothing made executable
            echo 'v8_jitless = true'
            echo 'v8_enable_sparkplug = false'
            echo 'v8_enable_maglev = false'
            echo 'v8_enable_turbofan = false'
            echo 'v8_enable_webassembly = false'
            # Not the lite mode the build of V8 gives iOS without Blink : without it the JS is 10%
            # faster for the same heap (measured by upstream on an iPhone)
            echo 'v8_enable_lite_mode = false'
            # The cage of the compressed pointers reserves 4 GB of addresses at once, which iOS
            # refuses to an application without the entitlement of extended addressing,
            echo 'v8_enable_pointer_compression = false'
            # and so does the cage of the C++ heap (cppgc)
            echo 'cppgc_enable_caged_heap = false'
            # The tools made for the machine that builds (mksnapshot, torque) : with its C++ library
            echo 'use_custom_libcxx_for_host = false'
            ;;
    esac

    echo 'is_component_build = false'
    echo 'v8_monolithic = true'
    # The snapshot of the heap is in the library, not in a file beside the executable
    echo 'v8_use_external_startup_data = false'
    # v8-gn.h
    echo 'v8_generate_external_defines_header = true'

    # The toolchain of the system
    echo 'is_clang = true'
    echo "clang_base_path = \"$clang_base\""
    echo "clang_version = \"$clang_version\""
    echo 'clang_use_chrome_plugins = false'
    echo 'use_custom_libcxx = false'
    echo 'use_sysroot = false'
    echo 'treat_warnings_as_errors = false'
    echo 'fatal_linker_warnings = false'
    # The build files give options only the clang of Chromium has. The wrapper is
    # named with what it is made of : when it changes the commands do, and ninja
    # compiles everything again
    if [ -z "$windows" ]; then
        echo "cc_wrapper = \"env NIDIUM_CC=$(cksum < "$TOOLS/cc.sh" | cut -d' ' -f1) $TOOLS/cc.sh\""
    fi
    # No Rust : Temporal and the ICU4X implementations of Intl are crates
    echo 'enable_rust = false'
    echo 'v8_enable_temporal_support = false'
    echo 'v8_enable_ecma402_icu4x = false'
    # A generator that needs the libclang of Chromium : Torque does it without
    echo 'v8_use_metagen = false'

    # The allocator of Chromium must not replace malloc, nor the new of the C++ library
    echo 'use_allocator_shim = false'
    echo 'use_partition_alloc_as_malloc = false'

    # A buffer of the sandbox must be allocated in it : nidium gives V8 the memory of
    # its own objects (a mapped buffer of WebGPU, a file, a video frame) as it is.
    # Pointer compression stays (half the size of the heap).
    echo 'v8_enable_sandbox = false'

    # Intl, with the data of ICU in the library
    echo 'v8_enable_i18n_support = true'
    echo 'icu_use_data_file = false'

    # With v8-gn.h, gc-info.cc tests this define before anything includes it, and
    # doesn't compile. Without : an atomic read for each allocation of the C++ heap.
    echo 'cppgc_enable_object_section_gcinfo = false'

    echo 'v8_enable_fuzztest = false'

    if [ "$(uname -s)" = "Darwin" ]; then
        target="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
        # What a debug build prints with std::format needs the C++ library of
        # macOS 13.3. Only the debug one: it's not what is distributed.
        if [ "$MODE" = "debug" ]; then
            target=$(printf '%s\n13.3\n' "$target" | sort -t. -k1,1n -k2,2n | tail -1)
        fi
        echo "mac_deployment_target = \"$target\""
        # Xcode has no lld
        echo 'use_lld = false'
    fi

    if [ -n "$windows" ]; then
        # No cc_wrapper: ninja runs the commands without a shell there. The LLVM of
        # the system knows the options of the build files.
        echo 'target_cpu = "x64"'
        echo 'use_lld = true'
    fi
} > "$OUT/args.gn"

if [ -n "$windows" ]; then
    # GN runs the scripts itself (no shell): a path of Windows
    python=$(cygpath -m "$(command -v python3)")
    library=$OUT/obj/v8_monolith.lib
else
    python=python3
    library=$OUT/obj/libv8_monolith.a
fi

gn/out/gn gen "$OUT" --script-executable="$python"

# The headers first (v8-gn.h), then the library. V8_JOBS: how many jobs ninja runs
# at once. Without it, as many as the memory has room for : a compiler takes 2 GB
# and more on the files Torque generates, and ninja alone runs one per processor and
# two more (26 with 24 threads and 32 GB : the machine ran out of memory).
if [ -z "$V8_JOBS" ]; then
    case $(uname -s) in
        Darwin)
            memory=$(sysctl -n hw.memsize 2>/dev/null || true)
            memory=$(( ${memory:-0} / 1048576 ))
            processors=$(sysctl -n hw.ncpu 2>/dev/null || true) ;;
        *)
            memory=$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo 2>/dev/null || true)
            memory=$(( ${memory:-0} / 1024 ))
            processors=$(nproc 2>/dev/null || true) ;;
    esac

    # In MB : 2.5 GB a job, and no more jobs than ninja would run
    if [ "$memory" -gt 0 ] && [ "${processors:-0}" -gt 0 ]; then
        V8_JOBS=$(( memory / 2560 ))
        if [ "$V8_JOBS" -gt $(( processors + 2 )) ]; then
            V8_JOBS=$(( processors + 2 ))
        fi
        if [ "$V8_JOBS" -lt 1 ]; then
            V8_JOBS=1
        fi
        echo "v8: $V8_JOBS jobs ($memory MB of memory, $processors processors)"
    fi
fi

ninja -C "$OUT" gen_v8_gn
ninja -C "$OUT" ${V8_JOBS:+-j "$V8_JOBS"} v8_monolith

test -f "$library"
test -f "$OUT/gen/include/v8-gn.h"
