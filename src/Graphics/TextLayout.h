/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_textlayout_h__
#define graphics_textlayout_h__

#include <stdint.h>
#include <string>
#include <unordered_map>
#include <vector>

#include "include/core/SkColor.h"
#include "include/core/SkFont.h"
#include "include/core/SkPath.h"
#include "include/core/SkRect.h"
#include "include/core/SkRefCnt.h"
#include "include/core/SkTextBlob.h"

class SkCanvas;
class SkImage;

namespace Nidium {
namespace Graphics {

class SkiaContext;

/*
    Rich text : paragraphs of styled runs, laid out in one or several frames
    (columns) around exclusion shapes, and drawn with Skia (one text blob per
    piece of line, glyphs from the atlas of the GPU).

    The text is UTF-16, the paragraphs being separated by '\n' : a position
    is an offset in it, what a JS string uses. A position at a soft line
    break is both the end of a line and the start of the next one : the
    functions that need to tell take an affinity (|upstream| : the end of the
    line).

    Three levels, each one kept until what it depends on changes :
     - the shape of a paragraph (glyphs, advances, fonts with the fallback
       ones, break units), which depends on its text and styles only.
       The glyphs come from HarfBuzz (TextShaper) : kerning, ligatures,
       marks on their base, sequences of emojis
     - the lines, which depend on the frames and the exclusions : a change
       lays the lines out again from the first one concerned, and stops at
       the first paragraph found where it was (see layout())
     - the text blobs, built when a piece of line is first drawn

    Everything but the glyphs is per code point (a "slot", what the code
    calls g : the caret, the styles, the line breaks, the advances), so a
    ligature is as many slots as it has letters, each with its part of the
    width, and the glyphs of a cluster belong to its first slot.

    Left to right only : the letters of Arabic or Hebrew are joined but not
    reordered (no bidi yet). NIDIUM_NO_TEXT_SHAPING=1 gives one glyph per
    code point, as before HarfBuzz.
*/
class TextLayout
{
public:
    enum Align : uint8_t
    {
        kAlign_Left,
        kAlign_Center,
        kAlign_Right,
        kAlign_Justify
    };

    /* Where the text goes around an exclusion */
    enum Wrap : uint8_t
    {
        kWrap_Both,
        kWrap_Left,
        kWrap_Right,
        kWrap_Largest,
        kWrap_None
    };

    enum Move
    {
        kMove_Left,
        kMove_Right,
        kMove_Up,
        kMove_Down,
        kMove_WordLeft,
        kMove_WordRight,
        kMove_LineStart,
        kMove_LineEnd,
        kMove_ParagraphStart,
        kMove_ParagraphEnd,
        kMove_DocStart,
        kMove_DocEnd,
        kMove_Unknown
    };

    enum CharStyleField : uint32_t
    {
        kChar_Family        = 1 << 0,
        kChar_Size          = 1 << 1,
        kChar_Weight        = 1 << 2,
        kChar_Italic        = 1 << 3,
        kChar_Color         = 1 << 4,
        kChar_Background    = 1 << 5,
        kChar_Underline     = 1 << 6,
        kChar_Strike        = 1 << 7,
        kChar_LetterSpacing = 1 << 8,
        kChar_Link          = 1 << 9,
        kChar_Rise          = 1 << 10,
        kChar_Features      = 1 << 11,
        kChar_All           = 0xffffffff
    };

    enum ParaStyleField : uint32_t
    {
        kPara_Align       = 1 << 0,
        kPara_LineHeight  = 1 << 1,
        kPara_Indent      = 1 << 2,
        kPara_SpaceBefore = 1 << 3,
        kPara_SpaceAfter  = 1 << 4,
        kPara_MarginLeft  = 1 << 5,
        kPara_MarginRight = 1 << 6,
        kPara_DropCap     = 1 << 7,
        kPara_All         = 0xffffffff
    };

    struct CharStyle
    {
        std::string family;
        float size          = 16;
        int weight          = 400;
        bool italic         = false;
        bool underline      = false;
        bool strike         = false;
        SkColor color       = SK_ColorBLACK;
        SkColor background  = 0;
        float letterSpacing = 0;
        /* Moves the baseline up (superscript) */
        float rise = 0;
        std::string link;
        /* OpenType features, as font-feature-settings : "liga 0, tnum, ss01" */
        std::string features;
        /* An inline box : a place kept in the line for what the application draws */
        float boxWidth  = 0;
        float boxHeight = 0;
        std::string box;

        bool isBox() const
        {
            return !box.empty();
        }

        bool operator==(const CharStyle &o) const;
        void merge(const CharStyle &from, uint32_t fields);
    };

