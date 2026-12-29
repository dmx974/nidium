/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/SkiaContext.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdarg.h>
#include <stdbool.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <math.h>

#include <algorithm>
#include <chrono>
#include <list>
#include <string>
#include <unordered_map>
#include <vector>

#define NIDIUM_SKIA_CACHE_MAX_BYTES (256 * 1024 * 1024)

/* Samples per pixel, for what is antialiased with multisampling */
#define NIDIUM_SKIA_MSAA_SAMPLES 8

/*
    Without multisampling, paths bigger than this area are drawn by the CPU (it's the
    limit used by AtlasPathRenderer). One takes ~0.2ms.
*/
#define NIDIUM_BIG_PATH_AREA (256 * 256)
#define NIDIUM_MAX_BIG_PATHS_PER_FRAME 10

#if defined(__linux__) && !defined(UINT32_MAX)
#define UINT32_MAX 4294967295u
#endif

#include "include/core/SkBlurTypes.h"
#include "include/core/SkCanvas.h"
#include "include/core/SkColorFilter.h"
#include "include/core/SkData.h"
#include "include/core/SkFontMetrics.h"
#include "include/core/SkFontMgr.h"
#include "include/core/SkImage.h"
#include "include/core/SkMaskFilter.h"
#include "include/core/SkMatrix.h"
#include "include/core/SkPathUtils.h"
#include "include/core/SkRRect.h"
#include "include/core/SkTextBlob.h"
#include "include/core/SkTypeface.h"
#include "include/effects/SkDashPathEffect.h"
#include "include/effects/SkImageFilters.h"
#include "include/gpu/ganesh/GrContextOptions.h"
#ifndef NIDIUM_GRAPHITE
#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/GrDirectContext.h"
#include "include/gpu/ganesh/GrRecordingContext.h"
#include "include/gpu/ganesh/SkSurfaceGanesh.h"
#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#include "include/gpu/ganesh/gl/GrGLDirectContext.h"
#include "include/gpu/ganesh/gl/GrGLInterface.h"
#endif
#include "include/utils/SkParse.h"
#ifdef NIDIUM_WINDOW_RENDERER
#include "Graphics/WindowRenderer.h"
#endif
#ifdef NIDIUM_GRAPHITE
#include "Graphics/GraphiteContext.h"
#endif
#include "Graphics/TextShaper.h"
#ifdef __APPLE__
#include "include/ports/SkFontMgr_mac_ct.h"
#elif defined(_WIN32)
#include "include/ports/SkTypeface_win.h"
#else
#include "include/ports/SkFontMgr_fontconfig.h"
#include "include/ports/SkFontScanner_FreeType.h"
#endif

#include "Interface/SystemInterface.h"
#include "Core/Path.h"

#include "Graphics/Image.h"
#include "Graphics/Gradient.h"
#include "Graphics/GLContext.h"
#include "Binding/JSDocument.h"
#include "Binding/JSCanvas2DContext.h"
#include "Graphics/TextLayout.h"

using Nidium::Core::PtrAutoDelete;
using Nidium::Core::Path;
using Nidium::Interface::SystemInterface;
using Nidium::IO::Stream;
using Nidium::Binding::JSDocument;
using Nidium::Binding::JSCanvasPattern;
using Nidium::Frontend::Context;

namespace Nidium {
namespace Graphics {

/*
    The modes of the web, and "darker" (what WebKit had). The first name of a
    mode is the one that is read back.
*/
static const struct
{
    const char *str;
    SkBlendMode mode;
} nidium_blend_mode[] = {
    { "source-over", SkBlendMode::kSrcOver },
    { "source-in", SkBlendMode::kSrcIn },
    { "source-out", SkBlendMode::kSrcOut },
    { "source-atop", SkBlendMode::kSrcATop },
    { "destination-over", SkBlendMode::kDstOver },
    { "destination-in", SkBlendMode::kDstIn },
    { "destination-out", SkBlendMode::kDstOut },
    { "destination-atop", SkBlendMode::kDstATop },
    { "lighter", SkBlendMode::kPlus },
    { "copy", SkBlendMode::kSrc },
    { "xor", SkBlendMode::kXor },
    { "multiply", SkBlendMode::kMultiply },
    { "screen", SkBlendMode::kScreen },
    { "overlay", SkBlendMode::kOverlay },
    { "darken", SkBlendMode::kDarken },
    { "darker", SkBlendMode::kDarken },
    { "lighten", SkBlendMode::kLighten },
    { "color-dodge", SkBlendMode::kColorDodge },
    { "color-burn", SkBlendMode::kColorBurn },
    { "hard-light", SkBlendMode::kHardLight },
    { "soft-light", SkBlendMode::kSoftLight },
    { "difference", SkBlendMode::kDifference },
    { "exclusion", SkBlendMode::kExclusion },
    { "hue", SkBlendMode::kHue },
    { "saturation", SkBlendMode::kSaturation },
    { "color", SkBlendMode::kColor },
    { "luminosity", SkBlendMode::kLuminosity },
};

// {{{ Static funcs and macros
/* Current SkPaint (change during a this::save()/restore()) */
#define PAINT (&m_State->m_Paint)
#define PAINT_STROKE (&m_State->m_PaintStroke)
#define FONT (&m_State->m_Font)

/* TODO: Move this to an util file */
#define WHITESPACE      \
    while (' ' == *str) \
        ++str;

/*
 * Parse color channel value
 */

#define CHANNEL(NAME)                         \
    c = 0;                                    \
    if (*str >= '0' && *str <= '9') {         \
        do {                                  \
            c *= 10;                          \
            c += *str++ - '0';                \
        } while (*str >= '0' && *str <= '9'); \
    } else {                                  \
        return 0;                             \
    }                                         \
    if (c > 255) c = 255;                     \
    NAME = c;                                 \
    while (' ' == *str || ',' == *str)        \
        str++;


static int count_separators(const char *str, const char *sep)
{
    char c;
    int separators = 0;
    while ((c = *str++) != '\0') {
        if (strchr(sep, c) == NULL) continue;
        do {
            if ((c = *str++) == '\0') goto goHome;
        } while (strchr(sep, c) != NULL);
        separators++;
    }
goHome:
    return separators;
}

static inline int32_t argb_from_rgba(uint8_t r, uint8_t g, uint8_t b, uint8_t a)
{
    return a << 24 | r << 16 | g << 8 | b;
}

static int32_t rgba_from_rgba_string(const char *str, short *ok)
{
    if (str == strstr(str, "rgba(")) {
        str += 5;
        WHITESPACE;
        uint8_t r = 0, g = 0, b = 0;
        int c;
        float a = 0;
        CHANNEL(r);
        CHANNEL(g);
        CHANNEL(b);
        if (*str >= '1' && *str <= '9') {
            a = 1;
        } else {
            if ('0' == *str) ++str;
            if ('.' == *str) {
                ++str;
                float n = .1;
                while (*str >= '0' && *str <= '9') {
                    a += (*str++ - '0') * n;
                    n *= .1;
                }
            }
        }
        return *ok = 1, argb_from_rgba(r, g, b, static_cast<int>(a * 255));
    }
    return *ok = 0;
}


static int32_t argb_from_rgb(uint8_t r, uint8_t g, uint8_t b)
{
    return argb_from_rgba(r, g, b, 255);
}

/*
 * Return rgb from "rgb()"
 */

static int32_t rgba_from_rgb_string(const char *str, short *ok)
{
    if (str == strstr(str, "rgb(")) {
        str += 4;
        WHITESPACE;
        uint8_t r = 0, g = 0, b = 0;
        int c;
        CHANNEL(r);
        CHANNEL(g);
        CHANNEL(b);
        return *ok = 1, argb_from_rgb(r, g, b);
    }
    return *ok = 0;
}


static inline double calcHue(double temp1, double temp2, double hueVal)
{
    if (hueVal < 0.0)
        hueVal++;
    else if (hueVal > 1.0)
        hueVal--;

    if (hueVal * 6.0 < 1.0) return temp1 + (temp2 - temp1) * hueVal * 6.0;
    if (hueVal * 2.0 < 1.0) return temp2;
    if (hueVal * 3.0 < 2.0)
        return temp1 + (temp2 - temp1) * (2.0 / 3.0 - hueVal) * 6.0;

    return temp1;
}

/* Convert the blur of a shadow to the standard deviation expected by Skia */
static inline SkScalar BlurToSigma(double blur)
{
    return blur > 0 ? 0.57735f * blur + 0.5f : 0;
}

static inline bool isBreakable(const unsigned char c)
{
    return (c == ' ' || c == '.' || c == ',' || c == '-' /*|| c == 0xAD*/);
}

/* The ratio a context has when none is given : the one of the display */
static float RatioOr(float ratio)
{
    return ratio > 0 ? ratio : SystemInterface::GetInstance()->backingStorePixelRatio();
}

SkiaContext::SkiaContext(std::shared_ptr<CanvasSurface> surface, float ratio)
    : m_CanvasBindMode(SkiaContext::BIND_NO), m_State(new struct _State),
      m_CSurface(surface), m_Ratio(ratio), m_FontSkew(-0.25)
{
    this->init();
}

SkiaContext::SkiaContext(SkISize size, float ratio)
    : m_CanvasBindMode(SkiaContext::BIND_RECORD), m_State(new struct _State),
      m_RecordSize(size), m_Ratio(ratio), m_FontSkew(-0.25)
{
    this->beginRecording(nullptr);
    this->init();
}

void SkiaContext::init()
{
    scale(m_Ratio, m_Ratio);

    initPaints();

    this->setSmooth(true);
}

// {{{ Recording
/*
    A record that is given to the compositor too many times without having
    been cleared is the one of a canvas drawn bit by bit : it needs a surface.
*/
#define NIDIUM_MAX_RECORD_APPENDS 4

/*
    A record is kept drawn in a texture when what it draws costs this much
    (see willDraw() : a path or a shadow is enough) and when it was composed
    this number of frames without any change.
*/
#define NIDIUM_RECORD_CACHE_COST 8
#define NIDIUM_RECORD_CACHE_FRAMES 3
#define NIDIUM_RECORD_COST_PATH 8
#define NIDIUM_RECORD_COST_SHADOW 8

SkiaContext *SkiaContext::CreateRecording(int width, int height, float ratio)
{
    ratio = RatioOr(ratio);

    return new SkiaContext(SkISize::Make(ceilf(nidium_max(width, 1) * ratio),
                                         ceilf(nidium_max(height, 1) * ratio)), ratio);
}

void SkiaContext::beginRecording(sk_sp<SkPicture> content)
{
    m_Recorder     = std::make_unique<SkPictureRecorder>();
    m_RecordCanvas = m_Recorder->beginRecording(SkRect::Make(m_RecordSize));

    if (content) {
        m_RecordCanvas->drawPicture(content);
    }
}

void SkiaContext::restoreCanvasState(SkCanvas *canvas, const SkM44 &matrix)
{
    std::vector<struct _State *> states;

    for (struct _State *state = m_State; state; state = state->next) {
        states.push_back(state);
    }

    /* From the first state to the current one */
    for (auto it = states.rbegin(); it != states.rend(); ++it) {
        struct _State *state = *it;

        /* The clips are in the coordinates of the surface */
        canvas->resetMatrix();
        for (size_t i = state->m_InheritedClips; i < state->m_Clips.size(); i++) {
            canvas->clipPath(state->m_Clips[i], true);
        }

        if (state != m_State) {
            /* restore() will give this matrix back */
            canvas->setMatrix(state->m_SavedMatrix);
            canvas->save();
        }
    }

    canvas->setMatrix(matrix);
}

sk_sp<SkPicture> SkiaContext::picture()
{
    if (!m_Recorder) {
        return nullptr;
    }

    if (m_RecordDirty || !m_Record.picture) {
        if (m_Record.picture && ++m_RecordAppends > NIDIUM_MAX_RECORD_APPENDS) {
            this->useSurface("drawn over without clear()");

            return nullptr;
        }

        SkM44 matrix = m_RecordCanvas->getLocalToDevice();

        /*
            A record can't be read while it's written : this one ends, and
            the next one starts with it.
        */
        m_Record.picture = m_Recorder->finishRecordingAsPicture();
        m_RecordDirty    = false;

        m_Record.changed();

        this->beginRecording(m_Record.picture);
        this->restoreCanvasState(m_RecordCanvas, matrix);
    }

    return m_Record.picture;
}

CanvasRecord SkiaContext::takeRecord()
{
    CanvasRecord record;

    if (m_Recorder) {
        std::swap(record, m_Record);

        record.picture = m_Recorder->finishRecordingAsPicture();
        record.changed();

        m_RecordCanvas = nullptr;
        m_Recorder.reset();
    }

    return record;
}

sk_sp<SkImage> CanvasRecord::cache(bool translucent, bool any)
{
    if (!picture || image) {
        return image;
    }

    if (++frames <= NIDIUM_RECORD_CACHE_FRAMES) {
        return nullptr;
    }

    /* Translucent, it's drawn in a layer at each frame unless it's one shape */
    if (!any && cost < NIDIUM_RECORD_CACHE_COST && !(translucent && this->needsLayer())) {
        return nullptr;
    }

    SkiaGPU *gr = SkiaContext::GetGrContext();

    if (!gr) {
        return nullptr;
    }

    /* The size of the surface the canvas would have */
    SkRect bounds = picture->cullRect();

    /* The image keeps the texture, which goes back to Skia with it */
    sk_sp<SkSurface> surface = MakeGPUSurface(
        gr, SkImageInfo::MakeN32Premul(static_cast<int>(bounds.width()), static_cast<int>(bounds.height())), true, false);

    if (!surface) {
        return nullptr;
    }

    surface->getCanvas()->clear(0x00000000);
    surface->getCanvas()->drawPicture(picture);

    image = ImageOfSurface(surface.get());

    return image;
}

size_t SkiaContext::surfaceBytes() const
{
    if (!m_CSurface) {
        return 0;
    }

    size_t pixels = static_cast<size_t>(m_CSurface->width()) * m_CSurface->height();

    return pixels * (m_CSurface->hasMultisampling() ? 44 : 4);
}

bool SkiaContext::surfaceMultisampled() const
{
    return m_CSurface && m_CSurface->hasMultisampling();
}

size_t SkiaContext::recordBytes() const
{
    return m_Record.picture ? m_Record.picture->approximateBytesUsed() : 0;
}

size_t SkiaContext::cachedPictureBytes() const
{
    return m_Record.image
               ? static_cast<size_t>(m_Record.image->width()) * m_Record.image->height() * 4
               : 0;
}

bool SkiaContext::useSurface(const char *reason)
{
    if (!m_Recorder) {
        return true;
    }

    SkiaGPU *gr = GetGrContext();
    std::shared_ptr<CanvasSurface> surface;

    if (gr || IsDeviceLost()) {
        surface = CanvasSurface::Create(m_RecordSize.width(), m_RecordSize.height(), gr);
    }

    if (!surface) {
        ndm_logf(NDM_LOG_ERROR, "SkiaContext", "Failed to create a surface of %dx%d",
                 m_RecordSize.width(), m_RecordSize.height());
        return false;
    }

    SkM44 matrix             = m_RecordCanvas->getLocalToDevice();
    sk_sp<SkPicture> content = m_Recorder->finishRecordingAsPicture();

    m_RecordCanvas = nullptr;
    m_Recorder.reset();
    m_Record.picture.reset();
    m_Record.changed();
    m_RecordDirty = false;

    m_CSurface       = surface;
    m_CanvasBindMode = BIND_ONSCREEN;
    m_SurfaceReason  = reason;

    SkCanvas *canvas = getCanvas();

    canvas->clear(0x00000000);
    canvas->drawPicture(content);

    this->restoreCanvasState(canvas, matrix);

    return true;
}

void SkiaContext::forgetRecord()
{
    SkM44 matrix = m_RecordCanvas->getLocalToDevice();

    this->beginRecording(nullptr);
    this->restoreCanvasState(m_RecordCanvas, matrix);

    m_Record        = CanvasRecord();
    m_RecordAppends = 0;
    m_RecordDirty   = true;
}

void SkiaContext::clear(uint32_t color)
{
    if (m_Recorder) {
        if (this->hasClip()) {
            /* Only a part is cleared */
            this->useSurface("clear() of a clipped part");
        } else {
            this->forgetRecord();

            if (color == 0x00000000) {
                return;
            }
        }
    }

    getCanvas()->clear(color);
}
// }}}

SkColor
makeRGBAFromHSLA(double hue, double saturation, double lightness, double alpha)
{
    const double scaleFactor = nextafter(256.0, 0.0);

    if (!saturation) {
        int greyValue = static_cast<int>(lightness * scaleFactor);
        return SkColorSetARGB(static_cast<int>(alpha * scaleFactor), greyValue,
                              greyValue, greyValue);
    }

    double temp2 = lightness < 0.5
                       ? lightness * (1.0 + saturation)
                       : lightness + saturation - lightness * saturation;
    double temp1 = 2.0 * lightness - temp2;

    return SkColorSetARGB(
        static_cast<int>(alpha * scaleFactor),
        static_cast<int>(calcHue(temp1, temp2, hue + 1.0 / 3.0) * scaleFactor),
        static_cast<int>(calcHue(temp1, temp2, hue) * scaleFactor),
        static_cast<int>(calcHue(temp1, temp2, hue - 1.0 / 3.0) * scaleFactor));
}

/*
    The arguments of a color function of CSS : up to 4 numbers, separated
    by commas, spaces or a slash, each one a percentage or not (a unit is
    skipped : hues are degrees). 0 when it can't be read.
*/
static int ParseColorArgs(const char *str, double values[4], bool percent[4])
{
    const char *p = strchr(str, '(');
    int count     = 0;

    if (!p) {
        return 0;
    }

    for (p++; *p && *p != ')';) {
        if (*p == ' ' || *p == '\t' || *p == ',' || *p == '/') {
            p++;
            continue;
        }

        char *end;
        double value = strtod(p, &end);

        if (end == p || count == 4 || !std::isfinite(value)) {
            return 0;
        }

        p              = end;
        percent[count] = (*p == '%');

        if (*p == '%') {
            p++;
        } else {
            while (isalpha(static_cast<unsigned char>(*p))) {
                p++;
            }
        }

        values[count++] = value;
    }

    return count;
}

static double ColorAlpha(int count, const double values[4], const bool percent[4])
{
    if (count < 4) {
        return 1.;
    }

    /* (The macro takes a value, not an expression) */
    double alpha = percent[3] ? values[3] / 100. : values[3];

    return nidium_clamp(alpha, 0., 1.);
}

static int HexDigit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;

