/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_textshaper_h__
#define graphics_textshaper_h__

#include <stddef.h>
#include <stdint.h>
#include <vector>

#include "include/core/SkFont.h"
#include "include/core/SkTypes.h"

namespace Nidium {
namespace Graphics {

/*
    Text shaping with HarfBuzz : from the characters of a run (one font, one
    direction) to the glyphs the font wants for them and where they go.
    Kerning, ligatures, marks placed on their base, the forms of Arabic,
    the clusters of the Indic scripts, the sequences of emojis.

    HarfBuzz reads the tables of the typeface Skia uses (GSUB, GPOS, cmap,
    hmtx...), so the glyphs are the ones of the SkTypeface and are drawn
    by Skia as they are. Nothing of the text API of the system is used : the
    same text gives the same glyphs everywhere, for the same font file.

    Used by TextLayout, which gives it runs of one font and one script.
    Main thread only.
*/
class TextShaper
{
public:
    struct Glyph
    {
        SkGlyphID id;
        /*
            Index, in the text, of the first character of what this glyph
            stands for. A ligature has the one of its first character, the
            glyphs of one cluster share theirs. A cluster is a grapheme at
            least (a base and its marks, the emojis of a sequence), and the
            clusters follow the text : left to right they never decrease.
            Characters that show nothing (joiners, variation selectors) have
            no glyph.
        */
        uint32_t cluster;
        /* What it adds to the pen position, and where it is drawn from there (y down) */
        float advance;
        float dx;
        float dy;
        /* Breaking the text before this glyph would change the shape of what is around */
        bool unsafeToBreak;
    };

    struct Options
    {
        bool rtl = false;
        /* ISO 15924 tag ("Latn", "Arab"), null : guessed from the text */
        const char *script = nullptr;
        /* The same as what ScriptOf() returns, used when |script| is null and it isn't 0 */
        uint32_t scriptTag = 0;
        /* BCP 47 ("en", "tr"), null : none */
        const char *language = nullptr;
        /* OpenType features, as in CSS font-feature-settings : "liga 0, tnum, ss01" */
        const char *features = nullptr;
    };

    /*
        Shapes |length| UTF-16 units of |text| from |offset|, with the
        typeface and the size of |font|; what is around them in |text| is
        seen by the shaper (a letter joins the one before the run). The
        glyphs are appended to |out| in visual order, their clusters are
        indexes in |text|.

        False if the typeface can't be used (none, or no table).
    */
    static bool Shape(const SkFont &font, const char16_t *text, size_t textLength,
                      size_t offset, size_t length, std::vector<Glyph> &out,
                      const Options &options);

    static bool Shape(const SkFont &font, const char16_t *text, size_t textLength,
                      size_t offset, size_t length, std::vector<Glyph> &out)
    {
        return Shape(font, text, textLength, offset, length, out, Options());
    }

    /*
        The same for a whole UTF-8 text, left to right, cut in runs of one
        script (a font shapes each script its own way). The clusters are
        byte offsets in |text|.
    */
    static bool ShapeUTF8(const SkFont &font, const char *text, size_t length,
                          std::vector<Glyph> &out, const char *features = nullptr);

    /* False with NIDIUM_NO_TEXT_SHAPING=1 : the callers then take one glyph per code point */
    static bool Enabled();

    /*
        The script of a character as an ISO 15924 tag ('Latn' as four bytes),
        0 for the ones of no script of their own (spaces, punctuation, digits,
        marks : they go with the letters around them).
    */
    static uint32_t ScriptOf(int32_t cp);
    /* A combining mark (general categories Mn, Mc, Me) : part of the cluster of its base */
    static bool IsMark(int32_t cp);

    /* The fonts HarfBuzz keeps (one per typeface used) */
    static void PurgeCaches();
    static const char *Version();
};

} // namespace Graphics
} // namespace Nidium

#endif