    struct ParaStyle
    {
        Align align = kAlign_Left;
        /* A multiple of the font size, 0 : what the font says */
        float lineHeight  = 0;
        float indent      = 0;
        float spaceBefore = 0;
        float spaceAfter  = 0;
        float marginLeft  = 0;
        float marginRight = 0;
        /* Number of lines the first letter takes, 0 or 1 : none */
        int dropCap = 0;

        void merge(const ParaStyle &from, uint32_t fields);
    };

    /* A column of text. A height of 0 : no limit (only for the last one) */
    struct Frame
    {
        float x      = 0;
        float y      = 0;
        float width  = 0;
        float height = 0;
    };

    struct Position
    {
        uint32_t pos  = 0;
        bool upstream = false;
    };

    struct HitResult
    {
        uint32_t pos  = 0;
        bool upstream = false;
        /* The point is on the text, not beside it */
        bool inside   = false;
        int32_t line  = -1;
        /* Style of what is under the point, when |inside| */
        int32_t style = -1;
    };

    struct LineInfo
    {
        struct Piece
        {
            float x;
            float width;
            uint32_t start;
            uint32_t end;
        };

        float x, y, width, height, baseline;
        uint32_t start, end;
        uint32_t paragraph;
        uint32_t frame;
        std::vector<Piece> pieces;
    };

    struct BoxInfo
    {
        std::string name;
        SkRect rect;
        uint32_t pos;
    };

    struct ExclusionDef
    {
        enum Type : uint8_t
        {
            kRect,
            kEllipse,
            kPath
        };

        Type type   = kRect;
        Wrap wrap   = kWrap_Both;
        float x     = 0;
        float y     = 0;
        float width = 0;
        float height = 0;
        float margin = 0;
        /* Rounded corners of a rectangle */
        float radius = 0;
        /* kPath : relative to x, y */
        SkPath path;
    };

    TextLayout();
    ~TextLayout();

    // {{{ Content
    CharStyle &defaultCharStyle()
    {
        return m_DefaultChar;
    }

    ParaStyle &defaultParaStyle()
    {
        return m_DefaultPara;
    }

    void clear();
    /* What is appended next goes to this new paragraph */
    void beginParagraph(const ParaStyle &style);
    /* A '\n' starts a paragraph of the same style */
    void appendText(const char16_t *text, size_t len, const CharStyle &style);
    void appendBox(const CharStyle &style);

    uint32_t length() const;
    std::u16string text(uint32_t start, uint32_t end) const;

    /*
        Replace a part of the text. What is inserted has the style of what
        is before it. Returns the position after it.
        |coalesce| : part of the previous change for undo() (typing).
    */
    uint32_t replace(uint32_t start, uint32_t end, const char16_t *text,
                     size_t len, bool coalesce = false);
    void setCharStyle(uint32_t start, uint32_t end, const CharStyle &style,
                      uint32_t fields);
    /* For the paragraphs that have a part between the two positions */
    void setParaStyle(uint32_t start, uint32_t end, const ParaStyle &style,
                      uint32_t fields);
    const CharStyle &charStyleAt(uint32_t pos) const;
    const ParaStyle &paraStyleAt(uint32_t pos) const;
    const CharStyle &style(uint32_t index) const
    {
        return m_Styles[index];
    }

    /* The position where the caret was, -1 when there is nothing to undo */
    int64_t undo();
    int64_t redo();
    bool canUndo() const
    {
        return !m_Undo.empty();
    }
    bool canRedo() const
    {
        return !m_Redo.empty();
    }
    // }}}

    // {{{ Geometry
    /* One frame of this width, without limit of height */
    void setWidth(float width);
    float width() const;
    void setFrames(const std::vector<Frame> &frames);
    const std::vector<Frame> &frames() const
    {
        return m_Frames;
    }

    int addExclusion(const ExclusionDef &def);
    bool getExclusion(int id, ExclusionDef &def) const;
    bool updateExclusion(int id, const ExclusionDef &def);
    bool removeExclusion(int id);
    void clearExclusions();

    /* A piece of line between two exclusions isn't used under this width */
    void setMinPieceWidth(float width);
    /* Justified spaces aren't stretched over this multiple of their width */
    void setMaxJustify(float ratio);
    // }}}

    // {{{ Layout & queries (they lay out what has to be)
    void layout();

    float height();
    uint32_t lineCount();
    /* First position that doesn't fit in the frames, -1 if all does */
    int64_t overflow();
    bool lineInfo(uint32_t line, LineInfo &out);
    void boxes(std::vector<BoxInfo> &out);