    return -1;
}

/*
    A color of CSS : #rgb, #rgba, #rrggbb, #rrggbbaa, rgb() and hsl() (with
    commas or spaces, an alpha that is a number or a percentage ; the
    saturation and the lightness are percentages, with the sign or
    without), the names, "transparent". Nothing when it can't be read.
*/
std::optional<uint32_t> SkiaContext::ReadColor(const char *str)
{
    double values[4];
    bool percent[4];

    while (*str == ' ' || *str == '\t') {
        str++;
    }

    if (str[0] == '#') {
        int digits[8];
        int count = 0;

        for (const char *p = str + 1; *p && *p != ' '; p++, count++) {
            if (count == 8 || (digits[count] = HexDigit(*p)) < 0) {
                return std::nullopt;
            }
        }

        switch (count) {
            case 3:
            case 4:
                return SkColorSetARGB(count == 4 ? digits[3] * 17 : 255, digits[0] * 17,
                                      digits[1] * 17, digits[2] * 17);
            case 6:
            case 8:
                return SkColorSetARGB(count == 8 ? digits[6] * 16 + digits[7] : 255,
                                      digits[0] * 16 + digits[1], digits[2] * 16 + digits[3],
                                      digits[4] * 16 + digits[5]);
            default:
                return std::nullopt;
        }
    }

    if (strncasecmp(str, "rgb", 3) == 0) {
        int count = ParseColorArgs(str, values, percent);

        if (count < 3) {
            return std::nullopt;
        }

        auto channel = [&](int i) {
            double value = percent[i] ? values[i] * 2.55 : values[i];

            return static_cast<int>(lround(nidium_clamp(value, 0., 255.)));
        };

        return SkColorSetARGB(static_cast<int>(lround(ColorAlpha(count, values, percent) * 255.)),
                              channel(0), channel(1), channel(2));
    }

    if (strncasecmp(str, "hsl", 3) == 0) {
        int count = ParseColorArgs(str, values, percent);

        if (count < 3) {
            ndm_log(NDM_LOG_WARN, "Canvas", "Couldn't parse color");
            return std::nullopt;
        }

        double hue        = fmod(values[0], 360.);
        double saturation = values[1] / 100., lightness = values[2] / 100.;

        return makeRGBAFromHSLA((hue < 0 ? hue + 360. : hue) / 360.,
                                nidium_clamp(saturation, 0., 1.),
                                nidium_clamp(lightness, 0., 1.),
                                ColorAlpha(count, values, percent));
    }

    if (strncasecmp(str, "transparent", 11) == 0) {
        return 0;
    }

    /* The names are the same in capitals, Skia has them in lowercase */
    std::string name(str);
    SkColor color = SK_ColorBLACK;

    name.erase(name.find_last_not_of(" \t") + 1);
    std::transform(name.begin(), name.end(), name.begin(),
                   [](unsigned char c) { return static_cast<char>(tolower(c)); });

    /* What Skia hasn't : the names with "grey" (but one), and the last one CSS got */
    if (size_t grey = name.find("grey"); grey != std::string::npos && name != "lightgrey") {
        name[grey + 2] = 'a';
    } else if (name == "rebeccapurple") {
        return SkColorSetRGB(0x66, 0x33, 0x99);
    }

    if (!SkParse::FindNamedColor(name.c_str(), name.size(), &color)) {
        return std::nullopt;
    }

    return color;
}

/* Black when it can't be read, and transparent black for a function that can't */
uint32_t SkiaContext::ParseColor(const char *str)
{
    if (std::optional<uint32_t> color = ReadColor(str)) {
        return *color;
    }

    while (*str == ' ' || *str == '\t') {
        str++;
    }

    return strncasecmp(str, "rgb", 3) == 0 || strncasecmp(str, "hsl", 3) == 0 ? 0 : SK_ColorBLACK;
}

SkFontMgr *SkiaContext::GetFontMgr()
{
#ifdef __APPLE__
    static sk_sp<SkFontMgr> fontMgr = SkFontMgr_New_CoreText(nullptr);
#elif defined(_WIN32)
    static sk_sp<SkFontMgr> fontMgr = SkFontMgr_New_DirectWrite();
#else
    static sk_sp<SkFontMgr> fontMgr
        = SkFontMgr_New_FontConfig(nullptr, SkFontScanner_Make_FreeType());
#endif

    return fontMgr.get();
}

sk_sp<SkTypeface> SkiaContext::CreateTypeface(const void *data, size_t len)
{
    return GetFontMgr()->makeFromData(SkData::MakeWithCopy(data, len));
}

void SkiaContext::initPaints()
{
    /* The font of a text that names none, the same as rich text has */
    static sk_sp<SkTypeface> defaultTypeface = TextLayout::ResolveTypeface("sans-serif", 400, false, true);

    for (SkPaint *paint : { PAINT, PAINT_STROKE }) {
        paint->setColor(SK_ColorBLACK);
        paint->setAntiAlias(true);
        paint->setDither(true);
    }

    PAINT->setStyle(SkPaint::kFill_Style);
    PAINT_STROKE->setStyle(SkPaint::kStroke_Style);

    FONT->setTypeface(defaultTypeface);
    FONT->setEdging(SkFont::Edging::kAntiAlias);
    FONT->setSubpixel(true);
    FONT->setForceAutoHinting(true);
#ifdef __APPLE__
    /* CoreText doesn't hint. For Skia anything else than kNone means bolder glyphs */
    FONT->setHinting(SkFontHinting::kNone);
#else
    FONT->setHinting(SkFontHinting::kFull);
#endif

    this->setLineWidth(1);
    this->setMiterLimit(10);
}

SkiaContext *SkiaContext::CreateWithTextureBackend(Frontend::Context *fctx,
                                                    int width, int height,
                                                    float ratio)
{
    ratio = RatioOr(ratio);

    SkiaGPU *gr = GetGrContext(fctx);

    if (!gr && !IsDeviceLost()) {
        ndm_log(NDM_LOG_ERROR, "SkiaContext", "Can't resolve GrContext");
        return nullptr;
    }

    std::shared_ptr<CanvasSurface> cs = CanvasSurface::Create(ceilf(width * ratio), ceilf(height * ratio), gr);

    if (!cs) {
        ndm_logf(NDM_LOG_ERROR, "SkiaContext", "Faield to create CanvasSurface -> CanvasSurface::Create(%f, %f)", ceilf(width * ratio), ceilf(height * ratio));
        return nullptr;
    }

    SkiaContext *skcontext = new SkiaContext(cs, ratio);

    /* New canvas are transparent */
    skcontext->getCanvas()->clear(0x00000000);

    skcontext->m_CanvasBindMode = SkiaContext::BIND_ONSCREEN;

    return skcontext;
}

sk_sp<SkSurface> SkiaContext::CreateGLSurface(int width, int height,
    Frontend::Context *fctx, int fbo)
{
    SkiaGPU *gr = GetGrContext(fctx);

    if (!gr) {
        ndm_log(NDM_LOG_ERROR, "SkiaContext", "Can't resolve GrContext");
        return nullptr;
    }

#ifdef NIDIUM_WINDOW_RENDERER
    /* The next image of the window, which has its size */
    Graphics::WindowRenderer *renderer = Interface::__NidiumUI->getWindowRenderer();

    return renderer ? renderer->nextSurface(gr) : nullptr;
#else
    static const bool noImage = getenv("NIDIUM_NO_WINDOW_IMAGE") != nullptr;

    if (fbo == 0 && !noImage) {
        /* The origin of the framebuffer of the window : the image is copied as it is */
        sk_sp<SkSurface> image = MakeGPUSurface(
            gr, SkImageInfo::Make(width, height, kRGBA_8888_SkColorType, kPremul_SkAlphaType), false, true);

        if (image) {
            return image;
        }

        ndm_log(NDM_LOG_ERROR, "SkiaContext",
                "Can't create the image of the window : drawn in its framebuffer");
    }

    GrGLFramebufferInfo info;

    info.fFBOID  = fbo;
    info.fFormat = GL_RGBA8;

    return SkSurfaces::WrapBackendRenderTarget(
        gr, GrBackendRenderTargets::MakeGL(width, height, 0, 0, info),
        kBottomLeft_GrSurfaceOrigin, kRGBA_8888_SkColorType, nullptr, nullptr);
#endif
}

#ifndef NIDIUM_NO_OPENGL
uint32_t SkiaContext::getWindowFBO()
{
    if (m_CanvasBindMode != BIND_GL || !m_CSurface) {
        return 0;
    }

    sk_sp<SkSurface> surface = m_CSurface->getSkiaSurface();

    if (surface != m_WindowFBOSurface) {
        GrBackendRenderTarget target = SkSurfaces::GetBackendRenderTarget(
            surface.get(), SkSurfaces::BackendHandleAccess::kFlushRead);
        GrGLFramebufferInfo info;

        m_WindowFBOSurface = surface;
        m_WindowFBO        = 0;

        if (target.isValid() && GrBackendRenderTargets::GetGLFramebufferInfo(target, &info)) {
            m_WindowFBO = info.fFBOID;
        }
    }

    return m_WindowFBO;
}
#endif

#ifdef NIDIUM_WINDOW_RENDERER
bool SkiaContext::useNextWindowSurface(SkRegion *dirty)
{
    if (m_CanvasBindMode != BIND_GL || !m_CSurface) {
        return false;
    }

    SkiaGPU *gr                = GetGrContext();
    Graphics::WindowRenderer *renderer = Interface::__NidiumUI->getWindowRenderer();
    sk_sp<SkSurface> surface           = (gr && renderer) ? renderer->nextSurface(gr, dirty) : nullptr;

    if (!surface) {
        return false;
    }

    m_CSurface->setSurface(surface);

    return true;
}
#endif

SkiaContext *SkiaContext::CreateWithFBOBackend(Frontend::Context *fctx,
                                               int width, int height, uint32_t fbo)
{
    float ratio = Interface::SystemInterface::GetInstance()->backingStorePixelRatio();

    /* (an application that starts without a device : the first frame that is drawn gives it the image of the window) */
    sk_sp<SkSurface> surface = IsDeviceLost()
                                   ? SkSurfaces::Null(ceilf(width * ratio), ceilf(height * ratio))
                                   : CreateGLSurface(ceilf(width * ratio), ceilf(height * ratio), fctx, fbo);

    if (!surface) {
        ndm_log(NDM_LOG_ERROR, "SkiaContext", "Can't create surface");
        return nullptr;
    }

    std::shared_ptr<CanvasSurface> cs = CanvasSurface::Wrap(width, height, surface);

    SkiaContext *skcontext = new SkiaContext(cs, ratio);

    /* Base FBO is white */
    skcontext->getCanvas()->clear(0xffffffff);
    skcontext->m_CanvasBindMode = SkiaContext::BIND_GL;

    return skcontext;
}

#ifndef NIDIUM_NO_OPENGL
/*
    The programs Skia compiles, kept on disk between runs (in the cache directory of the
    user, skia-shaders/): the first use of an effect (a shadow, a gradient, a blend mode...)
    no longer costs a compilation of 20 to 60ms in the middle of an animation.
    Only the OpenGL builds (glProgramBinary). NIDIUM_NO_SHADER_CACHE=1 disables it.
*/
class ShaderDiskCache : public GrContextOptions::PersistentCache
{
public:
    static ShaderDiskCache *Get()
    {
        static ShaderDiskCache *cache = nullptr;
        static bool tried             = false;

        if (!tried) {
            tried = true;
            const char *base
                = Interface::SystemInterface::GetInstance()->getCacheDirectory();
            if (base && !getenv("NIDIUM_NO_SHADER_CACHE")) {
                std::string dir = std::string(base) + "skia-shaders/";
                Core::Path::Makedirs(dir.c_str());
                cache = new ShaderDiskCache(dir);
            }
        }

        return cache;
    }

