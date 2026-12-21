/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/TextLayout.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <chrono>
#include <limits>

#include "Binding/JSDocument.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/TextShaper.h"

#include "include/core/SkCanvas.h"
#include "include/core/SkFontMetrics.h"
#include "include/core/SkFontMgr.h"
#include "include/core/SkFontStyle.h"
#include "include/core/SkPaint.h"
#include "include/core/SkPathBuilder.h"
#include "include/core/SkPathUtils.h"
#include "include/core/SkRegion.h"
#include "include/core/SkTypeface.h"

namespace Nidium {
namespace Graphics {

#define NIDIUM_TEXT_NONE UINT32_MAX
#define NIDIUM_TEXT_NO_FONT UINT16_MAX
/* Width of what shows that a selected line ends with its paragraph */
#define NIDIUM_TEXT_NEWLINE_WIDTH 5.0f
#define NIDIUM_TEXT_MAX_UNDO 1000

static const float kInfinity = std::numeric_limits<float>::infinity();

// {{{ Characters
static inline bool IsHighSurrogate(char16_t c)
{
    return c >= 0xD800 && c <= 0xDBFF;
}

static inline bool IsLowSurrogate(char16_t c)
{
    return c >= 0xDC00 && c <= 0xDFFF;
}

/* Part of the grapheme of what is before it : a mark, a skin tone of an emoji */
static inline bool IsCombining(int32_t cp)
{
    return TextShaper::IsMark(cp) || (cp >= 0x1F3FB && cp <= 0x1F3FF)
           /* Halfwidth katakana voiced marks */
           || cp == 0xFF9E || cp == 0xFF9F;
}

/* Shows nothing, and changes what is around it : joiners, variation selectors, tags */
static inline bool IsFormat(int32_t cp)
{
    return cp == 0x200C || cp == 0x200D || cp == 0x2060 || cp == 0xFEFF
           || (cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF)
           || (cp >= 0xE0020 && cp <= 0xE007F);
}

/* The two letters of a flag */
static inline bool IsRegional(int32_t cp)
{
    return cp >= 0x1F1E6 && cp <= 0x1F1FF;
}

/* A vowel or a final consonant of Hangul, after the jamo or the syllable it completes */
static inline bool IsJamoAfter(int32_t prev, int32_t cp)
{
    return cp >= 0x1160 && cp <= 0x11FF
           && ((prev >= 0x1100 && prev <= 0x11FF) || (prev >= 0xAC00 && prev <= 0xD7A3));
}

/* Written without spaces : a line can break between any two of them */
static inline bool IsIdeographic(int32_t cp)
{
    return (cp >= 0x2E80 && cp <= 0x9FFF && !(cp >= 0x3000 && cp <= 0x303F))
           || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x20000 && cp <= 0x3FFFF);
}

/* Closing punctuation of CJK text : never at the start of a line */
static inline bool NoBreakBefore(int32_t cp)
{
    switch (cp) {
        case 0x3001: case 0x3002: case 0xFF0C: case 0xFF0E: case 0xFF09:
        case 0x300D: case 0x300F: case 0x3011: case 0xFF01: case 0xFF1F:
        case 0xFF1A: case 0xFF1B: case 0x30FC: case 0x3009: case 0x300B:
            return true;
        default:
            return false;
    }
}

static inline bool NoBreakAfter(int32_t cp)
{
    switch (cp) {
        case 0x300C: case 0x300E: case 0x3010: case 0xFF08: case 0x3008:
        case 0x300A:
            return true;
        default:
            return false;
    }
}

static inline bool IsAlnum(int32_t cp)
{
    return (cp >= '0' && cp <= '9') || (cp >= 'A' && cp <= 'Z')
           || (cp >= 'a' && cp <= 'z') || cp >= 0xC0;
}

enum WordClass
{
    kWord_Space,
    kWord_Word,
    kWord_Punctuation,
    kWord_Ideograph
};

static WordClass ClassOf(char16_t c)
{
    if (c == ' ' || c == '\t' || c == 0xA0 || c == 0x2028 || c == 0x3000
        || (c >= 0x2000 && c <= 0x200A)) {
        return kWord_Space;
    }

    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z')
        || (c >= 'a' && c <= 'z') || c == '_') {
        return kWord_Word;
    }

    if (c < 0x80) {
        return kWord_Punctuation;
    }

    if ((c >= 0xA1 && c <= 0xBF && c != 0xAA && c != 0xB5 && c != 0xBA && c != 0xAD)
        || c == 0xD7 || c == 0xF7 || (c >= 0x2010 && c <= 0x205E)
        || (c >= 0x3001 && c <= 0x303F) || (c >= 0xFF01 && c <= 0xFF0F)) {
        return kWord_Punctuation;
    }

    if (IsIdeographic(c)) {
        return kWord_Ideograph;
    }

    return kWord_Word;
}

/* The class of a character of a paragraph : an apostrophe inside a word is part of it */
static WordClass ClassAt(const std::u16string &text, uint32_t index)
{
    char16_t c = text[index];

    if ((c == '\'' || c == 0x2019) && index > 0 && index + 1 < text.size()
        && ClassOf(text[index - 1]) == kWord_Word
        && ClassOf(text[index + 1]) == kWord_Word) {
        return kWord_Word;
    }

    return ClassOf(c);
}
// }}}

// {{{ Fonts
#if defined(_WIN32)
#define NIDIUM_TEXT_SERIF "Times New Roman"
#define NIDIUM_TEXT_SANS "Segoe UI"
#define NIDIUM_TEXT_MONO "Consolas"
#define NIDIUM_TEXT_EMOJI "Segoe UI Emoji"
#elif defined(__APPLE__)
#define NIDIUM_TEXT_SERIF "Times"
#define NIDIUM_TEXT_SANS "Helvetica Neue"
#define NIDIUM_TEXT_MONO "Menlo"
#define NIDIUM_TEXT_EMOJI "Apple Color Emoji"
#else
#define NIDIUM_TEXT_SERIF "serif"
#define NIDIUM_TEXT_SANS "sans-serif"
#define NIDIUM_TEXT_MONO "monospace"
#define NIDIUM_TEXT_EMOJI "Noto Color Emoji"
#endif

static SkFontStyle FontStyleOf(int weight, bool italic)
{
    return SkFontStyle(weight, SkFontStyle::kNormal_Width,
                       italic ? SkFontStyle::kItalic_Slant
                              : SkFontStyle::kUpright_Slant);
}

const char *TextLayout::FamilyLike(const char *name)
{
    static const char *const mono[] = {
        "Consolas", "Cascadia Code", "Cascadia Mono", "Courier New", "Courier", "Lucida Console",
        "Menlo", "Monaco", "SF Mono", "Andale Mono", "DejaVu Sans Mono", "Liberation Mono",
        "Ubuntu Mono", "Noto Sans Mono", "Source Code Pro", "Fira Code", "Fira Mono",
        "JetBrains Mono", "Roboto Mono", "IBM Plex Mono", "Inconsolata"
    };
    static const char *const serif[] = {
        "Times New Roman", "Times", "Georgia", "Cambria", "Constantia", "Palatino",
        "Palatino Linotype", "Book Antiqua", "Garamond", "Baskerville", "Didot",
        "DejaVu Serif", "Liberation Serif", "Noto Serif"
    };

    if (!name || !*name) {
        return nullptr;
    }

    const char *like = nullptr;

    for (const char *known : mono) {
        if (strcasecmp(name, known) == 0) {
            like = NIDIUM_TEXT_MONO;
            break;
        }
    }

    for (size_t i = 0; !like && i < sizeof(serif) / sizeof(serif[0]); i++) {
        if (strcasecmp(name, serif[i]) == 0) {
            like = NIDIUM_TEXT_SERIF;
        }
    }

    return like && strcasecmp(like, name) != 0 ? like : nullptr;
}

/*
    The first family of the list ("Georgia, serif") that exists : a font of
    the document (document.loadFont()), then one of the system, in the face
    closest to |weight| and |italic|. Without any : the default font, or
    null if |orDefault| is false.
*/
sk_sp<SkTypeface> TextLayout::ResolveTypeface(const std::string &families, int weight,
                                              bool italic, bool orDefault)
{
    static std::unordered_map<std::string, sk_sp<SkTypeface>> systemFonts;
    SkFontMgr *mgr           = SkiaContext::GetFontMgr();
    Binding::JSDocument *doc = Binding::JSDocument::GetInstanceSingleton();
    SkFontStyle style        = FontStyleOf(weight, italic);
    size_t start             = 0;

    while (start < families.size()) {
        size_t end = families.find(',', start);

        if (end == std::string::npos) {
            end = families.size();
        }

        size_t a = start, b = end;

        while (a < b && (families[a] == ' ' || families[a] == '"' || families[a] == '\'')) {
            a++;
        }
        while (b > a && (families[b - 1] == ' ' || families[b - 1] == '"' || families[b - 1] == '\'')) {
            b--;
        }

        std::string name = families.substr(a, b - a);

        start = end + 1;

        if (name.empty()) {
            continue;
        }

        if (doc) {
            sk_sp<SkTypeface> tf = doc->getFont(name.c_str());

            if (tf) {
                return tf;
            }
        }

        if (strcasecmp(name.c_str(), "serif") == 0) {
            name = NIDIUM_TEXT_SERIF;
        } else if (strcasecmp(name.c_str(), "sans-serif") == 0
                   || strcasecmp(name.c_str(), "system-ui") == 0) {
            name = NIDIUM_TEXT_SANS;
        } else if (strcasecmp(name.c_str(), "monospace") == 0) {
            name = NIDIUM_TEXT_MONO;
        }

        std::string key = name + "|" + std::to_string(weight) + (italic ? "i" : "n");
        auto found      = systemFonts.find(key);

        if (found != systemFonts.end()) {
            if (found->second) {
                return found->second;
            }
            continue;
        }

        sk_sp<SkTypeface> tf = mgr->matchFamilyStyle(name.c_str(), style);

        /* A font of another system : the one of this system that is the same kind */
        if (!tf) {
            const char *like = FamilyLike(name.c_str());

            if (like) {
                tf = mgr->matchFamilyStyle(like, style);
            }
        }

        if (systemFonts.size() >= 512) {
            systemFonts.clear();
        }

        systemFonts.emplace(key, tf);

        if (tf) {
            return tf;
        }
    }

    if (!orDefault) {
        return nullptr;
    }

    static sk_sp<SkTypeface> defaults[4];
    int slot = (weight >= 600 ? 1 : 0) + (italic ? 2 : 0);

    if (!defaults[slot]) {
        defaults[slot] = mgr->matchFamilyStyle(NIDIUM_TEXT_SANS, style);

        if (!defaults[slot]) {
            defaults[slot] = mgr->legacyMakeTypeface(nullptr, style);
        }
    }

    return defaults[slot];
}

uint16_t TextLayout::fontFor(sk_sp<SkTypeface> typeface, const CharStyle &style,
                             float size)
{
    bool bold = style.weight >= 600;
    char key[96];

    snprintf(key, sizeof(key), "%u|%.3f|%d%d",
             typeface ? typeface->uniqueID() : 0, size, bold, style.italic);

    auto found = m_FontIndex.find(key);

    if (found != m_FontIndex.end()) {
        return found->second;
    }

    Font f;

    f.size = size;
    f.font = SkFont(typeface, size);
    f.font.setSubpixel(true);
    /* Advances that don't depend on the size in pixels : the same lines at any scale */
    f.font.setLinearMetrics(true);
    f.font.setEdging(SkFont::Edging::kAntiAlias);
#ifdef __APPLE__
    f.font.setHinting(SkFontHinting::kNone);
#else
    f.font.setHinting(SkFontHinting::kSlight);
#endif

    if (typeface) {
        /* What the family doesn't have is faked */
        if (bold && typeface->fontStyle().weight() < 600) {
            f.font.setEmbolden(true);
        }
        if (style.italic && typeface->fontStyle().slant() == SkFontStyle::kUpright_Slant) {
            f.font.setSkewX(-0.22f);
        }
    }

    SkFontMetrics metrics;

    f.font.getMetrics(&metrics);

    f.ascent  = -metrics.fAscent;
    f.descent = metrics.fDescent;
    f.leading = metrics.fLeading;

    SkScalar value;

    f.underlineY         = metrics.hasUnderlinePosition(&value) && value > 0 ? value : size * 0.12f;
    f.underlineThickness = metrics.hasUnderlineThickness(&value) && value > 0 ? value : size / 14;
    f.strikeY            = metrics.hasStrikeoutPosition(&value) && value < 0 ? value : -size * 0.28f;
    f.capHeight          = metrics.fCapHeight > 0 ? metrics.fCapHeight : size * 0.7f;

    if (f.underlineThickness < 1) {
        f.underlineThickness = 1;
    }

    f.hyphen      = f.font.unicharToGlyph('-');
    f.hyphenWidth = f.font.getWidth(f.hyphen);
    f.spaceWidth  = f.font.getWidth(f.font.unicharToGlyph(' '));

    if (m_Fonts.size() >= NIDIUM_TEXT_NO_FONT - 1) {
        return 0;
    }

    uint16_t index = static_cast<uint16_t>(m_Fonts.size());

    m_Fonts.push_back(f);
    m_FontIndex.emplace(key, index);

    return index;
}

uint16_t TextLayout::fontForStyle(uint16_t style)
{
    if (m_StyleFonts.size() < m_Styles.size()) {
        m_StyleFonts.resize(m_Styles.size(), NIDIUM_TEXT_NO_FONT);
    }

    if (m_StyleFonts[style] == NIDIUM_TEXT_NO_FONT) {
        /* A copy : fontFor() doesn't change m_Styles, but be safe */
        CharStyle st = m_Styles[style];

        m_StyleFonts[style]
            = this->fontFor(ResolveTypeface(st.family, st.weight, st.italic), st, st.size);
    }

    return m_StyleFonts[style];
}