    HitResult hitTest(float x, float y);
    bool caretRect(uint32_t pos, bool upstream, SkRect &out);
    void selectionRects(uint32_t start, uint32_t end, std::vector<SkRect> &out);
    /*
        The outlines of the glyphs of the text from |start| to |end|, where
        the layout puts them (what draw() fills, without the decorations).
        Glyphs that are images (emojis) have none.
    */
    SkPath outline(uint32_t start, uint32_t end);
    Position move(uint32_t pos, bool upstream, Move how);
    void wordAt(uint32_t pos, uint32_t &start, uint32_t &end);
    void lineAt(uint32_t pos, bool upstream, uint32_t &start, uint32_t &end);
    void paragraphAt(uint32_t pos, uint32_t &start, uint32_t &end);
    int32_t lineOf(uint32_t pos, bool upstream);

    /* The vertical moves keep the x they started from until this is called */
    void resetGoalX()
    {
        m_HasGoalX = false;
    }
    // }}}

    // {{{ Drawing
    /*
        Draw the lines that |canvas| doesn't clip out, the selection (if
        |selEnd| > |selStart|) under the text. Returns the number of blobs drawn.
    */
    int draw(SkCanvas *canvas, float x, float y, uint32_t selStart = 0,
             uint32_t selEnd = 0, SkColor selColor = 0, float alpha = 1);
    /* The same on a 2D context, which is told that something is drawn */
    int draw(SkiaContext *skia, float x, float y, uint32_t selStart = 0,
             uint32_t selEnd = 0, SkColor selColor = 0);
    // }}}

    // {{{ Statistics of the last layout that did something
    double lastLayoutMs() const
    {
        return m_LastLayoutMs;
    }
    /* Lines computed, the others were kept */
    uint32_t lastLayoutLines() const
    {
        return m_LastLayoutLines;
    }
    uint64_t layoutCount() const
    {
        return m_LayoutCount;
    }
    // }}}

    static Move MoveFromName(const char *name);
    /* The typeface of a list of families ("Georgia, serif"), also used by the 2D context */
    static sk_sp<SkTypeface> ResolveTypeface(const std::string &families, int weight,
                                             bool italic, bool orDefault = true);
    /*
        The family of this system that is what |name| is on another one : its
        monospaced font for "Consolas" or "Menlo", its serif one for "Georgia".
        Null for a name that says nothing, and for that family itself. What
        looks for a font by its name tries it after the name : a text laid out
        in columns keeps them where its font isn't installed.
    */
    static const char *FamilyLike(const char *name);

private:
    struct Run
    {
        /* The run starts where the previous one ends */
        uint32_t end;
        uint16_t style;
    };

    /* What is edited */
    struct ParaModel
    {
        std::u16string text;
        /* Never empty : an empty paragraph has a run of no character */
        std::vector<Run> runs;
        ParaStyle style;
    };

    /* A font of a style, or one found for the characters it doesn't have */
    struct Font
    {
        SkFont font;
        float size;
        float ascent;
        float descent;
        float leading;
        float underlineY;
        float underlineThickness;
        float strikeY;
        float capHeight;
        SkGlyphID hyphen;
        float hyphenWidth;
        float spaceWidth;
    };

    enum GlyphFlags : uint16_t
    {
        kGlyph_Space     = 1 << 0, /* a break opportunity that hangs at the end of a line */
        kGlyph_Stretch   = 1 << 1, /* takes the extra width of a justified line */
        kGlyph_Invisible = 1 << 2,
        kGlyph_NoStop    = 1 << 3, /* the caret doesn't stop before it */
        kGlyph_Box       = 1 << 4,
        kGlyph_LineBreak = 1 << 5,
        kGlyph_BreakAfter = 1 << 6,
        kGlyph_SoftHyphen = 1 << 7,
        kGlyph_Joined     = 1 << 8, /* not the first of its cluster : no line break before it */
        kGlyph_Unshaped   = 1 << 9  /* not given to the shaper : no glyph, a width of its own */
    };

    /* A glyph to draw : where it is from the x of its slot and from the baseline */
    struct Glyph
    {
        SkGlyphID id;
        float x;
        float y;
    };

    enum UnitFlags : uint8_t
    {
        kUnit_Mandatory = 1 << 0, /* the line ends after it */
        kUnit_Hyphen    = 1 << 1  /* a line ending after it shows a hyphen */
    };

    /* What a line can't split : a word and the spaces after it */
    struct Unit
    {
        uint32_t g0;
        uint32_t gEnd;  /* end of the word */
        uint32_t gNext; /* end of the spaces */
        float width;
        float spaces;
        float ascent;
        float descent;
        uint8_t flags;
    };