    sk_sp<SkData> load(const SkData &key) override
    {
        FILE *f = fopen(this->pathOf(key).c_str(), "rb");
        if (!f) return nullptr;

        sk_sp<SkData> data;
        if (fseek(f, 0, SEEK_END) == 0) {
            long size = ftell(f);
            if (size > 0 && size < 64 * 1024 * 1024 && fseek(f, 0, SEEK_SET) == 0) {
                sk_sp<SkData> buf = SkData::MakeUninitialized(size);
                if (fread(buf->writable_data(), 1, size, f) == (size_t)size) {
                    data = std::move(buf);
                }
            }
        }
        fclose(f);

        return data;
    }

    void store(const SkData &key, const SkData &data) override
    {
        /* Written apart, then renamed: another nidium may read the same file */
        std::string path = this->pathOf(key);
        std::string tmp  = path + ".tmp" + std::to_string(rand());

        FILE *f = fopen(tmp.c_str(), "wb");
        if (!f) return;

        bool ok = fwrite(data.data(), 1, data.size(), f) == data.size();
        ok      = fclose(f) == 0 && ok;

        if (!ok || rename(tmp.c_str(), path.c_str()) != 0) {
            remove(tmp.c_str());
        }
    }

    void store(const SkData &key, const SkData &data, const SkString &) override
    {
        this->store(key, data);
    }

private:
    explicit ShaderDiskCache(const std::string &dir) : m_Dir(dir)
    {
    }

    std::string pathOf(const SkData &key) const
    {
        /* Two FNV-1a hashes of the key (the description of the program) */
        uint64_t a = 14695981039346656037ull, b = 1099511628211ull * 31;
        const uint8_t *bytes = key.bytes();
        for (size_t i = 0; i < key.size(); i++) {
            a = (a ^ bytes[i]) * 1099511628211ull;
            b = (b ^ bytes[key.size() - 1 - i]) * 1099511628211ull;
        }

        char name[48];
        snprintf(name, sizeof(name), "%016llx%016llx.bin", (unsigned long long)a,
                 (unsigned long long)b);

        return m_Dir + name;
    }