/* A font that has |cp|, |base| when there is none */
uint16_t TextLayout::fallbackFont(uint16_t base, uint16_t style, int32_t cp, bool emoji)
{
    uint64_t key = (static_cast<uint64_t>(base) << 40)
                   | (static_cast<uint64_t>(style) << 24)
                   | (static_cast<uint64_t>(cp) << 1) | (emoji ? 1 : 0);
    auto found   = m_Fallbacks.find(key);

    if (found != m_Fallbacks.end()) {
        return found->second;
    }

    CharStyle st       = m_Styles[style];
    SkFontMgr *mgr     = SkiaContext::GetFontMgr();
    SkFontStyle fstyle = FontStyleOf(st.weight, st.italic);
    sk_sp<SkTypeface> tf;

    if (emoji) {
        tf = mgr->matchFamilyStyle(NIDIUM_TEXT_EMOJI, fstyle);

        if (tf && tf->unicharToGlyph(cp) == 0) {
            tf = nullptr;
        }
    }

    if (!tf) {
        tf = mgr->matchFamilyStyleCharacter(nullptr, fstyle, nullptr, 0, cp);

        if (tf && tf->unicharToGlyph(cp) == 0) {
            tf = nullptr;
        }
    }

    uint16_t index = tf ? this->fontFor(tf, st, st.size) : base;

    m_Fallbacks.emplace(key, index);

    return index;
}
// }}}

// {{{ Styles
bool TextLayout::CharStyle::operator==(const CharStyle &o) const
{
    return size == o.size && weight == o.weight && italic == o.italic
           && underline == o.underline && strike == o.strike && color == o.color
           && background == o.background && letterSpacing == o.letterSpacing
           && rise == o.rise && boxWidth == o.boxWidth && boxHeight == o.boxHeight
           && family == o.family && link == o.link && box == o.box
           && features == o.features;
}

void TextLayout::CharStyle::merge(const CharStyle &from, uint32_t fields)
{
    if (fields & kChar_Family) family = from.family;
    if (fields & kChar_Size) size = from.size;
    if (fields & kChar_Weight) weight = from.weight;
    if (fields & kChar_Italic) italic = from.italic;
    if (fields & kChar_Color) color = from.color;
    if (fields & kChar_Background) background = from.background;
    if (fields & kChar_Underline) underline = from.underline;
    if (fields & kChar_Strike) strike = from.strike;
    if (fields & kChar_LetterSpacing) letterSpacing = from.letterSpacing;
    if (fields & kChar_Link) link = from.link;
    if (fields & kChar_Rise) rise = from.rise;
    if (fields & kChar_Features) features = from.features;
}

void TextLayout::ParaStyle::merge(const ParaStyle &from, uint32_t fields)
{
    if (fields & kPara_Align) align = from.align;
    if (fields & kPara_LineHeight) lineHeight = from.lineHeight;
    if (fields & kPara_Indent) indent = from.indent;
    if (fields & kPara_SpaceBefore) spaceBefore = from.spaceBefore;
    if (fields & kPara_SpaceAfter) spaceAfter = from.spaceAfter;
    if (fields & kPara_MarginLeft) marginLeft = from.marginLeft;
    if (fields & kPara_MarginRight) marginRight = from.marginRight;
    if (fields & kPara_DropCap) dropCap = from.dropCap;
}

uint16_t TextLayout::internStyle(const CharStyle &style)
{
    /* The last ones first : consecutive runs often share theirs */
    for (size_t i = m_Styles.size(); i > 0; i--) {
        if (m_Styles[i - 1] == style) {
            return static_cast<uint16_t>(i - 1);
        }
    }

    if (m_Styles.size() >= UINT16_MAX - 1) {
        return 0;
    }

    m_Styles.push_back(style);

    if (m_Styles.back().size < 1) {
        m_Styles.back().size = 1;
    }

    return static_cast<uint16_t>(m_Styles.size() - 1);
}
// }}}

// {{{ Model
TextLayout::TextLayout()
{
    m_DefaultChar.family = "sans-serif";
    m_Frames.push_back(Frame{ 0, 0, 400, 0 });
}

TextLayout::~TextLayout()
{
}

void TextLayout::clear()
{
    m_Paras.clear();
    m_Lines.clear();
    m_Pieces.clear();
    m_Undo.clear();
    m_Redo.clear();
    this->invalidateAll();
}

void TextLayout::AppendRun(std::vector<Run> &runs, uint32_t end, uint16_t style)
{
    if (!runs.empty()) {
        uint32_t start = runs.size() > 1 ? runs[runs.size() - 2].end : 0;

        if (runs.back().end == start) {
            /* An empty run : replaced */
            runs.pop_back();
        }
    }

    if (!runs.empty() && runs.back().style == style) {
        runs.back().end = end;
    } else {
        runs.push_back(Run{ end, style });
    }
}

void TextLayout::CopyRuns(const ParaModel &from, uint32_t start, uint32_t end,
                          std::vector<Run> &to, uint32_t at)
{
    uint32_t runStart = 0;

    for (const Run &run : from.runs) {
        uint32_t s = std::max(runStart, start);
        uint32_t e = std::min(run.end, end);

        if (s < e) {
            AppendRun(to, at + (e - start), run.style);
        }

        runStart = run.end;
    }
}

uint16_t TextLayout::StyleAt(const ParaModel &para, uint32_t offset)
{
    for (const Run &run : para.runs) {
        if (offset < run.end) {
            return run.style;
        }
    }

    return para.runs.empty() ? 0 : para.runs.back().style;
}

void TextLayout::beginParagraph(const ParaStyle &style)
{
    uint32_t start = m_Paras.empty() ? 0
                                     : m_Paras.back().start
                                           + static_cast<uint32_t>(m_Paras.back().text.size()) + 1;

    m_Paras.emplace_back();

    Paragraph &para = m_Paras.back();

    para.style = style;
    para.start = start;
    para.runs.push_back(Run{ 0, this->internStyle(m_DefaultChar) });

    this->invalidateAll();
}

void TextLayout::appendText(const char16_t *text, size_t len, const CharStyle &style)
{
    uint16_t index = this->internStyle(style);
    size_t start   = 0;

    if (m_Paras.empty()) {
        this->beginParagraph(m_DefaultPara);
    }

    if (len == 0 && m_Paras.back().text.empty()) {
        /* The style of an empty paragraph */
        m_Paras.back().runs.back().style = index;
    }

    for (size_t i = 0; i <= len; i++) {
        if (i < len && text[i] != '\n') {
            continue;
        }

        size_t end = i;

        if (end > start && text[end - 1] == '\r') {
            end--;
        }

        Paragraph *para = &m_Paras.back();

        if (end > start) {
            para->text.append(text + start, end - start);
            AppendRun(para->runs, static_cast<uint32_t>(para->text.size()), index);
        }

        if (i < len) {
            ParaStyle next = para->style;

            next.dropCap = 0;
            this->beginParagraph(next);
            m_Paras.back().runs.back().style = index;
        }

        start = i + 1;
    }

    this->invalidateAll();
}

void TextLayout::appendBox(const CharStyle &style)
{
    static const char16_t object = 0xFFFC;

    if (style.isBox()) {
        this->appendText(&object, 1, style);
    }
}

uint32_t TextLayout::length() const
{
    return m_Paras.empty()
               ? 0
               : m_Paras.back().start + static_cast<uint32_t>(m_Paras.back().text.size());
}