    struct Paragraph : ParaModel
    {
        /* Position of its first character in the text */
        uint32_t start = 0;

        /* Shape, one entry per code point (slot) */
        bool shaped = false;
        bool decorated = false;
        /* Some glyphs aren't on the baseline (marks placed by the font) */
        bool offsets = false;
        std::vector<float> advances;
        std::vector<uint32_t> chars; /* index in |text| */
        std::vector<uint16_t> fonts;
        std::vector<uint16_t> styles;
        std::vector<uint16_t> flags;
        /*
            The glyphs, in the order of the slots. The ones of the slot g :
            from glyphStart[g] to glyphStart[g + 1], none when it's inside
            a cluster or shows nothing.
        */
        std::vector<Glyph> glyphs;
        std::vector<uint32_t> glyphStart;
        std::vector<Unit> units;
        /* Ascent and descent of a line without text */
        float emptyAscent  = 0;
        float emptyDescent = 0;
        /* Drop cap : its font (UINT16_MAX : none), advance, and the lines it takes */
        uint16_t capFont   = UINT16_MAX;
        float capAdvance   = 0;
        float capGap       = 0;
        float capLineHeight = 0;
        float capAscent    = 0;
        int capLines       = 0;

        /* Layout : x of each glyph, from the start of its piece of line */
        std::vector<float> xs;
        uint32_t firstLine = UINT32_MAX;
        uint32_t lineCount = 0;
    };

    struct BlobPaint
    {
        sk_sp<SkTextBlob> blob;
        SkColor color;
    };

    /* A piece of line : the glyphs between two exclusions */
    struct Piece
    {
        /* Where the text starts, its width without the spaces that end it */
        float x;
        float width;
        /* What it could use */
        float left;
        float right;
        uint32_t g0;
        uint32_t gText; /* end of what is visible */
        uint32_t g1;
        bool hyphen;
        /* Ends with a line break character : the caret stops before it */
        bool hardBreak;
        /* The big first letter of a paragraph : its own font, baseline and box */
        bool dropCap;
        float capTop, capHeight, capBaseline;

        bool built = false;
        std::vector<BlobPaint> blobs;
    };

    struct Line
    {
        uint32_t para;
        uint32_t piece0;
        uint32_t pieceCount;
        uint32_t frame;
        float y;
        float height;
        float baseline;
        /* Glyphs of the paragraph it has */
        uint32_t g0;
        uint32_t g1;
        /*
            What it was laid out from : it only depends on this and on the
            exclusions between |y0| (in |frame0|) and its bottom.
        */
        uint32_t unit0;
        uint32_t frame0;
        float y0;
        bool paraStart;
        /* The drop cap of the paragraph takes the left of the lines above |capBottom| */
        float capBottom;
        float capRight;
    };

    struct Interval
    {
        float left;
        float right;
    };

    struct Exclusion
    {
        int id;
        ExclusionDef def;
        /* kPath : the rows of the shape, margin included, relative to x, y */
        struct Band
        {
            int32_t y0;
            int32_t y1;
            uint32_t first;
            uint32_t count;
        };
        std::vector<Band> bands;
        std::vector<float> spans;
        SkRect shapeBounds = SkRect::MakeEmpty();

        /* Where it can change the lines */
        SkRect influence() const;
        /* What it takes of the rows between y0 and y1 */
        void blocked(float y0, float y1, std::vector<Interval> &out) const;
        void rasterize();
    };

    struct UndoEntry
    {
        uint32_t index;
        std::vector<ParaModel> before;
        uint32_t afterCount;
        uint32_t caretBefore;
        uint32_t caretAfter;
    };

    struct Loc
    {
        uint32_t para;
        uint32_t glyph;
        uint32_t line;
        uint32_t piece;
    };

    // {{{ Model
    uint16_t internStyle(const CharStyle &style);
    static void AppendRun(std::vector<Run> &runs, uint32_t end, uint16_t style);
    static void CopyRuns(const ParaModel &from, uint32_t start, uint32_t end,
                         std::vector<Run> &to, uint32_t at);
    static uint16_t StyleAt(const ParaModel &para, uint32_t offset);
    uint32_t paraIndexAt(uint32_t pos) const;
    void updateStarts(uint32_t from);
    /* Replace |count| paragraphs, |out| gets the ones that were there */
    void swapParagraphs(uint32_t index, uint32_t count,
                        std::vector<ParaModel> &in, std::vector<ParaModel> *out);
    void pushUndo(uint32_t index, std::vector<ParaModel> &before,
                  uint32_t afterCount, uint32_t caretBefore,
                  uint32_t caretAfter, bool coalesce);
    int64_t applyUndo(std::vector<UndoEntry> &from, std::vector<UndoEntry> &to,
                      bool undo);
    uint32_t snap(uint32_t pos, bool forward) const;
    // }}}

