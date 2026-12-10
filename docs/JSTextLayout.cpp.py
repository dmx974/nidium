# Copyright 2026 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

ClassDoc( "TextLayout", """Rich text laid out natively and drawn by the GPU: paragraphs of styled runs, broken into lines that flow around shapes (exclusions), with what a selection and an editor need (hit testing, caret, selection rectangles, moves by word and by line, editing with undo).

A position is an offset in the text, as in a JS string (`text().length` is `length`); paragraphs are separated by `\\n`. Where a line is wrapped, the same position is both the end of a line and the start of the next: the `upstream` flag tells the first one.

The layout is cached at three levels: the glyphs of each paragraph (computed again only when the paragraph changes), the lines (only the ones beside what changed are broken again: a moved exclusion, an edited paragraph), and the runs of glyphs given to the GPU (one per stretch of a line, kept until the line changes). `layout()` is implicit: every query lays out what isn't.

The `<ui-rich-text>` element of the UI kit is built on it: use the class directly to draw text in your own `paint()`.

Limits: left to right only (the letters of Arabic and Hebrew are joined but not reordered: no bidirectional text yet); words are only cut at soft hyphens (U+00AD), or anywhere when a word is longer than its line.""",
    [ SeeDoc( "CanvasRenderingContext2D" ), SeeDoc( "Path2D" ) ],
    [ExampleDoc( """var layout = new TextLayout({font: "Georgia", size: 16, lineHeight: 1.5, align: "justify", width: 400});

layout.setContent([
    {text: "A title", size: 28, weight: 700},
    {dropCap: 3, runs: ["Text with ", {text: "bold", weight: 700}, " and ", {text: "a link", link: "https://example.org", underline: true}, "."]}
]);

// The text flows on both sides of a circle
var id = layout.addExclusion({type: "ellipse", x: 150, y: 60, width: 120, height: 120, margin: 8});

var canvas = new Canvas(400, 400);
var ctx = canvas.getContext("2d");
document.canvas.add(canvas);

var selection = layout.wordAt(layout.hitTest(40, 100).pos);
layout.draw(ctx, 0, 0, selection[0], selection[1], "rgba(60, 120, 255, 0.3)");

// Later : only the lines beside the circle are laid out again
layout.updateExclusion(id, {x: 180});""")],
    NO_Extends,
    NO_Inherrits,
    products=["Frontend"]
)

ConstructorDoc( "TextLayout", """Create a layout. The options are the default styles of the text and of the paragraphs, and the width.

Styles of the text (also on a run): `font` (a family: one loaded by the application, one of the system, or `serif`, `sans-serif`, `monospace`), `size`, `weight` (100 to 900; `bold: true` is 700), `italic`, `underline`, `strike`, `color`, `background`, `letterSpacing`, `features` (OpenType features as in CSS `font-feature-settings`: `"tnum"`, `"liga 0, kern 0"`, `"ss01, smcp"`), `rise` (moves the text up), `link` (any string, given back by `hitTest()`).

The text is shaped by HarfBuzz with the tables of the font: kerning, ligatures, marks placed on their letter, sequences of emojis. Positions stay offsets in the text: the caret stops between the letters of a ligature, and takes a letter with its marks or a sequence of emojis as one. Letter spacing turns the ligatures off unless `features` asks for them. Left to right only.

Styles of a paragraph: `align` (`left`, `center`, `right`, `justify`), `lineHeight` (a multiple of the font size; 0: the height of the font), `indent` (first line), `spaceBefore`, `spaceAfter`, `marginLeft`, `marginRight`, `dropCap` (the first letter takes this number of lines).

`fontFamily`, `fontSize`, `fontWeight`, `fontFeatureSettings`, `backgroundColor` and `textAlign` are accepted too.""",
    NO_Sees,
    NO_Examples,
    [ ParamDoc( "options", "Default styles and `width`", "Object", NO_Default, IS_Optional ) ],
    ReturnDoc( "The layout", "TextLayout" )
)