uint32_t TextLayout::paraIndexAt(uint32_t pos) const
{
    size_t lo = 0, hi = m_Paras.size();

    while (hi - lo > 1) {
        size_t mid = (lo + hi) / 2;

        if (m_Paras[mid].start <= pos) {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    return static_cast<uint32_t>(lo);
}

void TextLayout::updateStarts(uint32_t from)
{
    uint32_t start = from == 0 ? 0
                               : m_Paras[from - 1].start
                                     + static_cast<uint32_t>(m_Paras[from - 1].text.size()) + 1;

    for (size_t i = from; i < m_Paras.size(); i++) {
        m_Paras[i].start = start;
        start += static_cast<uint32_t>(m_Paras[i].text.size()) + 1;
    }
}

std::u16string TextLayout::text(uint32_t start, uint32_t end) const
{
    std::u16string out;
    uint32_t total = this->length();

    end = std::min(end, total);

    if (m_Paras.empty() || start >= end) {
        return out;
    }

    out.reserve(end - start);

    for (size_t i = this->paraIndexAt(start); i < m_Paras.size(); i++) {
        const Paragraph &para = m_Paras[i];

        if (para.start >= end) {
            break;
        }

        uint32_t len = static_cast<uint32_t>(para.text.size());
        uint32_t a   = start > para.start ? start - para.start : 0;
        uint32_t b   = std::min(len, end - para.start);

        if (a < b) {
            out.append(para.text, a, b - a);
        }

        /* Its separator */
        if (para.start + len >= start && para.start + len < end) {
            out.push_back('\n');
        }
    }

    return out;
}

/* A position isn't between the two halves of a character */
uint32_t TextLayout::snap(uint32_t pos, bool forward) const
{
    uint32_t total = this->length();

    if (pos >= total || m_Paras.empty()) {
        return total;
    }

    const Paragraph &para = m_Paras[this->paraIndexAt(pos)];
    uint32_t offset       = pos - para.start;

    if (offset > 0 && offset < para.text.size() && IsLowSurrogate(para.text[offset])
        && IsHighSurrogate(para.text[offset - 1])) {
        return forward ? pos + 1 : pos - 1;
    }

    return pos;
}

void TextLayout::swapParagraphs(uint32_t index, uint32_t count,
                                std::vector<ParaModel> &in,
                                std::vector<ParaModel> *out)
{
    uint32_t firstLine = NIDIUM_TEXT_NONE;
    uint32_t lastLine  = 0;
    bool known         = true;

    for (uint32_t i = index; i < index + count; i++) {
        const Paragraph &para = m_Paras[i];

        if (para.firstLine == NIDIUM_TEXT_NONE || para.lineCount == 0) {
            known = false;
            continue;
        }

        firstLine = std::min(firstLine, para.firstLine);
        lastLine  = std::max(lastLine, para.firstLine + para.lineCount - 1);
    }

    if (out) {
        out->clear();
        for (uint32_t i = index; i < index + count; i++) {
            out->push_back(std::move(static_cast<ParaModel &>(m_Paras[i])));
        }
    }

    m_Paras.erase(m_Paras.begin() + index, m_Paras.begin() + index + count);

    std::vector<Paragraph> added(in.size());

    for (size_t i = 0; i < in.size(); i++) {
        static_cast<ParaModel &>(added[i]) = std::move(in[i]);

        if (added[i].runs.empty()) {
            added[i].runs.push_back(Run{ static_cast<uint32_t>(added[i].text.size()),
                                         this->internStyle(m_DefaultChar) });
        }
    }

    m_Paras.insert(m_Paras.begin() + index, std::make_move_iterator(added.begin()),
                   std::make_move_iterator(added.end()));

    this->updateStarts(index);

    if (known && firstLine != NIDIUM_TEXT_NONE) {
        this->invalidateFrom(firstLine, lastLine);
    } else if (firstLine != NIDIUM_TEXT_NONE) {
        this->invalidateFrom(firstLine, NIDIUM_TEXT_NONE);
    } else {
        this->invalidateFrom(static_cast<uint32_t>(m_Lines.size()), NIDIUM_TEXT_NONE);
    }
}

void TextLayout::pushUndo(uint32_t index, std::vector<ParaModel> &before,
                          uint32_t afterCount, uint32_t caretBefore,
                          uint32_t caretAfter, bool coalesce)
{
    m_Redo.clear();

    if (coalesce && !m_Undo.empty()) {
        UndoEntry &last = m_Undo.back();

        if (last.index == index && last.afterCount == 1 && afterCount == 1
            && before.size() == 1) {
            /* What was there before the first change is what undo() gives back */
            last.caretAfter = caretAfter;
            return;
        }
    }

    if (m_Undo.size() >= NIDIUM_TEXT_MAX_UNDO) {
        m_Undo.erase(m_Undo.begin());
    }

    m_Undo.push_back(UndoEntry{ index, std::move(before), afterCount, caretBefore, caretAfter });
}

int64_t TextLayout::applyUndo(std::vector<UndoEntry> &from,
                              std::vector<UndoEntry> &to, bool undo)
{
    if (from.empty()) {
        return -1;
    }

    UndoEntry entry = std::move(from.back());

    from.pop_back();

    std::vector<ParaModel> replaced;
    uint32_t count = static_cast<uint32_t>(entry.before.size());

    this->swapParagraphs(entry.index, entry.afterCount, entry.before, &replaced);

    to.push_back(UndoEntry{ entry.index, std::move(replaced), count,
                            entry.caretBefore, entry.caretAfter });

    m_HasGoalX = false;

    return std::min(undo ? entry.caretBefore : entry.caretAfter, this->length());
}

int64_t TextLayout::undo()
{
    return this->applyUndo(m_Undo, m_Redo, true);
}

int64_t TextLayout::redo()
{
    return this->applyUndo(m_Redo, m_Undo, false);
}

uint32_t TextLayout::replace(uint32_t start, uint32_t end, const char16_t *text,
                             size_t len, bool coalesce)
{
    if (m_Paras.empty()) {
        this->beginParagraph(m_DefaultPara);
    }

    uint32_t total = this->length();

    start = this->snap(std::min(start, total), false);
    end   = this->snap(std::min(std::max(end, start), total), true);

    uint32_t ia = this->paraIndexAt(start);
    uint32_t ib = this->paraIndexAt(end);
    uint32_t oa = start - m_Paras[ia].start;
    uint32_t ob = end - m_Paras[ib].start;

    const Paragraph &first = m_Paras[ia];
    const Paragraph &last  = m_Paras[ib];

    /* What is typed looks like what is before it, a box excepted */
    uint16_t style = StyleAt(first, oa > 0 ? oa - 1 : 0);

    if (m_Styles[style].isBox()) {
        CharStyle plain = m_Styles[style];

        plain.box.clear();
        plain.boxWidth = plain.boxHeight = 0;
        style                            = this->internStyle(plain);
    }

    std::vector<ParaModel> added(1);
    ParaModel *cur = &added.back();

    cur->style = first.style;
    cur->text.assign(first.text, 0, oa);
    CopyRuns(first, 0, oa, cur->runs, 0);

    size_t pieceStart = 0;
    uint32_t inserted = 0;

    for (size_t i = 0; i <= len; i++) {
        if (i < len && text[i] != '\n') {
            continue;
        }

        size_t pieceEnd = i;

        if (pieceEnd > pieceStart && text[pieceEnd - 1] == '\r') {
            pieceEnd--;
        }

        if (pieceEnd > pieceStart) {
            cur->text.append(text + pieceStart, pieceEnd - pieceStart);
            AppendRun(cur->runs, static_cast<uint32_t>(cur->text.size()), style);
            inserted += static_cast<uint32_t>(pieceEnd - pieceStart);
        }

        if (i < len) {
            ParaStyle next = cur->style;

            next.dropCap = 0;

            if (cur->runs.empty()) {
                cur->runs.push_back(Run{ 0, style });
            }

            added.emplace_back();
            cur        = &added.back();
            cur->style = next;
            inserted++;
        }

        pieceStart = i + 1;
    }

    uint32_t tail = static_cast<uint32_t>(cur->text.size());

    cur->text.append(last.text, ob, std::u16string::npos);
    CopyRuns(last, ob, static_cast<uint32_t>(last.text.size()), cur->runs, tail);

    for (ParaModel &model : added) {
        if (model.runs.empty()) {
            model.runs.push_back(Run{ static_cast<uint32_t>(model.text.size()), style });
        }
    }

    std::vector<ParaModel> before;
    uint32_t count = static_cast<uint32_t>(added.size());

    this->swapParagraphs(ia, ib - ia + 1, added, &before);
    this->pushUndo(ia, before, count, end, start + inserted, coalesce);

    m_HasGoalX = false;

    return start + inserted;
}

void TextLayout::setCharStyle(uint32_t start, uint32_t end,
                              const CharStyle &style, uint32_t fields)
{
    uint32_t total = this->length();

    end = std::min(end, total);

    if (m_Paras.empty() || start >= end) {
        return;
    }

    uint32_t ia = this->paraIndexAt(start);
    uint32_t ib = this->paraIndexAt(end);
    std::vector<ParaModel> added;

    for (uint32_t i = ia; i <= ib; i++) {
        const Paragraph &para = m_Paras[i];
        uint32_t len          = static_cast<uint32_t>(para.text.size());
        uint32_t s            = start > para.start ? start - para.start : 0;
        uint32_t e            = std::min(len, end - para.start);
        ParaModel model;

        model.text  = para.text;
        model.style = para.style;

        uint32_t runStart = 0;

        for (const Run &run : para.runs) {
            /* Before, inside and after what changes */
            uint32_t cuts[4] = { runStart, std::max(runStart, std::min(run.end, s)),
                                 std::max(runStart, std::min(run.end, e)), run.end };

            for (int part = 0; part < 3; part++) {
                if (cuts[part] >= cuts[part + 1]) {
                    continue;
                }

                uint16_t index = run.style;

                if (part == 1 && !m_Styles[index].isBox()) {
                    CharStyle merged = m_Styles[index];

                    merged.merge(style, fields);
                    index = this->internStyle(merged);
                }

                AppendRun(model.runs, cuts[part + 1], index);
            }

            runStart = run.end;
        }

        if (model.runs.empty()) {
            model.runs = para.runs;
        }

        added.push_back(std::move(model));
    }

    std::vector<ParaModel> before;
    uint32_t count = static_cast<uint32_t>(added.size());

    this->swapParagraphs(ia, count, added, &before);
    this->pushUndo(ia, before, count, end, end, false);
}

void TextLayout::setParaStyle(uint32_t start, uint32_t end,
                              const ParaStyle &style, uint32_t fields)
{
    if (m_Paras.empty()) {
        return;
    }

    uint32_t total = this->length();

    start = std::min(start, total);
    end   = std::min(std::max(end, start), total);

    uint32_t ia = this->paraIndexAt(start);
    uint32_t ib = this->paraIndexAt(end);
    std::vector<ParaModel> added;

    for (uint32_t i = ia; i <= ib; i++) {
        ParaModel model = static_cast<const ParaModel &>(m_Paras[i]);

        model.style.merge(style, fields);
        added.push_back(std::move(model));
    }

    std::vector<ParaModel> before;
    uint32_t count = static_cast<uint32_t>(added.size());

    this->swapParagraphs(ia, count, added, &before);
    this->pushUndo(ia, before, count, end, end, false);
}

const TextLayout::CharStyle &TextLayout::charStyleAt(uint32_t pos) const
{
    if (m_Paras.empty()) {
        return m_DefaultChar;
    }

    pos = std::min(pos, this->length());

    const Paragraph &para = m_Paras[this->paraIndexAt(pos)];

    return m_Styles[StyleAt(para, pos - para.start)];
}

const TextLayout::ParaStyle &TextLayout::paraStyleAt(uint32_t pos) const
{
    if (m_Paras.empty()) {
        return m_DefaultPara;
    }

    return m_Paras[this->paraIndexAt(std::min(pos, this->length()))].style;
}
// }}}

// {{{ Shaping
void TextLayout::lineMetrics(const Paragraph &para, uint16_t font, uint16_t style,
                             float &ascent, float &descent) const
{
    const Font &f       = m_Fonts[font];
    const CharStyle &st = m_Styles[style];

    if (st.isBox()) {
        ascent  = st.boxHeight;
        descent = 0;
        return;
    }

    float height = para.style.lineHeight > 0 ? para.style.lineHeight * f.size
                                             : f.ascent + f.descent + f.leading;
    float half   = (height - (f.ascent + f.descent)) / 2;

    ascent  = f.ascent + half + st.rise;
    descent = f.descent + half - st.rise;
}

/*
    The advance of a cluster goes to its slots : in equal parts to the ones
    a caret stops at (the letters of a ligature), nothing to the others (the
    marks of a letter).
*/
void TextLayout::setCluster(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                            float advance)
{
    uint32_t stops = 0;

    for (uint32_t g = g0; g < g1; g++) {
        if (!(para.flags[g] & kGlyph_NoStop)) {
            stops++;
        }
    }

    for (uint32_t g = g0; g < g1; g++) {
        bool stop = !(para.flags[g] & kGlyph_NoStop);
        float a   = 0;

        if (stops > 0) {
            a = stop ? advance / stops : 0;
        } else if (g == g0) {
            a = advance;
        }

        if (stop) {
            a += m_Styles[para.styles[g]].letterSpacing;
        }

        para.advances[g] = a;
        para.fonts[g]    = font;

        if (g > g0) {
            para.flags[g] |= kGlyph_Joined;
        }
    }
}

/*
    Without the shaper (a font it can't read, NIDIUM_NO_TEXT_SHAPING) : one
    glyph per code point, from |font| or from one that has it.
*/
void TextLayout::shapePlain(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                            bool fallback)
{
    uint32_t count = static_cast<uint32_t>(m_CodePoints.size());

    for (uint32_t g = g0; g < g1; g++) {
        int32_t cp = m_CodePoints[g];

        para.fonts[g] = font;

        if (para.flags[g] & kGlyph_Invisible) {
            para.advances[g] = 0;
            continue;
        }

        uint16_t used   = font;
        SkGlyphID glyph = m_Fonts[font].font.unicharToGlyph(cp);
        bool emoji      = g + 1 < count && m_CodePoints[g + 1] == 0xFE0F;

        if (!fallback && (glyph == 0 || emoji)) {
            uint16_t other = this->fallbackFont(font, para.styles[g], cp,
                                                emoji || cp >= 0x1F000);

            if (other != font) {
                SkGlyphID otherGlyph = m_Fonts[other].font.unicharToGlyph(cp);

                if (otherGlyph != 0) {
                    glyph = otherGlyph;
                    used  = other;
                }
            }
        }

        float advance = m_Fonts[used].font.getWidth(glyph);

        if (!(para.flags[g] & kGlyph_NoStop)) {
            advance += m_Styles[para.styles[g]].letterSpacing;
        }

        para.advances[g] = advance;
        para.fonts[g]    = used;

        m_SlotGlyphs.push_back(SlotGlyph{ g, Glyph{ glyph, 0, 0 } });
    }
}

/*
    The glyphs of the slots from |g0| to |g1| : one style of shaping (font,
    features), one script. A cluster the font has no glyph for is shaped
    again with a font that has its characters, with the clusters next to it
    that go to the same font (the emojis of a sequence, a run of ideographs).
*/
void TextLayout::shapeRun(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                          uint32_t script, bool fallback)
{
    static std::vector<TextShaper::Glyph> shaped;
    uint32_t offset = para.chars[g0];
    uint32_t end    = g1 < para.chars.size() ? para.chars[g1]
                                             : static_cast<uint32_t>(para.text.size());
    bool done       = false;

    if (TextShaper::Enabled()) {
        const CharStyle &st = m_Styles[para.styles[g0]];
        TextShaper::Options options;
        std::string features;

        if (st.letterSpacing != 0) {
            /* Spaced letters aren't merged, as in CSS. What the style asks comes after : it wins */
            features = "liga 0, clig 0";

            if (!st.features.empty()) {
                features += ", " + st.features;
            }

            options.features = features.c_str();
        } else if (!st.features.empty()) {
            options.features = st.features.c_str();
        }

        options.scriptTag = script;

        shaped.clear();
        done = TextShaper::Shape(m_Fonts[font].font, para.text.data(), para.text.size(),
                                 offset, end - offset, shaped, options);
    }

    if (!done) {
        this->shapePlain(para, g0, g1, font, fallback);
        return;
    }

    struct Pending
    {
        uint32_t g0;
        uint32_t g1;
        uint16_t font;
    };

    std::vector<Pending> pending;
    size_t count = shaped.size();
    uint32_t c0  = g0;
    /* A run has letter spacing or not; with it, each style has its own */
    bool spaced = m_Styles[para.styles[g0]].letterSpacing != 0;

    m_SlotGlyphs.reserve(m_SlotGlyphs.size() + count);

    for (size_t h = 0; h < count;) {
        uint32_t cluster = shaped[h].cluster;
        size_t h1        = h + 1;
        bool missing     = shaped[h].id == 0;

        while (h1 < count && shaped[h1].cluster == cluster) {
            missing = missing || shaped[h1].id == 0;
            h1++;
        }

        /* The slots of the cluster : up to the character of the next one */
        uint32_t next = h1 < count ? shaped[h1].cluster : end;

        if (c0 >= g1) {
            c0 = g1 - 1;
        }

        uint32_t c1 = c0 + 1;

        while (c1 < g1 && para.chars[c1] < next) {
            c1++;
        }

        if (!fallback && (missing || c1 > c0 + 1)) {
            /* An emoji asked as such (U+FE0F) is drawn by the font of the emojis */
            bool emoji = false;

            for (uint32_t g = c0 + 1; g < c1; g++) {
                if (m_CodePoints[g] == 0xFE0F) {
                    emoji = true;
                }
            }

            if (missing || emoji) {
                int32_t cp = m_CodePoints[c0];

                if (missing) {
                    for (uint32_t g = c0; g < c1; g++) {
                        if (!(para.flags[g] & kGlyph_Invisible)
                            && m_Fonts[font].font.unicharToGlyph(m_CodePoints[g]) == 0) {
                            cp = m_CodePoints[g];
                            break;
                        }
                    }
                }

                uint16_t other = this->fallbackFont(font, para.styles[c0], cp,
                                                    emoji || cp >= 0x1F000);

                if (other != font) {
                    if (!pending.empty() && pending.back().g1 == c0
                        && pending.back().font == other) {
                        pending.back().g1 = c1;
                    } else {
                        pending.push_back(Pending{ c0, c1, other });
                    }

                    c0 = c1;
                    h  = h1;
                    continue;
                }
            }
        }

        float pen = 0;

        for (size_t i = h; i < h1; i++) {
            const TextShaper::Glyph &glyph = shaped[i];

            m_SlotGlyphs.push_back(SlotGlyph{ c0, Glyph{ glyph.id, pen + glyph.dx, glyph.dy } });

            if (glyph.dy != 0) {
                para.offsets = true;
            }

            pen += glyph.advance;
        }

        if (c1 == c0 + 1 && !(para.flags[c0] & kGlyph_NoStop)) {
            /* One character, the usual case */
            para.advances[c0] = spaced ? pen + m_Styles[para.styles[c0]].letterSpacing : pen;
            para.fonts[c0]    = font;
        } else {
            this->setCluster(para, c0, c1, font, pen);
        }

        c0 = c1;
        h  = h1;
    }

    /* |shaped| is used again from here */
    if (!pending.empty()) {
        m_SlotGlyphsSorted = false;

        for (const Pending &range : pending) {
            this->shapeRun(para, range.g0, range.g1, range.font, script, true);
        }
    }
}

/*
    What each code point is (a slot : its style, what a caret and a line
    break can do there), then the glyphs, shaped by runs of one font. The
    advances don't depend on the lines, the units neither.
*/
void TextLayout::shape(Paragraph &para)
{
    const char16_t *text = para.text.data();
    uint32_t len         = static_cast<uint32_t>(para.text.size());

    para.glyphs.clear();
    para.glyphStart.clear();
    para.advances.clear();
    para.chars.clear();
    para.fonts.clear();
    para.styles.clear();
    para.flags.clear();
    para.units.clear();
    para.decorated = false;
    para.offsets   = false;
    para.capFont   = NIDIUM_TEXT_NO_FONT;

    m_CodePoints.clear();
    m_SlotGlyphs.clear();
    m_SlotGlyphsSorted = true;

    for (uint32_t i = 0; i < len;) {
        int32_t cp = text[i];

        para.chars.push_back(i);
        i++;

        if (IsHighSurrogate(cp) && i < len && IsLowSurrogate(text[i])) {
            cp = 0x10000 + ((cp - 0xD800) << 10) + (text[i] - 0xDC00);
            i++;
        } else if (cp >= 0xD800 && cp <= 0xDFFF) {
            cp = 0xFFFD;
        }

        m_CodePoints.push_back(cp);
    }

    uint32_t count = static_cast<uint32_t>(m_CodePoints.size());

    para.advances.assign(count, 0);
    para.fonts.resize(count);
    para.styles.resize(count);
    para.flags.resize(count);

    uint32_t k = 0;

    for (const Run &run : para.runs) {
        uint32_t first = k;

        while (k < count && para.chars[k] < run.end) {
            k++;
        }

        /* fontForStyle() can move m_Styles' fonts, not the styles */
        uint16_t base       = this->fontForStyle(run.style);
        const CharStyle &st = m_Styles[run.style];

        if (st.underline || st.strike || SkColorGetA(st.background) || !st.link.empty()) {
            para.decorated = true;
        }

        if (k == first) {
            continue;
        }

        if (st.isBox()) {
            for (uint32_t i = first; i < k; i++) {
                para.advances[i] = st.boxWidth;
                para.fonts[i]    = base;
                para.styles[i]   = run.style;
                para.flags[i]    = kGlyph_Box | kGlyph_Invisible | kGlyph_Unshaped;
            }
            continue;
        }

        float spaceWidth = m_Fonts[base].spaceWidth;

        for (uint32_t i = first; i < k; i++) {
            int32_t cp     = m_CodePoints[i];
            uint16_t flags = 0;

            para.fonts[i]  = base;
            para.styles[i] = run.style;

            if (cp == ' ') {
                flags = kGlyph_Space | kGlyph_Stretch;
            } else if (cp == '\t') {
                flags            = kGlyph_Space | kGlyph_Invisible | kGlyph_Unshaped;
                para.advances[i] = spaceWidth * 4;
            } else if (cp == 0x2028 || cp == 0x0B) {
                flags = kGlyph_LineBreak | kGlyph_Invisible | kGlyph_Unshaped;
            } else if (cp == 0xAD) {
                /*
                    Not given to the shaper : nothing is merged over a soft
                    hyphen, the line that breaks there shows what it has
                */
                flags = kGlyph_SoftHyphen | kGlyph_Invisible | kGlyph_NoStop | kGlyph_Unshaped;
            } else if (cp == 0x200B) {
                flags = kGlyph_BreakAfter | kGlyph_Invisible | kGlyph_NoStop | kGlyph_Unshaped;
            } else if (IsFormat(cp)) {
                /* The shaper sees them (a joiner changes the letters around it) and draws nothing */
                flags = kGlyph_Invisible | kGlyph_NoStop;
            } else if (cp < 0x20 || cp == 0x7F) {
                flags = kGlyph_Invisible | kGlyph_Unshaped;
            } else if (cp == 0x3000 || cp == 0x1680
                       || (cp >= 0x2000 && cp <= 0x200A && cp != 0x2007)) {
                flags = kGlyph_Space;
            } else {
                int32_t prev = i > 0 ? m_CodePoints[i - 1] : 0;

                /* What a caret doesn't stop before : the rest of a grapheme */
                if (IsCombining(cp) || prev == 0x200D || IsJamoAfter(prev, cp)
                    || (IsRegional(cp) && IsRegional(prev)
                        && !(para.flags[i - 1] & kGlyph_NoStop))) {
                    flags = kGlyph_NoStop;
                }

                if (cp == 0x2010 || cp == 0x2013 || cp == 0x2014) {
                    flags |= kGlyph_BreakAfter;
                } else if (cp == '-' && i > 0 && i + 1 < count
                           && IsAlnum(m_CodePoints[i - 1]) && IsAlnum(m_CodePoints[i + 1])
                           && !(m_CodePoints[i + 1] >= '0' && m_CodePoints[i + 1] <= '9')) {
                    flags |= kGlyph_BreakAfter;
                }
            }

            para.flags[i] = flags;
        }
    }

    /* The first letter of a drop cap is shaped alone : it is drawn in another size */
    bool cap = para.style.dropCap > 1 && count > 1 && para.flags[0] == 0
               && !m_Styles[para.styles[0]].isBox();

    for (uint32_t i = 0; i < count;) {
        if (para.flags[i] & kGlyph_Unshaped) {
            i++;
            continue;
        }

        uint32_t j      = i + 1;
        uint32_t script = TextShaper::ScriptOf(m_CodePoints[i]);
        uint16_t font   = para.fonts[i];

        while (j < count && !(para.flags[j] & kGlyph_Unshaped) && !(cap && i == 0)) {
            if (para.styles[j] != para.styles[j - 1]) {
                /* Another color or a link doesn't end the run : the kerning stays */
                const CharStyle &a = m_Styles[para.styles[i]];
                const CharStyle &b = m_Styles[para.styles[j]];

                if (para.fonts[j] != font || a.features != b.features
                    || (a.letterSpacing != 0) != (b.letterSpacing != 0)) {
                    break;
                }
            }

            /* Spaces, digits and punctuation go with the script before them */
            uint32_t other = TextShaper::ScriptOf(m_CodePoints[j]);

            if (other != 0 && other != script) {
                if (script != 0) {
                    break;
                }
                script = other;
            }

            j++;
        }

        this->shapeRun(para, i, j, font, script, false);
        i = j;
    }

    if (!m_SlotGlyphsSorted) {
        std::stable_sort(m_SlotGlyphs.begin(), m_SlotGlyphs.end(),
                         [](const SlotGlyph &a, const SlotGlyph &b) { return a.slot < b.slot; });
    }

    size_t glyphCount = m_SlotGlyphs.size();
    size_t next       = 0;

    para.glyphs.resize(glyphCount);
    para.glyphStart.resize(count + 1);

    for (uint32_t g = 0; g <= count; g++) {
        para.glyphStart[g] = static_cast<uint32_t>(next);

        while (next < glyphCount && m_SlotGlyphs[next].slot == g) {
            para.glyphs[next] = m_SlotGlyphs[next].glyph;
            next++;
        }
    }

    /* What an empty line of the paragraph is as tall as */
    uint16_t firstStyle = para.runs.empty() ? this->internStyle(m_DefaultChar)
                                            : para.runs[0].style;

    if (m_Styles[firstStyle].isBox() && para.runs.size() > 1) {
        firstStyle = para.runs[1].style;
    }

    this->lineMetrics(para, this->fontForStyle(firstStyle), firstStyle,
                      para.emptyAscent, para.emptyDescent);

    /*
        The drop cap : the first letter, as tall as |dropCap| lines. Its
        top is where the capitals of the first line are, its baseline is the
        one of the last of these lines.
    */
    if (cap) {
        float ascent, descent;
        uint16_t font = para.fonts[0];

        this->lineMetrics(para, this->fontForStyle(para.styles[0]), para.styles[0],
                          ascent, descent);

        float lineHeight = ascent + descent;
        float capHeight  = m_Fonts[font].capHeight;
        float size       = m_Fonts[font].size;
        float scale      = ((para.style.dropCap - 1) * lineHeight + capHeight) / capHeight;
        CharStyle st     = m_Styles[para.styles[0]];
        sk_sp<SkTypeface> tf = m_Fonts[font].font.refTypeface();

        para.capFont       = this->fontFor(tf, st, size * scale);
        /* The advances don't depend on the size (linear metrics) */
        para.capAdvance    = (para.advances[0] - st.letterSpacing) * scale;
        para.capGap        = size * 0.35f;
        para.capLineHeight = lineHeight;
        para.capAscent     = ascent;
        para.capLines      = para.style.dropCap;
    }

    this->buildUnits(para);

    para.xs.assign(count, 0);
    para.shaped = true;
}

void TextLayout::buildUnits(Paragraph &para)
{
    uint32_t count = static_cast<uint32_t>(para.chars.size());
    uint32_t g     = 0;
    const std::vector<uint16_t> &flags = para.flags;

    while (g < count) {
        Unit unit;

        unit.g0    = g;
        unit.flags = 0;

        if (flags[g] & kGlyph_Box) {
            g++;
        } else {
            while (g < count
                   && !(flags[g] & (kGlyph_Space | kGlyph_Box | kGlyph_LineBreak))) {
                uint16_t f = flags[g];
                int32_t cp = m_CodePoints[g];

                g++;

                if (f & kGlyph_SoftHyphen) {
                    unit.flags |= kUnit_Hyphen;
                    break;
                }

                if (g >= count) {
                    break;
                }

                /* Never inside a cluster : its glyphs are in one line */
                if (flags[g] & kGlyph_Joined) {
                    continue;
                }

                if (f & kGlyph_BreakAfter) {
                    break;
                }

                int32_t next = m_CodePoints[g];

                if ((IsIdeographic(cp) || IsIdeographic(next)) && !NoBreakBefore(next)
                    && !NoBreakAfter(cp) && !(flags[g] & kGlyph_NoStop)) {
                    break;
                }
            }
        }

        unit.gEnd = g;

        if (!(unit.flags & kUnit_Hyphen)) {
            while (g < count && (flags[g] & kGlyph_Space)) {
                g++;
            }
        }

        if (g < count && (flags[g] & kGlyph_LineBreak)) {
            g++;
            unit.flags |= kUnit_Mandatory;
        }

        unit.gNext   = g;
        unit.width   = 0;
        unit.spaces  = 0;
        unit.ascent  = 0;
        unit.descent = 0;

        uint16_t style = UINT16_MAX;

        for (uint32_t i = unit.g0; i < unit.gNext; i++) {
            if (i < unit.gEnd) {
                unit.width += para.advances[i];
            } else {
                unit.spaces += para.advances[i];
            }

            if (para.styles[i] != style) {
                float ascent, descent;

                style = para.styles[i];
                this->lineMetrics(para, this->fontForStyle(style), style, ascent, descent);

                unit.ascent  = std::max(unit.ascent, ascent);
                unit.descent = std::max(unit.descent, descent);
            }
        }

        para.units.push_back(unit);
    }
}
// }}}

// {{{ Exclusions
SkRect TextLayout::Exclusion::influence() const
{
    if (def.type == ExclusionDef::kPath) {
        return shapeBounds.makeOffset(def.x, def.y);
    }

    return SkRect::MakeLTRB(def.x - def.margin, def.y - def.margin,
                            def.x + def.width + def.margin,
                            def.y + def.height + def.margin);
}

/* The rows of the shape, with its margin : a path as wide as twice the margin around it */
void TextLayout::Exclusion::rasterize()
{
    bands.clear();
    spans.clear();
    shapeBounds = SkRect::MakeEmpty();

    if (def.type != ExclusionDef::kPath) {
        return;
    }

    SkPath path = def.path;

    if (def.margin > 0) {
        SkPaint paint;

        paint.setStyle(SkPaint::kStrokeAndFill_Style);
        paint.setStrokeWidth(def.margin * 2);
        paint.setStrokeJoin(SkPaint::kRound_Join);

        path = skpathutils::FillPathWithPaint(def.path, paint);
    }

    SkIRect bounds = path.getBounds().roundOut();

    if (bounds.isEmpty()) {
        return;
    }

    SkRegion clip(bounds);
    SkRegion region;

    region.setPath(path, clip);

    for (SkRegion::Iterator it(region); !it.done(); it.next()) {
        const SkIRect &r = it.rect();

        if (bands.empty() || bands.back().y0 != r.fTop) {
            bands.push_back(Band{ r.fTop, r.fBottom,
                                  static_cast<uint32_t>(spans.size() / 2), 0 });
        }

        spans.push_back(static_cast<float>(r.fLeft));
        spans.push_back(static_cast<float>(r.fRight));
        bands.back().count++;
    }

    shapeBounds = SkRect::Make(region.getBounds());
}

void TextLayout::Exclusion::blocked(float y0, float y1,
                                    std::vector<Interval> &out) const
{
    float m = def.margin;

    switch (def.type) {
        case ExclusionDef::kRect: {
            float top    = def.y - m;
            float bottom = def.y + def.height + m;

            if (y1 <= top || y0 >= bottom) {
                return;
            }

            float inset  = 0;
            float radius = std::min(def.radius + m, std::min(def.width, def.height) / 2 + m);

            if (def.radius > 0 && radius > 0) {
                /* The widest row of the band : the one the closest to the middle */
                float d = 0;

                if (y1 < top + radius) {
                    d = top + radius - y1;
                } else if (y0 > bottom - radius) {
                    d = y0 - (bottom - radius);
                }

                if (d > 0) {
                    inset = radius - sqrtf(std::max(0.0f, radius * radius - d * d));
                }
            }

            out.push_back(Interval{ def.x - m + inset, def.x + def.width + m - inset });
            break;
        }
        case ExclusionDef::kEllipse: {
            float rx = def.width / 2 + m;
            float ry = def.height / 2 + m;
            float cx = def.x + def.width / 2;
            float cy = def.y + def.height / 2;
            float dy = y0 > cy ? y0 - cy : (y1 < cy ? cy - y1 : 0);

            if (rx <= 0 || ry <= 0 || dy >= ry) {
                return;
            }

            float half = rx * sqrtf(1 - (dy / ry) * (dy / ry));

            out.push_back(Interval{ cx - half, cx + half });
            break;
        }
        case ExclusionDef::kPath: {
            float ly0 = y0 - def.y;
            float ly1 = y1 - def.y;

            if (bands.empty() || ly1 <= bands.front().y0 || ly0 >= bands.back().y1) {
                return;
            }

            /* First band that ends after the top */
            size_t lo = 0, hi = bands.size();

            while (lo < hi) {
                size_t mid = (lo + hi) / 2;

                if (bands[mid].y1 <= ly0) {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }

            /*
                One interval while the rows have one span each, what most
                shapes have : fewer of them to sort.
            */
            bool simple  = true;
            float left   = kInfinity;
            float right  = -kInfinity;
            size_t first = out.size();

            for (size_t i = lo; i < bands.size() && bands[i].y0 < ly1; i++) {
                const Band &band = bands[i];

                if (band.count != 1) {
                    simple = false;
                }

                for (uint32_t s = 0; s < band.count; s++) {
                    float a = spans[(band.first + s) * 2] + def.x;
                    float b = spans[(band.first + s) * 2 + 1] + def.x;

                    left  = std::min(left, a);
                    right = std::max(right, b);

                    out.push_back(Interval{ a, b });
                }
            }

            if (simple && out.size() > first) {
                out.resize(first);
                out.push_back(Interval{ left, right });
            }
            break;
        }
    }
}

int TextLayout::addExclusion(const ExclusionDef &def)
{
    Exclusion e;

    e.id  = m_NextExclusionId++;
    e.def = def;
    e.rasterize();

    this->invalidateRect(e.influence());

    m_Exclusions.push_back(std::move(e));

    return m_Exclusions.back().id;
}

bool TextLayout::getExclusion(int id, ExclusionDef &def) const
{
    for (const Exclusion &e : m_Exclusions) {
        if (e.id == id) {
            def = e.def;
            return true;
        }
    }

    return false;
}

bool TextLayout::updateExclusion(int id, const ExclusionDef &def)
{
    for (Exclusion &e : m_Exclusions) {
        if (e.id != id) {
            continue;
        }

        const ExclusionDef &old = e.def;
        bool shape = def.type != old.type || def.margin != old.margin
                     || (def.type == ExclusionDef::kPath && def.path != old.path);

        if (!shape && def.x == old.x && def.y == old.y && def.width == old.width
            && def.height == old.height && def.radius == old.radius
            && def.wrap == old.wrap) {
            return true;
        }

        this->invalidateRect(e.influence());

        e.def = def;

        if (shape) {
            e.rasterize();
        }

        this->invalidateRect(e.influence());

        return true;
    }

    return false;
}

bool TextLayout::removeExclusion(int id)
{
    for (size_t i = 0; i < m_Exclusions.size(); i++) {
        if (m_Exclusions[i].id == id) {
            this->invalidateRect(m_Exclusions[i].influence());
            m_Exclusions.erase(m_Exclusions.begin() + i);
            return true;
        }
    }

    return false;
}

void TextLayout::clearExclusions()
{
    if (!m_Exclusions.empty()) {
        m_Exclusions.clear();
        this->invalidateAll();
    }
}

void TextLayout::setMinPieceWidth(float width)
{
    if (width != m_MinPieceWidth) {
        m_MinPieceWidth = width;
        this->invalidateAll();
    }
}

void TextLayout::setMaxJustify(float ratio)
{
    if (ratio != m_MaxJustify) {
        m_MaxJustify = ratio;
        this->invalidateAll();
    }
}

/*
    What the text can use of the rows between y0 and y1, from left to right.
    Returns whether an exclusion took something; |nextY| is then where to
    look again when nothing can be used.
*/
bool TextLayout::freeIntervals(const Frame &frame, float left, float right,
                               float y0, float y1, std::vector<Interval> &out,
                               float *nextY)
{
    float jump = kInfinity;
    bool curved = false;

    out.clear();
    m_Blocked.clear();

    for (const Exclusion &e : m_Exclusions) {
        SkRect area = e.influence();

        if (area.fBottom <= y0 || area.fTop >= y1 || area.fRight <= left
            || area.fLeft >= right) {
            continue;
        }

        size_t before = m_Blocked.size();

        e.blocked(y0, y1, m_Blocked);

        if (m_Blocked.size() == before) {
            continue;
        }

        float b0 = kInfinity, b1 = -kInfinity;

        for (size_t i = before; i < m_Blocked.size(); i++) {
            b0 = std::min(b0, m_Blocked[i].left);
            b1 = std::max(b1, m_Blocked[i].right);
        }

        if (b1 <= left || b0 >= right) {
            m_Blocked.resize(before);
            continue;
        }

        Wrap wrap = e.def.wrap;

        if (wrap == kWrap_Largest) {
            wrap = (b0 - left >= right - b1) ? kWrap_Left : kWrap_Right;
        }

        switch (wrap) {
            case kWrap_None:
                m_Blocked.resize(before);
                m_Blocked.push_back(Interval{ left, right });
                break;
            case kWrap_Left:
                m_Blocked.resize(before);
                m_Blocked.push_back(Interval{ b0, right });
                break;
            case kWrap_Right:
                m_Blocked.resize(before);
                m_Blocked.push_back(Interval{ left, b1 });
                break;
            default:
                break;
        }

        if ((e.def.type == ExclusionDef::kRect && e.def.radius <= 0)
            || e.def.wrap == kWrap_None) {
            jump = std::min(jump, area.fBottom);
        } else {
            curved = true;
        }
    }

    if (m_Blocked.empty()) {
        out.push_back(Interval{ left, right });
        *nextY = y0 + 2;
        return false;
    }

    /* A straight side takes the same until its end, a curve has to be followed */
    *nextY = curved ? y0 + 2 : std::max(y0 + 1, jump);

    if (m_Blocked.size() > 1) {
        std::sort(m_Blocked.begin(), m_Blocked.end(),
                  [](const Interval &a, const Interval &b) { return a.left < b.left; });
    }

    float cur = left;

    for (const Interval &b : m_Blocked) {
        if (b.left > cur) {
            float end = std::min(b.left, right);

            if (end - cur >= m_MinPieceWidth) {
                out.push_back(Interval{ cur, end });
            }
        }

        cur = std::max(cur, b.right);

        if (cur >= right) {
            break;
        }
    }

    if (right - cur >= m_MinPieceWidth) {
        out.push_back(Interval{ cur, right });
    }

    return true;
}
// }}}

// {{{ Layout
void TextLayout::setWidth(float width)
{
    if (m_Frames.size() == 1 && m_Frames[0].width == width && m_Frames[0].x == 0
        && m_Frames[0].y == 0 && m_Frames[0].height == 0) {
        return;
    }

    m_Frames.assign(1, Frame{ 0, 0, std::max(width, 1.0f), 0 });
    this->invalidateAll();
}

float TextLayout::width() const
{
    float right = 0;

    for (const Frame &frame : m_Frames) {
        right = std::max(right, frame.x + frame.width);
    }

    return right;
}

void TextLayout::setFrames(const std::vector<Frame> &frames)
{
    if (frames.empty()) {
        return;
    }

    m_Frames = frames;

    for (Frame &frame : m_Frames) {
        frame.width = std::max(frame.width, 1.0f);
    }

    this->invalidateAll();
}

void TextLayout::invalidateAll()
{
    m_Dirty     = true;
    m_DirtyFrom = 0;
    m_DirtyLast = NIDIUM_TEXT_NONE;
}

void TextLayout::invalidateFrom(uint32_t line, uint32_t lastLine)
{
    if (!m_Dirty) {
        m_Dirty     = true;
        m_DirtyFrom = line;
        m_DirtyLast = lastLine;
        return;
    }

    m_DirtyFrom = std::min(m_DirtyFrom, line);
    m_DirtyLast = std::max(m_DirtyLast, lastLine);
}

/*
    Something changed in |rect| : the lines that depend on what is there
    are the ones that looked at it when they were laid out, from where the
    line before ended (|y0|, maybe in a frame before) to their bottom.
*/
void TextLayout::invalidateRect(const SkRect &rect)
{
    if (rect.isEmpty() || (m_Dirty && m_DirtyFrom == 0 && m_DirtyLast == NIDIUM_TEXT_NONE)) {
        return;
    }

    uint32_t first = NIDIUM_TEXT_NONE, last = 0;

    for (size_t i = 0; i < m_Lines.size(); i++) {
        const Line &line = m_Lines[i];
        bool hit         = false;

        for (uint32_t f = line.frame0; f <= line.frame && !hit && f < m_Frames.size(); f++) {
            const Frame &frame = m_Frames[f];

            if (rect.fRight <= frame.x || rect.fLeft >= frame.x + frame.width) {
                continue;
            }

            float top    = f == line.frame0 ? line.y0 : frame.y;
            float bottom = f == line.frame ? line.y + line.height
                                           : (frame.height > 0 ? frame.y + frame.height : kInfinity);

            hit = rect.fBottom > top && rect.fTop < bottom;
        }

        if (hit) {
            if (first == NIDIUM_TEXT_NONE) {
                first = static_cast<uint32_t>(i);
            }
            last = static_cast<uint32_t>(i);
        }
    }

    if (first != NIDIUM_TEXT_NONE) {
        this->invalidateFrom(first, last);
    }
}

/*
    Units from the cursor, as many as |avail| takes. Returns false when not
    even the first one fits (with |breakWord| it's cut where it has to be).
*/
bool TextLayout::fillPiece(const Paragraph &para, uint32_t &unit, uint32_t &glyph,
                           float avail, Piece &out, float &ascent,
                           float &descent, bool breakWord)
{
    const std::vector<Unit> &units = para.units;
    uint32_t count                 = static_cast<uint32_t>(units.size());
    uint32_t u = unit, g = glyph;
    uint32_t last = NIDIUM_TEXT_NONE;
    float x = 0, width = 0;
    bool any = false, hard = false, cut = false;

    out.g0 = out.gText = out.g1 = g;

    while (u < count) {
        const Unit &un = units[u];
        float w        = un.width;

        if (g != un.g0) {
            /* The rest of a word that was cut */
            w = 0;
            for (uint32_t i = g; i < un.gEnd; i++) {
                w += para.advances[i];
            }
        }

        float hyphen = (un.flags & kUnit_Hyphen) && un.gEnd > 0
                           ? m_Fonts[para.fonts[un.gEnd - 1]].hyphenWidth
                           : 0;

        if (x + w + hyphen > avail + 0.01f) {
            if (!any && breakWord) {
                float part = 0;
                uint32_t i = g;

                while (i < un.gEnd) {
                    float a    = para.advances[i];
                    uint32_t j = i + 1;

                    while (j < un.gEnd && (para.flags[j] & (kGlyph_NoStop | kGlyph_Joined))) {
                        a += para.advances[j++];
                    }

                    if (i > g && part + a > avail) {
                        break;
                    }

                    part += a;
                    i = j;
                }

                if (i < un.gEnd) {
                    out.gText = out.g1 = i;
                    width              = part;
                    g                  = i;
                    any = cut = true;
                    ascent    = std::max(ascent, un.ascent);
                    descent   = std::max(descent, un.descent);
                    break;
                }
                /* Everything was taken : placed as any unit */
            } else {
                break;
            }
        }

        x += w;
        width     = x;
        out.gText = un.gEnd;
        x += un.spaces;
        out.g1 = un.gNext;

        ascent  = std::max(ascent, un.ascent);
        descent = std::max(descent, un.descent);
        any     = true;
        last    = u;

        u++;
        g = u < count ? units[u].g0 : un.gNext;

        if (un.flags & kUnit_Mandatory) {
            hard = true;
            break;
        }
    }

    if (!any) {
        return false;
    }

    out.hardBreak = hard;
    out.hyphen    = false;

    if (!cut && !hard && last != NIDIUM_TEXT_NONE && (units[last].flags & kUnit_Hyphen)
        && u < count) {
        out.hyphen = true;
        width += m_Fonts[para.fonts[units[last].gEnd - 1]].hyphenWidth;
    }

    out.width = width;
    unit      = u;
    glyph     = g;

    return true;
}

/*
    Where the piece starts and the x of its glyphs, from the alignment.
    A line that is one piece is always justified; the pieces of a line cut by
    an exclusion are only if their spaces don't grow too much (they are
    narrow, and rivers of white show more than a ragged edge beside a shape).
*/
void TextLayout::placePiece(Paragraph &para, Piece &piece, bool last, bool cut)
{
    float avail = piece.right - piece.left;
    float extra = 0;
    Align align = para.style.align;

    if (align == kAlign_Justify && !last && !piece.hardBreak && piece.width < avail) {
        uint32_t stretch = 0;
        float space      = 0;

        for (uint32_t g = piece.g0; g < piece.gText; g++) {
            if (para.flags[g] & kGlyph_Stretch) {
                stretch++;
                space = para.advances[g];
            }
        }

        if (stretch > 0) {
            float each = (avail - piece.width) / stretch;

            if (!cut || each <= m_MaxJustify * std::max(space, 1.0f)) {
                extra       = each;
                piece.width = avail;
            }
        }
    }

    float x = 0;

    for (uint32_t g = piece.g0; g < piece.g1; g++) {
        para.xs[g] = x;
        x += para.advances[g];

        if (extra > 0 && g < piece.gText && (para.flags[g] & kGlyph_Stretch)) {
            x += extra;
        }
    }

    switch (align) {
        case kAlign_Center:
            piece.x = piece.left + (avail - piece.width) / 2;
            break;
        case kAlign_Right:
            piece.x = piece.right - piece.width;
            break;
        default:
            piece.x = piece.left;
            break;
    }
}

/*
    Lays out the lines from the first one that has to be. A line depends on
    where it starts (paragraph, unit, frame, y : kept in each Line) and on
    the exclusions it meets, so the ones before are kept, and so are the ones
    of the first paragraph that starts where it did, after the last line
    that had a reason to change.
*/
void TextLayout::layout()
{
    if (!m_Dirty) {
        return;
    }

    auto t0 = std::chrono::steady_clock::now();

    uint32_t from      = m_DirtyFrom;
    uint32_t dirtyLast = m_DirtyLast;

    m_Dirty     = false;
    m_DirtyFrom = NIDIUM_TEXT_NONE;
    m_DirtyLast = 0;

    if (from >= m_Lines.size() && !m_Lines.empty()) {
        /* After the last line : from its paragraph, which may have more to show */
        from      = m_Paras[std::min<size_t>(m_Lines.back().para, m_Paras.size() - 1)].firstLine;
        dirtyLast = NIDIUM_TEXT_NONE;

        if (from >= m_Lines.size()) {
            from = 0;
        }
    }

    uint32_t pi = 0, unit = 0, glyph = 0, frame = 0;
    float y         = m_Frames[0].y;
    float capBottom = -kInfinity, capRight = 0;
    bool resume     = false;

    std::vector<Line> oldLines;
    std::vector<Piece> oldPieces;
    uint32_t pieceBase = 0;

    if (from > 0 && from < m_Lines.size()) {
        const Line &line = m_Lines[from];

        pi        = line.para;
        unit      = line.unit0;
        glyph     = line.g0;
        frame     = std::min<uint32_t>(line.frame0, m_Frames.size() - 1);
        y         = line.y0;
        capBottom = line.capBottom;
        capRight  = line.capRight;
        resume    = !line.paraStart;
        pieceBase = line.piece0;

        if (pi >= m_Paras.size()) {
            from = 0;
        }
    } else {
        from = 0;
    }

    if (from == 0) {
        pi = unit = glyph = frame = 0;
        y                         = m_Frames[0].y;
        capBottom                 = -kInfinity;
        resume                    = false;
        pieceBase                 = 0;
    }

    if (from < m_Lines.size()) {
        oldLines.assign(std::make_move_iterator(m_Lines.begin() + from),
                        std::make_move_iterator(m_Lines.end()));
        oldPieces.assign(std::make_move_iterator(m_Pieces.begin() + pieceBase),
                         std::make_move_iterator(m_Pieces.end()));
    }

    m_Lines.resize(from);
    m_Pieces.resize(pieceBase);

    bool overflowed = false;
    bool spliced    = false;
    uint32_t computed = 0;

    for (; pi < m_Paras.size() && !overflowed; pi++) {
        Paragraph &para = m_Paras[pi];

        if (!resume && dirtyLast != NIDIUM_TEXT_NONE && para.firstLine != NIDIUM_TEXT_NONE
            && para.firstLine >= from && para.firstLine > dirtyLast
            && para.firstLine - from < oldLines.size()) {
            const Line &old = oldLines[para.firstLine - from];

            if (old.paraStart && old.frame0 == frame && old.y0 == y) {
                /* Nothing changes from here : the lines that were there are kept */
                uint32_t first     = para.firstLine - from;
                int64_t lineDelta  = static_cast<int64_t>(m_Lines.size()) - para.firstLine;
                int64_t pieceDelta = static_cast<int64_t>(m_Pieces.size()) - old.piece0;
                int64_t paraDelta  = static_cast<int64_t>(pi) - old.para;
                uint32_t oldPiece  = old.piece0 - pieceBase;

                for (size_t i = first; i < oldLines.size(); i++) {
                    Line line = oldLines[i];

                    line.piece0 = static_cast<uint32_t>(line.piece0 + pieceDelta);
                    line.para   = static_cast<uint32_t>(line.para + paraDelta);
                    m_Lines.push_back(line);
                }

                m_Pieces.insert(m_Pieces.end(),
                                std::make_move_iterator(oldPieces.begin() + oldPiece),
                                std::make_move_iterator(oldPieces.end()));

                if (lineDelta != 0) {
                    for (size_t i = pi; i < m_Paras.size(); i++) {
                        if (m_Paras[i].firstLine != NIDIUM_TEXT_NONE) {
                            m_Paras[i].firstLine
                                = static_cast<uint32_t>(m_Paras[i].firstLine + lineDelta);
                        }
                    }
                }

                spliced = true;
                break;
            }
        }

        this->ensureShaped(para);

        if (!resume) {
            para.firstLine = static_cast<uint32_t>(m_Lines.size());
            unit = glyph = 0;
            capBottom    = -kInfinity;
        }

        const std::vector<Unit> &units = para.units;
        uint32_t unitCount             = static_cast<uint32_t>(units.size());
        bool first                     = !resume;

        resume = false;

        while (true) {
            Line line;

            line.para      = pi;
            line.unit0     = unit;
            line.g0        = glyph;
            line.frame0    = frame;
            line.y0        = y;
            line.paraStart = first;
            line.capBottom = capBottom;
            line.capRight  = capRight;

            if (first && pi > 0) {
                y += para.style.spaceBefore;
            }

            float ascent  = unit < unitCount ? units[unit].ascent : para.emptyAscent;
            float descent = unit < unitCount ? units[unit].descent : para.emptyDescent;
            bool capLine  = first && para.capFont != NIDIUM_TEXT_NO_FONT && unitCount > 0;
            float newCapBottom = capBottom, newCapRight = capRight;
            uint32_t cu = unit, cg = glyph;
            size_t pieceStart = m_Pieces.size();
            int tries         = 0;

            while (true) {
                const Frame &fr = m_Frames[frame];
                float height    = ascent + descent;

                if (fr.height > 0 && y + height > fr.y + fr.height + 0.01f) {
                    if (frame + 1 < m_Frames.size()) {
                        frame++;
                        y = m_Frames[frame].y;
                        continue;
                    }

                    overflowed = true;
                    break;
                }

                float left  = fr.x + para.style.marginLeft
                              + (first && !capLine ? para.style.indent : 0);
                float right = fr.x + fr.width - para.style.marginRight;
                float nextY;

                if (right < left + 1) {
                    right = left + 1;
                }

                bool obstructed
                    = this->freeIntervals(fr, left, right, y, y + height, m_Intervals, &nextY);

                if (y < capBottom) {
                    /* Beside the drop cap */
                    obstructed = true;

                    for (size_t i = 0; i < m_Intervals.size();) {
                        Interval &iv = m_Intervals[i];

                        iv.left = std::max(iv.left, capRight);

                        if (iv.right - iv.left < m_MinPieceWidth) {
                            m_Intervals.erase(m_Intervals.begin() + i);
                        } else {
                            i++;
                        }
                    }
                }

                if (m_Intervals.empty()) {
                    y = nextY;
                    continue;
                }

                cu = unit;
                cg = glyph;
                m_Pieces.resize(pieceStart);

                float lineAscent = 0, lineDescent = 0;
                bool any = false;

                if (unitCount == 0) {
                    Piece piece;

                    piece.g0 = piece.gText = piece.g1 = 0;
                    piece.width                       = 0;
                    piece.left                        = m_Intervals[0].left;
                    piece.right                       = m_Intervals[0].right;
                    piece.hyphen = piece.hardBreak = piece.dropCap = false;
                    m_Pieces.push_back(std::move(piece));

                    lineAscent  = ascent;
                    lineDescent = descent;
                    any         = true;
                } else {
                    if (capLine) {
                        Piece cap;
                        Interval &iv = m_Intervals[0];

                        cap.dropCap = true;
                        cap.g0      = 0;
                        cap.gText = cap.g1 = 1;
                        cap.x              = iv.left;
                        cap.left           = iv.left;
                        cap.width          = para.capAdvance;
                        cap.right          = iv.left + para.capAdvance;
                        cap.hyphen = cap.hardBreak = false;
                        cap.capTop                 = y;
                        cap.capHeight              = para.capLines * para.capLineHeight;
                        cap.capBaseline = y + (para.capLines - 1) * para.capLineHeight
                                          + para.capAscent;

                        newCapBottom = y + cap.capHeight;
                        newCapRight  = iv.left + para.capAdvance + para.capGap;

                        iv.left = std::min(newCapRight, iv.right);

                        m_Pieces.push_back(std::move(cap));

                        cg = 1;

                        if (cg >= units[cu].gNext) {
                            cu++;
                        }

                        /* The line is as tall as the text beside the cap */
                        lineAscent  = para.capAscent;
                        lineDescent = para.capLineHeight - para.capAscent;
                    }

                    for (const Interval &iv : m_Intervals) {
                        if (cu >= unitCount) {
                            break;
                        }

                        Piece piece;

                        piece.dropCap = false;

                        if (this->fillPiece(para, cu, cg, iv.right - iv.left, piece,
                                            lineAscent, lineDescent, false)) {
                            bool hard = piece.hardBreak;

                            piece.left  = iv.left;
                            piece.right = iv.right;
                            m_Pieces.push_back(std::move(piece));
                            any = true;

                            if (hard) {
                                break;
                            }
                        }
                    }

                    if (!any && capLine && cu >= unitCount) {
                        /* The paragraph is its drop cap */
                        any = true;
                    }

                    if (!any) {
                        if (obstructed) {
                            /* Something is in the way : under it */
                            y = nextY;
                            continue;
                        }

                        /* A word wider than the column */
                        Piece piece;
                        const Interval &iv = m_Intervals[0];

                        piece.dropCap = false;
                        this->fillPiece(para, cu, cg, iv.right - iv.left, piece,
                                        lineAscent, lineDescent, true);
                        piece.left  = iv.left;
                        piece.right = iv.right;
                        m_Pieces.push_back(std::move(piece));
                    }
                }

                if ((lineAscent > ascent + 0.01f || lineDescent > descent + 0.01f)
                    && tries < 4) {
                    /* Taller than what was looked at : again with these rows */
                    ascent  = std::max(ascent, lineAscent);
                    descent = std::max(descent, lineDescent);
                    tries++;
                    continue;
                }

                break;
            }

            if (overflowed) {
                m_Pieces.resize(pieceStart);
                break;
            }

            line.piece0     = static_cast<uint32_t>(pieceStart);
            line.pieceCount = static_cast<uint32_t>(m_Pieces.size() - pieceStart);
            line.frame      = frame;
            line.y          = y;
            line.height     = ascent + descent;
            line.baseline   = y + ascent;
            line.g1         = cg;

            /* The drop cap is a piece of its line, not a cut */
            size_t textPieces = 0;
            for (size_t i = pieceStart; i < m_Pieces.size(); i++) {
                textPieces += m_Pieces[i].dropCap ? 0 : 1;
            }

            for (size_t i = pieceStart; i < m_Pieces.size(); i++) {
                Piece &piece = m_Pieces[i];

                piece.built = false;

                if (piece.dropCap) {
                    para.xs[0] = 0;
                } else if (piece.g0 == piece.g1) {
                    float avail = piece.right - piece.left;

                    piece.x = para.style.align == kAlign_Center
                                  ? piece.left + avail / 2
                                  : (para.style.align == kAlign_Right ? piece.right
                                                                      : piece.left);
                } else {
                    this->placePiece(para, piece,
                                     cu >= unitCount && i + 1 == m_Pieces.size(),
                                     textPieces > 1);
                }
            }

            m_Lines.push_back(line);
            computed++;

            y += line.height;
            unit      = cu;
            glyph     = cg;
            capBottom = newCapBottom;
            capRight  = newCapRight;
            first     = false;

            if (unit >= unitCount) {
                break;
            }
        }

        para.lineCount = static_cast<uint32_t>(m_Lines.size()) - para.firstLine;

        if (overflowed) {
            if (para.lineCount == 0) {
                para.firstLine = NIDIUM_TEXT_NONE;
            }
            break;
        }

        /* The next paragraph starts under the drop cap */
        if (y < capBottom) {
            y = capBottom;
        }

        y += para.style.spaceAfter;
    }

    if (!spliced) {
        for (size_t i = overflowed ? pi + 1 : pi; i < m_Paras.size(); i++) {
            m_Paras[i].firstLine = NIDIUM_TEXT_NONE;
            m_Paras[i].lineCount = 0;
        }
    }

    m_Height   = 0;
    m_Overflow = -1;

    for (const Line &line : m_Lines) {
        m_Height = std::max(m_Height, line.y + line.height);

        if (line.paraStart && line.pieceCount > 0 && m_Pieces[line.piece0].dropCap) {
            const Piece &cap = m_Pieces[line.piece0];

            m_Height = std::max(m_Height, cap.capTop + cap.capHeight);
        }
    }

    if (m_Lines.empty()) {
        if (!m_Paras.empty()) {
            m_Overflow = 0;
        }
    } else {
        const Line &line      = m_Lines.back();
        const Paragraph &para = m_Paras[line.para];

        if (line.para + 1 < m_Paras.size() || line.g1 < para.chars.size()) {
            m_Overflow = para.start + this->charOf(para, line.g1);
        }
    }

    m_LastLayoutMs = std::chrono::duration<double, std::milli>(
                         std::chrono::steady_clock::now() - t0)
                         .count();
    m_LastLayoutLines = computed;
    m_LayoutCount++;
}

float TextLayout::height()
{
    this->ensureLayout();

    return m_Height;
}

uint32_t TextLayout::lineCount()
{
    this->ensureLayout();

    return static_cast<uint32_t>(m_Lines.size());
}

int64_t TextLayout::overflow()
{
    this->ensureLayout();

    return m_Overflow;
}
// }}}

// {{{ Queries
uint32_t TextLayout::glyphOf(const Paragraph &para, uint32_t offset) const
{
    return static_cast<uint32_t>(
        std::lower_bound(para.chars.begin(), para.chars.end(), offset) - para.chars.begin());
}

bool TextLayout::locate(uint32_t pos, bool upstream, Loc &out)
{
    this->ensureLayout();

    if (m_Paras.empty()) {
        return false;
    }

    pos = std::min(pos, this->length());

    uint32_t pi           = this->paraIndexAt(pos);
    const Paragraph &para = m_Paras[pi];

    if (para.firstLine == NIDIUM_TEXT_NONE || para.lineCount == 0 || !para.shaped) {
        return false;
    }

    uint32_t g           = this->glyphOf(para, pos - para.start);
    const Line &lastLine = m_Lines[para.firstLine + para.lineCount - 1];
    uint32_t first       = m_Lines[para.firstLine].piece0;
    uint32_t end         = lastLine.piece0 + lastLine.pieceCount;
    uint32_t lo = first, hi = end;

    /* The last piece that starts at or before the glyph */
    while (hi - lo > 1) {
        uint32_t mid = (lo + hi) / 2;

        if (m_Pieces[mid].g0 <= g) {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    if (g > m_Pieces[lo].g1) {
        /* In what doesn't fit */
        return false;
    }

    if (g == m_Pieces[lo].g1 && g < para.chars.size() && lo + 1 == end) {
        return false;
    }

    if (upstream && lo > first && g == m_Pieces[lo].g0 && !m_Pieces[lo - 1].hardBreak
        && !m_Pieces[lo - 1].dropCap) {
        lo--;
    }

    uint32_t l0 = para.firstLine, l1 = para.firstLine + para.lineCount;

    while (l1 - l0 > 1) {
        uint32_t mid = (l0 + l1) / 2;

        if (m_Lines[mid].piece0 <= lo) {
            l0 = mid;
        } else {
            l1 = mid;
        }
    }

    out.para  = pi;
    out.glyph = g;
    out.line  = l0;
    out.piece = lo;

    return true;
}

/* x of a glyph (or of the end) in its piece */
float TextLayout::glyphX(const Paragraph &para, const Piece &piece, uint32_t g) const
{
    if (piece.dropCap) {
        return g <= piece.g0 ? 0 : piece.width;
    }

    if (g <= piece.g0 || piece.g1 == piece.g0) {
        return 0;
    }

    float x = g < piece.g1 ? para.xs[g]
                           : para.xs[piece.g1 - 1] + para.advances[piece.g1 - 1];

    /* The spaces that end a line don't go out of it */
    float limit = std::max(piece.width, piece.right - piece.x);

    return std::min(x, limit);
}

bool TextLayout::caretRect(uint32_t pos, bool upstream, SkRect &out)
{
    Loc loc;

    if (!this->locate(pos, upstream, loc)) {
        return false;
    }

    const Paragraph &para = m_Paras[loc.para];
    const Piece &piece    = m_Pieces[loc.piece];
    const Line &line      = m_Lines[loc.line];
    float x               = piece.x + this->glyphX(para, piece, loc.glyph);

    if (piece.dropCap) {
        out = SkRect::MakeXYWH(x, piece.capTop, 0, piece.capHeight);
        return true;
    }

    /* As tall as the text it's in : what is before it, on the same piece */
    float top = line.y, bottom = line.y + line.height;
    uint32_t g = loc.glyph > piece.g0 ? loc.glyph - 1 : loc.glyph;

    if (g < para.styles.size()) {
        uint16_t style = para.styles[g];

        if (!m_Styles[style].isBox()) {
            const Font &font = m_Fonts[this->fontForStyle(style)];

            top    = std::max(top, line.baseline - m_Styles[style].rise - font.ascent);
            bottom = std::min(bottom, line.baseline - m_Styles[style].rise + font.descent);
        }
    } else if (!para.runs.empty()) {
        const Font &font = m_Fonts[this->fontForStyle(para.runs[0].style)];

        top    = std::max(top, line.baseline - font.ascent);
        bottom = std::min(bottom, line.baseline + font.descent);
    }

    out = SkRect::MakeLTRB(x, top, x, bottom);

    return true;
}

void TextLayout::selectionRects(uint32_t start, uint32_t end, std::vector<SkRect> &out)
{
    this->ensureLayout();

    end = std::min(end, this->length());

    if (m_Paras.empty() || start >= end) {
        return;
    }

    uint32_t ia = this->paraIndexAt(start);
    uint32_t ib = this->paraIndexAt(end);

    for (uint32_t pi = ia; pi <= ib; pi++) {
        const Paragraph &para = m_Paras[pi];

        if (para.firstLine == NIDIUM_TEXT_NONE || !para.shaped) {
            break;
        }

        uint32_t count = static_cast<uint32_t>(para.chars.size());
        uint32_t ga    = pi == ia ? this->glyphOf(para, start - para.start) : 0;
        uint32_t gb    = pi == ib ? this->glyphOf(para, end - para.start) : count;
        /* The end of the paragraph is selected too */
        bool newline = pi < ib;

        for (uint32_t li = para.firstLine; li < para.firstLine + para.lineCount; li++) {
            const Line &line = m_Lines[li];

            if (line.g1 < ga || line.g0 > gb) {
                continue;
            }

            for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
                const Piece &piece = m_Pieces[i];
                uint32_t s         = std::max(ga, piece.g0);
                uint32_t e         = std::min(gb, piece.g1);
                bool ends          = newline && piece.g1 >= count && gb >= count;

                if (piece.dropCap) {
                    if (s < e) {
                        out.push_back(SkRect::MakeXYWH(piece.x, piece.capTop,
                                                       piece.width, piece.capHeight));
                    }
                    continue;
                }

                if (s >= e && !(ends && s == e)) {
                    continue;
                }

                float x0 = piece.x + this->glyphX(para, piece, s);
                float x1 = piece.x + this->glyphX(para, piece, e);

                if (ends) {
                    x1 += NIDIUM_TEXT_NEWLINE_WIDTH;
                }

                if (x1 > x0) {
                    out.push_back(SkRect::MakeLTRB(x0, line.y, x1, line.y + line.height));
                }
            }
        }
    }
}

/* The position the closest to |x| in a line */
TextLayout::Position TextLayout::positionInLine(uint32_t lineIndex, float x,
                                                bool *inside, int32_t *style)
{
    const Line &line      = m_Lines[lineIndex];
    const Paragraph &para = m_Paras[line.para];
    uint32_t best         = line.piece0;
    float bestDistance    = kInfinity;

    for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
        const Piece &piece = m_Pieces[i];
        float distance     = x < piece.x ? piece.x - x
                                         : (x > piece.x + piece.width ? x - piece.x - piece.width : 0);

        if (distance < bestDistance) {
            bestDistance = distance;
            best         = i;
        }
    }

    const Piece &piece = m_Pieces[best];
    float local        = x - piece.x;
    uint32_t g         = piece.g0;
    uint32_t under     = piece.g0;
    uint32_t count     = static_cast<uint32_t>(para.chars.size());

    if (piece.dropCap) {
        g = local < piece.width / 2 ? piece.g0 : piece.g1;
    } else if (piece.g1 > piece.g0) {
        /* The caret doesn't go after a line break character */
        uint32_t limit = piece.hardBreak ? piece.g1 - 1 : piece.g1;
        const float *xs = para.xs.data();
        uint32_t k = static_cast<uint32_t>(
            std::upper_bound(xs + piece.g0, xs + limit, local) - xs);

        if (k > piece.g0) {
            under = k - 1;

            float x0 = xs[under];
            float x1 = k < piece.g1 ? xs[k] : x0 + para.advances[under];

            g = (local - x0 > (x1 - x0) / 2) ? k : under;
        }

        while (g < limit && !this->isStop(para, g)) {
            g++;
        }
    }

    if (inside) {
        *inside = local >= 0 && local <= piece.width;
    }

    if (style) {
        *style = under < para.styles.size() ? para.styles[under] : -1;
    }

    Position out;

    out.pos      = para.start + this->charOf(para, g);
    out.upstream = g == piece.g1 && g > piece.g0 && g < count && !piece.dropCap;

    return out;
}

TextLayout::HitResult TextLayout::hitTest(float x, float y)
{
    HitResult result;

    this->ensureLayout();

    if (m_Lines.empty()) {
        return result;
    }

    /* The frame the point is in, or the closest one */
    uint32_t frame     = 0;
    float bestDistance = kInfinity;

    for (size_t i = 0; i < m_Frames.size(); i++) {
        const Frame &fr = m_Frames[i];
        float bottom    = fr.height > 0 ? fr.y + fr.height : kInfinity;
        float dx = x < fr.x ? fr.x - x : (x > fr.x + fr.width ? x - fr.x - fr.width : 0);
        float dy = y < fr.y ? fr.y - y : (y > bottom ? y - bottom : 0);
        float distance = dx * 4 + dy;

        if (distance < bestDistance) {
            bestDistance = distance;
            frame        = static_cast<uint32_t>(i);
        }
    }

    int32_t found = -1, last = -1, before = -1;

    for (size_t i = 0; i < m_Lines.size(); i++) {
        const Line &line = m_Lines[i];

        if (line.paraStart && line.pieceCount > 0 && m_Pieces[line.piece0].dropCap) {
            const Piece &cap = m_Pieces[line.piece0];

            if (x >= cap.x && x < cap.x + cap.width && y >= cap.capTop
                && y < cap.capTop + cap.capHeight) {
                const Paragraph &para = m_Paras[line.para];

                result.pos    = para.start + (x - cap.x < cap.width / 2 ? 0 : this->charOf(para, 1));
                result.inside = true;
                result.line   = static_cast<int32_t>(i);
                result.style  = para.styles[0];

                return result;
            }
        }

        if (line.frame < frame) {
            before = static_cast<int32_t>(i);
        }

        if (line.frame != frame) {
            continue;
        }

        last = static_cast<int32_t>(i);

        if (found < 0 && y < line.y + line.height) {
            found = static_cast<int32_t>(i);
        }
    }

    if (found < 0) {
        /* Under the last line of the frame, or a frame without text */
        found = last >= 0 ? last : (before >= 0 ? before : 0);
    }

    const Line &line = m_Lines[found];
    bool inside      = false;
    Position p       = this->positionInLine(found, x, &inside, &result.style);

    result.pos      = p.pos;
    result.upstream = p.upstream;
    result.line     = found;
    result.inside   = inside && y >= line.y && y < line.y + line.height;

    if (!result.inside) {
        result.style = -1;
    }

    return result;
}

int32_t TextLayout::lineOf(uint32_t pos, bool upstream)
{
    Loc loc;

    return this->locate(pos, upstream, loc) ? static_cast<int32_t>(loc.line) : -1;
}

void TextLayout::lineAt(uint32_t pos, bool upstream, uint32_t &start, uint32_t &end)
{
    Loc loc;

    start = end = std::min(pos, this->length());

    if (!this->locate(pos, upstream, loc)) {
        return;
    }

    const Paragraph &para = m_Paras[loc.para];
    const Line &line      = m_Lines[loc.line];

    start = para.start + this->charOf(para, line.g0);
    end   = para.start + this->charOf(para, line.g1);
}

void TextLayout::paragraphAt(uint32_t pos, uint32_t &start, uint32_t &end)
{
    start = end = 0;

    if (m_Paras.empty()) {
        return;
    }

    const Paragraph &para = m_Paras[this->paraIndexAt(std::min(pos, this->length()))];

    start = para.start;
    end   = para.start + static_cast<uint32_t>(para.text.size());
}

void TextLayout::wordAt(uint32_t pos, uint32_t &start, uint32_t &end)
{
    start = end = std::min(pos, this->length());

    if (m_Paras.empty()) {
        return;
    }

    const Paragraph &para      = m_Paras[this->paraIndexAt(start)];
    const std::u16string &text = para.text;
    uint32_t len               = static_cast<uint32_t>(text.size());

    if (len == 0) {
        return;
    }

    uint32_t index = std::min(start - para.start, len - 1);
    WordClass cls  = ClassAt(text, index);
    uint32_t a = index, b = index + 1;

    if (cls != kWord_Ideograph) {
        while (a > 0 && ClassAt(text, a - 1) == cls) {
            a--;
        }
        while (b < len && ClassAt(text, b) == cls) {
            b++;
        }
    }

    if (b < len && IsLowSurrogate(text[b])) {
        b++;
    }

    start = para.start + a;
    end   = para.start + b;
}

TextLayout::Move TextLayout::MoveFromName(const char *name)
{
    static const struct
    {
        const char *name;
        Move move;
    } moves[] = {
        { "left", kMove_Left },
        { "right", kMove_Right },
        { "up", kMove_Up },
        { "down", kMove_Down },
        { "wordLeft", kMove_WordLeft },
        { "wordRight", kMove_WordRight },
        { "lineStart", kMove_LineStart },
        { "lineEnd", kMove_LineEnd },
        { "paragraphStart", kMove_ParagraphStart },
        { "paragraphEnd", kMove_ParagraphEnd },
        { "docStart", kMove_DocStart },
        { "docEnd", kMove_DocEnd },
    };

    for (const auto &m : moves) {
        if (strcmp(m.name, name) == 0) {
            return m.move;
        }
    }

    return kMove_Unknown;
}

TextLayout::Position TextLayout::move(uint32_t pos, bool upstream, Move how)
{
    Position out;
    uint32_t total = this->length();

    this->ensureLayout();

    pos          = std::min(pos, total);
    out.pos      = pos;
    out.upstream = false;

    if (m_Paras.empty()) {
        return out;
    }

    if (how != kMove_Up && how != kMove_Down) {
        m_HasGoalX = false;
    }

    uint32_t pi     = this->paraIndexAt(pos);
    Paragraph &para = m_Paras[pi];
    uint32_t offset = pos - para.start;
    uint32_t len    = static_cast<uint32_t>(para.text.size());

    switch (how) {
        case kMove_Left: {
            if (offset == 0) {
                out.pos = pos > 0 ? pos - 1 : 0;
                break;
            }

            this->ensureShaped(para);

            uint32_t g = this->glyphOf(para, offset);

            if (g > 0) {
                g--;
            }
            while (g > 0 && !this->isStop(para, g)) {
                g--;
            }

            out.pos = para.start + this->charOf(para, g);
            break;
        }
        case kMove_Right: {
            if (offset >= len) {
                out.pos = pos < total ? pos + 1 : total;
                break;
            }

            this->ensureShaped(para);

            uint32_t g     = this->glyphOf(para, offset) + 1;
            uint32_t count = static_cast<uint32_t>(para.chars.size());

            while (g < count && !this->isStop(para, g)) {
                g++;
            }

            out.pos = para.start + this->charOf(para, g);
            break;
        }
        case kMove_WordLeft: {
            if (offset == 0) {
                out.pos = pos > 0 ? pos - 1 : 0;
                break;
            }

            const std::u16string &text = para.text;
            uint32_t i                 = offset;

            while (i > 0 && ClassAt(text, i - 1) == kWord_Space) {
                i--;
            }

            if (i > 0) {
                WordClass cls = ClassAt(text, i - 1);

                i--;

                if (cls != kWord_Ideograph) {
                    while (i > 0 && ClassAt(text, i - 1) == cls) {
                        i--;
                    }
                } else if (i > 0 && IsLowSurrogate(text[i]) && IsHighSurrogate(text[i - 1])) {
                    i--;
                }
            }

            out.pos = para.start + i;
            break;
        }
        case kMove_WordRight: {
            if (offset >= len) {
                out.pos = pos < total ? pos + 1 : total;
                break;
            }

            const std::u16string &text = para.text;
            uint32_t i                 = offset;
            WordClass cls              = ClassAt(text, i);

            if (cls == kWord_Ideograph) {
                i += (IsHighSurrogate(text[i]) && i + 1 < len) ? 2 : 1;
            } else if (cls != kWord_Space) {
                while (i < len && ClassAt(text, i) == cls) {
                    i++;
                }
            }

            /* To the start of the next word */
            while (i < len && ClassAt(text, i) == kWord_Space) {
                i++;
            }

            out.pos = para.start + i;
            break;
        }
        case kMove_LineStart:
        case kMove_LineEnd: {
            Loc loc;

            if (!this->locate(pos, upstream, loc)) {
                out.pos = how == kMove_LineStart ? para.start : para.start + len;
                break;
            }

            const Line &line = m_Lines[loc.line];

            if (how == kMove_LineStart) {
                out.pos = para.start + this->charOf(para, line.g0);
            } else {
                const Piece &piece = m_Pieces[line.piece0 + line.pieceCount - 1];
                uint32_t g         = piece.hardBreak ? piece.g1 - 1 : piece.g1;

                out.pos      = para.start + this->charOf(para, g);
                out.upstream = !piece.hardBreak && g < para.chars.size() && g > line.g0;
            }
            break;
        }
        case kMove_ParagraphStart:
            out.pos = para.start;
            break;
        case kMove_ParagraphEnd:
            out.pos = para.start + len;
            break;
        case kMove_DocStart:
            out.pos = 0;
            break;
        case kMove_DocEnd:
            out.pos = total;
            break;
        case kMove_Up:
        case kMove_Down: {
            Loc loc;

            if (!this->locate(pos, upstream, loc)) {
                break;
            }

            const Line &line = m_Lines[loc.line];

            if (!m_HasGoalX) {
                const Piece &piece = m_Pieces[loc.piece];

                /* From the left of the frame : the same place in another column */
                m_GoalX = piece.x + this->glyphX(para, piece, loc.glyph)
                          - m_Frames[line.frame].x;
                m_HasGoalX = true;
            }

            if (how == kMove_Up && loc.line == 0) {
                out.pos = 0;
                break;
            }

            if (how == kMove_Down && loc.line + 1 >= m_Lines.size()) {
                out.pos = total;
                break;
            }

            uint32_t target = how == kMove_Up ? loc.line - 1 : loc.line + 1;

            out = this->positionInLine(target, m_Frames[m_Lines[target].frame].x + m_GoalX);
            break;
        }
        default:
            break;
    }

    return out;
}

bool TextLayout::lineInfo(uint32_t index, LineInfo &out)
{
    this->ensureLayout();

    if (index >= m_Lines.size()) {
        return false;
    }

    const Line &line      = m_Lines[index];
    const Paragraph &para = m_Paras[line.para];
    float left = kInfinity, right = -kInfinity;

    out.pieces.clear();

    for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
        const Piece &piece = m_Pieces[i];

        left  = std::min(left, piece.x);
        right = std::max(right, piece.x + piece.width);

        out.pieces.push_back(LineInfo::Piece{ piece.x, piece.width,
                                              para.start + this->charOf(para, piece.g0),
                                              para.start + this->charOf(para, piece.g1) });
    }

    out.x         = left;
    out.width     = right - left;
    out.y         = line.y;
    out.height    = line.height;
    out.baseline  = line.baseline;
    out.start     = para.start + this->charOf(para, line.g0);
    out.end       = para.start + this->charOf(para, line.g1);
    out.paragraph = line.para;
    out.frame     = line.frame;

    return true;
}

void TextLayout::boxes(std::vector<BoxInfo> &out)
{
    this->ensureLayout();

    for (const Line &line : m_Lines) {
        const Paragraph &para = m_Paras[line.para];

        for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
            const Piece &piece = m_Pieces[i];

            for (uint32_t g = piece.g0; g < piece.gText; g++) {
                if (!(para.flags[g] & kGlyph_Box)) {
                    continue;
                }

                const CharStyle &st = m_Styles[para.styles[g]];

                out.push_back(BoxInfo{ st.box,
                                       SkRect::MakeXYWH(piece.x + para.xs[g],
                                                        line.baseline - st.boxHeight,
                                                        st.boxWidth, st.boxHeight),
                                       para.start + para.chars[g] });
            }
        }
    }
}
// }}}

// {{{ Drawing
/*
    The glyphs of a piece, one blob per color (a blob has the fonts of its
    runs, the paint that draws it has the color).
*/
void TextLayout::buildBlobs(const Paragraph &para, Piece &piece)
{
    piece.blobs.clear();
    piece.built = true;

    if (piece.g0 >= piece.gText) {
        return;
    }

    const std::vector<uint32_t> &glyphStart = para.glyphStart;

    if (piece.dropCap) {
        /* The glyphs of the letter, bigger */
        uint32_t h0 = glyphStart[piece.g0], h1 = glyphStart[piece.g0 + 1];

        if (h1 > h0) {
            SkTextBlobBuilder builder;
            const Font &font = m_Fonts[para.capFont];
            float scale      = font.size / m_Fonts[para.fonts[piece.g0]].size;
            const auto &run  = builder.allocRunPos(font.font, h1 - h0);

            for (uint32_t h = h0; h < h1; h++) {
                run.glyphs[h - h0]        = para.glyphs[h].id;
                run.pos[(h - h0) * 2]     = para.glyphs[h].x * scale;
                run.pos[(h - h0) * 2 + 1] = para.glyphs[h].y * scale;
            }

            piece.blobs.push_back(BlobPaint{ builder.make(), m_Styles[para.styles[piece.g0]].color });
        }
        return;
    }

    SkColor colors[8];
    int colorCount    = 0;
    uint16_t lastStyle = UINT16_MAX;

    for (uint32_t g = piece.g0; g < piece.gText; g++) {
        if (para.styles[g] == lastStyle || glyphStart[g] == glyphStart[g + 1]) {
            continue;
        }

        lastStyle = para.styles[g];

        SkColor color = m_Styles[lastStyle].color;
        bool known    = false;

        for (int i = 0; i < colorCount; i++) {
            if (colors[i] == color) {
                known = true;
                break;
            }
        }

        if (!known && colorCount < 8) {
            colors[colorCount++] = color;
        }
    }

    for (int c = 0; c < colorCount; c++) {
        SkTextBlobBuilder builder;
        bool any   = false;
        /* The colors over the eighth are drawn with it */
        bool rest  = c == 7;
        uint32_t g = piece.g0;

        while (g < piece.gText) {
            const CharStyle &st = m_Styles[para.styles[g]];

            if (glyphStart[g] == glyphStart[g + 1] || (st.color != colors[c] && !rest)) {
                g++;
                continue;
            }

            /* The slots of one font, color and baseline : one run of the blob */
            uint32_t start = g;
            uint16_t font  = para.fonts[g];
            uint16_t style = para.styles[g];

            while (g < piece.gText && para.fonts[g] == font
                   && (para.styles[g] == style
                       || (m_Styles[para.styles[g]].color == st.color
                           && m_Styles[para.styles[g]].rise == st.rise))) {
                g++;
            }

            uint32_t n = glyphStart[g] - glyphStart[start];
            uint32_t k = 0;

            if (!para.offsets) {
                const auto &run = builder.allocRunPosH(m_Fonts[font].font, n, -st.rise);

                for (uint32_t i = start; i < g; i++) {
                    for (uint32_t h = glyphStart[i]; h < glyphStart[i + 1]; h++, k++) {
                        run.glyphs[k] = para.glyphs[h].id;
                        run.pos[k]    = para.xs[i] + para.glyphs[h].x;
                    }
                }
            } else {
                const auto &run = builder.allocRunPos(m_Fonts[font].font, n);

                for (uint32_t i = start; i < g; i++) {
                    for (uint32_t h = glyphStart[i]; h < glyphStart[i + 1]; h++, k++) {
                        run.glyphs[k]      = para.glyphs[h].id;
                        run.pos[k * 2]     = para.xs[i] + para.glyphs[h].x;
                        run.pos[k * 2 + 1] = para.glyphs[h].y - st.rise;
                    }
                }
            }

            any = true;
        }

        if (piece.hyphen && piece.gText > piece.g0) {
            uint32_t lastGlyph  = piece.gText - 1;
            const CharStyle &st = m_Styles[para.styles[lastGlyph]];

            if (st.color == colors[c] || (rest && !any)) {
                const Font &font = m_Fonts[para.fonts[lastGlyph]];
                const auto &run  = builder.allocRunPosH(font.font, 1, -st.rise);

                run.glyphs[0] = font.hyphen;
                run.pos[0]    = para.xs[lastGlyph] + para.advances[lastGlyph];
                any           = true;
            }
        }

        if (any) {
            sk_sp<SkTextBlob> blob = builder.make();

            if (blob) {
                piece.blobs.push_back(BlobPaint{ std::move(blob), colors[c] });
            }
        }
    }
}

SkPath TextLayout::outline(uint32_t start, uint32_t end)
{
    SkPathBuilder builder;

    this->ensureLayout();

    end = std::min(end, this->length());

    if (m_Paras.empty() || start >= end) {
        return builder.detach();
    }

    uint32_t ia = this->paraIndexAt(start);
    uint32_t ib = this->paraIndexAt(end);

    auto add = [&](const SkFont &font, SkGlyphID glyph, float x, float y) {
        std::optional<SkPath> path = font.getPath(glyph);

        if (path && !path->isEmpty()) {
            builder.addPath(*path, x, y);
        }
    };

    for (uint32_t pi = ia; pi <= ib; pi++) {
        const Paragraph &para = m_Paras[pi];

        if (para.firstLine == NIDIUM_TEXT_NONE || !para.shaped) {
            break;
        }

        uint32_t count = static_cast<uint32_t>(para.chars.size());
        uint32_t ga    = pi == ia ? this->glyphOf(para, start - para.start) : 0;
        uint32_t gb    = pi == ib ? this->glyphOf(para, end - para.start) : count;

        for (uint32_t li = para.firstLine; li < para.firstLine + para.lineCount; li++) {
            const Line &line = m_Lines[li];

            for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
                const Piece &piece = m_Pieces[i];
                uint32_t s         = std::max(ga, piece.g0);
                uint32_t e         = std::min(gb, piece.gText);

                if (s >= e) {
                    continue;
                }

                if (piece.dropCap) {
                    const Font &font = m_Fonts[para.capFont];
                    float scale      = font.size / m_Fonts[para.fonts[piece.g0]].size;

                    for (uint32_t h = para.glyphStart[piece.g0]; h < para.glyphStart[piece.g0 + 1]; h++) {
                        add(font.font, para.glyphs[h].id, piece.x + para.glyphs[h].x * scale,
                            piece.capBaseline + para.glyphs[h].y * scale);
                    }
                    continue;
                }

                /* The glyphs of a cluster are the ones of its first slot */
                for (uint32_t g = s; g < e; g++) {
                    float y = line.baseline - m_Styles[para.styles[g]].rise;

                    for (uint32_t h = para.glyphStart[g]; h < para.glyphStart[g + 1]; h++) {
                        add(m_Fonts[para.fonts[g]].font, para.glyphs[h].id,
                            piece.x + para.xs[g] + para.glyphs[h].x, y + para.glyphs[h].y);
                    }
                }

                /* The hyphen of a word cut at the end of the line */
                if (piece.hyphen && e == piece.gText) {
                    uint32_t last    = piece.gText - 1;
                    const Font &font = m_Fonts[para.fonts[last]];

                    add(font.font, font.hyphen, piece.x + para.xs[last] + para.advances[last],
                        line.baseline - m_Styles[para.styles[last]].rise);
                }
            }
        }
    }

    return builder.detach();
}

