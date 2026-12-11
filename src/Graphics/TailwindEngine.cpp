/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */
#include "Graphics/TailwindEngine.h"

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <string>
#include <string_view>
#include <unordered_map>

#include <yoga/Yoga.h>

namespace Nidium {
namespace Graphics {

namespace {

// ---------------------------------------------------------------------------
// FNV-1a 64-bit fast string hashing
// ---------------------------------------------------------------------------
static inline uint64_t HashFNV1a(const char *data, size_t len)
{
    uint64_t h = 0xcbf29ce484222325ULL;
    for (size_t i = 0; i < len; i++) {
        h ^= static_cast<uint8_t>(data[i]);
        h *= 0x100000001b3ULL;
    }
    return h;
}

static inline uint32_t PackARGB(uint8_t a, uint8_t r, uint8_t g, uint8_t b)
{
    return (static_cast<uint32_t>(a) << 24)
         | (static_cast<uint32_t>(r) << 16)
         | (static_cast<uint32_t>(g) << 8)
         | static_cast<uint32_t>(b);
}

static inline uint32_t ApplyAlpha(uint32_t rgb, float alpha01)
{
    if (alpha01 < 0.0f) alpha01 = 0.0f;
    if (alpha01 > 1.0f) alpha01 = 1.0f;
    uint32_t a = static_cast<uint32_t>(std::lround(alpha01 * 255.0f));
    return (a << 24) | (rgb & 0x00FFFFFFu);
}

// ---------------------------------------------------------------------------
// Compile-time Tailwind CSS v4 22-color x 11-shade palette (pre-packed ARGB)
// ---------------------------------------------------------------------------
struct ColorFamily
{
    const char *name;
    uint32_t shades[11]; // 50,100,200,300,400,500,600,700,800,900,950
};

static constexpr ColorFamily kPalette[] = {
    { "slate",   { 0xFFF8FAFC,0xFFF1F5F9,0xFFE2E8F0,0xFFCBD5E1,0xFF94A3B8,0xFF64748B,0xFF475569,0xFF334155,0xFF1E293B,0xFF0F172A,0xFF020617 } },
    { "gray",    { 0xFFF9FAFB,0xFFF3F4F6,0xFFE5E7EB,0xFFD1D5DB,0xFF9CA3AF,0xFF6B7280,0xFF4B5563,0xFF374151,0xFF1F2937,0xFF111827,0xFF030712 } },
    { "zinc",    { 0xFFFAFAFA,0xFFF4F4F5,0xFFE4E4E7,0xFFD4D4D8,0xFFA1A1AA,0xFF71717A,0xFF52525B,0xFF3F3F46,0xFF27272A,0xFF18181B,0xFF09090B } },
    { "neutral", { 0xFFFAFAFA,0xFFF5F5F5,0xFFE5E5E5,0xFFD4D4D4,0xFFA3A3A3,0xFF737373,0xFF525252,0xFF404040,0xFF262626,0xFF171717,0xFF0A0A0A } },
    { "stone",   { 0xFFFAFAF9,0xFFF5F5F4,0xFFE7E5E4,0xFFD6D3D1,0xFFA8A29E,0xFF78716C,0xFF57534E,0xFF44403C,0xFF292524,0xFF1C1917,0xFF0C0A09 } },
    { "red",     { 0xFFFEF2F2,0xFFFEE2E2,0xFFFECACA,0xFFFCA5A5,0xFFF87171,0xFFEF4444,0xFFDC2626,0xFFB91C1C,0xFF991B1B,0xFF7F1D1D,0xFF450A0A } },
    { "orange",  { 0xFFFFF7ED,0xFFFFEDD5,0xFFFED7AA,0xFFFDBA74,0xFFFB923C,0xFFF97316,0xFFEA580C,0xFFC2410C,0xFF9A3412,0xFF7C2D12,0xFF431407 } },
    { "amber",   { 0xFFFFFBEB,0xFFFEF3C7,0xFFFDE68A,0xFFFCD34D,0xFFFBBF24,0xFFF59E0B,0xFFD97706,0xFFB45309,0xFF92400E,0xFF78350F,0xFF451A03 } },
    { "yellow",  { 0xFFFEFCE8,0xFFFEF9C3,0xFFFEF08A,0xFFFDE047,0xFFFACC15,0xFFEAB308,0xFFCA8A04,0xFFA16207,0xFF854D0E,0xFF713F12,0xFF422006 } },
    { "lime",    { 0xFFF7FEE7,0xFFECFCCB,0xFFD9F99D,0xFFBEF264,0xFFA3E635,0xFF84CC16,0xFF65A30D,0xFF4D7C0F,0xFF3F6212,0xFF365314,0xFF1A2E05 } },
    { "green",   { 0xFFF0FDF4,0xFFDCFCE7,0xFFBBF7D0,0xFF86EFAC,0xFF4ADE80,0xFF22C55E,0xFF16A34A,0xFF15803D,0xFF166534,0xFF14532D,0xFF052E16 } },
    { "emerald", { 0xFFECFDF5,0xFFD1FAE5,0xFFA7F3D0,0xFF6EE7B7,0xFF34D399,0xFF10B981,0xFF059669,0xFF047857,0xFF065F46,0xFF064E3B,0xFF022C22 } },
    { "teal",    { 0xFFF0FDFA,0xFFCCFBF1,0xFF99F6E4,0xFF5EEAD4,0xFF2DD4BF,0xFF14B8A6,0xFF0D9488,0xFF0F766E,0xFF115E59,0xFF134E4A,0xFF042F2E } },
    { "cyan",    { 0xFFECFEFF,0xFFCFFAFE,0xFFA5F3FC,0xFF67E8F9,0xFF22D3EE,0xFF06B6D4,0xFF0891B2,0xFF0E7490,0xFF155E75,0xFF164E63,0xFF083344 } },
    { "sky",     { 0xFFF0F9FF,0xFFE0F2FE,0xFFBAE6FD,0xFF7DD3FC,0xFF38BDF8,0xFF0EA5E9,0xFF0284C7,0xFF0369A1,0xFF075985,0xFF0C4A6E,0xFF082F49 } },
    { "blue",    { 0xFFEFF6FF,0xFFDBEAFE,0xFFBFDBFE,0xFF93C5FD,0xFF60A5FA,0xFF3B82F6,0xFF2563EB,0xFF1D4ED8,0xFF1E40AF,0xFF1E3A8A,0xFF172554 } },
    { "indigo",  { 0xFFEEF2FF,0xFFE0E7FF,0xFFC7D2FE,0xFFA5B4FC,0xFF818CF8,0xFF6366F1,0xFF4F46E5,0xFF4338CA,0xFF3730A3,0xFF312E81,0xFF1E1B4B } },
    { "violet",  { 0xFFF5F3FF,0xFFEDE9FE,0xFFDDD6FE,0xFFC4B5FD,0xFFA78BFA,0xFF8B5CF6,0xFF7C3AED,0xFF6D28D9,0xFF5B21B6,0xFF4C1D95,0xFF2E1065 } },
    { "purple",  { 0xFFFAF5FF,0xFFF3E8FF,0xFFE9D5FF,0xFFD8B4FE,0xFFC084FC,0xFFA855F7,0xFF9333EA,0xFF7E22CE,0xFF6B21A8,0xFF581C87,0xFF3B0764 } },
    { "fuchsia", { 0xFFFDF4FF,0xFFFAE8FF,0xFFF5D0FE,0xFFF0ABFC,0xFFE879F9,0xFFD946EF,0xFFC026D3,0xFFA21CAF,0xFF86198F,0xFF701A75,0xFF4A044E } },
    { "pink",    { 0xFFFDF2F8,0xFFFCE7F3,0xFFFBCFE8,0xFFF9A8D4,0xFFF472B6,0xFFEC4899,0xFFDB2777,0xFFBE185D,0xFF9D174D,0xFF831843,0xFF500724 } },
    { "rose",    { 0xFFFFF1F2,0xFFFFE4E6,0xFFFECDD3,0xFFFDA4AF,0xFFFB7185,0xFFF43F5E,0xFFE11D48,0xFFBE123C,0xFF9F1239,0xFF881337,0xFF4C0519 } }
};

static inline int ShadeIndex(int shade)
{
    switch (shade) {
        case 50:  return 0;
        case 100: return 1;
        case 200: return 2;
        case 300: return 3;
        case 400: return 4;
        case 500: return 5;
        case 600: return 6;
        case 700: return 7;
        case 800: return 8;
        case 900: return 9;
        case 950: return 10;
        default:  return -1;
    }
}

static inline int HexDigit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static bool ParseHexColor(std::string_view sv, uint32_t *out)
{
    if (sv.empty() || sv[0] != '#') return false;
    sv.remove_prefix(1);
    if (sv.size() == 3) {
        int r = HexDigit(sv[0]), g = HexDigit(sv[1]), b = HexDigit(sv[2]);
        if (r < 0 || g < 0 || b < 0) return false;
        *out = PackARGB(255, r * 17, g * 17, b * 17);
        return true;
    }
    if (sv.size() == 6 || sv.size() == 8) {
        int d[8];
        for (size_t i = 0; i < sv.size(); i++) {
            d[i] = HexDigit(sv[i]);
            if (d[i] < 0) return false;
        }
        uint8_t r = static_cast<uint8_t>((d[0] << 4) | d[1]);
        uint8_t g = static_cast<uint8_t>((d[2] << 4) | d[3]);
        uint8_t b = static_cast<uint8_t>((d[4] << 4) | d[5]);
        uint8_t a = sv.size() == 8 ? static_cast<uint8_t>((d[6] << 4) | d[7]) : 255;
        *out = PackARGB(a, r, g, b);
        return true;
    }
    return false;
}

static bool ParseFloatSV(std::string_view sv, float *out)
{
    if (sv.empty() || sv.size() > 31) return false;
    char buf[32];
    memcpy(buf, sv.data(), sv.size());
    buf[sv.size()] = '\0';
    char *end = nullptr;
    float v = strtof(buf, &end);
    if (end != buf + sv.size() || !std::isfinite(v)) return false;
    *out = v;
    return true;
}

static bool ParseIntSV(std::string_view sv, int *out)
{
    if (sv.empty() || sv.size() > 15) return false;
    char buf[16];
    memcpy(buf, sv.data(), sv.size());
    buf[sv.size()] = '\0';
    char *end = nullptr;
    long v = strtol(buf, &end, 10);
    if (end != buf + sv.size()) return false;
    *out = static_cast<int>(v);
    return true;
}

// ---------------------------------------------------------------------------
// Scalar dimension (px / percent / auto)
// ---------------------------------------------------------------------------
enum DimUnit : uint8_t
{
    kDimAuto    = 0,
    kDimPx      = 1,
    kDimPercent = 2
};

struct DimVal
{
    float value  = 0.0f;
    DimUnit unit = kDimAuto;
};

static bool ParseSpacing(std::string_view sv, DimVal *out, bool allowAuto = false)
{
    if (sv.empty()) return false;
    if (sv == "full") {
        out->value = 100.0f;
        out->unit  = kDimPercent;
        return true;
    }
    if (sv == "auto" && allowAuto) {
        out->value = 0.0f;
        out->unit  = kDimAuto;
        return true;
    }
    if (sv == "px") {
        out->value = 1.0f;
        out->unit  = kDimPx;
        return true;
    }
    if (sv == "screen") {
        out->value = 100.0f;
        out->unit  = kDimPercent;
        return true;
    }
    // Arbitrary value: [224px], [50%], [14rem], [12]
    if (sv.size() >= 3 && sv.front() == '[' && sv.back() == ']') {
        std::string_view inner = sv.substr(1, sv.size() - 2);
        if (inner.size() > 2 && inner.substr(inner.size() - 2) == "px") {
            float v = 0;
            if (ParseFloatSV(inner.substr(0, inner.size() - 2), &v)) {
                out->value = v;
                out->unit  = kDimPx;
                return true;
            }
            return false;
        }
        if (inner.size() > 3 && inner.substr(inner.size() - 3) == "rem") {
            float v = 0;
            if (ParseFloatSV(inner.substr(0, inner.size() - 3), &v)) {
                out->value = v * 16.0f;
                out->unit  = kDimPx;
                return true;
            }
            return false;
        }
        if (inner.size() > 1 && inner.back() == '%') {
            float v = 0;
            if (ParseFloatSV(inner.substr(0, inner.size() - 1), &v)) {
                out->value = v;
                out->unit  = kDimPercent;
                return true;
            }
            return false;
        }
        float v = 0;
        if (ParseFloatSV(inner, &v)) {
            out->value = v;
            out->unit  = kDimPx;
            return true;
        }
        return false;
    }
    // Fractions: 1/2, 2/3, 3/4, etc.
    size_t slash = sv.find('/');
    if (slash != std::string_view::npos && slash > 0 && slash + 1 < sv.size()) {
        float num = 0, den = 0;
        if (ParseFloatSV(sv.substr(0, slash), &num)
            && ParseFloatSV(sv.substr(slash + 1), &den)
            && den != 0.0f) {
            out->value = (num / den) * 100.0f;
            out->unit  = kDimPercent;
            return true;
        }
        return false;
    }
    // Tailwind v4 numeric scale: 1 unit = 4px (supports decimals like 1.5 -> 6px)
    float n = 0;
    if (ParseFloatSV(sv, &n)) {
        out->value = n * 4.0f;
        out->unit  = kDimPx;
        return true;
    }
    return false;
}

static bool ResolveColorSV(std::string_view sv, uint32_t *outARGB)
{
    if (sv.empty()) return false;

    float alpha = 1.0f;
    bool hasAlpha = false;
    size_t slash = sv.find('/');
    if (slash != std::string_view::npos) {
        std::string_view alphaPart = sv.substr(slash + 1);
        sv = sv.substr(0, slash);
        float pct = 0.0f;
        if (!ParseFloatSV(alphaPart, &pct)) return false;
        alpha = pct / 100.0f;
        hasAlpha = true;
    }

    if (sv == "transparent") {
        *outARGB = 0x00000000u;
        return true;
    }
    if (sv == "black") {
        *outARGB = hasAlpha ? ApplyAlpha(0xFF000000u, alpha) : 0xFF000000u;
        return true;
    }
    if (sv == "white") {
        *outARGB = hasAlpha ? ApplyAlpha(0xFFFFFFFFu, alpha) : 0xFFFFFFFFu;
        return true;
    }
    if (sv.size() >= 5 && sv.front() == '[' && sv.back() == ']') {
        uint32_t c = 0;
        if (ParseHexColor(sv.substr(1, sv.size() - 2), &c)) {
            *outARGB = hasAlpha ? ApplyAlpha(c, alpha) : c;
            return true;
        }
        return false;
    }

    size_t dash = sv.rfind('-');
    if (dash == std::string_view::npos || dash == 0 || dash + 1 >= sv.size()) {
        return false;
    }

    std::string_view family = sv.substr(0, dash);
    int shade = 0;
    if (!ParseIntSV(sv.substr(dash + 1), &shade)) return false;
    int idx = ShadeIndex(shade);
    if (idx < 0) return false;

    for (const ColorFamily &cf : kPalette) {
        if (family == cf.name) {
            uint32_t c = cf.shades[idx];
            *outARGB = hasAlpha ? ApplyAlpha(c, alpha) : c;
            return true;
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// Compiled Tailwind style POD (stored in L1 cache)
// ---------------------------------------------------------------------------
enum Bit : uint64_t
{
    kBit_Width         = 1ULL << 0,
    kBit_Height        = 1ULL << 1,
    kBit_MinWidth      = 1ULL << 2,
    kBit_MinHeight     = 1ULL << 3,
    kBit_MaxWidth      = 1ULL << 4,
    kBit_MaxHeight     = 1ULL << 5,
    kBit_PadTop        = 1ULL << 6,
    kBit_PadRight      = 1ULL << 7,
    kBit_PadBottom     = 1ULL << 8,
    kBit_PadLeft       = 1ULL << 9,
    kBit_MarTop        = 1ULL << 10,
    kBit_MarRight      = 1ULL << 11,
    kBit_MarBottom     = 1ULL << 12,
    kBit_MarLeft       = 1ULL << 13,
    kBit_Top           = 1ULL << 14,
    kBit_Right         = 1ULL << 15,
    kBit_Bottom        = 1ULL << 16,
    kBit_Left          = 1ULL << 17,
    kBit_FlexDir       = 1ULL << 18,
    kBit_FlexWrap      = 1ULL << 19,
    kBit_Justify       = 1ULL << 20,
    kBit_AlignItems    = 1ULL << 21,
    kBit_AlignSelf     = 1ULL << 22,
    kBit_FlexGrow      = 1ULL << 23,
    kBit_FlexShrink    = 1ULL << 24,
    kBit_FlexBasis     = 1ULL << 25,
    kBit_GapRow        = 1ULL << 26,
    kBit_GapCol        = 1ULL << 27,
    kBit_Position      = 1ULL << 28,
    kBit_Display       = 1ULL << 29,
    kBit_Overflow      = 1ULL << 30,
    kBit_Opacity       = 1ULL << 31,
    kBit_BgColor       = 1ULL << 32,
    kBit_BorderColor   = 1ULL << 33,
    kBit_BorderWidth   = 1ULL << 34,
    kBit_Radius        = 1ULL << 35,
    kBit_Shadow        = 1ULL << 36,
    kBit_TranslateX    = 1ULL << 37,
    kBit_TranslateY    = 1ULL << 38,
    kBit_ScaleX        = 1ULL << 39,
    kBit_ScaleY        = 1ULL << 40,
    kBit_Rotate        = 1ULL << 41,
    kBit_PointerEvents = 1ULL << 42
};

static constexpr uint64_t kBoxMask
    = kBit_BgColor | kBit_BorderColor | kBit_BorderWidth | kBit_Radius | kBit_Shadow;

struct CompiledStyle
{
    uint64_t mask = 0;

    DimVal width, height, minWidth, minHeight, maxWidth, maxHeight;
    DimVal padTop, padRight, padBottom, padLeft;
    DimVal marTop, marRight, marBottom, marLeft;
    DimVal top, right, bottom, left;
    DimVal flexBasis;

    float flexGrow   = 0.0f;
    float flexShrink = 1.0f;
    float gapRow     = 0.0f;
    float gapCol     = 0.0f;
    float opacity    = 1.0f;

    float translateX = 0.0f;
    float translateY = 0.0f;
    float scaleX     = 1.0f;
    float scaleY     = 1.0f;
    float rotate     = 0.0f;

    YGFlexDirection flexDir    = YGFlexDirectionRow;
    YGWrap flexWrap            = YGWrapNoWrap;
    YGJustify justify          = YGJustifyFlexStart;
    YGAlign alignItems         = YGAlignStretch;
    YGAlign alignSelf          = YGAlignAuto;
    YGPositionType position    = YGPositionTypeRelative;

    bool display       = true;
    bool overflow      = true;
    bool pointerEvents = true;

    CanvasHandler::Box box;

    TailwindApplyResult meta;
};

static bool CompileToken(std::string_view tok, CompiledStyle &st)
{
    if (tok.empty()) return true;

    // Stateful variants are left for JS variant listener binding
    if (tok.rfind("hover:", 0) == 0 || tok.rfind("active:", 0) == 0
        || tok.rfind("focus:", 0) == 0) {
        st.meta.hasVariants = true;
        return true;
    }

    bool neg = false;
    if (tok[0] == '-') {
        neg = true;
        tok.remove_prefix(1);
        if (tok.empty()) return false;
    }

    // --- Display & Flex ---
    if (!neg) {
        if (tok == "flex") {
            st.mask |= kBit_Display;
            st.display = true;
            return true;
        }
        if (tok == "block" || tok == "inline-flex" || tok == "inline-block") {
            st.mask |= kBit_Display;
            st.display = true;
            return true;
        }
        if (tok == "hidden") {
            st.mask |= kBit_Display;
            st.display = false;
            return true;
        }
        if (tok == "flex-row")         { st.mask |= kBit_FlexDir; st.flexDir = YGFlexDirectionRow; return true; }
        if (tok == "flex-col")         { st.mask |= kBit_FlexDir; st.flexDir = YGFlexDirectionColumn; return true; }
        if (tok == "flex-row-reverse") { st.mask |= kBit_FlexDir; st.flexDir = YGFlexDirectionRowReverse; return true; }
        if (tok == "flex-col-reverse") { st.mask |= kBit_FlexDir; st.flexDir = YGFlexDirectionColumnReverse; return true; }
        if (tok == "flex-wrap")        { st.mask |= kBit_FlexWrap; st.flexWrap = YGWrapWrap; return true; }
        if (tok == "flex-nowrap")      { st.mask |= kBit_FlexWrap; st.flexWrap = YGWrapNoWrap; return true; }
        if (tok == "flex-wrap-reverse"){ st.mask |= kBit_FlexWrap; st.flexWrap = YGWrapWrapReverse; return true; }
        if (tok == "flex-1") {
            st.mask |= kBit_FlexGrow | kBit_FlexShrink | kBit_FlexBasis;
            st.flexGrow = 1.0f; st.flexShrink = 1.0f;
            st.flexBasis = { 0.0f, kDimPercent };
            return true;
        }
        if (tok == "flex-auto") {
            st.mask |= kBit_FlexGrow | kBit_FlexShrink | kBit_FlexBasis;
            st.flexGrow = 1.0f; st.flexShrink = 1.0f;
            st.flexBasis = { 0.0f, kDimAuto };
            return true;
        }
        if (tok == "flex-initial") {
            st.mask |= kBit_FlexGrow | kBit_FlexShrink | kBit_FlexBasis;
            st.flexGrow = 0.0f; st.flexShrink = 1.0f;
            st.flexBasis = { 0.0f, kDimAuto };
            return true;
        }
        if (tok == "flex-none") {
            st.mask |= kBit_FlexGrow | kBit_FlexShrink | kBit_FlexBasis;
            st.flexGrow = 0.0f; st.flexShrink = 0.0f;
            st.flexBasis = { 0.0f, kDimAuto };
            return true;
        }
        if (tok == "grow")     { st.mask |= kBit_FlexGrow; st.flexGrow = 1.0f; return true; }
        if (tok == "grow-0")   { st.mask |= kBit_FlexGrow; st.flexGrow = 0.0f; return true; }
        if (tok == "shrink")   { st.mask |= kBit_FlexShrink; st.flexShrink = 1.0f; return true; }
        if (tok == "shrink-0") { st.mask |= kBit_FlexShrink; st.flexShrink = 0.0f; return true; }

        if (tok == "items-start")    { st.mask |= kBit_AlignItems; st.alignItems = YGAlignFlexStart; return true; }
        if (tok == "items-end")      { st.mask |= kBit_AlignItems; st.alignItems = YGAlignFlexEnd; return true; }
        if (tok == "items-center")   { st.mask |= kBit_AlignItems; st.alignItems = YGAlignCenter; return true; }
        if (tok == "items-baseline") { st.mask |= kBit_AlignItems; st.alignItems = YGAlignBaseline; return true; }
        if (tok == "items-stretch")  { st.mask |= kBit_AlignItems; st.alignItems = YGAlignStretch; return true; }

        if (tok == "self-auto")     { st.mask |= kBit_AlignSelf; st.alignSelf = YGAlignAuto; return true; }
        if (tok == "self-start")    { st.mask |= kBit_AlignSelf; st.alignSelf = YGAlignFlexStart; return true; }
        if (tok == "self-end")      { st.mask |= kBit_AlignSelf; st.alignSelf = YGAlignFlexEnd; return true; }
        if (tok == "self-center")   { st.mask |= kBit_AlignSelf; st.alignSelf = YGAlignCenter; return true; }
        if (tok == "self-stretch")  { st.mask |= kBit_AlignSelf; st.alignSelf = YGAlignStretch; return true; }

        if (tok == "justify-start")   { st.mask |= kBit_Justify; st.justify = YGJustifyFlexStart; return true; }
        if (tok == "justify-end")     { st.mask |= kBit_Justify; st.justify = YGJustifyFlexEnd; return true; }
        if (tok == "justify-center")  { st.mask |= kBit_Justify; st.justify = YGJustifyCenter; return true; }
        if (tok == "justify-between") { st.mask |= kBit_Justify; st.justify = YGJustifySpaceBetween; return true; }
        if (tok == "justify-around")  { st.mask |= kBit_Justify; st.justify = YGJustifySpaceAround; return true; }
        if (tok == "justify-evenly")  { st.mask |= kBit_Justify; st.justify = YGJustifySpaceEvenly; return true; }

        if (tok == "relative") { st.mask |= kBit_Position; st.position = YGPositionTypeRelative; return true; }
        if (tok == "absolute" || tok == "fixed") { st.mask |= kBit_Position; st.position = YGPositionTypeAbsolute; return true; }

        if (tok == "overflow-hidden" || tok == "overflow-clip") { st.mask |= kBit_Overflow; st.overflow = false; return true; }
        if (tok == "overflow-visible" || tok == "overflow-auto" || tok == "overflow-scroll") { st.mask |= kBit_Overflow; st.overflow = true; return true; }

        if (tok == "pointer-events-none") { st.mask |= kBit_PointerEvents; st.pointerEvents = false; return true; }
        if (tok == "pointer-events-auto") { st.mask |= kBit_PointerEvents; st.pointerEvents = true; return true; }
    }

    // --- Sizing ---
    auto applyDim = [&](std::string_view pfx, uint64_t bit, DimVal &dst, bool allowAuto) -> bool {
        if (tok.rfind(pfx, 0) != 0) return false;
        DimVal d;
        if (!ParseSpacing(tok.substr(pfx.size()), &d, allowAuto)) return false;
        if (neg) d.value = -d.value;
        st.mask |= bit;
        dst = d;
        return true;
    };

    if (!neg) {
        if (applyDim("w-", kBit_Width, st.width, true)) return true;
        if (applyDim("h-", kBit_Height, st.height, true)) return true;
        if (applyDim("min-w-", kBit_MinWidth, st.minWidth, false)) return true;
        if (applyDim("min-h-", kBit_MinHeight, st.minHeight, false)) return true;
        if (applyDim("max-w-", kBit_MaxWidth, st.maxWidth, false)) return true;
        if (applyDim("max-h-", kBit_MaxHeight, st.maxHeight, false)) return true;
        if (tok.rfind("size-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(5), &d, true)) {
                st.mask |= kBit_Width | kBit_Height;
                st.width = d;
                st.height = d;
                return true;
            }
        }
    }

    // --- Padding ---
    if (!neg) {
        if (tok.rfind("p-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(2), &d)) {
                st.mask |= kBit_PadTop | kBit_PadRight | kBit_PadBottom | kBit_PadLeft;
                st.padTop = st.padRight = st.padBottom = st.padLeft = d;
                return true;
            }
        }
        if (tok.rfind("px-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(3), &d)) {
                st.mask |= kBit_PadLeft | kBit_PadRight;
                st.padLeft = st.padRight = d;
                return true;
            }
        }
        if (tok.rfind("py-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(3), &d)) {
                st.mask |= kBit_PadTop | kBit_PadBottom;
                st.padTop = st.padBottom = d;
                return true;
            }
        }
        if (applyDim("pt-", kBit_PadTop, st.padTop, false)) return true;
        if (applyDim("pr-", kBit_PadRight, st.padRight, false)) return true;
        if (applyDim("pb-", kBit_PadBottom, st.padBottom, false)) return true;
        if (applyDim("pl-", kBit_PadLeft, st.padLeft, false)) return true;
    }

    // --- Margin ---
    if (tok.rfind("m-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(2), &d, true)) {
            if (neg) d.value = -d.value;
            st.mask |= kBit_MarTop | kBit_MarRight | kBit_MarBottom | kBit_MarLeft;
            st.marTop = st.marRight = st.marBottom = st.marLeft = d;
            return true;
        }
    }
    if (tok.rfind("mx-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(3), &d, true)) {
            if (neg) d.value = -d.value;
            st.mask |= kBit_MarLeft | kBit_MarRight;
            st.marLeft = st.marRight = d;
            return true;
        }
    }
    if (tok.rfind("my-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(3), &d, true)) {
            if (neg) d.value = -d.value;
            st.mask |= kBit_MarTop | kBit_MarBottom;
            st.marTop = st.marBottom = d;
            return true;
        }
    }
    if (applyDim("mt-", kBit_MarTop, st.marTop, true)) return true;
    if (applyDim("mr-", kBit_MarRight, st.marRight, true)) return true;
    if (applyDim("mb-", kBit_MarBottom, st.marBottom, true)) return true;
    if (applyDim("ml-", kBit_MarLeft, st.marLeft, true)) return true;

    // --- Insets ---
    if (tok.rfind("inset-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(6), &d, true)) {
            if (neg) d.value = -d.value;
            st.mask |= kBit_Top | kBit_Right | kBit_Bottom | kBit_Left;
            st.top = st.right = st.bottom = st.left = d;
            return true;
        }
    }
    if (applyDim("top-", kBit_Top, st.top, true)) return true;
    if (applyDim("right-", kBit_Right, st.right, true)) return true;
    if (applyDim("bottom-", kBit_Bottom, st.bottom, true)) return true;
    if (applyDim("left-", kBit_Left, st.left, true)) return true;

    // --- Gap ---
    if (!neg) {
        if (tok.rfind("gap-x-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(6), &d) && d.unit == kDimPx) {
                st.mask |= kBit_GapCol;
                st.gapCol = d.value;
                return true;
            }
        }
        if (tok.rfind("gap-y-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(6), &d) && d.unit == kDimPx) {
                st.mask |= kBit_GapRow;
                st.gapRow = d.value;
                return true;
            }
        }
        if (tok.rfind("gap-", 0) == 0) {
            DimVal d;
            if (ParseSpacing(tok.substr(4), &d) && d.unit == kDimPx) {
                st.mask |= kBit_GapRow | kBit_GapCol;
                st.gapRow = st.gapCol = d.value;
                return true;
            }
        }
    }

    // --- Background color ---
    if (!neg && tok.rfind("bg-", 0) == 0) {
        uint32_t c = 0;
        if (ResolveColorSV(tok.substr(3), &c)) {
            st.mask |= kBit_BgColor;
            st.box.background = c;
            return true;
        }
    }

    // --- Border ---
    if (!neg) {
        if (tok == "border") {
            st.mask |= kBit_BorderWidth;
            st.box.borderWidth = 1.0f;
            return true;
        }
        if (tok == "border-0") { st.mask |= kBit_BorderWidth; st.box.borderWidth = 0.0f; return true; }
        if (tok == "border-2") { st.mask |= kBit_BorderWidth; st.box.borderWidth = 2.0f; return true; }
        if (tok == "border-4") { st.mask |= kBit_BorderWidth; st.box.borderWidth = 4.0f; return true; }
        if (tok == "border-8") { st.mask |= kBit_BorderWidth; st.box.borderWidth = 8.0f; return true; }
        if (tok == "border-t" || tok == "border-b" || tok == "border-l" || tok == "border-r") {
            st.mask |= kBit_BorderWidth;
            st.box.borderWidth = 1.0f;
            return true;
        }
        if (tok.rfind("border-", 0) == 0) {
            uint32_t c = 0;
            if (ResolveColorSV(tok.substr(7), &c)) {
                st.mask |= kBit_BorderColor;
                st.box.borderColor = c;
                return true;
            }
        }
    }

    // --- Border Radius ---
    if (!neg && tok.rfind("rounded", 0) == 0) {
        float r = -2.0f;
        if (tok == "rounded")          r = 4.0f;
        else if (tok == "rounded-none") r = -1.0f;
        else if (tok == "rounded-xs")   r = 2.0f;
        else if (tok == "rounded-sm")   r = 4.0f;
        else if (tok == "rounded-md")   r = 6.0f;
        else if (tok == "rounded-lg")   r = 8.0f;
        else if (tok == "rounded-xl")   r = 12.0f;
        else if (tok == "rounded-2xl")  r = 16.0f;
        else if (tok == "rounded-3xl")  r = 24.0f;
        else if (tok == "rounded-full") r = 9999.0f;
        else if (tok.size() > 10 && tok.rfind("rounded-[", 0) == 0 && tok.back() == ']') {
            DimVal d;
            if (ParseSpacing(tok.substr(8), &d) && d.unit == kDimPx) {
                r = d.value;
            }
        }
        if (r > -2.0f) {
            st.mask |= kBit_Radius;
            st.box.radius = r;
            return true;
        }
    }

    // --- Shadow ---
    if (!neg && tok.rfind("shadow", 0) == 0) {
        if (tok == "shadow-none") {
            st.mask |= kBit_Shadow;
            st.box.shadowColor = 0; st.box.shadowBlur = 0; st.box.shadowX = 0; st.box.shadowY = 0;
            return true;
        }
        if (tok == "shadow-xs" || tok == "shadow-sm" || tok == "shadow") {
            st.mask |= kBit_Shadow;
            st.box.shadowColor = PackARGB(90, 0, 0, 0);
            st.box.shadowBlur = (tok == "shadow-xs") ? 3.0f : 6.0f;
            st.box.shadowX = 0.0f;
            st.box.shadowY = (tok == "shadow-xs") ? 1.0f : 2.0f;
            return true;
        }
        if (tok == "shadow-md" || tok == "shadow-lg" || tok == "shadow-xl" || tok == "shadow-2xl") {
            st.mask |= kBit_Shadow;
            st.box.shadowColor = PackARGB(115, 0, 0, 0);
            st.box.shadowBlur = (tok == "shadow-md") ? 10.0f : (tok == "shadow-lg") ? 16.0f : 24.0f;
            st.box.shadowX = 0.0f;
            st.box.shadowY = (tok == "shadow-md") ? 4.0f : 8.0f;
            return true;
        }
    }

    // --- Opacity ---
    if (!neg && tok.rfind("opacity-", 0) == 0) {
        float pct = 0.0f;
        if (ParseFloatSV(tok.substr(8), &pct)) {
            st.mask |= kBit_Opacity;
            st.opacity = pct / 100.0f;
            return true;
        }
    }

    // --- Transforms ---
    if (tok.rfind("translate-x-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(12), &d) && d.unit == kDimPx) {
            st.mask |= kBit_TranslateX;
            st.translateX = neg ? -d.value : d.value;
            return true;
        }
    }
    if (tok.rfind("translate-y-", 0) == 0) {
        DimVal d;
        if (ParseSpacing(tok.substr(12), &d) && d.unit == kDimPx) {
            st.mask |= kBit_TranslateY;
            st.translateY = neg ? -d.value : d.value;
            return true;
        }
    }
    if (tok.rfind("scale-x-", 0) == 0) {
        float pct = 0.0f;
        if (ParseFloatSV(tok.substr(8), &pct)) {
            st.mask |= kBit_ScaleX;
            st.scaleX = (neg ? -pct : pct) / 100.0f;
            return true;
        }
    }
    if (tok.rfind("scale-y-", 0) == 0) {
        float pct = 0.0f;
        if (ParseFloatSV(tok.substr(8), &pct)) {
            st.mask |= kBit_ScaleY;
            st.scaleY = (neg ? -pct : pct) / 100.0f;
            return true;
        }
    }
    if (tok.rfind("scale-", 0) == 0) {
        float pct = 0.0f;
        if (ParseFloatSV(tok.substr(6), &pct)) {
            st.mask |= kBit_ScaleX | kBit_ScaleY;
            st.scaleX = st.scaleY = (neg ? -pct : pct) / 100.0f;
            return true;
        }
    }
    if (tok.rfind("rotate-", 0) == 0) {
        float deg = 0.0f;
        if (ParseFloatSV(tok.substr(7), &deg)) {
            st.mask |= kBit_Rotate;
            st.rotate = neg ? -deg : deg;
            return true;
        }
    }

    // --- Typography tokens (handled by JS text/font layer) ---
    if (!neg && (tok.rfind("text-", 0) == 0 || tok.rfind("font-", 0) == 0
                 || tok.rfind("leading-", 0) == 0 || tok.rfind("tracking-", 0) == 0)) {
        st.meta.hasTextProps = true;
        return true;
    }

    return false;
}

static inline void SetYogaDim(YGNodeRef node,
                              void (*pxFn)(YGNodeRef, float),
                              void (*pctFn)(YGNodeRef, float),
                              void (*autoFn)(YGNodeRef),
                              const DimVal &d)
{
    if (d.unit == kDimPx) {
        pxFn(node, d.value);
    } else if (d.unit == kDimPercent) {
        pctFn(node, d.value);
    } else if (autoFn) {
        autoFn(node);
    }
}

static inline void SetYogaEdge(YGNodeRef node,
                               YGEdge edge,
                               void (*pxFn)(YGNodeRef, YGEdge, float),
                               void (*pctFn)(YGNodeRef, YGEdge, float),
                               void (*autoFn)(YGNodeRef, YGEdge),
                               const DimVal &d)
{
    if (d.unit == kDimPx) {
        pxFn(node, edge, d.value);
    } else if (d.unit == kDimPercent) {
        pctFn(node, edge, d.value);
    } else if (autoFn) {
        autoFn(node, edge);
    }
}

struct CacheBucket
{
    std::string key;
    CompiledStyle style;
};

struct EngineCache
{
    std::unordered_map<uint64_t, CacheBucket> l1;
    TailwindStats stats;

    EngineCache() { l1.reserve(1024); }
};

static EngineCache &GetCache()
{
    static EngineCache cache;
    return cache;
}

static const CompiledStyle *CompileOrLookup(const char *classes, size_t len)
{
    EngineCache &cache = GetCache();
    uint64_t h = HashFNV1a(classes, len);

    auto it = cache.l1.find(h);
    if (it != cache.l1.end()
        && it->second.key.size() == len
        && memcmp(it->second.key.data(), classes, len) == 0) {
        cache.stats.l1Hits++;
        return &it->second.style;
    }

    cache.stats.l1Misses++;

    CompiledStyle compiled;
    size_t i = 0;
    while (i < len) {
        while (i < len && (classes[i] == ' ' || classes[i] == '\t'
                           || classes[i] == '\n' || classes[i] == '\r')) {
            i++;
        }
        size_t start = i;
        while (i < len && classes[i] != ' ' && classes[i] != '\t'
               && classes[i] != '\n' && classes[i] != '\r') {
            i++;
        }
        if (i > start) {
            std::string_view tok(classes + start, i - start);
            cache.stats.tokensCompiled++;
            if (CompileToken(tok, compiled)) {
                compiled.meta.matchedTokens++;
            } else {
                compiled.meta.hasUnknown = true;
            }
        }
    }

    // Avoid unbounded memory growth under arbitrary-value stress tests
    if (cache.l1.size() >= 16384) {
        cache.l1.clear();
    }

    auto res = cache.l1.insert_or_assign(h, CacheBucket{ std::string(classes, len), compiled });
    cache.stats.l1Entries = cache.l1.size();
    return &res.first->second.style;
}

} // anonymous namespace

bool TailwindEngine::ResolveColor(const char *str, size_t len, uint32_t *outARGB)
{
    if (!str || !len || !outARGB) return false;
    return ResolveColorSV(std::string_view(str, len), outARGB);
}

TailwindApplyResult TailwindEngine::Apply(CanvasHandler *handler,
                                          const char *classes,
                                          size_t len)
{
    if (!handler || !classes || len == 0) {
        return TailwindApplyResult{};
    }

    const CompiledStyle *st = CompileOrLookup(classes, len);
    const uint64_t m = st->mask;
    YGNodeRef yg = handler->m_YogaRef;

    if (m & (kBit_Width | kBit_Height | kBit_MinWidth | kBit_MinHeight
             | kBit_MaxWidth | kBit_MaxHeight)) {
        if (m & kBit_Width) {
            SetYogaDim(yg, YGNodeStyleSetWidth, YGNodeStyleSetWidthPercent,
                       YGNodeStyleSetWidthAuto, st->width);
            if (st->width.unit == kDimPx) handler->p_Width.set(st->width.value);
        }
        if (m & kBit_Height) {
            SetYogaDim(yg, YGNodeStyleSetHeight, YGNodeStyleSetHeightPercent,
                       YGNodeStyleSetHeightAuto, st->height);
            if (st->height.unit == kDimPx) handler->p_Height.set(st->height.value);
        }
        if (m & kBit_MinWidth) {
            SetYogaDim(yg, YGNodeStyleSetMinWidth, YGNodeStyleSetMinWidthPercent,
                       nullptr, st->minWidth);
        }
        if (m & kBit_MinHeight) {
            SetYogaDim(yg, YGNodeStyleSetMinHeight, YGNodeStyleSetMinHeightPercent,
                       nullptr, st->minHeight);
        }
        if (m & kBit_MaxWidth) {
            SetYogaDim(yg, YGNodeStyleSetMaxWidth, YGNodeStyleSetMaxWidthPercent,
                       nullptr, st->maxWidth);
        }
        if (m & kBit_MaxHeight) {
            SetYogaDim(yg, YGNodeStyleSetMaxHeight, YGNodeStyleSetMaxHeightPercent,
                       nullptr, st->maxHeight);
        }
    }

    if (m & (kBit_PadTop | kBit_PadRight | kBit_PadBottom | kBit_PadLeft)) {
        if (m & kBit_PadTop)    SetYogaEdge(yg, YGEdgeTop,    YGNodeStyleSetPadding, YGNodeStyleSetPaddingPercent, nullptr, st->padTop);
        if (m & kBit_PadRight)  SetYogaEdge(yg, YGEdgeRight,  YGNodeStyleSetPadding, YGNodeStyleSetPaddingPercent, nullptr, st->padRight);
        if (m & kBit_PadBottom) SetYogaEdge(yg, YGEdgeBottom, YGNodeStyleSetPadding, YGNodeStyleSetPaddingPercent, nullptr, st->padBottom);
        if (m & kBit_PadLeft)   SetYogaEdge(yg, YGEdgeLeft,   YGNodeStyleSetPadding, YGNodeStyleSetPaddingPercent, nullptr, st->padLeft);
    }

    if (m & (kBit_MarTop | kBit_MarRight | kBit_MarBottom | kBit_MarLeft)) {
        if (m & kBit_MarTop)    SetYogaEdge(yg, YGEdgeTop,    YGNodeStyleSetMargin, YGNodeStyleSetMarginPercent, YGNodeStyleSetMarginAuto, st->marTop);
        if (m & kBit_MarRight)  SetYogaEdge(yg, YGEdgeRight,  YGNodeStyleSetMargin, YGNodeStyleSetMarginPercent, YGNodeStyleSetMarginAuto, st->marRight);
        if (m & kBit_MarBottom) SetYogaEdge(yg, YGEdgeBottom, YGNodeStyleSetMargin, YGNodeStyleSetMarginPercent, YGNodeStyleSetMarginAuto, st->marBottom);
        if (m & kBit_MarLeft)   SetYogaEdge(yg, YGEdgeLeft,   YGNodeStyleSetMargin, YGNodeStyleSetMarginPercent, YGNodeStyleSetMarginAuto, st->marLeft);
    }

    if (m & (kBit_Top | kBit_Right | kBit_Bottom | kBit_Left)) {
        if (m & kBit_Top)    SetYogaEdge(yg, YGEdgeTop,    YGNodeStyleSetPosition, YGNodeStyleSetPositionPercent, nullptr, st->top);
        if (m & kBit_Right)  SetYogaEdge(yg, YGEdgeRight,  YGNodeStyleSetPosition, YGNodeStyleSetPositionPercent, nullptr, st->right);
        if (m & kBit_Bottom) SetYogaEdge(yg, YGEdgeBottom, YGNodeStyleSetPosition, YGNodeStyleSetPositionPercent, nullptr, st->bottom);
        if (m & kBit_Left)   SetYogaEdge(yg, YGEdgeLeft,   YGNodeStyleSetPosition, YGNodeStyleSetPositionPercent, nullptr, st->left);
    }

    if (m & kBit_FlexDir)    YGNodeStyleSetFlexDirection(yg, st->flexDir);
    if (m & kBit_FlexWrap)   YGNodeStyleSetFlexWrap(yg, st->flexWrap);
    if (m & kBit_Justify)    YGNodeStyleSetJustifyContent(yg, st->justify);
    if (m & kBit_AlignItems) YGNodeStyleSetAlignItems(yg, st->alignItems);
    if (m & kBit_AlignSelf)  YGNodeStyleSetAlignSelf(yg, st->alignSelf);
    if (m & kBit_FlexGrow)   YGNodeStyleSetFlexGrow(yg, st->flexGrow);
    if (m & kBit_FlexShrink) YGNodeStyleSetFlexShrink(yg, st->flexShrink);
    if (m & kBit_FlexBasis) {
        SetYogaDim(yg, YGNodeStyleSetFlexBasis, YGNodeStyleSetFlexBasisPercent,
                   YGNodeStyleSetFlexBasisAuto, st->flexBasis);
    }
    if (m & kBit_GapRow)     YGNodeStyleSetGap(yg, YGGutterRow, st->gapRow);
    if (m & kBit_GapCol)     YGNodeStyleSetGap(yg, YGGutterColumn, st->gapCol);
    if (m & kBit_Position) {
        YGNodeStyleSetPositionType(yg, st->position);
        handler->setPositioning(st->position == YGPositionTypeAbsolute
                                    ? CanvasHandler::COORD_ABSOLUTE
                                    : CanvasHandler::COORD_RELATIVE);
    }
    if (m & kBit_Display) {
        YGNodeStyleSetDisplay(yg, st->display ? YGDisplayFlex : YGDisplayNone);
        handler->setPropDisplay(st->display);
    }
    if (m & kBit_Overflow)      handler->setOverflow(st->overflow);
    if (m & kBit_Opacity)       handler->setPropOpacity(st->opacity);
    if (m & kBit_PointerEvents) handler->m_PointerEvents = st->pointerEvents;

    if (m & (kBit_TranslateX | kBit_TranslateY | kBit_ScaleX | kBit_ScaleY | kBit_Rotate)) {
        if (m & kBit_TranslateX) handler->m_Transform.translateX = st->translateX;
        if (m & kBit_TranslateY) handler->m_Transform.translateY = st->translateY;
        if (m & kBit_ScaleX)     handler->m_Transform.scaleX     = st->scaleX;
        if (m & kBit_ScaleY)     handler->m_Transform.scaleY     = st->scaleY;
        if (m & kBit_Rotate)     handler->m_Transform.rotate     = st->rotate;
    }

    if (m & kBoxMask) {
        /* Replacing an element's Tailwind class string builds a clean Box from the active classes */
        CanvasHandler::Box box;
        if (m & kBit_BgColor)     box.background  = st->box.background;
        if (m & kBit_BorderColor) box.borderColor = st->box.borderColor;
        if (m & kBit_BorderWidth) box.borderWidth = st->box.borderWidth;
        if (m & kBit_Radius)      box.radius      = st->box.radius;
        if (m & kBit_Shadow) {
            box.shadowColor = st->box.shadowColor;
            box.shadowBlur  = st->box.shadowBlur;
            box.shadowX     = st->box.shadowX;
            box.shadowY     = st->box.shadowY;
        }
        handler->setBox(box);
    }
    if (!(m & kBit_Opacity) && handler->p_Opacity.get() != 1.0f) {
        handler->setPropOpacity(1.0f);
    }

    return st->meta;
}

TailwindStats TailwindEngine::GetStats()
{
    EngineCache &cache = GetCache();
    cache.stats.l1Entries = cache.l1.size();
    return cache.stats;
}

void TailwindEngine::ClearCache()
{
    EngineCache &cache = GetCache();
    cache.l1.clear();
    cache.stats = TailwindStats{};
}

} // namespace Graphics
} // namespace Nidium
