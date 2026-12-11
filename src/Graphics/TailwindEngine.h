/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
#ifndef NIDIUM_GRAPHICS_TAILWIND_ENGINE_H
#define NIDIUM_GRAPHICS_TAILWIND_ENGINE_H

#include <stddef.h>
#include <stdint.h>

#include "Graphics/CanvasHandler.h"

namespace Nidium {
namespace Graphics {

struct TailwindApplyResult
{
    uint32_t matchedTokens = 0;
    bool hasVariants       = false; /* hover:, active:, focus: */
    bool hasTextProps      = false; /* text-*, font-*, leading-* */
    bool hasUnknown        = false; /* non-Tailwind tokens (e.g. custom NSS class) */
};

struct TailwindStats
{
    uint64_t l1Hits          = 0;
    uint64_t l1Misses        = 0;
    uint64_t l1Entries       = 0;
    uint64_t tokensCompiled  = 0;
};

/*
 * Native C++ Tailwind CSS v4 compiler & direct CanvasHandler applier.
 *
 * Uses a 64-bit FNV-1a full-string L1 cache storing compact compiled style
 * records (pre-packed ARGB colors, Yoga YGValues, CanvasHandler::Box,
 * transforms, opacity, display, overflow) so applying Tailwind classes to
 * thousands of elements crosses JS->C++ once with zero heap allocations on
 * cache hit.
 */
class TailwindEngine
{
public:
    /*
     * Compile (or fetch from L1 cache) |classes| and apply all layout, box,
     * transform, opacity, display, and overflow properties directly onto
     * |handler|.
     */
    static TailwindApplyResult Apply(CanvasHandler *handler,
                                     const char *classes,
                                     size_t len);

    /* Resolve a single Tailwind color name (e.g. "emerald-500", "zinc-900/80", "[#1a2b3c]") to ARGB. */
    static bool ResolveColor(const char *str, size_t len, uint32_t *outARGB);

    static TailwindStats GetStats();
    static void ClearCache();
};

} // namespace Graphics
} // namespace Nidium

#endif // NIDIUM_GRAPHICS_TAILWIND_ENGINE_H