static inline SkColor WithAlpha(SkColor color, float alpha)
{
    if (alpha >= 1) {
        return color;
    }

    return SkColorSetA(color, static_cast<U8CPU>(SkColorGetA(color) * std::max(alpha, 0.0f)));
}

int TextLayout::draw(SkCanvas *canvas, float ox, float oy, uint32_t selStart,
                     uint32_t selEnd, SkColor selColor, float alpha)
{
    this->ensureLayout();

    if (!canvas || m_Lines.empty()) {
        return 0;
    }

    SkRect clip = canvas->getLocalClipBounds();

    if (clip.isEmpty()) {
        return 0;
    }

    float top    = clip.fTop - oy;
    float bottom = clip.fBottom - oy;
    int drawn    = 0;
    SkPaint paint;

    paint.setAntiAlias(true);

    auto visible = [&](const Line &line) {
        float y0 = line.y, y1 = line.y + line.height;

        if (line.paraStart && line.pieceCount > 0 && m_Pieces[line.piece0].dropCap) {
            y1 = std::max(y1, m_Pieces[line.piece0].capTop + m_Pieces[line.piece0].capHeight);
        }

        /* Glyphs can go a little out of their line */
        return y1 + line.height > top && y0 - line.height < bottom;
    };

    /* What is under the text : the backgrounds, then the selection */
    for (const Line &line : m_Lines) {
        const Paragraph &para = m_Paras[line.para];

        if (!para.decorated || !visible(line)) {
            continue;
        }

        for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
            const Piece &piece = m_Pieces[i];

            if (piece.dropCap) {
                continue;
            }

            for (uint32_t g = piece.g0; g < piece.gText;) {
                uint16_t style      = para.styles[g];
                const CharStyle &st = m_Styles[style];
                uint32_t start      = g;

                while (g < piece.gText && para.styles[g] == style) {
                    g++;
                }

                if (SkColorGetA(st.background) == 0) {
                    continue;
                }

                const Font &font = m_Fonts[this->fontForStyle(style)];
                float x0         = piece.x + para.xs[start];
                float x1         = piece.x + this->glyphX(para, piece, g);

                paint.setColor(WithAlpha(st.background, alpha));
                canvas->drawRect(SkRect::MakeLTRB(ox + x0, oy + line.baseline - font.ascent,
                                                  ox + x1, oy + line.baseline + font.descent),
                                 paint);
            }
        }
    }

    if (selEnd > selStart && SkColorGetA(selColor) != 0) {
        std::vector<SkRect> rects;

        this->selectionRects(selStart, selEnd, rects);

        paint.setColor(WithAlpha(selColor, alpha));
        /* Rectangles that touch : no seam between two lines */
        paint.setAntiAlias(false);

        for (const SkRect &r : rects) {
            if (r.fBottom > top && r.fTop < bottom) {
                canvas->drawRect(r.makeOffset(ox, oy), paint);
            }
        }

        paint.setAntiAlias(true);
    }

    for (const Line &line : m_Lines) {
        if (!visible(line)) {
            continue;
        }

        const Paragraph &para = m_Paras[line.para];

        for (uint32_t i = line.piece0; i < line.piece0 + line.pieceCount; i++) {
            Piece &piece = m_Pieces[i];

            if (!piece.built) {
                this->buildBlobs(para, piece);
            }

            float baseline = piece.dropCap ? piece.capBaseline : line.baseline;

            for (const BlobPaint &bp : piece.blobs) {
                paint.setColor(WithAlpha(bp.color, alpha));
                canvas->drawTextBlob(bp.blob, ox + piece.x, oy + baseline, paint);
                drawn++;
            }

            if (!para.decorated || piece.dropCap) {
                continue;
            }

            for (uint32_t g = piece.g0; g < piece.gText;) {
                uint16_t style      = para.styles[g];
                const CharStyle &st = m_Styles[style];
                uint32_t start      = g;

                while (g < piece.gText && para.styles[g] == style) {
                    g++;
                }

                if (!st.underline && !st.strike) {
                    continue;
                }

                const Font &font = m_Fonts[this->fontForStyle(style)];
                float x0         = ox + piece.x + para.xs[start];
                float x1         = ox + piece.x + this->glyphX(para, piece, g);
                float base       = oy + line.baseline - st.rise;

                paint.setColor(WithAlpha(st.color, alpha));

                if (st.underline) {
                    canvas->drawRect(SkRect::MakeLTRB(x0, base + font.underlineY, x1,
                                                      base + font.underlineY
                                                          + font.underlineThickness),
                                     paint);
                }

                if (st.strike) {
                    canvas->drawRect(SkRect::MakeLTRB(x0, base + font.strikeY, x1,
                                                      base + font.strikeY
                                                          + font.underlineThickness),
                                     paint);
                }
            }
        }
    }

    return drawn;
}

int TextLayout::draw(SkiaContext *skia, float x, float y, uint32_t selStart,
                     uint32_t selEnd, SkColor selColor)
{
    SkCanvas *canvas = skia ? skia->getCanvas() : nullptr;

    if (!canvas) {
        return 0;
    }

    /*
        Something is drawn : the record of the context is given again to the
        compositor. Runs of glyphs come from the atlas, they cost what
        rectangles do.
    */
    skia->willDraw();

    return this->draw(canvas, x, y, selStart, selEnd, selColor,
                      static_cast<float>(skia->getGlobalAlpha()));
}
// }}}

} // namespace Graphics
} // namespace Nidium