    // {{{ Shaping
    uint16_t fontForStyle(uint16_t style);
    uint16_t fontFor(sk_sp<SkTypeface> typeface, const CharStyle &style,
                     float size);
    uint16_t fallbackFont(uint16_t base, uint16_t style, int32_t cp, bool emoji);
    void shape(Paragraph &para);
    void shapeRun(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                  uint32_t script, bool fallback);
    void shapePlain(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                    bool fallback);
    void setCluster(Paragraph &para, uint32_t g0, uint32_t g1, uint16_t font,
                    float advance);
    void buildUnits(Paragraph &para);
    void lineMetrics(const Paragraph &para, uint16_t font, uint16_t style,
                     float &ascent, float &descent) const;
    // }}}

    // {{{ Layout
    void invalidateAll();
    void invalidateFrom(uint32_t line, uint32_t lastLine);
    void invalidateRect(const SkRect &rect);
    bool freeIntervals(const Frame &frame, float left, float right, float y0,
                       float y1, std::vector<Interval> &out, float *nextY);
    bool fillPiece(const Paragraph &para, uint32_t &unit, uint32_t &glyph,
                   float avail, Piece &out, float &ascent, float &descent,
                   bool breakWord);
    void placePiece(Paragraph &para, Piece &piece, bool last, bool cut);
    void ensureShaped(Paragraph &para)
    {
        if (!para.shaped) {
            this->shape(para);
        }
    }
    void ensureLayout()
    {
        if (m_Dirty) {
            this->layout();
        }
    }
    bool locate(uint32_t pos, bool upstream, Loc &out);
    float glyphX(const Paragraph &para, const Piece &piece, uint32_t g) const;
    Position positionInLine(uint32_t line, float x, bool *inside = nullptr,
                            int32_t *style = nullptr);
    uint32_t charOf(const Paragraph &para, uint32_t g) const
    {
        return g < para.chars.size() ? para.chars[g]
                                     : static_cast<uint32_t>(para.text.size());
    }
    uint32_t glyphOf(const Paragraph &para, uint32_t offset) const;
    bool isStop(const Paragraph &para, uint32_t g) const
    {
        return g >= para.flags.size() || !(para.flags[g] & kGlyph_NoStop);
    }
    // }}}

    void buildBlobs(const Paragraph &para, Piece &piece);

    CharStyle m_DefaultChar;
    ParaStyle m_DefaultPara;

    std::vector<Paragraph> m_Paras;
    std::vector<CharStyle> m_Styles;
    /* Font of each style, UINT16_MAX until it's needed */
    std::vector<uint16_t> m_StyleFonts;
    std::vector<Font> m_Fonts;
    std::unordered_map<std::string, uint16_t> m_FontIndex;
    std::unordered_map<uint64_t, uint16_t> m_Fallbacks;

    std::vector<Frame> m_Frames;
    std::vector<Exclusion> m_Exclusions;
    int m_NextExclusionId   = 1;
    float m_MinPieceWidth   = 36;
    float m_MaxJustify      = 4;

    std::vector<Line> m_Lines;
    std::vector<Piece> m_Pieces;
    float m_Height      = 0;
    int64_t m_Overflow  = -1;

    bool m_Dirty = true;
    /* Lines to lay out again : from the first one, and the last one that can't be kept */
    uint32_t m_DirtyFrom = 0;
    uint32_t m_DirtyLast = UINT32_MAX;

    bool m_HasGoalX = false;
    float m_GoalX   = 0;

    std::vector<UndoEntry> m_Undo;
    std::vector<UndoEntry> m_Redo;

    double m_LastLayoutMs      = 0;
    uint32_t m_LastLayoutLines = 0;
    uint64_t m_LayoutCount     = 0;

    /* Kept between calls */
    std::vector<Interval> m_Blocked;
    std::vector<Interval> m_Intervals;
    std::vector<int32_t> m_CodePoints;
    std::vector<SkGlyphID> m_TmpGlyphs;
    std::vector<float> m_TmpWidths;
    /* The glyphs of the paragraph being shaped, with their slot */
    struct SlotGlyph
    {
        uint32_t slot;
        Glyph glyph;
    };
    std::vector<SlotGlyph> m_SlotGlyphs;
    bool m_SlotGlyphsSorted = true;
};

} // namespace Graphics
} // namespace Nidium

#endif