    std::string m_Dir;
};
#endif

sk_sp<SkiaGPU> SkiaContext::CreateGrContext(Frontend::Context *fctx)
{
    GrContextOptions options;

    options.fInternalMultisampleCount = NIDIUM_SKIA_MSAA_SAMPLES;
#ifndef NIDIUM_NO_OPENGL
    options.fPersistentCache = ShaderDiskCache::Get();
#endif

#ifdef NIDIUM_WINDOW_RENDERER
    Graphics::WindowRenderer *renderer = fctx->getUI() ? fctx->getUI()->getWindowRenderer() : nullptr;

    sk_sp<SkiaGPU> context = renderer ? renderer->createGrContext(options) : nullptr;
#else
    sk_sp<SkiaGPU> context = GrDirectContexts::MakeGL(
        fctx->getGLState()->getNidiumGLContext()->iface(), options);
#endif

    if (context) {
        context->setResourceCacheLimit(NIDIUM_SKIA_CACHE_MAX_BYTES);
    }

    return context;
}

uint32_t SkiaContext::getOpenGLTextureId()
{
#ifdef NIDIUM_WINDOW_RENDERER
    return 0;
#else
    GrGLTextureInfo info;
    GrBackendTexture texture = SkSurfaces::GetBackendTexture(
        getSurface().get(), SkSurfaces::BackendHandleAccess::kFlushRead);

    if (!texture.isValid() || !GrBackendTextures::GetGLTextureInfo(texture, &info)) {
        return 0;
    }

    return info.fID;
#endif
}

#ifdef NIDIUM_WINDOW_RENDERER
/*
    The images of the window belong to it, and they outlive an application
    that is replaced in its window (document.run()) : the next one takes the
    same. With another one Skia draws none of its pictures on them.
*/
static SkiaGPU *s_OfWindow = nullptr;
#endif
/* It went with its device, and there is no other one yet */
static bool s_DeviceLost = false;

bool SkiaContext::IsDeviceLost()
{
    return s_DeviceLost;
}

#ifdef NIDIUM_WINDOW_RENDERER
void SkiaContext::DropGrContext()
{
    s_DeviceLost = true;

    if (Frontend::LocalContext *lc = Frontend::LocalContext::Get()) {
        lc->setGrContext(nullptr);
    }

    if (s_OfWindow) {
        s_OfWindow->unref();
        s_OfWindow = nullptr;
    }
}

bool SkiaContext::RemakeGrContext(Frontend::Context *fctx)
{
    s_DeviceLost = false;
    s_DeviceLost = GetGrContext(fctx) == nullptr;

    return !s_DeviceLost;
}
#endif

void SkiaContext::loseSurface()
{
    /* The image of its record */
    m_Record.changed();

    if (m_Recorder && m_Record.textured) {
        this->forgetRecord();
        m_PixelsLost = true;
    }

    if (!m_CSurface || m_CSurface->isLost()) {
        return;
    }

    const SkM44 matrix = this->getCanvas()->getLocalToDevice();

    m_CSurface->lose();
    m_PixelsLost = true;
    this->restoreCanvasState(this->getCanvas(), matrix);
}

bool SkiaContext::remakeSurface()
{
    SkiaGPU *gr     = GetGrContext();
    const bool lost = m_PixelsLost;

    m_PixelsLost = false;

    /* The one of the window comes with the next frame (useNextWindowSurface()) */
    if (!gr || !m_CSurface || !m_CSurface->isLost() || m_CanvasBindMode == BIND_GL) {
        return lost;
    }

    const SkM44 matrix = this->getCanvas()->getLocalToDevice();

    if (!m_CSurface->remake(gr)) {
        return lost;
    }

    this->restoreCanvasState(this->getCanvas(), matrix);
    Frontend::Context::GetObject<Frontend::Context>()->m_ContextCache.addToCache(m_CSurface->width(),
                                                                                m_CSurface->height(), m_CSurface);

    return lost;
}

SkiaGPU *SkiaContext::GetGrContext(Frontend::Context *fctx)
{
    Frontend::LocalContext *lc = Frontend::LocalContext::Get();
    SkiaGPU *gr        = lc->getGrContext();

    if (!gr && fctx != nullptr && !s_DeviceLost) {
#ifdef NIDIUM_WINDOW_RENDERER
        if (!s_OfWindow) {
            s_OfWindow = CreateGrContext(fctx).release();
        }

        gr = s_OfWindow;
#else
        /* Lives as long as the process, like the main GL context */
        gr = CreateGrContext(fctx).release();
#endif
        lc->setGrContext(gr);
    }

    return gr;
}

void SkiaContext::resetGrBackendContext(uint32_t flag)
{
#ifndef NIDIUM_GRAPHITE
    /* Graphite keeps nothing of the state of the device from a submission to the next */
    GetGrContext()->resetContext(flag ? flag : kAll_GrBackendState);
#endif
}

bool SkiaContext::setSize(float width, float height, bool redraw)
{
    if (isnan(width) || isnan(height)) {
        ndm_logf(NDM_LOG_ERROR, "Canvas", "(BIND_GL) Can't create new surface of size %fx%f", width, height);
        return false;
    }
    float ratio = m_Ratio;

    width = nidium_max(width, 1);
    height = nidium_max(height, 1);

    int rwidth = ceilf(width * ratio);
    int rheight = ceilf(height * ratio);

    if (m_Recorder) {
        SkISize size = SkISize::Make(rwidth, rheight);

        if (size != m_RecordSize) {
            /* A new record of this size, with what was drawn */
            SkM44 matrix             = m_RecordCanvas->getLocalToDevice();
            sk_sp<SkPicture> content = m_Recorder->finishRecordingAsPicture();

            m_RecordSize = size;

            this->beginRecording(content);
            this->restoreCanvasState(m_RecordCanvas, matrix);

            m_Record.picture.reset();
            m_Record.changed();
            m_RecordDirty = true;
        }

        return true;
    }

    sk_sp<SkSurface> newSurface;

    if (this->m_CanvasBindMode != BIND_GL && m_CSurface
        && m_CSurface.get()->width() == rwidth && m_CSurface.get()->height() == rheight) {
        /* Already this size (CanvasHandler::resizeContextNow(), then the layout) */
        return true;
    }

    if (this->m_CanvasBindMode == BIND_GL) {
#ifdef NIDIUM_WINDOW_RENDERER
        /* The surface is an image of the window, which has its size */
        this->useNextWindowSurface();
#else
        newSurface = CreateGLSurface(rwidth, rheight, nullptr);
        m_CSurface.get()->replaceSurface(newSurface, width, height);
#endif

    } else {
        m_CSurface.get()->resize(rwidth,  rheight);
    }

    return true;
}


void SkiaContext::clearRect(double x, double y, double width, double height)
{
    SkRect r;
    SkPaint clearPaint;

    r.setXYWH(SkDoubleToScalar(x), SkDoubleToScalar(y), SkDoubleToScalar(width),
              SkDoubleToScalar(height));

    clearPaint.setStyle(SkPaint::kFill_Style);
    clearPaint.setARGB(0, 0, 0, 0);
    clearPaint.setBlendMode(SkBlendMode::kClear);

    if (m_Recorder) {
        SkMatrix matrix = getMatrix();

        /* The whole canvas is the same as clear(), a part needs pixels */
        if (!this->hasClip() && matrix.rectStaysRect()
            && matrix.mapRect(r).contains(SkRect::Make(m_RecordSize))) {
            this->clear(0x00000000);
            return;
        }

        this->useSurface("clearRect() of a part");
    }

    getCanvas()->drawRect(r, clearPaint);
}

SkMatrix SkiaContext::getMatrix() const
{
    return getCanvas()->getLocalToDeviceAs3x3();
}

template <typename F>
void SkiaContext::drawWithShadow(const SkPaint &paint, F draw)
{
    const Shadow_t &shadow = m_State->m_Shadow;
    SkCanvas *canvas       = getCanvas();

    this->willDraw();

    if (shadow.m_Blur > 0 && SkColorGetA(shadow.m_Color) != 0) {
        SkPaint shadowPaint(paint);

        this->willDraw(NIDIUM_RECORD_COST_SHADOW);

        shadowPaint.setColor(shadow.m_Color);
        shadowPaint.setAlphaf(shadowPaint.getAlphaf() * paint.getAlphaf());
        shadowPaint.setShader(nullptr);
        shadowPaint.setMaskFilter(SkMaskFilter::MakeBlur(
            kNormal_SkBlurStyle, BlurToSigma(shadow.m_Blur) * m_Ratio, false));

        canvas->save();
        /*
            Neither the offset nor the blur are affected by the transformation.
            They are in the units of the context, so in pixels of the display
            here : with 2 pixels per point a shadow was half as far and half
            as blurred as the one of a box nidium paints.
        */
        canvas->setMatrix(getMatrix().postTranslate(shadow.m_X * m_Ratio, shadow.m_Y * m_Ratio));
        draw(canvas, shadowPaint);
        canvas->restore();
    }

    draw(canvas, paint);
}

void SkiaContext::beginPath()
{
    m_CurrentPath = std::make_unique<SkPathBuilder>();
    m_Shape.verbs = 0;
}

/* |rrect| is what was just added to a path that had nothing. One without area is a line, once stroked */
void SkiaContext::setShape(const SkRRect &rrect)
{
    m_Shape.rrect = rrect;
    m_Shape.verbs = rrect.isEmpty() ? 0 : static_cast<int>(m_CurrentPath->verbs().size());
}

/* The current path, as the shape it is when it's only one */
SkPath SkiaContext::getPath(bool stroked) const
{
    const SkSpan<const SkPathVerb> verbs = m_CurrentPath->verbs();
    const int more                       = static_cast<int>(verbs.size()) - m_Shape.verbs;

    /* Closed again after a circle : nothing, but a dot at its start when it's stroked with caps */
    if (m_Shape.verbs > 0 && (more == 0 || (more == 1 && !stroked && verbs.back() == SkPathVerb::kClose))) {
        return SkPath::RRect(m_Shape.rrect);
    }

    return m_CurrentPath->snapshot();
}

/* A blur is a formula for these shapes, and a layer that is blurred for a path, whatever it is */
static void DrawShape(SkCanvas *canvas, const SkPath &path, const SkPaint &paint)
{
    SkRect rect;
    SkRRect rrect;

    if (!paint.getMaskFilter()) {
        canvas->drawPath(path, paint);
    } else if (path.isRRect(&rrect)) {
        canvas->drawRRect(rrect, paint);
    } else if (path.isOval(&rect)) {
        canvas->drawOval(rect, paint);
    } else if (path.isRect(&rect)) {
        canvas->drawRect(rect, paint);
    } else {
        canvas->drawPath(path, paint);
    }
}

void SkiaContext::moveTo(double x, double y)
{
    if (!m_CurrentPath) {
        beginPath();
    }

    m_CurrentPath->moveTo(getMatrix().mapPoint(SkPoint::Make(x, y)));
}

void SkiaContext::lineTo(double x, double y)
{
    if (!m_CurrentPath) {
        beginPath();
    }

    SkPoint pt = getMatrix().mapPoint(SkPoint::Make(x, y));

    if (!m_CurrentPath->countPoints()) {
        m_CurrentPath->moveTo(pt);
    } else {
        m_CurrentPath->lineTo(pt);
    }
}

void SkiaContext::mark(uint64_t frame)
{
    if (!m_CSurface) {
        return;
    }

    this->updateMultisampling();
}

void SkiaContext::updateMultisampling()
{
    int bigPaths = m_BigPaths;
    m_BigPaths   = 0;

    if (bigPaths < NIDIUM_MAX_BIG_PATHS_PER_FRAME || m_CSurface->hasMultisampling()
        || m_CanvasBindMode == BIND_GL) {
        return;
    }

    /* The clip and the saved states would be lost : wait for a frame without any */
    SkCanvas *canvas = getCanvas();

    if (m_State->next || canvas->getSaveCount() > 1 || !canvas->isClipRect()
        || canvas->getDeviceClipBounds() != SkIRect::MakeSize(canvas->getBaseLayerSize())) {
        return;
    }

    m_CSurface->setMultisampling(true);
}

void SkiaContext::drawCurrentPath(const SkPaint &paint, bool shadow, bool stroked)
{
    SkCanvas *canvas = getCanvas();
    /* The dashes start where the path does */
    SkPath path      = paint.getPathEffect() ? m_CurrentPath->snapshot() : this->getPath(stroked);
    SkPaint devicePaint(paint);
    SkMatrix inverse;

    /*
        A stroke has the transform of the time it's drawn (its width, its
        dashes), not the one its points were added with : the path goes
        back to the units of the context, and is drawn with its matrix.
    */
    if (stroked && !getMatrix().invert(&inverse)) {
        /* A scale of 0 : nothing is drawn */
        return;
    }

    this->willDrawPath(path, SkMatrix::I());

    if (stroked) {
        path = path.makeTransform(inverse);
    } else if (paint.getShader()) {
        devicePaint.setShader(paint.getShader()->makeWithLocalMatrix(getMatrix()));
    }

    auto draw = [&path](SkCanvas *canvas, const SkPaint &paint) { DrawShape(canvas, path, paint); };

    canvas->save();

    if (!stroked) {
        /* The matrix was already applied point by point */
        canvas->resetMatrix();
    }

    if (shadow) {
        drawWithShadow(devicePaint, draw);
    } else {
        draw(canvas, devicePaint);
    }

    canvas->restore();
}

void SkiaContext::willDrawPath(const SkPath &path, const SkMatrix &matrix)
{
    bool simple = path.isRect(nullptr) || path.isOval(nullptr) || path.isRRect(nullptr);

    /* Simple shapes have their own shaders, the others are drawn by the CPU */
    this->willDraw(simple ? 1 : NIDIUM_RECORD_COST_PATH);

    SkRect bounds = matrix.mapRect(path.getBounds());
    if (bounds.width() * bounds.height() > NIDIUM_BIG_PATH_AREA && !simple) {
        m_BigPaths++;
    }
}

void SkiaContext::fill()
{
    if (!m_CurrentPath) {
        return;
    }

    drawCurrentPath(*PAINT, true);
}

void SkiaContext::fillPath(const SkPath &path)
{
    this->willDrawPath(path, getMatrix());

    drawWithShadow(*PAINT, [&path](SkCanvas *canvas, const SkPaint &paint) { DrawShape(canvas, path, paint); });
}

void SkiaContext::strokePath(const SkPath &path)
{
    SkCanvas *canvas = getCanvas();

    this->willDrawPath(path, getMatrix());

    /* The width is transformed by the matrix, as the path is */
    canvas->drawPath(path, *PAINT_STROKE);
}

void SkiaContext::clipPath(const SkPath &path)
{
    SkPath devicePath = path.makeTransform(getMatrix());

    getCanvas()->clipPath(path, true);

    /* restoreCanvasState() gives the clips in the coordinates of the surface */
    m_State->m_Clips.push_back(std::move(devicePath));
}

std::optional<SkPoint> SkiaContext::toUserSpace(double x, double y) const
{
    std::optional<SkMatrix> toUser = getMatrix().invert();

    if (!toUser) {
        return std::nullopt;
    }

    return toUser->mapPoint(SkPoint::Make(x, y));
}

bool SkiaContext::pathContains(const SkPath &path, double x, double y)
{
    std::optional<SkPoint> pt = this->toUserSpace(x, y);

    return pt && path.contains(*pt);
}

bool SkiaContext::strokeContains(const SkPath &path, double x, double y)
{
    std::optional<SkPoint> pt = this->toUserSpace(x, y);

    if (!pt) {
        return false;
    }

    /* The outline of the stroke, as it would be drawn */
    SkPath outline = skpathutils::FillPathWithPaint(path, *PAINT_STROKE);

    return outline.contains(*pt);
}

void SkiaContext::stroke()
{
    if (!m_CurrentPath) {
        return;
    }

    drawCurrentPath(*PAINT_STROKE, false, true);
}

void SkiaContext::closePath()
{
    if (!m_CurrentPath) {
        return;
    }

    m_CurrentPath->close();
}

void SkiaContext::clip()
{
    if (!m_CurrentPath) {
        return;
    }

    SkCanvas *canvas = getCanvas();
    SkM44 matrix     = canvas->getLocalToDevice();

    SkPath path      = this->getPath();

    /* The matrix was already applied point by point. Don't use save(), it has the clip */
    canvas->resetMatrix();
    canvas->clipPath(path, true);
    canvas->setMatrix(matrix);

    m_State->m_Clips.push_back(std::move(path));
}

void SkiaContext::rect(double x, double y, double width, double height)
{
    if (!m_CurrentPath) {
        beginPath();
    }

    const SkMatrix matrix = getMatrix();
    const SkRect rect     = SkRect::MakeXYWH(x, y, width, height);
    const bool alone      = m_CurrentPath->verbs().empty();

    m_CurrentPath->addPath(SkPath::Rect(rect), matrix);

    if (alone && matrix.rectStaysRect()) {
        this->setShape(SkRRect::MakeRect(matrix.mapRect(rect)));
    }
}

void SkiaContext::roundRect(double x, double y, double width, double height, double radius)
{
    if (!m_CurrentPath) {
        beginPath();
    }

    radius = std::max(std::min({ radius, width / 2, height / 2 }), 0.0);

    const SkMatrix matrix = getMatrix();
    const SkRRect rrect   = SkRRect::MakeRectXY(SkRect::MakeXYWH(x, y, width, height), radius, radius);
    const bool alone      = m_CurrentPath->verbs().empty();

    m_CurrentPath->addPath(SkPath::RRect(rrect), matrix);

    if (std::optional<SkRRect> mapped = alone ? rrect.transform(matrix) : std::nullopt) {
        this->setShape(*mapped);
    }
}

void SkiaContext::drawBoxShadow(double x, double y, double width, double height, double radius,
                                double offsetX, double offsetY, double blur, double spread,
                                uint32_t color, bool inset)
{
    SkRect box = SkRect::MakeXYWH(x, y, width, height);
    SkRRect shape = SkRRect::MakeRectXY(box, radius, radius);
    SkPaint paint;

    paint.setAntiAlias(true);
    paint.setColor(color);

    if (blur > 0) {
        /* The blur radius of CSS is twice the standard deviation */
        paint.setMaskFilter(SkMaskFilter::MakeBlur(kNormal_SkBlurStyle, blur / 2));
    }

    this->willDraw(blur > 0 ? NIDIUM_RECORD_COST_SHADOW : 1);

    SkCanvas *canvas = getCanvas();

    canvas->save();

    if (inset) {
        /* What is between the box and a hole of its shape, seen through the box */
        SkRRect hole = shape;
        SkScalar reach = blur * 2 + fabs(offsetX) + fabs(offsetY) + fabs(spread) + 1;

        hole.inset(spread, spread);
        hole.offset(offsetX, offsetY);

        canvas->clipRRect(shape, SkClipOp::kIntersect, true);
        canvas->drawDRRect(SkRRect::MakeRect(box.makeOutset(reach, reach)), hole, paint);
    } else {
        /* The shape, bigger and moved, seen around the box */
        SkRRect shadow = shape;

        shadow.outset(spread, spread);
        shadow.offset(offsetX, offsetY);

        canvas->clipRRect(shape, SkClipOp::kDifference, true);
        canvas->drawRRect(shadow, paint);
    }

    canvas->restore();
}

void SkiaContext::drawBoxBorders(double x, double y, double width, double height, double radius,
                                 const double widths[4], const uint32_t colors[4])
{
    const SkScalar top = std::max(widths[0], 0.0), right = std::max(widths[1], 0.0);
    const SkScalar bottom = std::max(widths[2], 0.0), left = std::max(widths[3], 0.0);
    const SkRect box   = SkRect::MakeXYWH(x, y, width, height);
    const SkRect inner = SkRect::MakeLTRB(box.fLeft + left, box.fTop + top,
                                          std::max(box.fRight - right, box.fLeft + left),
                                          std::max(box.fBottom - bottom, box.fTop + top));
    const SkScalar r = std::max(radius, 0.0);
    /* What is left of each corner inside the borders : top left, top right, bottom right, bottom left */
    SkVector radii[4] = { { r - left, r - top }, { r - right, r - top }, { r - right, r - bottom }, { r - left, r - bottom } };

    for (SkVector &corner : radii) {
        if (corner.fX <= 0 || corner.fY <= 0) {
            corner.set(0, 0);
        }
    }

    SkRRect outside = SkRRect::MakeRectXY(box, r, r), inside;

    inside.setRectRadii(inner, radii);

    SkPaint paint;
    paint.setAntiAlias(true);

    const bool same = colors[0] == colors[1] && colors[0] == colors[2] && colors[0] == colors[3];

    /* Before the canvas is asked for : it may be another one after */
    this->willDraw(r > 0 || !same ? NIDIUM_RECORD_COST_PATH : 1, same);

    SkCanvas *canvas = getCanvas();

    if (same) {
        paint.setColor(colors[0]);
        canvas->drawDRRect(outside, inside, paint);
        return;
    }

    /*
        Where the sides of a corner meet inside the box : on the line from the corner of the box
        to the one of the inside, far enough to be past the curve of the inside
    */
    auto meet = [&](int corner, SkScalar horizontal, SkScalar vertical, SkScalar dx, SkScalar dy) {
        SkPoint at = { dx > 0 ? inner.fLeft : inner.fRight, dy > 0 ? inner.fTop : inner.fBottom };
        const SkVector curve = inside.radii(static_cast<SkRRect::Corner>(corner));

        if (curve.fX > 0 && curve.fY > 0 && (horizontal > 0 || vertical > 0)) {
            const SkScalar scale = 1 / (horizontal / curve.fX + vertical / curve.fY);

            at.offset(dx * horizontal * scale, dy * vertical * scale);
        }

        return at;
    };

    const SkPoint in[4]  = { meet(SkRRect::kUpperLeft_Corner, left, top, 1, 1), meet(SkRRect::kUpperRight_Corner, right, top, -1, 1),
                             meet(SkRRect::kLowerRight_Corner, right, bottom, -1, -1),
                             meet(SkRRect::kLowerLeft_Corner, left, bottom, 1, -1) };
    const SkPoint out[4] = { { box.fLeft, box.fTop }, { box.fRight, box.fTop }, { box.fRight, box.fBottom }, { box.fLeft, box.fBottom } };
    bool opaque = true;

    for (int side = 0; side < 4; side++) {
        opaque = opaque && (widths[side] <= 0 || SkColorGetA(colors[side]) == 255);
    }

    canvas->save();
    /* Between the two shapes */
    canvas->clipRRect(outside, SkClipOp::kIntersect, true);
    canvas->clipRRect(inside, SkClipOp::kDifference, true);

    /* Sides that are all opaque touch without a seam ; next to nothing, their end is smooth */
    paint.setAntiAlias(!opaque);

    for (int side = 0; side < 4; side++) {
        if (widths[side] <= 0 || SkColorGetA(colors[side]) == 0) {
            continue;
        }

        const int next = (side + 1) % 4;
        const SkPoint points[4] = { out[side], out[next], in[next], in[side] };

        paint.setColor(colors[side]);
        canvas->drawPath(SkPath::Polygon(points, true), paint);
    }

    canvas->restore();
}

void SkiaContext::arc(
    double x, double y, double r, double startAngle, double endAngle, int CCW)
{
    if (!m_CurrentPath || (!startAngle && !endAngle) || !r) {
        return;
    }

    SkRect oval    = SkRect::MakeLTRB(x - r, y - r, x + r, y + r);
    SkScalar start = 180 * startAngle / SK_ScalarPI;
    SkScalar sweep = 180 * (endAngle - startAngle) / SK_ScalarPI;
    SkPathBuilder arc;

    if (sweep >= 360 || sweep <= -360) {
        // Move to the start position (0 sweep means we add a single point).
        arc.arcTo(oval, start, 0, false);
        // Draw the circle.
        arc.addOval(oval);
        // Force a moveTo the end position.
        arc.arcTo(oval, start + sweep, 0, true);
    } else {
        if (CCW && sweep > 0) {
            sweep -= 360;
        } else if (!CCW && sweep < 0) {
            sweep += 360;
        }
        arc.arcTo(oval, start, sweep, false);
    }

    /* kExtend : the current point, if any, is joined to the start of the arc */
    const SkMatrix matrix = getMatrix();
    const bool alone      = m_CurrentPath->verbs().empty();

    m_CurrentPath->addPath(arc.detach(), matrix, SkPath::kExtend_AddPathMode);

    /* A circle, which one that is turned is too */
    if (alone && r > 0 && (sweep >= 360 || sweep <= -360) && matrix.isSimilarity()) {
        const SkPoint center  = matrix.mapPoint(SkPoint::Make(x, y));
        const SkScalar radius = matrix.mapRadius(r);

        this->setShape(SkRRect::MakeOval(SkRect::MakeLTRB(center.fX - radius, center.fY - radius,
                                                          center.fX + radius, center.fY + radius)));
    }
}

static constexpr double kEllipsePi = 3.14159265358979323846;

SkPath SkiaContext::EllipseArc(double x,
                               double y,
                               double rx,
                               double ry,
                               double rotation,
                               double start,
                               double end,
                               bool ccw)
{
    const double tau = 2 * kEllipsePi;
    double sweep;

    if (!ccw && end - start >= tau) {
        sweep = tau;
    } else if (ccw && start - end >= tau) {
        sweep = -tau;
    } else if (!ccw) {
        sweep = fmod(end - start, tau);
        if (sweep < 0) {
            sweep += tau;
        }
    } else {
        sweep = fmod(start - end, tau);
        if (sweep < 0) {
            sweep += tau;
        }
        sweep = -sweep;
    }

    SkRect oval      = SkRect::MakeLTRB(-rx, -ry, rx, ry);
    double startDeg  = start * 180 / kEllipsePi;
    double sweepDeg  = sweep * 180 / kEllipsePi;
    SkPathBuilder arc;

    if (sweep == 0) {
        arc.moveTo(rx * cos(start), ry * sin(start));
    } else if (fabs(sweepDeg) >= 360) {
        /* Skia draws nothing for a sweep of 360 degrees : two halves */
        arc.arcTo(oval, startDeg, sweepDeg / 2, true);
        arc.arcTo(oval, startDeg + sweepDeg / 2, sweepDeg / 2, false);
    } else {
        arc.arcTo(oval, startDeg, sweepDeg, true);
    }

    SkMatrix matrix = SkMatrix::Translate(x, y);
    matrix.preRotate(rotation * 180 / kEllipsePi);

    return arc.detach(&matrix);
}

void SkiaContext::ellipse(double x, double y, double rx, double ry, double rotation,
                          double startAngle, double endAngle, bool CCW)
{
    if (!m_CurrentPath) {
        beginPath();
    }

    /* kExtend : the current point, if any, is joined to the start of the arc */
    m_CurrentPath->addPath(EllipseArc(x, y, rx, ry, rotation, startAngle, endAngle, CCW),
                           getMatrix(), SkPath::kExtend_AddPathMode);
}

void SkiaContext::arcTo(double x1, double y1, double x2, double y2, double r)
{
    if (!r) {
        return;
    }
    if (!m_CurrentPath) {
        beginPath();
    }

    SkMatrix matrix               = getMatrix();
    std::optional<SkMatrix> toUser = matrix.invert();
    SkPoint p1                    = SkPoint::Make(x1, y1);

    if (!toUser) {
        return;
    }

    /* The radius is in user coordinates, so build the arc there */
    std::optional<SkPoint> last = m_CurrentPath->getLastPt();
    SkPathBuilder arc;

    arc.moveTo(last ? toUser->mapPoint(*last) : p1);
    arc.arcTo(p1, SkPoint::Make(x2, y2), r);

    m_CurrentPath->addPath(arc.detach(), matrix, SkPath::kExtend_AddPathMode);
}

void SkiaContext::quadraticCurveTo(double cpx, double cpy, double x, double y)
{
    if (!m_CurrentPath) {
        return;
    }

    SkMatrix m = getMatrix();
    SkPoint cp = m.mapPoint(SkPoint::Make(cpx, cpy));

    if (!m_CurrentPath->countPoints()) {
        m_CurrentPath->moveTo(cp);
    }

    m_CurrentPath->quadTo(cp, m.mapPoint(SkPoint::Make(x, y)));
}

void SkiaContext::bezierCurveTo(
    double cpx, double cpy, double cpx2, double cpy2, double x, double y)
{
    if (!m_CurrentPath) {
        return;
    }

    SkMatrix m = getMatrix();
    SkPoint cp = m.mapPoint(SkPoint::Make(cpx, cpy));

    if (!m_CurrentPath->countPoints()) {
        m_CurrentPath->moveTo(cp);
    }

    m_CurrentPath->cubicTo(cp, m.mapPoint(SkPoint::Make(cpx2, cpy2)),
                           m.mapPoint(SkPoint::Make(x, y)));
}

void SkiaContext::rotate(double angle)
{
    getCanvas()->rotate(SkDoubleToScalar(180 * angle / SK_ScalarPI));
}

void SkiaContext::scale(double x, double y)
{
    getCanvas()->scale(SkDoubleToScalar(x), SkDoubleToScalar(y));
}

void SkiaContext::translate(double x, double y)
{
    getCanvas()->translate(SkDoubleToScalar(x), SkDoubleToScalar(y));
}

void SkiaContext::save()
{
    m_State->m_SavedMatrix = getCanvas()->getLocalToDevice();

    struct _State *nstate = new struct _State(*m_State);

    nstate->m_InheritedClips = nstate->m_Clips.size();
    nstate->next             = m_State;
    m_State                  = nstate;

    getCanvas()->save();
}

void SkiaContext::restore()
{
    if (!m_State->next) {
        ndm_logf(NDM_LOG_ERROR, "SkiaContext", "restore() without matching save()");

        /* Nothing of this context to give back : what is under belongs to the surface */
        return;
    }

    struct _State *dstate = m_State->next;

    delete m_State;

    m_State = dstate;

    getCanvas()->restore();
}

void SkiaContext::skew(double x, double y)
{
    getCanvas()->skew(SkDoubleToScalar(x), SkDoubleToScalar(y));
}

bool SkiaContext::SkPathContainsPoint(double x, double y)
{
    return m_CurrentPath && m_CurrentPath->snapshot().contains(x, y);
}

void SkiaContext::itransform(double scalex,
                             double skewy,
                             double skewx,
                             double scaley,
                             double translatex,
                             double translatey)
{
    SkMatrix m = SkMatrix::MakeAll(scalex, skewx, translatex, skewy, scaley,
                                   translatey, 0, 0, 1);
    std::optional<SkMatrix> im = m.invert();

    if (im) {
        getCanvas()->concat(*im);
    } else {
        ndm_log(NDM_LOG_ERROR, "Canvas", "Can't revert Matrix");
    }
}

void SkiaContext::transform(double scalex,
                            double skewy,
                            double skewx,
                            double scaley,
                            double translatex,
                            double translatey,
                            int set)
{
    float ratio = 1.0f;
    if (set) {
        ratio = m_Ratio;
    }

    SkMatrix m = SkMatrix::MakeAll(
        scalex * ratio, skewx * ratio, translatex * ratio,
        skewy * ratio, scaley * ratio, translatey * ratio,
        0, 0, 1);

    if (set) {
        getCanvas()->setMatrix(m);
    } else {
        getCanvas()->concat(m);
    }
}

int SkiaContext::readPixels(
    int top, int left, int width, int height, uint8_t *pixels)
{
    const SkImageInfo &info = SkImageInfo::Make(
        width, height, kRGBA_8888_SkColorType, kUnpremul_SkAlphaType);

    if (m_Recorder) {
        /* There are no pixels to read without surface */
        this->useSurface("pixels read");
    }

    if (!ReadGPUPixels(GetGrContext(), getSurface().get(), info, pixels, width * 4, left, top)) {
        ndm_log(NDM_LOG_DEBUG, "Canvas", "Failed to read pixels");
        return 0;
    }

    return 1;
}
// }}}

// {{{ Some Getters
void SkiaContext::GetStringColor(uint32_t color, char *out)
{
    /*
        Mimic Chrome and Firefox :

        Whenver we have some alpha, a literal rgba() string is
        returned instead of a literal #RRGGBB
    */
    if (SkColorGetA(color) != 0xff) {

        sprintf(out, "rgba(%d, %d, %d, %.2f)", SkColorGetR(color),
                SkColorGetG(color), SkColorGetB(color),
                SkColorGetA(color) / 255.f);
    } else {
        sprintf(out, "#%.2x%.2x%.2x", SkColorGetR(color), SkColorGetG(color),
                SkColorGetB(color));
    }
}

int SkiaContext::getWidth()
{
    return getCanvas()->getBaseLayerSize().fWidth;
}

int SkiaContext::getHeight()
{
    return getCanvas()->getBaseLayerSize().fHeight;
}

uint32_t SkiaContext::getFillColor() const
{
    return PAINT->getColor();
}

uint32_t SkiaContext::getStrokeColor() const
{
    return PAINT_STROKE->getColor();
}

int SkiaContext::getSmooth() const
{
    return m_State->m_Smooth;
}

double SkiaContext::getGlobalAlpha() const
{
    return (double)m_State->m_GlobalAlpha / (double)255;
}

double SkiaContext::getLineWidth() const
{
    return SkScalarToDouble(PAINT_STROKE->getStrokeWidth());
}

const char *SkiaContext::getTextAlign() const
{
    switch (m_State->m_TextAlign) {
        case TEXT_ALIGN_CENTER:
            return "center";
        case TEXT_ALIGN_RIGHT:
            return "right";
        default:
            return "left";
    }
}

const char *SkiaContext::getTextBaseline() const
{
    switch (m_State->m_Baseline) {
        case BASELINE_TOP:
            return "top";
        case BASELINE_HANGING:
            return "hanging";
        case BASELINE_MIDDLE:
            return "middle";
        case BASELINE_IDEOGRAPHIC:
            return "ideographic";
        case BASELINE_BOTTOM:
            return "bottom";
        default:
            return "alphabetic";
    }
}

void SkiaContext::setMiterLimit(double size)
{
    PAINT_STROKE->setStrokeMiter(SkDoubleToScalar(size));
}

/* The paint of the strokes is saved with the state, and its dashes with it */
static void ApplyLineDash(struct _State *state)
{
    const std::vector<SkScalar> &dash = state->m_LineDash;

    state->m_PaintStroke.setPathEffect(
        dash.empty() ? nullptr
                     : SkDashPathEffect::Make(SkSpan<const SkScalar>(dash.data(), dash.size()),
                                              state->m_LineDashOffset));
}

void SkiaContext::setLineDash(const std::vector<SkScalar> &dash)
{
    m_State->m_LineDash = dash;

    ApplyLineDash(m_State);
}

const std::vector<SkScalar> &SkiaContext::getLineDash() const
{
    return m_State->m_LineDash;
}

void SkiaContext::setLineDashOffset(double offset)
{
    m_State->m_LineDashOffset = SkDoubleToScalar(offset);

    ApplyLineDash(m_State);
}

double SkiaContext::getLineDashOffset() const
{
    return SkScalarToDouble(m_State->m_LineDashOffset);
}

double SkiaContext::getMiterLimit() const
{
    return SkScalarToDouble(PAINT_STROKE->getStrokeMiter());
}

/*
    composite :
    http://code.google.com/p/webkit-mirror/source/browse/Source/WebCore/platform/graphics/skia/SkiaUtils.cpp
*/
void SkiaContext::getPathBounds(double *left,
                                double *right,
                                double *top,
                                double *bottom)
{
    if (!m_CurrentPath) {
        return;
    }
    SkRect bounds = m_CurrentPath->snapshot().getBounds();

    *left   = SkScalarToDouble(bounds.fLeft);
    *right  = SkScalarToDouble(bounds.fRight);
    *top    = SkScalarToDouble(bounds.fTop);
    *bottom = SkScalarToDouble(bounds.fBottom);
}

const char *SkiaContext::getLineCap() const
{
    switch (PAINT_STROKE->getStrokeCap()) {
        case SkPaint::kRound_Cap:
            return "round";
        case SkPaint::kSquare_Cap:
            return "square";
        case SkPaint::kButt_Cap:
        default:
            return "butt";
    }
}

const char *SkiaContext::getLineJoin() const
{
    switch (PAINT_STROKE->getStrokeJoin()) {
        case SkPaint::kRound_Join:
            return "round";
        case SkPaint::kBevel_Join:
            return "bevel";
        case SkPaint::kMiter_Join:
        default:
            return "miter";
    }
}


// }}}
// {{{ Draw
void SkiaContext::drawRect(
    double x, double y, double width, double height, int stroke)
{
    drawRect(x, y, width, height, 0, 0, stroke);
}

void SkiaContext::drawLine(double x1, double y1, double x2, double y2)
{
    this->willDraw();

    getCanvas()->drawLine(SkDoubleToScalar(x1), SkDoubleToScalar(y1),
                       SkDoubleToScalar(x2), SkDoubleToScalar(y2),
                       *PAINT_STROKE);
}

void SkiaContext::drawRect(double x,
                           double y,
                           double width,
                           double height,
                           double rx,
                           double ry,
                           int stroke)
{
    SkRect r  = SkRect::MakeXYWH(x, y, width, height);
    auto draw = [&](SkCanvas *canvas, const SkPaint &paint) {
        if (rx > 0 && ry > 0) {
            canvas->drawRoundRect(r, rx, ry, paint);
        } else {
            canvas->drawRect(r, paint);
        }
    };

    if (stroke) {
        this->willDraw();
        draw(getCanvas(), *PAINT_STROKE);
    } else {
        drawWithShadow(*PAINT, draw);
    }
}

SkSamplingOptions SkiaContext::getSampling() const
{
    switch (m_State->m_Smooth) {
        case 0:
            return SkSamplingOptions(SkFilterMode::kNearest);
        case 1:
            return SkSamplingOptions(SkFilterMode::kLinear);
        case 2:
            return SkSamplingOptions(SkFilterMode::kLinear, SkMipmapMode::kLinear);
        default:
            return SkSamplingOptions(SkCubicResampler::Mitchell());
    }
}

template <typename F>
void SkiaContext::drawImageWithShadow(Image *image, F draw)
{
    const Shadow_t &shadow = m_State->m_Shadow;
    SkCanvas *canvas       = getCanvas();
    SkPaint paint(*PAINT);

    if (!image->m_Image) {
        return;
    }

    /* A vector image : its paths are drawn again, as fill() does */
    this->willDraw(image->isVector() ? NIDIUM_RECORD_COST_PATH : 1);

    if (image->m_Image->isTextureBacked()) {
        this->willDrawTexture();
    }

    /* DrawImage must not takes the paint alpha, nor its gradient or pattern */
    paint.setColor(SK_ColorBLACK);
    paint.setShader(nullptr);

    if (shadow.m_Blur > 0 && SkColorGetA(shadow.m_Color) != 0) {
        /* The shadow follows the transparency of the image */
        SkMatrix matrix = getMatrix();
        SkScalar sigma  = BlurToSigma(shadow.m_Blur) * m_Ratio;
        SkPaint layerPaint(paint);

        /* In pixels of the display : the layer has no matrix */
        layerPaint.setImageFilter(SkImageFilters::DropShadowOnly(
            shadow.m_X * m_Ratio, shadow.m_Y * m_Ratio, sigma, sigma, shadow.m_Color, nullptr));

        canvas->save();
        canvas->resetMatrix();
        canvas->saveLayer(nullptr, &layerPaint);
        canvas->setMatrix(matrix);
        draw(canvas, SkPaint());
        canvas->restore();
        canvas->restore();
    }

    draw(canvas, paint);
}

/*
    The part |src| of a vector image (in the units of its size) drawn in |dst|
    : its record, at the scale of the canvas, not its pixels.
*/
static void DrawVectorImage(SkCanvas *canvas,
                            Image *image,
                            const SkRect &src,
                            const SkRect &dst,
                            const SkPaint &paint)
{
    /* What changes the result as a whole (global alpha, blend mode) needs a layer */
    bool layer = paint.getColorFilter() || paint.getImageFilter()
                 || paint.getAlpha() != 255
                 || !paint.isSrcOver();

    canvas->save();
    canvas->clipRect(dst, true);
    canvas->concat(SkMatrix::RectToRect(src, dst));
    canvas->drawPicture(image->m_Picture, nullptr, layer ? &paint : nullptr);
    canvas->restore();
}

void SkiaContext::drawImage(Image *image, double x, double y)
{
    if (image->isVector()) {
        this->drawImage(image, x, y, image->getWidth(), image->getHeight());
        return;
    }

    drawImageWithShadow(image, [&](SkCanvas *canvas, const SkPaint &paint) {
        canvas->drawImage(image->m_Image, x, y, getSampling(), &paint);
    });
}

void SkiaContext::drawImage(
    Image *image, double x, double y, double width, double height)
{
    SkRect dst = SkRect::MakeXYWH(x, y, width, height);

    if (image->isVector()) {
        SkRect src = SkRect::MakeIWH(image->getWidth(), image->getHeight());

        drawImageWithShadow(image, [&](SkCanvas *canvas, const SkPaint &paint) {
            DrawVectorImage(canvas, image, src, dst, paint);
        });
        return;
    }

    drawImageWithShadow(image, [&](SkCanvas *canvas, const SkPaint &paint) {
        canvas->drawImageRect(image->m_Image, dst, getSampling(), &paint);
    });
}

void SkiaContext::drawImage(Image *image,
                            int sx,
                            int sy,
                            int swidth,
                            int sheight,
                            double dx,
                            double dy,
                            double dwidth,
                            double dheight)
{
    SkRect src = SkRect::MakeXYWH(sx, sy, swidth, sheight);
    SkRect dst = SkRect::MakeXYWH(dx, dy, dwidth, dheight);

    if (image->isVector()) {
        drawImageWithShadow(image, [&](SkCanvas *canvas, const SkPaint &paint) {
            DrawVectorImage(canvas, image, src, dst, paint);
        });
        return;
    }

    drawImageWithShadow(image, [&](SkCanvas *canvas, const SkPaint &paint) {
        canvas->drawImageRect(image->m_Image, src, dst, getSampling(), &paint,
                              SkCanvas::kStrict_SrcRectConstraint);
    });
}

void SkiaContext::drawPixels(
    uint8_t *pixels, int width, int height, int x, int y)
{
    if (m_Recorder) {
        /* The pixels replace what was drawn */
        this->useSurface("pixels written");
    }

    getCanvas()->writePixels(SkImageInfo::Make(width, height, kRGBA_8888_SkColorType,
                                       kUnpremul_SkAlphaType), pixels, width * 4, x, y);
}

void SkiaContext::flush()
{
    if (m_Recorder) {
        /* Nothing is drawn until the record is */
        return;
    }

    SubmitToGPU(GetGrContext(), getSurface().get());
}
// }}}

// {{{ Some Setters
void SkiaContext::setGlobalAlpha(double value)
{
    if (value < 0) return;

    m_State->m_GlobalAlpha = value >= 1 ? 255 : value * 255;

    sk_sp<SkColorFilter> filter = SkColorFilters::Blend(
        SkColorSetARGB(m_State->m_GlobalAlpha, 255, 255, 255),
        SkBlendMode::kModulate);

    PAINT->setColorFilter(filter);
    PAINT_STROKE->setColorFilter(filter);
}

void SkiaContext::setFontSize(double size)
{
    FONT->setSize(SkDoubleToScalar(size));
}

void SkiaContext::setFontStyle(const char *style)
{
    bool bold   = strcasestr(style, "bold") != nullptr;
    bool italic = strcasestr(style, "italic") != nullptr || strcasestr(style, "oblique") != nullptr;
    int weight  = m_State->m_FontWeight;

    /* "normal" only takes back the weight "bold" gave, not the one of fontWeight */
    if (bold) {
        weight = 700;
    } else if (m_State->m_FontBoldStyle) {
        weight = 400;
    }

    m_State->m_FontBoldStyle = bold;

    if (weight == m_State->m_FontWeight && italic == m_State->m_FontItalic) {
        return;
    }

    m_State->m_FontWeight = weight;
    m_State->m_FontItalic = italic;

    this->updateTypeface();
}

void SkiaContext::setFontWeight(int weight)
{
    weight = std::max(1, std::min(1000, weight));

    m_State->m_FontBoldStyle = false;

    if (weight != m_State->m_FontWeight) {
        m_State->m_FontWeight = weight;
        this->updateTypeface();
    }
}

int SkiaContext::getFontWeight() const
{
    return m_State->m_FontWeight;
}

void SkiaContext::setFontFeatures(const char *features)
{
    while (*features == ' ') {
        features++;
    }

    m_State->m_FontFeatures = strcasecmp(features, "normal") == 0 ? "" : features;
}

std::string SkiaContext::getFontFeatures() const
{
    return m_State->m_FontFeatures.empty() ? "normal" : m_State->m_FontFeatures;
}

double SkiaContext::getFontSize() const
{
    return SkScalarToDouble(m_State->m_Font.getSize());
}

std::string SkiaContext::getFontFamily() const
{
    return m_State->m_FontFamily.empty() ? "sans-serif" : m_State->m_FontFamily;
}

const char *SkiaContext::getFontStyle() const
{
    if (m_State->m_FontBoldStyle) {
        return m_State->m_FontItalic ? "bold italic" : "bold";
    }

    return m_State->m_FontItalic ? "italic" : "normal";
}

/* "italic small-caps 300 condensed 24px/1.2 Georgia, serif" : what comes before the size is optional */
bool SkiaContext::setFont(const char *font)
{
    int weight   = 400;
    bool italic  = false;
    double size  = 0;
    const char *p = font;

    while (*p) {
        while (*p == ' ') {
            p++;
        }

        const char *start = p;

        while (*p && *p != ' ') {
            p++;
        }

        std::string token(start, p - start);

        if (token.empty()) {
            break;
        }

        char *end    = nullptr;
        double value = strtod(token.c_str(), &end);

        if (end != token.c_str()) {
            std::string unit(end);
            size_t slash = unit.find('/');

            /* The height of the lines isn't a property of the context */
            if (slash != std::string::npos) {
                unit.resize(slash);
            }

            if (unit.empty() && value >= 1 && value <= 1000 && *p) {
                /* A number alone is a weight, as long as a size follows */
                const char *next = p;

                while (*next == ' ') {
                    next++;
                }

                if (*next >= '0' && *next <= '9') {
                    weight = static_cast<int>(value);
                    continue;
                }
            }

            if (unit.empty() || unit == "px") {
                size = value;
            } else if (unit == "pt") {
                size = value * 4 / 3;
            } else if (unit == "em" || unit == "rem") {
                size = value * 16;
            } else if (unit == "%") {
                size = value * 16 / 100;
            } else {
                return false;
            }

            break;
        }

        if (strcasecmp(token.c_str(), "italic") == 0 || strcasecmp(token.c_str(), "oblique") == 0) {
            italic = true;
        } else if (strcasecmp(token.c_str(), "bold") == 0 || strcasecmp(token.c_str(), "bolder") == 0) {
            weight = 700;
        } else if (strcasecmp(token.c_str(), "lighter") == 0) {
            weight = 300;
        }
        /* normal, small-caps, condensed... : nothing to do */
    }

    while (*p == ' ') {
        p++;
    }

    if (size <= 0 || !*p) {
        return false;
    }

    m_State->m_FontFamily    = p;
    m_State->m_FontWeight    = std::max(1, std::min(1000, weight));
    m_State->m_FontItalic    = italic;
    m_State->m_FontBoldStyle = false;

    FONT->setSize(SkDoubleToScalar(size));

    this->updateTypeface();

    return true;
}

std::string SkiaContext::getFont() const
{
    char size[32];
    std::string font;

    if (m_State->m_FontItalic) {
        font += "italic ";
    }
    if (m_State->m_FontWeight != 400) {
        font += std::to_string(m_State->m_FontWeight) + " ";
    }

    snprintf(size, sizeof(size), "%gpx ", static_cast<double>(m_State->m_Font.getSize()));

    return font + size + this->getFontFamily();
}

void SkiaContext::setFontType(const char *str, JSDocument *doc)
{
    /* Always looked up again : a font of the document can be loaded after its name was used */
    m_State->m_FontFamily = str;

    this->updateTypeface();
}

/* |families| without what follows its first family, nor its quotes */
static std::string FirstFamily(const std::string &families)
{
    size_t end = families.find(',');
    size_t a = 0, b = end == std::string::npos ? families.size() : end;

    while (a < b && (families[a] == ' ' || families[a] == '"' || families[a] == '\'')) {
        a++;
    }
    while (b > a && (families[b - 1] == ' ' || families[b - 1] == '"' || families[b - 1] == '\'')) {
        b--;
    }

    return families.substr(a, b - a);
}

/* The names TextLayout::ResolveTypeface() gives a family of the platform */
static bool IsGenericFamily(const std::string &name)
{
    for (const char *generic : { "sans-serif", "serif", "monospace", "system-ui" }) {
        if (strcasecmp(name.c_str(), generic) == 0) {
            return true;
        }
    }

    return false;
}

void SkiaContext::updateTypeface()
{
    const std::string families = m_State->m_FontFamily.empty() ? "sans-serif" : m_State->m_FontFamily;
    int weight                 = m_State->m_FontWeight;
    bool italic                = m_State->m_FontItalic;
    JSDocument *doc            = JSDocument::GetInstanceSingleton();
    sk_sp<SkTypeface> tf;

    std::string first = FirstFamily(families);
    const char *str   = first.c_str();

    if (weight != 400 || italic || families.find(',') != std::string::npos || IsGenericFamily(first)) {
        /*
            The face of the family that has this weight and this style, in
            the first family of the list that exists. A generic family is
            the one rich text has for it : the system knows no "sans-serif"
            (macOS answered Helvetica for the regular face, where the bold
            one and every other text had Helvetica Neue).
        */
        tf = TextLayout::ResolveTypeface(families, weight, italic, false);
    }

    /* The name alone, as before the weights : it can be the name of a face ("Segoe UI Semibold") */
    if (!tf && doc && !first.empty()) {
        tf = doc->getFont(str);
    }

    if (!tf && !first.empty()) {
        /*
            Asking the system for a font by its name takes 0.1 ms on macOS,
            and applications set the font before each text they draw.
            (Contexts are only used by the main thread.)
        */
        static std::unordered_map<std::string, sk_sp<SkTypeface>> systemFonts;

        auto found = systemFonts.find(str);

        if (found != systemFonts.end()) {
            tf = found->second;
        } else {
            /* Returns the default font of the system when there is no font named |str| */
            tf = GetFontMgr()->legacyMakeTypeface(str, SkFontStyle());

            /*
                Which isn't always the one a text without a font has (macOS :
                Helvetica, where it's Helvetica Neue) : a name that is no
                family of the system gets that one, as rich text does.
            */
            static sk_sp<SkTypeface> systemDefault = GetFontMgr()->legacyMakeTypeface(nullptr, SkFontStyle());

            /*
                And a font another system has ("Consolas" on macOS) gets the
                one of this system that is the same kind : what is laid out
                in columns counts on a monospaced font.
            */
            if (!tf || (!GetFontMgr()->matchFamilyStyle(str, SkFontStyle())
                        && (TextLayout::FamilyLike(str)
                            || (systemDefault && tf->uniqueID() == systemDefault->uniqueID())))) {
                tf = TextLayout::ResolveTypeface(first, 400, false, true);
            }

            if (systemFonts.size() >= 256) {
                systemFonts.clear();
            }

            systemFonts.emplace(str, tf);
        }
    }

    if (tf) {
        FONT->setTypeface(tf);
    }

    /* What the family doesn't have is faked */
    sk_sp<SkTypeface> current = FONT->refTypeface();
    SkFontStyle has           = current ? current->fontStyle() : SkFontStyle();

    FONT->setEmbolden(weight >= 600 && has.weight() < 600);
    FONT->setSkewX(italic && has.slant() == SkFontStyle::kUpright_Slant ? m_FontSkew : 0);
}

bool SkiaContext::setFontFile(const char *str)
{
    char *data;
    size_t len;

    Path fontPath(str);
    Stream *stream;

    if ((stream = fontPath.CreateStream(true)) == NULL) {
        return false;
    }

    PtrAutoDelete<Stream *> npad(stream);

    if (!stream->getContentSync(&data, &len)) {
        return false;
    }

    sk_sp<SkTypeface> tf = CreateTypeface(data, len);
    free(data);

    if (!tf) {
        return false;
    }

    FONT->setTypeface(tf);

    return true;
}

void SkiaContext::setFillColor(JSCanvasPattern *pattern)
{
    if (pattern->m_JsImg->getImage()->m_Image != NULL) {
        sk_sp<SkShader> shader;

        bool repeat_x = false, repeat_y = false;

        switch (pattern->m_Mode) {
            case JSCanvasPattern::PATTERN_REPEAT_MIRROR:
            case JSCanvasPattern::PATTERN_REPEAT:
                repeat_x = repeat_y = true;
                break;
            case JSCanvasPattern::PATTERN_REPEAT_X:
                repeat_x = true;
                break;
            case JSCanvasPattern::PATTERN_REPEAT_Y:
                repeat_y = true;
                break;
            default:
                break;
        }

        sk_sp<SkImage> image = pattern->m_JsImg->getImage()->m_Image;

        if (repeat_x && repeat_y) {
            SkTileMode tileMode
                = pattern->m_Mode == JSCanvasPattern::PATTERN_REPEAT_MIRROR
                      ? SkTileMode::kMirror
                      : SkTileMode::kRepeat;

            shader = image->makeShader(tileMode, tileMode, getSampling());
        } else {
            /* Nothing is drawn outside of the image when it isn't repeated */
            shader = image->makeShader(
                repeat_x ? SkTileMode::kRepeat : SkTileMode::kDecal,
                repeat_y ? SkTileMode::kRepeat : SkTileMode::kDecal, getSampling());
        }

        PAINT->setColor(SK_ColorBLACK);
        PAINT->setShader(shader);
    }
}

void SkiaContext::setFillColor(Gradient *gradient)
{
    sk_sp<SkShader> shader;

    if ((shader = gradient->build()) == NULL) {
        /* Make paint invalid (no future draw) */
        // paint->setShader(NULL);
        ndm_logf(NDM_LOG_ERROR, "SkiaContext", "Invalid gradient");
        return;
    }
    PAINT->setColor(SK_ColorBLACK);
    PAINT->setShader(shader);
    // ndm_printf("Add gradient : %p (%d)", shader, shader->getRefCnt());
}

/* A text that isn't a color changes nothing, as in HTML : false then */
bool SkiaContext::setFillColor(const char *str)
{
    std::optional<uint32_t> color = ReadColor(str);

    if (color) {
        this->setFillColor(*color);
    }

    return color.has_value();
}

void SkiaContext::setFillColor(uint32_t color)
{
    PAINT->setShader(nullptr);
    PAINT->setColor(color);
}

bool SkiaContext::setStrokeColor(const char *str)
{
    std::optional<uint32_t> color = ReadColor(str);

    if (color) {
        this->setStrokeColor(*color);
    }

    return color.has_value();
}

void SkiaContext::setStrokeColor(Gradient *gradient)
{
    sk_sp<SkShader> shader;

    if ((shader = gradient->build()) == NULL) {
        return;
    }
    PAINT_STROKE->setColor(SK_ColorBLACK);
    PAINT_STROKE->setShader(shader);
}


void SkiaContext::setStrokeColor(uint32_t color)
{

    PAINT_STROKE->setShader(nullptr);
    PAINT_STROKE->setColor(color);
}

void SkiaContext::setShadowOffsetX(double x)
{
    m_State->m_Shadow.m_X = x;
}

void SkiaContext::setShadowOffsetY(double y)
{
    m_State->m_Shadow.m_Y = y;
}

void SkiaContext::setShadowBlur(double blur)
{
    m_State->m_Shadow.m_Blur = blur;
}

void SkiaContext::setShadowColor(const char *str)
{
    if (std::optional<uint32_t> color = ReadColor(str)) {
        m_State->m_Shadow.m_Color = *color;
    }
}

/*
    Quality of the images when they are scaled :
        0 : none (nearest pixel)
        1 : low (bilinear)
        2 : medium (bilinear + mipmaps)
        3 : high (bicubic)
*/
void SkiaContext::setSmooth(bool val, int quality)
{
    m_State->m_Smooth = val ? nidium_max(0, nidium_min(quality, 3)) : 0;
}

void SkiaContext::setGlobalComposite(const char *str)
{
    for (const auto &blend : nidium_blend_mode) {
        if (strcasecmp(blend.str, str) == 0) {
            if (m_Recorder && blend.mode != SkBlendMode::kSrcOver) {
                /* What is drawn changes what was : not the window under it */
                this->useSurface("blend mode");
            }

            PAINT->setBlendMode(blend.mode);
            PAINT_STROKE->setBlendMode(blend.mode);
            break;
        }
    }
}

const char *SkiaContext::getGlobalComposite() const
{
    const SkBlendMode mode = PAINT->getBlendMode_or(SkBlendMode::kSrcOver);

    for (const auto &blend : nidium_blend_mode) {
        if (blend.mode == mode) {
            return blend.str;
        }
    }

    return "source-over";
}

void SkiaContext::setLineWidth(double size)
{
    PAINT_STROKE->setStrokeWidth(SkDoubleToScalar(size));
}

void SkiaContext::setLineCap(const char *capStyle)
{
    if (strcasecmp(capStyle, "round") == 0) {
        PAINT_STROKE->setStrokeCap(SkPaint::kRound_Cap);
    } else if (strcasecmp(capStyle, "square") == 0) {
        PAINT_STROKE->setStrokeCap(SkPaint::kSquare_Cap);
    } else {
        PAINT_STROKE->setStrokeCap(SkPaint::kButt_Cap);
    }
}

void SkiaContext::setLineJoin(const char *joinStyle)
{
    if (strcasecmp(joinStyle, "round") == 0) {
        PAINT_STROKE->setStrokeJoin(SkPaint::kRound_Join);
    } else if (strcasecmp(joinStyle, "bevel") == 0) {
        PAINT_STROKE->setStrokeJoin(SkPaint::kBevel_Join);
    } else {
        PAINT_STROKE->setStrokeJoin(SkPaint::kMiter_Join);
    }
}

// }}}

// {{{ Text
namespace {

/*
    A text as its font shapes it (HarfBuzz : kerning, ligatures, marks on
    their letter), ready to be drawn : what fillText(), strokeText(),
    measureText(), breakText() and textPath() share, so what is measured is
    what is drawn.
*/
struct ShapedText
{
    /* Glyphs that follow each other and have the same font */
    struct Run
    {
        SkFont font;
        size_t start;
        size_t count;
    };

