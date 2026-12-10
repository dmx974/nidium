/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/TextShaper.h"

#include <string.h>

#include <algorithm>
#include <unordered_map>
#include <vector>

#include <hb.h>
#include <hb-ot.h>

#include "include/core/SkData.h"
#include "include/core/SkFontArguments.h"
#include "include/core/SkSpan.h"
#include "include/core/SkTypeface.h"

namespace Nidium {
namespace Graphics {

// {{{ Fonts
namespace {

/*
    The HarfBuzz font of a typeface, in font units : one for all the sizes.
    The typeface is kept, its tables are asked when HarfBuzz needs them.
*/
struct ShaperFont
{
    sk_sp<SkTypeface> typeface;
    hb_font_t *font = nullptr;
    int upem        = 0;
};

std::unordered_map<SkTypefaceID, ShaperFont> s_Fonts;
hb_buffer_t *s_Buffer = nullptr;

const size_t kMaxFonts = 128;

void UnrefData(void *data)
{
    static_cast<SkData *>(data)->unref();
}

/* A table of the font. Skia gives the memory of the font when it can : nothing is copied then */
hb_blob_t *ReferenceTable(hb_face_t *, hb_tag_t tag, void *userData)
{
    SkTypeface *typeface = static_cast<SkTypeface *>(userData);
    sk_sp<SkData> data   = typeface->copyTableData(tag);

    if (!data || data->size() == 0) {
        return nullptr;
    }

    SkData *raw = data.release();

    return hb_blob_create(static_cast<const char *>(raw->data()),
                          static_cast<unsigned int>(raw->size()),
                          HB_MEMORY_MODE_READONLY, raw, UnrefData);
}

void DestroyFonts()
{
    for (auto &entry : s_Fonts) {
        hb_font_destroy(entry.second.font);
    }

    s_Fonts.clear();
}

const ShaperFont *FontOf(SkTypeface *typeface)
{
    auto found = s_Fonts.find(typeface->uniqueID());

    if (found != s_Fonts.end()) {
        return found->second.font ? &found->second : nullptr;
    }

    if (s_Fonts.size() >= kMaxFonts) {
        DestroyFonts();
    }

    ShaperFont entry;

    entry.typeface = sk_ref_sp(typeface);
    entry.upem     = typeface->getUnitsPerEm();

    if (entry.upem > 0) {
        /* The typeface outlives the face : the entry has a reference */
        hb_face_t *face = hb_face_create_for_tables(ReferenceTable, typeface, nullptr);

        hb_face_set_upem(face, entry.upem);

        entry.font = hb_font_create(face);
        hb_face_destroy(face);

        /* Advances and glyphs from the tables of the font (hmtx, cmap), in font units */
        hb_ot_font_set_funcs(entry.font);
        hb_font_set_scale(entry.font, entry.upem, entry.upem);

        /* The instance of a variable font : the weight Skia draws is the one that is shaped */
        int axes = typeface->getVariationDesignPosition({});

        if (axes > 0) {
            std::vector<SkFontArguments::VariationPosition::Coordinate> coords(axes);

            if (typeface->getVariationDesignPosition(coords) == axes) {
                std::vector<hb_variation_t> variations(axes);

                for (int i = 0; i < axes; i++) {
                    variations[i].tag   = coords[i].axis;
                    variations[i].value = coords[i].value;
                }

                hb_font_set_variations(entry.font, variations.data(),
                                       static_cast<unsigned int>(axes));
            }
        }

        hb_font_make_immutable(entry.font);
    }

    auto inserted = s_Fonts.emplace(typeface->uniqueID(), std::move(entry));

    return inserted.first->second.font ? &inserted.first->second : nullptr;
}

/* "liga 0, tnum" : the features HarfBuzz understands in it */
void ParseFeatures(const char *str, std::vector<hb_feature_t> &out)
{
    while (str && *str) {
        const char *end = strchr(str, ',');
        size_t len      = end ? static_cast<size_t>(end - str) : strlen(str);
        hb_feature_t feature;

        while (len > 0 && *str == ' ') {
            str++;
            len--;
        }

        if (len > 0 && hb_feature_from_string(str, static_cast<int>(len), &feature)) {
            out.push_back(feature);
        }

        str = end ? end + 1 : nullptr;
    }
}

} // namespace
// }}}

// {{{ Shaping
bool TextShaper::Shape(const SkFont &font, const char16_t *text, size_t textLength,
                       size_t offset, size_t length, std::vector<Glyph> &out,
                       const Options &options)
{
    SkTypeface *typeface = font.getTypeface();

    if (!typeface || !text || offset > textLength) {
        return false;
    }

    length = std::min(length, textLength - offset);

    const ShaperFont *shaper = FontOf(typeface);

    if (!shaper) {
        return false;
    }

    if (length == 0) {
        return true;
    }

    if (!s_Buffer) {
        s_Buffer = hb_buffer_create();
    } else {
        hb_buffer_clear_contents(s_Buffer);
    }

    hb_buffer_t *buffer = s_Buffer;

    /*
        A cluster per grapheme (a base and its marks, the emojis of a
        sequence) unless the font merges more (ligature), and no glyph for
        what shows nothing.
    */
    hb_buffer_set_cluster_level(buffer, HB_BUFFER_CLUSTER_LEVEL_MONOTONE_GRAPHEMES);
    hb_buffer_set_flags(buffer, HB_BUFFER_FLAG_REMOVE_DEFAULT_IGNORABLES);
    hb_buffer_add_utf16(buffer, reinterpret_cast<const uint16_t *>(text),
                        static_cast<int>(textLength), static_cast<unsigned int>(offset),
                        static_cast<int>(length));

    hb_buffer_set_direction(buffer, options.rtl ? HB_DIRECTION_RTL : HB_DIRECTION_LTR);

    if (options.script) {
        hb_buffer_set_script(buffer, hb_script_from_string(options.script, -1));
    } else if (options.scriptTag) {
        hb_buffer_set_script(buffer, hb_script_from_iso15924_tag(options.scriptTag));
    }
    if (options.language) {
        hb_buffer_set_language(buffer, hb_language_from_string(options.language, -1));
    }

    /* The script of the text when none was given, and the language of the system */
    hb_buffer_guess_segment_properties(buffer);

    std::vector<hb_feature_t> features;

    ParseFeatures(options.features, features);

    hb_shape(shaper->font, buffer, features.empty() ? nullptr : features.data(),
             static_cast<unsigned int>(features.size()));

    unsigned int count             = 0;
    hb_glyph_info_t *infos         = hb_buffer_get_glyph_infos(buffer, &count);
    hb_glyph_position_t *positions = hb_buffer_get_glyph_positions(buffer, nullptr);

    if (!infos || !positions) {
        return false;
    }

    /* Font units to pixels. The advances aren't rounded : TextLayout uses linear metrics */
    const float scaleY = font.getSize() / shaper->upem;
    const float scaleX = scaleY * font.getScaleX();
    size_t first       = out.size();

    out.resize(first + count);

    for (unsigned int i = 0; i < count; i++) {
        Glyph &glyph = out[first + i];

        glyph.id      = static_cast<SkGlyphID>(infos[i].codepoint);
        glyph.cluster = infos[i].cluster;
        glyph.advance = positions[i].x_advance * scaleX;
        glyph.dx      = positions[i].x_offset * scaleX;
        /* HarfBuzz has y up */
        glyph.dy            = -positions[i].y_offset * scaleY;
        glyph.unsafeToBreak = (hb_glyph_info_get_glyph_flags(&infos[i])
                               & HB_GLYPH_FLAG_UNSAFE_TO_BREAK) != 0;
    }

    return true;
}

uint32_t TextShaper::ScriptOf(int32_t cp)
{
    if (cp < 0x80) {
        return ((cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z')) ? HB_SCRIPT_LATIN : 0;
    }

    hb_script_t script = hb_unicode_script(hb_unicode_funcs_get_default(), cp);

    if (script == HB_SCRIPT_COMMON || script == HB_SCRIPT_INHERITED
        || script == HB_SCRIPT_UNKNOWN || script == HB_SCRIPT_INVALID) {
        return 0;
    }

    return hb_script_to_iso15924_tag(script);
}

bool TextShaper::IsMark(int32_t cp)
{
    if (cp < 0x300) {
        return false;
    }

    switch (hb_unicode_general_category(hb_unicode_funcs_get_default(), cp)) {
        case HB_UNICODE_GENERAL_CATEGORY_NON_SPACING_MARK:
        case HB_UNICODE_GENERAL_CATEGORY_SPACING_MARK:
        case HB_UNICODE_GENERAL_CATEGORY_ENCLOSING_MARK:
            return true;
        default:
            return false;
    }
}

void TextShaper::PurgeCaches()
{
    DestroyFonts();

    if (s_Buffer) {
        hb_buffer_destroy(s_Buffer);
        s_Buffer = nullptr;
    }
}

const char *TextShaper::Version()
{
    return hb_version_string();
}
// }}}

} // namespace Graphics
} // namespace Nidium