FunctionDoc( "TextLayout.setContent", """Replace the text. `content` is a string (a paragraph per line), or an array of paragraphs. A paragraph is a string, or an object with the styles of the paragraph, the styles of its text, and either `text` or `runs`. A run is a string, an object `{text, ...styles}`, or an inline box `{box: name, width, height}`: a space kept in the line for something the application draws (see `boxes()`).

The undo history is cleared.""",
    SeesDocs( "TextLayout.text|TextLayout.replace|TextLayout.setDefaultStyle" ),
    [ExampleDoc( """layout.setContent("One paragraph\\nAnother one");

layout.setContent([
    "A plain paragraph",
    {align: "center", italic: true, text: "A centered one, in italic"},
    {runs: ["An icon ", {box: "icon", width: 16, height: 16}, " in the ", {text: "line", color: "#c00"}]}
]);""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "content", "The text or its paragraphs", "string|[Object]", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "TextLayout.setDefaultStyle", "Change the default styles (the ones of the constructor). They apply to the content set after.",
    SeesDocs( "TextLayout.setContent" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "style", "Styles of the text and of the paragraphs", "Object", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "TextLayout.text", "The text between two positions (all of it by default). Paragraphs are separated by `\\n`, an inline box is U+FFFC.",
    SeesDocs( "TextLayout.length|TextLayout.setContent" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "First position", "integer", "0", IS_Optional ),
      ParamDoc( "end", "Position after the last character", "integer", "length", IS_Optional ) ],
    ReturnDoc( "The text", "string" )
)

FunctionDoc( "TextLayout.setFrames", """Give the text several frames instead of one width: it fills the first one, goes on in the next (columns, pages). A frame is `{x, y, width, height}`; without `height` the last frame grows with the text. What doesn't fit is not laid out: `overflow` is its position.""",
    SeesDocs( "TextLayout.width|TextLayout.overflow" ),
    [ExampleDoc( """// Two columns of 300 x 500
layout.setFrames([{x: 0, y: 0, width: 300, height: 500}, {x: 330, y: 0, width: 300, height: 500}]);""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "frames", "The frames, in the order the text fills them", "[Object]", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "TextLayout.addExclusion", """Add a shape the text flows around. The lines are cut where the shape (grown by `margin`) is, at the height of each line.

- `type`: `rect` (with an optional `radius`), `ellipse` (in the rectangle `x, y, width, height`) or `path`
- `path` (for a path): a `Path2D`, a string in the SVG path syntax, or an array of points `[x0, y0, x1, y1...]` (a closed polygon). Its coordinates are relative to `x, y`.
- `margin`: space kept around the shape
- `wrap`: `both` (text on both sides, the default), `left`, `right`, `largest` (the wider side only) or `none` (no text beside the shape)

The coordinates are the ones of the layout (where `draw()` puts its origin); an exclusion cuts every frame it covers.""",
    SeesDocs( "TextLayout.updateExclusion|TextLayout.removeExclusion|TextLayout.minPieceWidth|TextLayout.maxJustify" ),
    [ExampleDoc( """var photo = layout.addExclusion({type: "rect", x: 20, y: 40, width: 160, height: 120, margin: 10, wrap: "right"});
var blob = layout.addExclusion({type: "path", x: 200, y: 200, path: "M0 60 C0 0 120 0 120 60 C120 120 0 120 0 60 Z"});""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "exclusion", "The shape", "Object", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The id of the exclusion", "integer" )
)

FunctionDoc( "TextLayout.updateExclusion", "Change an exclusion: only the properties given change (`{x, y}` moves it). The lines it left and the ones it reaches are laid out again at the next `layout()`, `draw()` or query; the lines before them are kept.",
    SeesDocs( "TextLayout.addExclusion|TextLayout.layoutLines" ),
    [ExampleDoc( """canvas.on("mousemove", function(e) {
    layout.updateExclusion(photo, {x: e.layerX - 80, y: e.layerY - 60});
    redraw();
});""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "id", "The id `addExclusion()` returned", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "exclusion", "What changes", "Object", NO_Default, IS_Obligated ) ],
    ReturnDoc( "false if there is no such exclusion", "boolean" )
)

FunctionDoc( "TextLayout.removeExclusion", "Remove an exclusion.",
    SeesDocs( "TextLayout.addExclusion|TextLayout.clearExclusions" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "id", "The id `addExclusion()` returned", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "false if there is no such exclusion", "boolean" )
)

FunctionDoc( "TextLayout.clearExclusions", "Remove every exclusion.",
    SeesDocs( "TextLayout.addExclusion" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FunctionDoc( "TextLayout.layout", "Lay out what changed since the last time. Every query and `draw()` do it: call it to measure (`layoutTime`), or to get the height.",
    SeesDocs( "TextLayout.height|TextLayout.layoutTime|TextLayout.layoutLines" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "The height of the text", "float" )
)

FunctionDoc( "TextLayout.draw", """Draw the text on a 2D context, with its backgrounds, underlines and, between `selectionStart` and `selectionEnd`, the selection. Only the lines inside the clip of the context are drawn. On an element (a context that records what is drawn), call it from `paint()`.""",
    SeesDocs( "TextLayout.selectionRects|TextLayout.caretRect" ),
    [ExampleDoc( """ctx.clearRect(0, 0, canvas.width, canvas.height);
layout.draw(ctx, 20, 20, anchor, focus, "rgba(60, 120, 255, 0.3)");

var caret = layout.caretRect(focus);
ctx.fillRect(20 + caret.x, 20 + caret.y, 1.5, caret.height);""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "context", "The context to draw on", "CanvasRenderingContext2D", NO_Default, IS_Obligated ),
      ParamDoc( "x", "X of the origin of the layout", "float", "0", IS_Optional ),
      ParamDoc( "y", "Y of the origin of the layout", "float", "0", IS_Optional ),
      ParamDoc( "selectionStart", "Start of the selection", "integer", "0", IS_Optional ),
      ParamDoc( "selectionEnd", "End of the selection (the same as the start: none)", "integer", "0", IS_Optional ),
      ParamDoc( "selectionColor", "Color of the selection", "string", NO_Default, IS_Optional ) ],
    ReturnDoc( "The number of runs of glyphs drawn", "integer" )
)

FunctionDoc( "TextLayout.hitTest", """The position under a point: the closest one, on the closest line. Returns `{pos, upstream, inside, line}`, with `link` when the character has one and `box` for an inline box. `inside` is false when the point is not on a character (in a margin, an exclusion, under the text).""",
    SeesDocs( "TextLayout.caretRect|TextLayout.wordAt" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "x", "X, from the origin of the layout", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Y, from the origin of the layout", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The position", "Object" )
)

FunctionDoc( "TextLayout.caretRect", "Where the caret of a position is: `{x, y, width, height}` (the width is 0), or `null` when the position isn't laid out (overflow of the frames). With `upstream`, a position where a line is wrapped is at the end of the first line.",
    SeesDocs( "TextLayout.hitTest|TextLayout.moveCaret" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "upstream", "End of the previous line rather than start of the next", "boolean", "false", IS_Optional ) ],
    ReturnDoc( "The rectangle, or null", "Object" )
)

FunctionDoc( "TextLayout.selectionRects", "The rectangles covering the text between two positions: one per stretch of line, so a line cut by an exclusion has several, and nothing covers the exclusion.",
    SeesDocs( "TextLayout.draw" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "A position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "end", "Another position (before or after)", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "Rectangles `{x, y, width, height}`", "[Object]" )
)

FunctionDoc( "TextLayout.outline", """The outlines of the glyphs between two positions as a `Path2D`, where the layout puts them: lines, columns, justification and the hyphens of cut words included. It's the shape `draw()` fills, without the backgrounds and the underlines, in the coordinates of the layout. Glyphs that are images (emojis) have no outline.

Use it to stroke, trim, morph or extrude text, to clip with it, or to fill it with a gradient.""",
    SeesDocs( "TextLayout.draw|TextLayout.selectionRects|CanvasRenderingContext2D.textPath" ),
    [ExampleDoc( """var layout = new TextLayout({font: "Georgia", size: 48, weight: 700, width: 400});
layout.setContent("Outlined text, on two lines");

var path = layout.outline();

ctx.translate(20, 20);
ctx.strokeStyle = "#e11d48";
ctx.lineWidth = 1.5;
ctx.stroke(path);

// The second line alone
var line = layout.lineInfo(1);
ctx.fill(layout.outline(line.start, line.end));""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "A position", "integer", "0", IS_Optional ),
      ParamDoc( "end", "The position where it stops", "integer", "the length of the text", IS_Optional ) ],
    ReturnDoc( "The outlines", "Path2D" )
)

FunctionDoc( "TextLayout.moveCaret", """Where a key moves the caret from a position. `how` is `left`, `right` (a character: a surrogate pair is one), `up`, `down`, `wordLeft`, `wordRight`, `lineStart`, `lineEnd`, `paragraphStart`, `paragraphEnd`, `docStart` or `docEnd`.

`up` and `down` keep the x they started from over several calls, through short lines and from a frame to the next; any other move (or `resetGoal()`) forgets it. Returns `{pos, upstream}`: give `upstream` back to the next call and to `caretRect()`.""",
    SeesDocs( "TextLayout.caretRect|TextLayout.resetGoal|TextLayout.wordAt" ),
    [ExampleDoc( """window.on("keydown", function(e) {
    var how = {37: e.ctrlKey ? "wordLeft" : "left", 39: e.ctrlKey ? "wordRight" : "right",
               38: "up", 40: "down", 36: "lineStart", 35: "lineEnd"}[e.keyCode];
    if (how) {
        var to = layout.moveCaret(focus, how, upstream);
        focus = to.pos;
        upstream = to.upstream;
        if (!e.shiftKey) anchor = focus;
    }
});""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "how", "The move", "string", NO_Default, IS_Obligated ),
      ParamDoc( "upstream", "The affinity of the position", "boolean", "false", IS_Optional ) ],
    ReturnDoc( "The new position", "Object" )
)

FunctionDoc( "TextLayout.resetGoal", "Forget the x that `up` and `down` keep (after a click, for instance).",
    SeesDocs( "TextLayout.moveCaret" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FunctionDoc( "TextLayout.wordAt", "The word at a position, as `[start, end]`: what a double click selects (a word, a number, a run of spaces or a punctuation mark).",
    SeesDocs( "TextLayout.lineAt|TextLayout.paragraphAt" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "`[start, end]`", "[integer]" )
)

FunctionDoc( "TextLayout.lineAt", "The line of a position, as `[start, end]`.",
    SeesDocs( "TextLayout.wordAt|TextLayout.lineOf|TextLayout.lineInfo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "upstream", "The affinity of the position", "boolean", "false", IS_Optional ) ],
    ReturnDoc( "`[start, end]`", "[integer]" )
)

FunctionDoc( "TextLayout.paragraphAt", "The paragraph of a position, as `[start, end]` (without its line break).",
    SeesDocs( "TextLayout.wordAt|TextLayout.lineAt" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "`[start, end]`", "[integer]" )
)

FunctionDoc( "TextLayout.lineOf", "The index of the line of a position, -1 when it isn't laid out.",
    SeesDocs( "TextLayout.lineInfo|TextLayout.lineCount" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "upstream", "The affinity of the position", "boolean", "false", IS_Optional ) ],
    ReturnDoc( "The index of the line", "integer" )
)

FunctionDoc( "TextLayout.lineInfo", "A line: `{x, y, width, height, baseline, start, end, paragraph, frame, pieces}`. `pieces` are its stretches of text `{x, width, start, end}`, from left to right: one, or more when exclusions cut the line.",
    SeesDocs( "TextLayout.lineCount|TextLayout.lineOf" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "index", "Index of the line", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The line, or null", "Object" )
)

FunctionDoc( "TextLayout.boxes", "Where the inline boxes of the content are: `{x, y, width, height, name, pos}` for each one that is laid out. The application draws what they stand for.",
    SeesDocs( "TextLayout.setContent" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "The boxes", "[Object]" )
)

FunctionDoc( "TextLayout.replace", """Replace the text between two positions (insert when they are the same, delete with an empty string). The new text takes the styles of what it replaces, or of the character before; a `\\n` starts a paragraph. Only the paragraphs concerned are measured again.

The change can be undone. With `coalesce`, it's added to the previous change when it continues it (typing letter after letter is then one step to undo).""",
    SeesDocs( "TextLayout.undo|TextLayout.format" ),
    [ExampleDoc( """window._ontextinput = function(e) {
    focus = anchor = layout.replace(Math.min(anchor, focus), Math.max(anchor, focus), e.val, true);
};""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "First position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "end", "Position after the last character replaced", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "text", "The new text", "string", NO_Default, IS_Obligated ),
      ParamDoc( "coalesce", "Continue the previous change", "boolean", "false", IS_Optional ) ],
    ReturnDoc( "The position after the new text", "integer" )
)

FunctionDoc( "TextLayout.format", "Give styles to the text between two positions; the styles of paragraphs (`align`, `lineHeight`...) go to every paragraph the range touches. Only the properties given change. It can be undone.",
    SeesDocs( "TextLayout.styleAt|TextLayout.undo" ),
    [ExampleDoc( """layout.format(10, 24, {weight: 700, color: "#c2410c"});
layout.format(0, layout.length, {align: "justify"});""")],
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "start", "First position", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "end", "Position after the last character", "integer", NO_Default, IS_Obligated ),
      ParamDoc( "style", "The styles that change", "Object", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "TextLayout.styleAt", "The styles of the character at a position and of its paragraph: `{font, size, weight, italic, underline, strike, letterSpacing, features, color, background, link, box, align, lineHeight, indent, spaceBefore, spaceAfter, dropCap}`.",
    SeesDocs( "TextLayout.format" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    [ ParamDoc( "pos", "The position", "integer", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The styles", "Object" )
)

FunctionDoc( "TextLayout.undo", "Undo the last change made by `replace()` or `format()`.",
    SeesDocs( "TextLayout.redo|TextLayout.canUndo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "Where to put the caret, -1 when there is nothing to undo", "integer" )
)

FunctionDoc( "TextLayout.redo", "Do again the last change undone.",
    SeesDocs( "TextLayout.undo|TextLayout.canRedo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "Where to put the caret, -1 when there is nothing to redo", "integer" )
)

FieldDoc( "TextLayout.width", "The width of the text: one frame of this width, as tall as the text. Setting it replaces the frames of `setFrames()`.",
    SeesDocs( "TextLayout.setFrames|TextLayout.height" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_ReadWrite,
    "float",
    NO_Default
)

FieldDoc( "TextLayout.height", "The height of the text once laid out (the bottom of the last line).",
    SeesDocs( "TextLayout.width|TextLayout.layout" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "float",
    NO_Default
)

FieldDoc( "TextLayout.length", "The number of positions of the text: the length of `text()`.",
    SeesDocs( "TextLayout.text" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "TextLayout.lineCount", "The number of lines.",
    SeesDocs( "TextLayout.lineInfo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "TextLayout.overflow", "The first position that doesn't fit in the frames, -1 when everything does.",
    SeesDocs( "TextLayout.setFrames" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "TextLayout.layoutTime", "How long the last layout took, in milliseconds.",
    SeesDocs( "TextLayout.layoutLines|TextLayout.layoutCount" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "float",
    NO_Default
)

FieldDoc( "TextLayout.layoutLines", "How many lines the last layout broke again (the others were kept or moved).",
    SeesDocs( "TextLayout.layoutTime" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "TextLayout.layoutCount", "How many times the text was laid out.",
    SeesDocs( "TextLayout.layoutTime" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "TextLayout.canUndo", "Whether `undo()` has something to undo.",
    SeesDocs( "TextLayout.undo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "boolean",
    NO_Default
)

FieldDoc( "TextLayout.canRedo", "Whether `redo()` has something to do again.",
    SeesDocs( "TextLayout.redo" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "boolean",
    NO_Default
)

FieldDoc( "TextLayout.minPieceWidth", "A stretch of line beside an exclusion narrower than this is left empty.",
    SeesDocs( "TextLayout.addExclusion" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_ReadWrite,
    "float",
    "36"
)

FieldDoc( "TextLayout.maxJustify", "How much the spaces of a justified stretch beside an exclusion may grow, as a multiple of the width of a space: over it the stretch is left ragged. A line that no exclusion cuts is always justified.",
    SeesDocs( "TextLayout.addExclusion" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_ReadWrite,
    "float",
    "4"
)