    std::string text;
    std::string features;
    SkFont font;
    uint64_t hash = 0;
    /* False : the font can't be shaped, the text is drawn glyph by glyph as before */
    bool shaped = false;
    float width = 0;
    /* Some glyphs aren't on the baseline (marks the font moved up or down) */
    bool offsets = false;
    /* How many times it was drawn */
    uint32_t draws = 0;
    /* Made when it's drawn a second time, see SkiaContext::drawText() */
    sk_sp<SkTextBlob> blob;
    std::vector<SkGlyphID> glyphs;
    /* From the start of the text, on its baseline */
    std::vector<SkPoint> positions;
    /* The byte of |text| each glyph comes from, and what it adds to the width */
    std::vector<uint32_t> clusters;
    std::vector<float> advances;
    /* Empty unless some glyphs come from another font than |font| (see FallbackTypeface()) */
    std::vector<Run> runs;
};

/* The code point that starts at |text|, and its length */
int32_t CodePointAt(const char *text, size_t len, size_t *size)
{
    unsigned char c = static_cast<unsigned char>(text[0]);
    size_t n        = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
    int32_t cp      = n == 4 ? c & 0x07 : n == 3 ? c & 0x0F : n == 2 ? c & 0x1F : c;

    if (n > len || (n == 1 && c >= 0x80)) {
        *size = 1;
        return 0xFFFD;
    }

    for (size_t i = 1; i < n; i++) {
        cp = (cp << 6) | (static_cast<unsigned char>(text[i]) & 0x3F);
    }

    *size = n;

    return cp;
}

#if defined(_WIN32)
#define NIDIUM_CANVAS_EMOJI_FONT "Segoe UI Emoji"
#elif defined(__APPLE__)
#define NIDIUM_CANVAS_EMOJI_FONT "Apple Color Emoji"
#else
#define NIDIUM_CANVAS_EMOJI_FONT "Noto Color Emoji"
#endif

/*
    A font of the system that has |cp|, which |font| doesn't have (the one
    of the emojis first for an emoji), null when there is none. As
    TextLayout::fallbackFont() does for rich text.
*/
sk_sp<SkTypeface> FallbackTypeface(const SkFont &font, int32_t cp, bool emoji)
{
    static std::unordered_map<uint64_t, sk_sp<SkTypeface>> *known
        = new std::unordered_map<uint64_t, sk_sp<SkTypeface>>();

    SkTypeface *base  = font.getTypeface();
    SkFontStyle style = base ? base->fontStyle() : SkFontStyle();
    /* The style counts, not the family : any font without |cp| gets the same answer */
    uint64_t key = (static_cast<uint64_t>(cp) << 32) | (emoji ? 1u << 31 : 0)
                   | (static_cast<uint32_t>(style.weight()) << 8)
                   | static_cast<uint32_t>(style.slant());
    auto found = known->find(key);

    if (found != known->end()) {
        return found->second;
    }

    SkFontMgr *mgr = SkiaContext::GetFontMgr();
    sk_sp<SkTypeface> tf;

    if (emoji) {
        tf = mgr->matchFamilyStyle(NIDIUM_CANVAS_EMOJI_FONT, style);

        if (tf && tf->unicharToGlyph(cp) == 0) {
            tf = nullptr;
        }
    }

    if (!tf) {
        tf = mgr->matchFamilyStyleCharacter(nullptr, style, nullptr, 0, cp);

        if (tf && tf->unicharToGlyph(cp) == 0) {
            tf = nullptr;
        }
    }

    if (known->size() >= 4096) {
        known->clear();
    }

    known->emplace(key, tf);

    return tf;
}

/*
    The clusters |font| has no glyph for (and the emojis asked as such, with
    U+FE0F) are shaped again with a font that has them : |glyphs| gets the
    glyphs of the whole text, |runs| which font each one is drawn with.
    False when everything stays with |font|.
*/
bool ShapeFallbacks(const SkFont &font, const std::string &features, const char *text,
                    size_t len, std::vector<TextShaper::Glyph> &glyphs,
                    std::vector<ShapedText::Run> &runs)
{
    static std::vector<TextShaper::Glyph> merged, part;

    size_t count = glyphs.size();
    bool changed = false;

    /* The glyphs of the cluster that starts at |i| : where it ends, and what it asks */
    struct Cluster
    {
        size_t end;
        sk_sp<SkTypeface> typeface;
    };

    auto clusterAt = [&](size_t i) {
        Cluster cluster;
        bool missing = false;
        size_t j     = i;

        while (j < count && glyphs[j].cluster == glyphs[i].cluster) {
            missing = missing || glyphs[j].id == 0;
            j++;
        }

        cluster.end = j;

        size_t start = glyphs[i].cluster, end = j < count ? glyphs[j].cluster : len;
        int32_t first = -1, lacking = -1;
        bool emoji    = false;

        for (size_t at = start, size = 1; at < end && at < len; at += size) {
            int32_t cp = CodePointAt(text + at, len - at, &size);

            if (first < 0) {
                first = cp;
            }
            if (cp == 0xFE0F) {
                emoji = true;
            } else if (lacking < 0 && cp != 0x200D && cp != 0xFE0E
                       && font.unicharToGlyph(cp) == 0) {
                lacking = cp;
            }
        }

        if (first >= 0 && (missing || emoji)) {
            int32_t cp = missing && lacking >= 0 ? lacking : first;

            cluster.typeface = FallbackTypeface(font, cp, emoji || cp >= 0x1F000);

            if (cluster.typeface.get() == font.getTypeface()) {
                cluster.typeface = nullptr;
            }
        }

        return cluster;
    };

    SkTypeface *current = font.getTypeface();
    SkFont runFont      = font;
    size_t runStart     = 0;

    auto useFont = [&](const SkFont &next) {
        if (next.getTypeface() == current) {
            return;
        }
        if (merged.size() > runStart) {
            runs.push_back({ runFont, runStart, merged.size() - runStart });
        }

        runFont  = next;
        current  = next.getTypeface();
        runStart = merged.size();
    };

    merged.clear();
    runs.clear();

    for (size_t i = 0; i < count;) {
        Cluster cluster = clusterAt(i);

        if (cluster.typeface) {
            /* With the next ones that ask the same font : an emoji made of several, a word */
            size_t end = cluster.end;

            while (end < count) {
                Cluster next = clusterAt(end);

                if (next.typeface != cluster.typeface) {
                    break;
                }
                end = next.end;
            }

            size_t start = glyphs[i].cluster, stop = end < count ? glyphs[end].cluster : len;
            SkFont other(font);

            other.setTypeface(cluster.typeface);
            part.clear();

            if (stop > start
                && TextShaper::ShapeUTF8(other, text + start, stop - start, part,
                                         features.c_str())
                && !part.empty()) {
                useFont(other);

                for (TextShaper::Glyph &glyph : part) {
                    glyph.cluster += static_cast<uint32_t>(start);
                    merged.push_back(glyph);
                }

                changed = true;
                i       = end;
                continue;
            }
        }

        useFont(font);
        merged.insert(merged.end(), glyphs.begin() + i, glyphs.begin() + cluster.end);
        i = cluster.end;
    }

    if (!changed) {
        runs.clear();
        return false;
    }

    if (merged.size() > runStart) {
        runs.push_back({ runFont, runStart, merged.size() - runStart });
    }

    glyphs.swap(merged);

    return true;
}

/*
    The texts shaped last, the least recently used being dropped first. An
    application draws the same strings frame after frame (labels, titles) :
    they are shaped once, and Skia keeps what it made of a blob it is given
    again (the glyphs to draw, where), which drawSimpleText() builds each time.
    The ones that change at each frame (a counter) cost a shaping each, and
    leave when they aren't used anymore.

    The entries belong to the cache : the pointer get() returns is valid until
    its next call.

    NIDIUM_TEXT_STATS=1 prints the hits and the time spent shaping.
*/
class ShapedTextCache
{
public:
    static const size_t kMaxEntries = 2048;
    /* A longer text is shaped each time (a whole paragraph given to breakText()) */
    static const size_t kMaxLength = 1024;
    /* Bytes of text kept; what is kept with them (glyphs, positions) is about 20 times that */
    static const size_t kMaxBytes = 256 * 1024;

    /* Null when the font can't be shaped */
    ShapedText *get(const SkFont &font, const std::string &features,
                    const char *text, size_t len)
    {
        uint64_t hash = Hash(font, features, text, len);
        auto found    = m_Index.find(hash);

        m_Lookups++;

        if (found != m_Index.end()) {
            ShapedText &entry = *found->second;

            if (entry.text.size() == len && memcmp(entry.text.data(), text, len) == 0
                && entry.features == features && entry.font == font) {
                m_Entries.splice(m_Entries.begin(), m_Entries, found->second);
                m_Hits++;
                this->stats();

                return entry.shaped ? &entry : nullptr;
            }

            /* Another text with the same hash takes its place */
            m_Bytes -= entry.text.size();
            m_Entries.erase(found->second);
            m_Index.erase(found);
        }

        ShapedText *entry;

        if (len > kMaxLength) {
            entry = &m_Uncached;
        } else {
            while (m_Entries.size() > 1 && m_Bytes + len > kMaxBytes) {
                m_Bytes -= m_Entries.back().text.size();
                m_Index.erase(m_Entries.back().hash);
                m_Entries.pop_back();
            }

            if (m_Entries.size() >= kMaxEntries) {
                /* The oldest one gives its place, and its memory : nothing is allocated */
                auto node = m_Index.extract(m_Entries.back().hash);

                m_Bytes -= m_Entries.back().text.size();
                m_Entries.splice(m_Entries.begin(), m_Entries, std::prev(m_Entries.end()));

                if (node) {
                    node.key()    = hash;
                    node.mapped() = m_Entries.begin();
                    m_Index.insert(std::move(node));
                } else {
                    m_Index[hash] = m_Entries.begin();
                }
            } else {
                m_Entries.emplace_front();
                m_Index[hash] = m_Entries.begin();
            }

            m_Bytes += len;
            entry = &m_Entries.front();
        }

        auto start = std::chrono::steady_clock::now();

        Fill(*entry, hash, font, features, text, len);

        m_ShapeTime += std::chrono::duration<double, std::milli>(
                           std::chrono::steady_clock::now() - start).count();
        this->stats();

        return entry->shaped ? entry : nullptr;
    }

private:
    static uint64_t Hash(const SkFont &font, const std::string &features,
                         const char *text, size_t len)
    {
        /* FNV-1a */
        uint64_t hash = 14695981039346656037ull;
        auto mix      = [&hash](const void *data, size_t size) {
            const unsigned char *bytes = static_cast<const unsigned char *>(data);

            for (size_t i = 0; i < size; i++) {
                hash = (hash ^ bytes[i]) * 1099511628211ull;
            }
        };

        float numbers[3] = { font.getSize(), font.getSkewX(), font.getScaleX() };
        uint32_t ids[2]  = { font.getTypeface() ? font.getTypeface()->uniqueID() : 0,
                             static_cast<uint32_t>(font.isEmbolden()) };

        mix(text, len);
        mix(numbers, sizeof(numbers));
        mix(ids, sizeof(ids));
        mix(features.data(), features.size());

        return hash;
    }

    static void Fill(ShapedText &entry, uint64_t hash, const SkFont &font,
                     const std::string &features, const char *text, size_t len)
    {
        static std::vector<TextShaper::Glyph> shaped;

        entry.text.assign(text, len);
        entry.features = features;
        entry.font     = font;
        entry.hash     = hash;
        entry.width    = 0;
        entry.offsets  = false;
        entry.draws    = 0;
        entry.blob     = nullptr;
        entry.glyphs.clear();
        entry.positions.clear();
        entry.clusters.clear();
        entry.advances.clear();

        shaped.clear();
        entry.shaped = TextShaper::ShapeUTF8(font, text, len, shaped, features.c_str());

        entry.runs.clear();

        if (!entry.shaped || shaped.empty()) {
            return;
        }

        /* Only when the font misses something, or the text has U+FE0F (EF B8 8F) */
        bool fallbacks = false;

        for (const TextShaper::Glyph &glyph : shaped) {
            fallbacks = fallbacks || glyph.id == 0;
        }
        for (size_t i = 0; !fallbacks && i + 2 < len; i++) {
            fallbacks = static_cast<unsigned char>(text[i]) == 0xEF
                        && static_cast<unsigned char>(text[i + 1]) == 0xB8
                        && static_cast<unsigned char>(text[i + 2]) == 0x8F;
        }

        if (fallbacks) {
            ShapeFallbacks(font, features, text, len, shaped, entry.runs);
        }

        size_t count = shaped.size();
        float pen    = 0;

        entry.glyphs.resize(count);
        entry.positions.resize(count);
        entry.clusters.resize(count);
        entry.advances.resize(count);

        for (size_t i = 0; i < count; i++) {
            const TextShaper::Glyph &glyph = shaped[i];

            entry.glyphs[i]    = glyph.id;
            entry.positions[i] = SkPoint::Make(pen + glyph.dx, glyph.dy);
            entry.clusters[i]  = glyph.cluster;
            entry.advances[i]  = glyph.advance;

            entry.offsets = entry.offsets || glyph.dy != 0;
            pen += glyph.advance;
        }

        entry.width = pen;
    }

    void stats()
    {
        static const bool enabled = getenv("NIDIUM_TEXT_STATS") != nullptr;

        if (!enabled || m_Lookups < 20000) {
            return;
        }

        /* One write : the CRT of Windows writes an unbuffered stream byte by byte */
        char line[256];
        int length = snprintf(line, sizeof(line),
                              "[text] %u texts, %.1f%% already shaped, %.3f ms shaping the %u "
                              "others (%.2f us each), %zu kept\n",
                              m_Lookups, 100.0 * m_Hits / m_Lookups, m_ShapeTime,
                              m_Lookups - m_Hits,
                              m_Lookups > m_Hits ? 1000 * m_ShapeTime / (m_Lookups - m_Hits) : 0.0,
                              m_Entries.size());

        if (length > 0) {
            fwrite(line, 1, std::min(static_cast<size_t>(length), sizeof(line) - 1), stderr);
        }

        m_Lookups   = 0;
        m_Hits      = 0;
        m_ShapeTime = 0;
    }

    std::list<ShapedText> m_Entries;
    std::unordered_map<uint64_t, std::list<ShapedText>::iterator> m_Index;
    ShapedText m_Uncached;
    size_t m_Bytes     = 0;
    uint32_t m_Lookups = 0;
    uint32_t m_Hits    = 0;
    double m_ShapeTime = 0;
};

/* The glyphs of a shaped text as a blob, null when it has none */
sk_sp<SkTextBlob> MakeBlob(const ShapedText &shaped)
{
    size_t count = shaped.glyphs.size();

    if (count == 0) {
        return nullptr;
    }

    SkTextBlobBuilder builder;

    auto add = [&](const SkFont &font, size_t start, size_t length) {
        if (shaped.offsets) {
            const auto &run = builder.allocRunPos(font, static_cast<int>(length));

            memcpy(run.glyphs, shaped.glyphs.data() + start, length * sizeof(SkGlyphID));
            memcpy(run.pos, shaped.positions.data() + start, length * sizeof(SkPoint));
        } else {
            const auto &run = builder.allocRunPosH(font, static_cast<int>(length), 0);

            memcpy(run.glyphs, shaped.glyphs.data() + start, length * sizeof(SkGlyphID));

            for (size_t i = 0; i < length; i++) {
                run.pos[i] = shaped.positions[start + i].x();
            }
        }
    };

    if (shaped.runs.empty()) {
        add(shaped.font, 0, count);
    } else {
        for (const ShapedText::Run &run : shaped.runs) {
            add(run.font, run.start, run.count);
        }
    }

    return builder.make();
}

/* Null : the text isn't shaped (NIDIUM_NO_TEXT_SHAPING=1, a font HarfBuzz can't read) */
ShapedText *ShapeText(const SkFont &font, const std::string &features,
                            const char *text, size_t len)
{
    /* The 2D contexts all belong to the main thread */
    static ShapedTextCache *cache = new ShapedTextCache();

    if (!TextShaper::Enabled()) {
        return nullptr;
    }

    return cache->get(font, features, text, len);
}

} // namespace

void SkiaContext::textOrigin(const char *text, size_t len, SkScalar *x, SkScalar *y,
                             const float *width)
{
    SkFontMetrics metrics;
    FONT->getMetrics(&metrics);

    SkScalar sx = *x, sy = *y;

    switch (m_State->m_Baseline) {
        case BASELINE_TOP:
            sy -= metrics.fTop;
            break;
        case BASELINE_BOTTOM:
            sy -= metrics.fBottom;
            break;
        case BASELINE_MIDDLE:
            /* TODO: remove hack */
            sy += ((metrics.fXHeight) / 2)
                  + ((metrics.fXHeight) / 2) * 13. / 100.;
            break;
        default:
            break;
    }

    switch (m_State->m_TextAlign) {
        case TEXT_ALIGN_CENTER:
            sx -= (width ? *width : measureText(text, len)) / 2;
            break;
        case TEXT_ALIGN_RIGHT:
            sx -= width ? *width : measureText(text, len);
            break;
        default:
            break;
    }

    *x = sx;
    *y = sy;
}

SkPath SkiaContext::textPath(const char *text, double x, double y)
{
    size_t len  = strlen(text);
    SkScalar sx = SkDoubleToScalar(x), sy = SkDoubleToScalar(y);
    SkPathBuilder builder;
    const ShapedText *shaped = ShapeText(*FONT, m_State->m_FontFeatures, text, len);

    this->textOrigin(text, len, &sx, &sy, shaped ? &shaped->width : nullptr);

    if (shaped) {
        auto add = [&](const SkFont &font, size_t start, size_t count) {
            for (size_t i = start; i < start + count; i++) {
                /* Nothing for a space, nor for a glyph that is an image */
                std::optional<SkPath> path = font.getPath(shaped->glyphs[i]);

                if (path && !path->isEmpty()) {
                    builder.addPath(*path, sx + shaped->positions[i].x(),
                                    sy + shaped->positions[i].y());
                }
            }
        };

        if (shaped->runs.empty()) {
            add(*FONT, 0, shaped->glyphs.size());
        } else {
            for (const ShapedText::Run &run : shaped->runs) {
                add(run.font, run.start, run.count);
            }
        }

        return builder.detach();
    }

    size_t count = FONT->countText(text, len, SkTextEncoding::kUTF8);
    /* There can't be more glyphs than bytes, unless |text| isn't valid UTF-8 */
    std::vector<SkGlyphID> glyphs(count <= len ? count : 0);
    std::vector<SkScalar> widths(glyphs.size());

    FONT->textToGlyphs(text, len, SkTextEncoding::kUTF8, glyphs);
    FONT->getWidths(glyphs, widths);

    for (size_t i = 0; i < glyphs.size(); i++) {
        std::optional<SkPath> path = FONT->getPath(glyphs[i]);

        if (path && !path->isEmpty()) {
            builder.addPath(*path, sx, sy);
        }

        sx += widths[i];
    }

    return builder.detach();
}

void SkiaContext::drawText(const char *text, double x, double y, bool stroke)
{
    size_t len  = strlen(text);
    SkScalar sx = SkDoubleToScalar(x), sy = SkDoubleToScalar(y);
    ShapedText *shaped = ShapeText(*FONT, m_State->m_FontFeatures, text, len);

    this->textOrigin(text, len, &sx, &sy, shaped ? &shaped->width : nullptr);

    if (shaped && shaped->glyphs.empty()) {
        /* Nothing to draw */
        return;
    }

    /*
        A text drawn again (the label of each frame) is a blob : Skia keeps
        what it made of it. One drawn once (a value that changes each time)
        is only its glyphs, a blob would cost more than it saves, unless it
        has several fonts.
    */
    sk_sp<SkTextBlob> blob;

    if (shaped && (++shaped->draws > 1 || !shaped->runs.empty())) {
        if (!shaped->blob) {
            shaped->blob = MakeBlob(*shaped);
        }
        /* It outlives the entry of the cache if a record keeps it */
        blob = shaped->blob;
    }

    auto draw = [&](SkCanvas *canvas, const SkPaint &paint) {
        if (blob) {
            canvas->drawTextBlob(blob, sx, sy, paint);
        } else if (shaped) {
            canvas->drawGlyphs(shaped->glyphs, shaped->positions, SkPoint::Make(sx, sy),
                               *FONT, paint);
        } else {
            canvas->drawSimpleText(text, len, SkTextEncoding::kUTF8, sx, sy, *FONT, paint);
        }
    };

    if (stroke) {
        this->willDraw();
        draw(getCanvas(), *PAINT_STROKE);
    } else {
        drawWithShadow(*PAINT, draw);
    }
}

void SkiaContext::textBaseline(const char *mode)
{
    if (strcasecmp("top", mode) == 0) {
        m_State->m_Baseline = BASELINE_TOP;
    } else if (strcasecmp("hanging", mode) == 0) {
        m_State->m_Baseline = BASELINE_ALPHABETIC;
    } else if (strcasecmp("middle", mode) == 0) {
        m_State->m_Baseline = BASELINE_MIDDLE;
    } else if (strcasecmp("ideographic", mode) == 0) {
        m_State->m_Baseline = BASELINE_ALPHABETIC;
    } else if (strcasecmp("bottom", mode) == 0) {
        m_State->m_Baseline = BASELINE_BOTTOM;
    } else {
        m_State->m_Baseline = BASELINE_ALPHABETIC;
    }
}

void SkiaContext::textAlign(const char *mode)
{
    if (strcasecmp("left", mode) == 0 || strcasecmp("start", mode) == 0) {
        m_State->m_TextAlign = TEXT_ALIGN_LEFT;
    } else if (strcasecmp("center", mode) == 0) {
        m_State->m_TextAlign = TEXT_ALIGN_CENTER;
    } else if (strcasecmp("right", mode) == 0 || strcasecmp("end", mode) == 0) {
        m_State->m_TextAlign = TEXT_ALIGN_RIGHT;
    }
}

void SkiaContext::drawTextf(int x, int y, const char text[], ...)
{
    static const size_t BUFFER_SIZE = 4096;

    char buffer[BUFFER_SIZE];
    va_list args;
    va_start(args, text);
    vsnprintf(buffer, BUFFER_SIZE, text, args);
    va_end(args);

    drawText(buffer, x, y);
}

double SkiaContext::breakText(const char *str,
                              size_t len,
                              struct _Line lines[],
                              double maxWidth,
                              int *length)
{
    size_t i;

    /* Width of the glyph that starts at each byte, 0 for the next bytes of a character */
    std::vector<SkScalar> widths(len, 0);
    const ShapedText *shaped = ShapeText(*FONT, m_State->m_FontFeatures, str, len);

    if (shaped) {
        /* The glyphs of a cluster (a ligature, a letter and its marks) : at its first byte */
        for (size_t i = 0; i < shaped->glyphs.size(); i++) {
            if (shaped->clusters[i] < len) {
                widths[shaped->clusters[i]] += shaped->advances[i];
            }
        }
    } else {
        size_t count = FONT->countText(str, len, SkTextEncoding::kUTF8);
        /* There can't be more glyphs than bytes, unless |str| isn't valid UTF-8 */
        std::vector<SkGlyphID> glyphs(count <= len ? count : 0);
        std::vector<SkScalar> glyphsWidths(glyphs.size());

        FONT->textToGlyphs(str, len, SkTextEncoding::kUTF8, glyphs);
        FONT->getWidths(glyphs, glyphsWidths);

        for (size_t byte = 0, glyph = 0; byte < len && glyph < glyphs.size(); byte++) {
            if ((str[byte] & 0xC0) != 0x80) {
                widths[byte] = glyphsWidths[glyph++];
            }
        }
    }

    /*
        Greedy : a word that doesn't fit on the line goes to the next one,
        which starts at the last place the line could be broken (after a
        space, a dot, a comma, a dash). A word longer than a line stays alone
        on its line.
    */
    int curLine       = 0;
    size_t lineStart  = 0;
    SkScalar lineWidth = 0;
    /* Where the current line can be broken (0 : nowhere yet), and its width there */
    size_t lastBreak        = 0;
    SkScalar widthAtBreak   = 0;

    lines[0].m_Line = str;
    lines[0].m_Len  = 0;

    for (i = 0; i < len; i++) {
        bool breakable = isBreakable((unsigned char)str[i]);

        if (!breakable && lastBreak > lineStart && lineWidth + widths[i] > maxWidth) {
            size_t next = lastBreak;

            lineWidth -= widthAtBreak;

            /* The spaces after the break end the line instead of starting the next one */
            while (next < i && str[next] == ' ') {
                lineWidth -= widths[next];
                next++;
            }

            lines[curLine].m_Len = next - lineStart;
            curLine++;

            lineStart             = next;
            lines[curLine].m_Line = &str[next];
            lines[curLine].m_Len  = 0;
            lastBreak             = 0;
        }

        lineWidth += widths[i];

        if (breakable && i + 1 < len) {
            lastBreak    = i + 1;
            widthAtBreak = lineWidth;
        }
    }

    lines[curLine].m_Len = len - lineStart;
    if (length) {
        *length = curLine + 1;
    }
    return (curLine + 1) * FONT->getSpacing();
}

double SkiaContext::measureText(const char *str, size_t length)
{
    const ShapedText *shaped = ShapeText(*FONT, m_State->m_FontFeatures, str, length);

    if (shaped) {
        return shaped->width;
    }

    return FONT->measureText(str, length, SkTextEncoding::kUTF8);
}


SkiaContext::~SkiaContext()
{
    if (m_CSurface != nullptr) {
        /* The surface stays in the cache, but not with that much memory */
        m_CSurface->setMultisampling(false);
        this->flush();
    }

    while (m_State) {
        struct _State *next = m_State->next;

        delete m_State;

        m_State = next;
    }
}

} // namespace Graphics
} // namespace Nidium
