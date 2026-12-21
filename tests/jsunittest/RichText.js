/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// TextLayout : the native rich text (lines, exclusions, caret, selection, editing)

(function() {

const WORDS = ("lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor " +
    "incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud " +
    "exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure " +
    "in reprehenderit voluptate velit esse cillum fugiat nulla pariatur").split(" ");

// |count| words, always the same ones
function words(count, seed) {
    var out = [], n = seed || 7;
    for (var i = 0; i < count; i++) {
        n = (n * 1103515245 + 12345) & 0x7fffffff;
        out.push(WORDS[n % WORDS.length]);
    }
    return out.join(" ");
}

function create(text, options) {
    var layout = new TextLayout(Object.assign({font: "sans-serif", size: 14, width: 300}, options || {}));
    layout.setContent(text);
    return layout;
}

function lines(layout) {
    var out = [];
    for (var i = 0; i < layout.lineCount; i++) {
        out.push(layout.lineInfo(i));
    }
    return out;
}

function near(a, b, tolerance, msg) {
    Assert(Math.abs(a - b) <= (tolerance === undefined ? 0.5 : tolerance),
        (msg || "value") + " : expected " + b + " but got " + a);
}

const RATIO = (function() {
    var ctx = new Canvas(10, 10).getContext("2d");
    ctx.fillRect(0, 0, 10, 10);
    return ctx.getImageData(15, 15, 1, 1).data[3] ? 2 : 1;
})();

// Number of pixels with something drawn in a rectangle of a context
function ink(ctx, x, y, width, height) {
    var data = ctx.getImageData(x * RATIO, y * RATIO, width * RATIO, height * RATIO).data;
    var count = 0;
    for (var i = 3; i < data.length; i += 4) {
        if (data[i] > 40) count++;
    }
    return count;
}

Tests.register("TextLayout breaks lines within its width", function() {
    var text = words(120);
    var layout = create(text);
    var all = lines(layout);

    Assert.equal(layout.length, text.length);
    Assert.equal(layout.text(), text);
    Assert.equal(layout.text(6, 11), text.slice(6, 11));
    Assert(all.length > 5, "Expected several lines, got " + all.length);

    var y = 0, pos = 0;
    all.forEach(function(line, i) {
        Assert(line.width <= 300.01, "Line " + i + " is " + line.width + " wide");
        Assert(line.width > 150 || i == all.length - 1, "Line " + i + " is only " + line.width + " wide");
        near(line.y, y, 0.01, "y of line " + i);
        Assert.equal(line.start, pos, "Line " + i + " starts where the previous one ends");
        Assert.equal(line.pieces.length, 1);
        // A line starts with a word, the spaces stay at the end of the previous one
        Assert(text[line.start] != " ", "Line " + i + " starts with a space");
        y += line.height;
        pos = line.end;
    });

    Assert.equal(pos, text.length);
    near(layout.height, y, 0.01, "height");

    // Half the width : about twice the lines
    layout.width = 150;
    Assert(layout.lineCount > all.length * 1.7, "Expected more lines in a narrower column");
});

Tests.register("TextLayout paragraphs and their spacing", function() {
    var layout = create([
        {text: "First paragraph", spaceAfter: 10},
        {text: "", size: 30},
        "Third\nFourth"
    ]);
    var all = lines(layout);

    Assert.equal(layout.text(), "First paragraph\n\nThird\nFourth");
    Assert.equal(all.length, 4);
    Assert.equal(all[1].start, 16);
    Assert.equal(all[1].end, 16);
    near(all[1].y, all[0].y + all[0].height + 10, 0.01, "space after the first paragraph");
    Assert(all[1].height > all[0].height * 1.5, "An empty paragraph is as tall as its font");
    Assert.equal(all[3].paragraph, 3);
    Assert.equal(JSON.stringify(layout.paragraphAt(20)), "[17,22]");
});

Tests.register("TextLayout alignments", function() {
    var text = words(60);
    var left = lines(create(text));
    var center = lines(create({text: text, align: "center"}));
    var right = lines(create({text: text, align: "right"}));
    var justify = lines(create({text: text, align: "justify"}));

    Assert.equal(center.length, left.length);
    Assert.equal(justify.length, left.length);

    left.forEach(function(line, i) {
        near(line.x, 0, 0.01, "left line " + i);
        near(center[i].x, (300 - line.width) / 2, 0.01, "centered line " + i);
        near(right[i].x + right[i].width, 300, 0.01, "right aligned line " + i);
        near(right[i].width, line.width, 0.01);

        if (i < left.length - 1) {
            near(justify[i].width, 300, 0.01, "justified line " + i);
            near(justify[i].x, 0, 0.01);
        } else {
            // The last line of a paragraph isn't stretched
            near(justify[i].width, line.width, 0.01, "last justified line");
        }
    });
});

Tests.register("TextLayout styles of runs", function() {
    var layout = create([{runs: [
        "plain ",
        {text: "big", size: 40, weight: 700},
        {text: " link", link: "https://example.org", underline: true, color: "#0000ff"}
    ]}]);
    var line = layout.lineInfo(0);
    var plain = create("plain big link").lineInfo(0);

    Assert.equal(layout.lineCount, 1);
    Assert(line.height > plain.height * 2, "The line is as tall as its biggest run");
    Assert(line.width > plain.width + 20);
    Assert.equal(layout.styleAt(7).size, 40);
    Assert.equal(layout.styleAt(7).weight, 700);
    Assert.equal(layout.styleAt(0).size, 14);

    var rect = layout.caretRect(11);
    var hit = layout.hitTest(rect.x + 3, rect.y + rect.height / 2);
    Assert.equal(hit.link, "https://example.org");
    Assert.equal(hit.inside, true);
    Assert.equal(layout.hitTest(5, line.baseline - 3).link, undefined);
});

Tests.register("TextLayout exclusion splits the lines in two pieces", function() {
    var layout = create(words(200), {width: 400});
    var before = layout.lineCount;
    var id = layout.addExclusion({type: "rect", x: 160, y: 40, width: 80, height: 60});
    var all = lines(layout);
    var split = 0;

    Assert(all.length > before, "The text needs more lines around the exclusion");

    all.forEach(function(line, i) {
        var overlaps = line.y < 100 && line.y + line.height > 40;

        if (!overlaps) {
            Assert.equal(line.pieces.length, 1, "Line " + i + " isn't beside the exclusion");
            return;
        }

        Assert.equal(line.pieces.length, 2, "Line " + i + " has text on both sides");
        Assert(line.pieces[0].x + line.pieces[0].width <= 160.01, "Left piece of line " + i);
        Assert(line.pieces[1].x >= 239.99, "Right piece of line " + i);
        Assert.equal(line.pieces[0].end, line.pieces[1].start);
        split++;
    });

    Assert(split >= 3, "Expected at least 3 lines beside the exclusion, got " + split);

    // A margin, then only one side
    layout.updateExclusion(id, {margin: 10, wrap: "left"});
    lines(layout).forEach(function(line, i) {
        if (line.y < 110 && line.y + line.height > 30) {
            Assert.equal(line.pieces.length, 1);
            Assert(line.x + line.width <= 150.01, "Line " + i + " stays on the left of the margin");
        }
    });

    layout.updateExclusion(id, {wrap: "none"});
    lines(layout).forEach(function(line, i) {
        Assert(line.y + line.height <= 30.01 || line.y >= 109.99, "Line " + i + " is beside the exclusion");
    });

    Assert.equal(layout.removeExclusion(id), true);
    Assert.equal(layout.removeExclusion(id), false);
    Assert.equal(layout.lineCount, before);
});

Tests.register("TextLayout flows around an ellipse and a path", function() {
    var layout = create({text: words(300), align: "justify"}, {width: 400});
    var id = layout.addExclusion({type: "ellipse", x: 120, y: 60, width: 160, height: 160, margin: 4});
    var widest = 0, narrowest = 400;

    lines(layout).forEach(function(line, i) {
        var mid = line.y + line.height / 2, dy = Math.abs(mid - 140);
        if (line.pieces.length != 2) return;

        // Half of the chord of the circle at the row of the line the closest to its center
        var closest = Math.max(0, dy - line.height / 2);
        var half = Math.sqrt(Math.max(0, 84 * 84 - closest * closest));
        var gap = line.pieces[1].x - (line.pieces[0].x + line.pieces[0].width);

        Assert(line.pieces[0].x + line.pieces[0].width <= 200 - half + 0.5, "Left piece of line " + i + " is in the circle");
        Assert(line.pieces[1].x >= 200 + half - 0.5, "Right piece of line " + i + " is in the circle");
        widest = Math.max(widest, gap);
        narrowest = Math.min(narrowest, gap);
    });

    Assert(widest > 160, "The widest gap is the diameter, got " + widest);
    Assert(narrowest < 120, "The gap follows the circle, got " + narrowest);

    // A triangle pointing down : wide at the top, nothing at the bottom
    layout.removeExclusion(id);
    layout.addExclusion({path: [0, 0, 200, 0, 100, 150], x: 100, y: 30});

    var gaps = [];
    lines(layout).forEach(function(line) {
        if (line.pieces.length == 2) {
            gaps.push(line.pieces[1].x - (line.pieces[0].x + line.pieces[0].width));
        }
    });

    Assert(gaps.length >= 5, "Expected lines on both sides of the triangle");
    Assert(gaps[0] > gaps[gaps.length - 1] + 80, "The gap narrows with the triangle : " + gaps.join(", "));

    // The same from the SVG syntax
    var svg = create({text: words(300), align: "justify"}, {width: 400});
    svg.addExclusion({path: "M0 0 L200 0 L100 150 Z", x: 100, y: 30});
    Assert.equal(svg.lineCount, layout.lineCount);
    Assert.equal(JSON.stringify(svg.lineInfo(4)), JSON.stringify(layout.lineInfo(4)));
});

Tests.register("TextLayout hitTest and caretRect round trip", function() {
    var text = words(150);
    var layout = create(text, {width: 360});

    layout.addExclusion({type: "rect", x: 130, y: 50, width: 90, height: 70, margin: 6});

    for (var pos = 0; pos <= text.length; pos += 3) {
        var rect = layout.caretRect(pos);
        Assert(rect !== null, "No caret at " + pos);

        var hit = layout.hitTest(rect.x + 0.2, rect.y + rect.height / 2);
        Assert.equal(hit.pos, pos, "hitTest of the caret of " + pos);
    }

    // The end of a line and the start of the next one are the same position
    var first = layout.lineInfo(0), second = layout.lineInfo(1);
    var down = layout.caretRect(first.end), up = layout.caretRect(first.end, true);

    near(down.y, second.y, second.height, "the caret is on the second line");
    near(down.x, 0, 0.01);
    Assert(up.y < second.y && up.x > 100, "With the upstream affinity it ends the first line");

    var hit = layout.hitTest(359, first.y + 5);
    Assert.equal(hit.pos, first.end);
    Assert.equal(hit.upstream, true);

    // Outside of the text : the closest position
    Assert.equal(layout.hitTest(-50, -50).pos, 0);
    Assert.equal(layout.hitTest(1000, 10000).pos, text.length);
    Assert.equal(layout.hitTest(1000, 10000).inside, false);
});

Tests.register("TextLayout moveCaret by character, word and line", function() {
    var text = "Hello brave new world, it's a text.\nSecond paragraph \ud83d\ude00 here";
    var layout = create(text, {width: 1000});
    var move = function(pos, how, upstream) { return layout.moveCaret(pos, how, upstream).pos; };

    Assert.equal(move(0, "right"), 1);
    Assert.equal(move(1, "left"), 0);
    Assert.equal(move(0, "left"), 0);
    Assert.equal(move(text.length, "right"), text.length);

    Assert.equal(move(0, "wordRight"), 6);
    Assert.equal(move(6, "wordRight"), 12);
    Assert.equal(move(8, "wordRight"), 12);
    Assert.equal(move(16, "wordRight"), 21, "to the punctuation");
    Assert.equal(move(21, "wordRight"), 23);
    Assert.equal(move(23, "wordRight"), 28, "an apostrophe is in its word");
    Assert.equal(move(12, "wordLeft"), 6);
    Assert.equal(move(9, "wordLeft"), 6);
    Assert.equal(move(6, "wordLeft"), 0);

    // From a paragraph to the other
    Assert.equal(move(35, "right"), 36);
    Assert.equal(move(36, "left"), 35);
    Assert.equal(move(35, "wordRight"), 36);
    Assert.equal(move(36, "wordLeft"), 35);

    // An emoji is two code units, never split
    var emoji = text.indexOf("\ud83d");
    Assert.equal(move(emoji, "right"), emoji + 2);
    Assert.equal(move(emoji + 2, "left"), emoji);

    Assert.equal(move(10, "lineStart"), 0);
    Assert.equal(move(10, "lineEnd"), 35);
    Assert.equal(move(40, "lineStart"), 36);
    Assert.equal(move(40, "paragraphEnd"), text.length);
    Assert.equal(move(40, "docStart"), 0);
    Assert.equal(move(3, "docEnd"), text.length);

    Assert.equal(JSON.stringify(layout.wordAt(8)), "[6,11]");
    Assert.equal(JSON.stringify(layout.wordAt(5)), "[5,6]");
    Assert.equal(JSON.stringify(layout.wordAt(24)), "[23,27]");
    Assert.equal(JSON.stringify(layout.lineAt(40)), "[36," + text.length + "]");

    Assert.throws(function() { layout.moveCaret(0, "sideways"); });

    // Wrapped lines : the end of a line is its last position, with the upstream affinity
    layout.width = 120;
    var first = layout.lineInfo(0);
    var end = layout.moveCaret(2, "lineEnd");
    Assert.equal(end.pos, first.end);
    Assert.equal(end.upstream, true);
    Assert.equal(move(end.pos, "lineStart", true), 0);
    Assert.equal(move(end.pos, "lineStart", false), first.end);
    Assert.equal(JSON.stringify(layout.lineAt(end.pos, true)), JSON.stringify([0, first.end]));
});

Tests.register("TextLayout moveCaret up and down keeps its x", function() {
    var layout = create("A long first line of text here\nab\nA long first line of text here\nlast", {width: 1000});
    var start = 20, rect = layout.caretRect(start);

    var down = layout.moveCaret(start, "down");
    Assert.equal(down.pos, 33, "The end of the short line");

    var again = layout.moveCaret(down.pos, "down", down.upstream);
    near(layout.caretRect(again.pos).x, rect.x, 0.01, "Back to the x it started from");
    Assert.equal(again.pos, 34 + start);

    var up = layout.moveCaret(again.pos, "up");
    Assert.equal(up.pos, 33);
    Assert.equal(layout.moveCaret(up.pos, "up").pos, start);
    Assert.equal(layout.moveCaret(start, "up").pos, 0, "Up from the first line : the start of the text");

    // A horizontal move forgets it
    layout.moveCaret(start, "down");
    layout.moveCaret(33, "left");
    Assert.equal(layout.moveCaret(32, "down").pos, 34 + 1);

    Assert.equal(layout.moveCaret(67, "down").pos, layout.length, "Down from the last line : the end of the text");
});

Tests.register("TextLayout selectionRects across an exclusion", function() {
    var text = words(200);
    var layout = create(text, {width: 400});

    layout.addExclusion({type: "rect", x: 160, y: 40, width: 80, height: 60});

    var all = lines(layout);
    var index = all.findIndex(function(line) { return line.pieces.length == 2; });
    var line = all[index];
    var rects = layout.selectionRects(line.start, line.end);

    Assert.equal(rects.length, 2, "One rectangle on each side");
    near(rects[0].x, line.pieces[0].x, 0.01);
    Assert(rects[0].x + rects[0].width <= 160.01, "The first one ends before the exclusion");
    near(rects[1].x, line.pieces[1].x, 0.01);
    near(rects[0].y, line.y, 0.01);
    near(rects[1].height, line.height, 0.01);

    // From the middle of a line to the middle of the line after the exclusion
    var from = all[1].start + 5, to = all[index + 5].start + 5;
    rects = layout.selectionRects(from, to);

    var expected = 0;
    for (var i = 1; i <= index + 5; i++) expected += all[i].pieces.length;
    Assert.equal(rects.length, expected);
    near(rects[0].x, layout.caretRect(from).x, 0.01);
    near(rects[rects.length - 1].x + rects[rects.length - 1].width, layout.caretRect(to).x, 0.01);

    rects.forEach(function(r) {
        var inside = r.x < 240 && r.x + r.width > 160 && r.y < 100 && r.y + r.height > 40;
        Assert(!inside, "A rectangle of the selection is on the exclusion : " + JSON.stringify(r));
    });

    Assert.equal(layout.selectionRects(5, 5).length, 0);
    Assert.equal(layout.text(from, to), text.slice(from, to));
});

Tests.register("TextLayout frames are columns", function() {
    var text = words(400);
    var layout = create(text, {width: 200});

    layout.setFrames([
        {x: 0, y: 0, width: 200, height: 300},
        {x: 220, y: 0, width: 200, height: 300}
    ]);

    var all = lines(layout);
    var second = all.findIndex(function(line) { return line.frame == 1; });

    Assert(second > 5, "The second column starts after the first one is full");
    near(all[second].y, 0, 0.01);
    Assert(all[second].x >= 220);
    Assert(all[second - 1].y + all[second - 1].height <= 300.01);
    Assert(layout.overflow > 0 && layout.overflow < text.length, "400 words don't fit : " + layout.overflow);
    Assert.equal(all[all.length - 1].end, layout.overflow);
    Assert.equal(layout.caretRect(layout.overflow + 10), null);

    // Down from the last line of a column : the first one of the next
    var last = all[second - 1];
    var down = layout.moveCaret(last.start + 3, "down");
    Assert.equal(layout.lineOf(down.pos, down.upstream), second);

    // A point of the second column
    Assert.equal(layout.hitTest(230, 5).line, second);

    // The last frame without height takes everything
    layout.setFrames([{x: 0, y: 0, width: 200, height: 300}, {x: 220, y: 0, width: 200}]);
    Assert.equal(layout.overflow, -1);

    // An exclusion over both columns moves the text of both
    var before = lines(layout);
    layout.addExclusion({type: "rect", x: 150, y: 100, width: 120, height: 50});
    lines(layout).forEach(function(line, i) {
        if (line.y < 150 && line.y + line.height > 100) {
            Assert(line.frame == 0 ? line.x + line.width <= 150.01 : line.x >= 269.99,
                "Line " + i + " is on the exclusion");
        }
    });
});

Tests.register("TextLayout editing, undo and redo", function() {
    var layout = create([{runs: ["Hello ", {text: "bold", weight: 700}, " world"]}]);

    Assert.equal(layout.replace(5, 5, ","), 6);
    Assert.equal(layout.text(), "Hello, bold world");

    // What is typed has the style of what is before it
    layout.replace(11, 11, "er");
    Assert.equal(layout.text(), "Hello, bolder world");
    Assert.equal(layout.styleAt(12).weight, 700);
    Assert.equal(layout.styleAt(14).weight, 400);

    // A new line is a new paragraph, removing it joins them
    Assert.equal(layout.replace(6, 7, "\n"), 7);
    Assert.equal(layout.text(), "Hello,\nbolder world");
    Assert.equal(layout.lineCount, 2);
    Assert.equal(layout.styleAt(8).weight, 700);
    layout.replace(6, 7, " ");
    Assert.equal(layout.lineCount, 1);
    Assert.equal(layout.styleAt(8).weight, 700);

    Assert.equal(layout.undo(), 7);
    Assert.equal(layout.text(), "Hello,\nbolder world");
    Assert.equal(layout.undo(), 7);
    Assert.equal(layout.text(), "Hello, bolder world");
    Assert.equal(layout.redo(), 7);
    Assert.equal(layout.text(), "Hello,\nbolder world");
    layout.undo();
    layout.undo();
    layout.undo();
    Assert.equal(layout.text(), "Hello bold world");
    Assert.equal(layout.canUndo, false);
    Assert.equal(layout.undo(), -1);
    Assert.equal(layout.canRedo, true);

    // Typing is one change
    layout.replace(16, 16, "!", true);
    layout.replace(17, 17, "?", true);
    layout.replace(18, 18, "!", true);
    Assert.equal(layout.canRedo, false);
    Assert.equal(layout.text(), "Hello bold world!?!");
    Assert.equal(layout.undo(), 16);
    Assert.equal(layout.text(), "Hello bold world");

    // Formats are changes too
    layout.format(0, 5, {italic: true, color: "#ff0000"});
    Assert.equal(layout.styleAt(2).italic, true);
    Assert.equal(layout.styleAt(2).color, "#ff0000");
    Assert.equal(layout.styleAt(7).italic, false);
    Assert.equal(layout.styleAt(7).weight, 700);
    layout.format(0, 0, {align: "center"});
    Assert.equal(layout.styleAt(0).align, "center");
    layout.undo();
    layout.undo();
    Assert.equal(layout.styleAt(2).italic, false);
    Assert.equal(layout.styleAt(0).align, "left");

    // Several paragraphs replaced by one
    layout.setContent("one\ntwo\nthree\nfour");
    Assert.equal(layout.replace(2, 15, "-"), 3);
    Assert.equal(layout.text(), "on-our");
    layout.undo();
    Assert.equal(layout.text(), "one\ntwo\nthree\nfour");
    Assert.equal(layout.lineCount, 4);
});

Tests.register("TextLayout only lays out again what changed", function() {
    var paragraphs = [];
    for (var i = 0; i < 40; i++) paragraphs.push({text: words(60, i + 1), spaceAfter: 8});

    var layout = create(paragraphs, {width: 500});
    var total = layout.lineCount, height = layout.height;
    var count = layout.layoutCount;

    Assert.equal(layout.layoutLines, total);

    // Nothing changed : nothing is done
    layout.layout();
    Assert.equal(layout.layoutCount, count);

    // An exclusion at the bottom : the lines above are kept
    var bottom = layout.lineInfo(total - 20);
    var id = layout.addExclusion({type: "rect", x: 200, y: bottom.y, width: 100, height: 30});
    layout.layout();
    Assert(layout.layoutLines <= 30 && layout.layoutLines > 0,
        "Expected the last lines only, " + layout.layoutLines + " of " + layout.lineCount + " were laid out");

    // The same result as when everything is laid out
    var reference = create(paragraphs, {width: 500});
    reference.addExclusion({type: "rect", x: 200, y: bottom.y, width: 100, height: 30});
    Assert.equal(layout.lineCount, reference.lineCount);
    for (var i = 0; i < layout.lineCount; i++) {
        Assert.equal(JSON.stringify(layout.lineInfo(i)), JSON.stringify(reference.lineInfo(i)), "Line " + i);
    }

    // Moved up : from the first line it touches now
    var top = layout.lineInfo(30);
    layout.updateExclusion(id, {y: top.y});
    layout.layout();
    Assert(layout.layoutLines < layout.lineCount - 25 + 5, "Lines above the exclusion are kept");

    reference.clearExclusions();
    reference.addExclusion({type: "rect", x: 200, y: top.y, width: 100, height: 30});
    Assert.equal(layout.lineCount, reference.lineCount);
    for (var i = 0; i < layout.lineCount; i++) {
        Assert.equal(JSON.stringify(layout.lineInfo(i)), JSON.stringify(reference.lineInfo(i)), "Line " + i + " after the move");
    }

    layout.removeExclusion(id);
    Assert.equal(layout.lineCount, total);
    near(layout.height, height, 0.01);

    // Typing in a paragraph that keeps its height : only its lines
    var third = layout.lineInfo(12);
    layout.replace(third.start, third.start + 1, "X");
    layout.layout();
    Assert(layout.layoutLines <= 8, "Expected one paragraph, " + layout.layoutLines + " lines were laid out");
    Assert.equal(layout.lineCount, total);
    Assert.equal(layout.text(third.start, third.start + 1), "X");
});

Tests.register("TextLayout incremental layouts equal full ones (random moves and edits)", function() {
  [12345, 777, 2026, 99991].forEach(function(seed) {
    var random = function(n) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % n;
    };
    var content = function() {
        return [
            {text: "A title", size: 24, weight: 700},
            {dropCap: 3, align: "justify", text: words(90, 41)},
            {align: "left", runs: [words(30, 43) + " ", {text: words(6, 44), weight: 700}, " " + words(40, 45)]},
            {align: "center", text: words(25, 47)},
            {align: "justify", indent: 20, text: words(120, 49)},
            {align: "right", text: words(35, 51)}
        ];
    };
    var make = function() {
        var layout = new TextLayout({font: "sans-serif", size: 13, lineHeight: 1.4, spaceAfter: 6});
        layout.setContent(content());
        layout.setFrames([{x: 0, y: 0, width: 260, height: 420}, {x: 280, y: 0, width: 260, height: 420},
                          {x: 560, y: 0, width: 200}]);
        return layout;
    };
    var defs = [
        {type: "rect", x: 60, y: 80, width: 90, height: 70, margin: 6},
        {type: "ellipse", x: 200, y: 200, width: 140, height: 140, margin: 8},
        {type: "path", x: 380, y: 60, path: [50, 0, 100, 60, 50, 120, 0, 60], margin: 4, wrap: "largest"}
    ];

    // The same changes to both; |full| is laid out entirely each time
    var layout = make(), full = make();
    var ids = defs.map(function(def) { return [layout.addExclusion(def), full.addExclusion(def)]; });
    var both = function(fn) { fn(layout, 0); fn(full, 1); };
    var kept = 0;

    for (var i = 0; i < 400; i++) {
        var what = random(10);

        if (what < 6) {
            var e = random(ids.length), x = random(700) - 40, y = random(460) - 30;
            both(function(l, n) { l.updateExclusion(ids[e][n], {x: x, y: y}); });
        } else if (what < 8) {
            var at = random(layout.length), text = ["x", " new words here ", "", "\n", "longer"][random(5)];
            var end = Math.min(layout.length, at + random(12));
            both(function(l) { l.replace(at, end, text); });
        } else if (what < 9) {
            var a = random(layout.length), b = Math.min(layout.length, a + random(60));
            var style = [{weight: 700}, {size: 17}, {align: "justify"}, {italic: true}][random(4)];
            both(function(l) { l.format(a, b, style); });
        } else {
            both(function(l) { l.undo(); });
        }

        full.minPieceWidth = 37;
        full.minPieceWidth = 36;

        layout.layout();
        full.layout();

        Assert.equal(full.layoutLines, full.lineCount, "The reference is laid out entirely");
        kept += layout.layoutLines < layout.lineCount ? 1 : 0;

        Assert.equal(layout.text(), full.text());
        Assert.equal(layout.lineCount, full.lineCount, "Number of lines at step " + i);
        Assert.equal(layout.overflow, full.overflow, "Overflow at step " + i);
        near(layout.height, full.height, 0.01, "Height at step " + i);

        for (var n = 0; n < layout.lineCount; n++) {
            var mine = JSON.stringify(layout.lineInfo(n)), theirs = JSON.stringify(full.lineInfo(n));
            if (mine != theirs) {
                Assert.equal(mine, theirs, "Line " + n + " at step " + i);
            }
        }
    }

    Assert(kept > 200, "Most layouts kept lines : " + kept);
  });
});

Tests.register("TextLayout reflow of 5000 words under 2 ms", function() {
    var paragraphs = [];
    for (var i = 0; i < 50; i++) {
        paragraphs.push({text: words(100, i + 1), spaceAfter: 10, align: "justify"});
    }

    var layout = create(paragraphs, {width: 800, size: 15});
    var id = layout.addExclusion({type: "ellipse", x: 300, y: 0, width: 220, height: 220, margin: 8});

    // The first one finds the glyphs and their fonts too
    layout.layout();
    var first = layout.layoutTime, lineCount = layout.lineCount;
    var total = 0, worst = 0, lines = 0, count = 120;

    Assert(layout.length > 25000, "5000 words");
    Assert.equal(layout.layoutLines, lineCount);

    // The exclusion goes around the top of the text : everything under it moves
    for (var i = 0; i < count; i++) {
        var angle = i / count * Math.PI * 2;
        layout.updateExclusion(id, {x: 300 + Math.cos(angle) * 250, y: 150 + Math.sin(angle) * 150});
        layout.layout();
        total += layout.layoutTime;
        lines += layout.layoutLines;
        worst = Math.max(worst, layout.layoutTime);
    }

    // Every line again : another width
    var all = 0;
    for (var i = 0; i < 20; i++) {
        layout.width = 780 + i;
        layout.layout();
        Assert.equal(layout.layoutLines, layout.lineCount);
        all += layout.layoutTime;
    }

    console.log("    5000 words, " + lineCount + " lines : first layout " + first.toFixed(3) +
        " ms, all the lines again " + (all / 20).toFixed(3) + " ms, moved exclusion " +
        (total / count).toFixed(3) + " ms on average (" + Math.round(lines / count) + " lines), " +
        worst.toFixed(3) + " ms at worst");

    Assert(lines / count > 5 && lines / count < lineCount / 2,
        "Only the lines beside the exclusion are laid out again : " + lines / count);
    Assert(total / count < 2, "A reflow takes " + (total / count).toFixed(3) + " ms on average");
    Assert(all / 20 < 2, "Laying out every line takes " + (all / 20).toFixed(3) + " ms");
    Assert(first < 30, "The first layout takes " + first.toFixed(3) + " ms");
});

Tests.register("TextLayout draws around its exclusions", function() {
    var canvas = new Canvas(400, 300);
    var ctx = canvas.getContext("2d");
    var layout = create({text: words(300), align: "justify"}, {width: 400, size: 13, color: "#000000"});

    layout.addExclusion({type: "rect", x: 150, y: 60, width: 100, height: 100, margin: 6});

    var blobs = layout.draw(ctx, 0, 0);

    Assert(blobs > 10, "Expected one blob per piece of line, got " + blobs);
    Assert(ink(ctx, 10, 10, 380, 40) > 500, "Text above the exclusion");
    Assert(ink(ctx, 10, 60, 130, 100) > 500, "Text on the left of the exclusion");
    Assert(ink(ctx, 260, 60, 130, 100) > 500, "Text on the right of the exclusion");
    Assert.equal(ink(ctx, 146, 56, 108, 108), 0, "Nothing in the exclusion and its margin");

    // The selection is drawn under the text, with the color given
    ctx.clearRect(0, 0, 400, 300);
    var line = layout.lineInfo(1);
    layout.draw(ctx, 0, 0, line.start, line.end, "rgba(255, 0, 0, 1)");
    var pixel = ctx.getImageData(Math.round(line.x + 2) * RATIO, Math.round(line.y + 1) * RATIO, 1, 1).data;
    Assert(pixel[0] > 200 && pixel[1] < 60 && pixel[3] > 200, "Selection color, got " + Array.from(pixel));
    Assert.equal(ink(ctx, 0, Math.ceil(line.y + line.height) + 1, 400, 3) < 400 * 3 * RATIO * RATIO, true);

    // Drawn at an offset, clipped by the canvas
    ctx.clearRect(0, 0, 400, 300);
    layout.draw(ctx, 0, -2000);
    Assert.equal(ink(ctx, 0, 0, 400, 300), 0, "Scrolled out : nothing to draw");
});

Tests.register("TextLayout drop cap, fallback fonts and soft hyphens", function() {
    var layout = create([{text: "Once upon a time " + words(60), dropCap: 3}, words(30)], {width: 300, size: 14});
    var all = lines(layout);

    // The first letter is a piece of its own, the three first lines are beside it
    Assert.equal(all[0].pieces.length, 2);
    Assert.equal(all[0].pieces[0].end, 1);
    var right = all[0].pieces[0].x + all[0].pieces[0].width;
    Assert(all[0].pieces[0].width > 20, "The drop cap is big : " + all[0].pieces[0].width);
    Assert(all[1].x > right && all[2].x > right, "Lines 2 and 3 are beside the cap");
    near(all[3].x, 0, 0.01, "The fourth line is under the cap");

    var cap = layout.caretRect(1);
    Assert.equal(layout.hitTest(3, all[2].y + 2).pos, 0, "A click on the cap");
    Assert.equal(layout.selectionRects(0, 1).length, 1);
    near(layout.selectionRects(0, 1)[0].height, all[0].height * 3, 0.5);

    // Characters the font doesn't have come from another one : they have a width
    var mixed = create("abc \u65e5\u672c\u8a9e \ud83d\ude00 def", {width: 1000});
    var a = mixed.caretRect(4).x, b = mixed.caretRect(5).x, c = mixed.caretRect(8).x, d = mixed.caretRect(10).x;
    Assert(b - a > 8, "A kanji is " + (b - a) + " wide");
    Assert(d - c > 8, "An emoji is " + (d - c) + " wide");

    // A soft hyphen only shows where a line breaks
    var word = "extra\u00adordinarily";
    var one = create(word, {width: 1000});
    var two = create(word, {width: one.lineInfo(0).width - 10});
    Assert.equal(one.lineCount, 1);
    Assert.equal(two.lineCount, 2);
    Assert.equal(two.lineInfo(0).end, 6);
    near(one.lineInfo(0).width, create("extraordinarily", {width: 1000}).lineInfo(0).width, 0.01);
    Assert(two.lineInfo(0).width > create("extra", {width: 1000}).lineInfo(0).width + 2, "The hyphen is shown");

    // A word wider than the column is cut
    var long = create("abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz", {width: 100});
    Assert(long.lineCount >= 3);
    lines(long).forEach(function(line) { Assert(line.width <= 100.01); });
});

// {{{ The fonts of the 2D context : ctx.font, fontWeight and fontStyle pick the face of the family

// Where the ink of what |draw| draws is, at the top and at the bottom of its box (mean x of each)
function lean(draw) {
    var size = 120;
    var ctx = new Canvas(size, size).getContext("2d");
    draw(ctx);

    var n = size * RATIO, data = ctx.getImageData(0, 0, n, n).data;
    var top = n, bottom = 0, rows = [];

    for (var y = 0; y < n; y++) {
        var sum = 0, count = 0;
        for (var x = 0; x < n; x++) {
            if (data[(y * n + x) * 4 + 3] > 128) {
                sum += x;
                count++;
            }
        }
        rows.push(count ? sum / count : -1);
        if (count) {
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
    }

    Assert(bottom - top > 30 * RATIO, "Something was drawn");

    var mean = function(from, to) {
        var sum = 0, count = 0;
        for (var y = Math.round(from); y <= Math.round(to); y++) {
            if (rows[y] >= 0) {
                sum += rows[y];
                count++;
            }
        }
        return sum / count;
    };
    var quarter = (bottom - top) / 4;

    return (mean(top, top + quarter) - mean(bottom - quarter, bottom)) / RATIO;
}

Tests.register("Canvas2D font shorthand picks the face of the family", function() {
    var ctx = new Canvas(10, 10).getContext("2d");
    var text = "Hamburgefonstiv 0123";
    var width = function(font) {
        if (font) ctx.font = font;
        return ctx.measureText(text).width;
    };

    var regular = width("24px Georgia");
    Assert.equal(ctx.font, "24px Georgia");
    Assert.equal(ctx.fontWeight, 400);

    // The size of the shorthand is the one of fontSize
    ctx.fontSize = 12;
    ctx.fontFamily = "Georgia";
    near(width() * 2, regular, 1.5, "Half the size");

    var bold = width("bold 24px Georgia");
    Assert.equal(ctx.font, "700 24px Georgia");
    Assert.equal(ctx.fontWeight, 700);
    Assert(bold > regular * 1.03, "Bold is wider : " + bold + " and " + regular);
    near(width("700 24px Georgia"), bold, 0.01, "A weight as a number");

    // A true italic has its own widths; a slanted regular would have the ones of the regular
    var italic = width("italic 24px Georgia");
    Assert.equal(ctx.font, "italic 24px Georgia");
    Assert.equal(ctx.fontWeight, 400, "The shorthand resets what it doesn't give");
    Assert(Math.abs(italic - regular) > regular * 0.005, "Italic is another face : " + italic + " and " + regular);

    var both = width("italic bold 24px Georgia");
    Assert.equal(ctx.font, "italic 700 24px Georgia");
    Assert(both > italic * 1.03, "Bold italic is wider than italic");
    Assert(Math.abs(both - bold) > 0.5, "And isn't the bold");

    // Lists of families, quotes, units, and what CSS has that the context doesn't
    near(width("24px NoSuchFamilyAtAll, Georgia, serif"), regular, 0.01, "The first family that exists");
    near(width("24px 'Georgia'"), regular, 0.01, "Quotes");
    near(width("18pt Georgia"), regular, 0.01, "Points");
    near(width("normal small-caps 400 24px/1.5 Georgia"), regular, 0.01, "Variant and line height are skipped");
    near(width("oblique 24px Georgia"), italic, 0.01, "Oblique");

    // Without a size, nothing changes
    ctx.font = "24px Georgia";
    ctx.font = "Georgia";
    ctx.font = "bold";
    Assert.equal(ctx.font, "24px Georgia");
    near(width(), regular, 0.01);

    // The weights of a family of the system
    var light = width("300 24px sans-serif"), normal = width("24px sans-serif"), heavy = width("700 24px sans-serif");
    Assert(light < normal && normal < heavy, "300, 400, 700 : " + light + ", " + normal + ", " + heavy);
});

Tests.register("Canvas2D fontWeight, fontStyle and save()", function() {
    var ctx = new Canvas(10, 10).getContext("2d");
    var text = "Hamburgefonstiv 0123";
    var width = function() { return ctx.measureText(text).width; };

    ctx.font = "24px Georgia";
    var regular = width();
    ctx.font = "bold 24px Georgia";
    var bold = width();
    ctx.font = "italic 24px Georgia";
    var italic = width();
    ctx.font = "24px Georgia";

    ctx.fontWeight = 700;
    near(width(), bold, 0.01, "fontWeight = 700");
    ctx.fontWeight = "normal";
    near(width(), regular, 0.01, "fontWeight = normal");
    ctx.fontWeight = "bold";
    near(width(), bold, 0.01, "fontWeight = bold");
    ctx.fontWeight = "nothing";
    ctx.fontWeight = 5000;
    Assert.equal(ctx.fontWeight, 700, "An invalid weight is ignored");
    ctx.fontWeight = 400;

    ctx.fontStyle = "italic";
    near(width(), italic, 0.01, "fontStyle = italic");
    ctx.fontStyle = "bold";
    near(width(), bold, 0.01, "fontStyle = bold");
    Assert.equal(ctx.fontWeight, 700);
    ctx.fontStyle = "normal";
    near(width(), regular, 0.01, "fontStyle = normal");
    Assert.equal(ctx.fontWeight, 400);

    // fontStyle only takes back the weight it gave
    ctx.fontWeight = 300;
    ctx.fontStyle = "italic";
    Assert.equal(ctx.fontWeight, 300);
    ctx.fontStyle = "normal";
    Assert.equal(ctx.fontWeight, 300);
    ctx.fontWeight = 400;

    // The family can be given after the weight
    ctx.fontWeight = 700;
    ctx.fontFamily = "sans-serif";
    ctx.fontFamily = "Georgia";
    near(width(), bold, 0.01, "The weight is kept when the family changes");
    ctx.fontWeight = 400;

    ctx.save();
    ctx.font = "italic bold 40px sans-serif";
    ctx.restore();
    Assert.equal(ctx.font, "24px Georgia", "restore() gives the font back");
    near(width(), regular, 0.01);
});

Tests.register("Canvas2D font properties read back", function() {
    var ctx = new Canvas(10, 10).getContext("2d");

    Assert.equal(ctx.fontFamily, "sans-serif", "The default family");
    Assert.equal(ctx.fontStyle, "normal");
    Assert.equal(ctx.fontWeight, 400);
    Assert.equal(typeof ctx.fontSize, "number");
    Assert(ctx.fontSize > 6, "A default size : " + ctx.fontSize);

    ctx.fontSize = 17.5;
    ctx.fontFamily = "Georgia";
    ctx.fontStyle = "bold italic";
    Assert.equal(ctx.fontSize, 17.5);
    Assert.equal(ctx.fontFamily, "Georgia");
    Assert.equal(ctx.fontStyle, "bold italic");
    Assert.equal(ctx.font, "italic 700 17.5px Georgia");

    ctx.fontStyle = "Italic";
    Assert.equal(ctx.fontStyle, "italic");
    ctx.fontStyle = "bold";
    Assert.equal(ctx.fontStyle, "bold");

    // The shorthand is read by each of them
    ctx.font = "italic 300 32px 'Segoe UI', sans-serif";
    Assert.equal(ctx.fontSize, 32);
    Assert.equal(ctx.fontFamily, "'Segoe UI', sans-serif");
    Assert.equal(ctx.fontStyle, "italic");
    Assert.equal(ctx.fontWeight, 300);

    // "bold" is only told when fontStyle gave it : what is read can be given back
    ctx.font = "900 20px Georgia";
    Assert.equal(ctx.fontStyle, "normal");
    var width = ctx.measureText("Hamburgefonstiv").width;
    var style = ctx.fontStyle, family = ctx.fontFamily, size = ctx.fontSize;
    ctx.font = "italic 40px sans-serif";
    ctx.fontWeight = 900;
    ctx.fontStyle = style;
    ctx.fontFamily = family;
    ctx.fontSize = size;
    Assert.equal(ctx.font, "900 20px Georgia");
    near(ctx.measureText("Hamburgefonstiv").width, width, 0.01, "The same font again");

    // The baseline and the alignment too
    Assert.equal(ctx.textAlign, "left");
    Assert.equal(ctx.textBaseline, "alphabetic");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    Assert.equal(ctx.textAlign, "center");
    Assert.equal(ctx.textBaseline, "middle");
    ctx.textAlign = "end";
    ctx.textBaseline = "top";
    Assert.equal(ctx.textAlign, "right", "end is right");
    Assert.equal(ctx.textBaseline, "top");

    Assert.equal(typeof ctx.fontSkew, "number");
    ctx.fontSkew = -0.5;
    Assert.equal(ctx.fontSkew, -0.5);

    ctx.save();
    ctx.font = "bold 9px monospace";
    ctx.restore();
    Assert.equal(ctx.fontSize, 20, "restore() gives the size back");
    Assert.equal(ctx.fontFamily, "Georgia");
});

Tests.register("Canvas2D italic is slanted, in a real face and in a faked one", function() {
    var draw = function(font, family, style) {
        return lean(function(ctx) {
            ctx.fillStyle = "#000000";
            if (font) {
                ctx.font = font;
            } else {
                ctx.fontSize = 100;
                ctx.fontFamily = family;
                ctx.fontStyle = style;
            }
            ctx.fillText("l", 40, 100);
        });
    };

    var upright = draw("100px Georgia");
    var italic = draw("italic 100px Georgia");

    Assert(Math.abs(upright) < 1.5, "An upright letter : " + upright);
    Assert(italic > 4, "The top of an italic letter is to the right of its foot : " + italic);

    // A font of the application has one face : it's slanted by the context
    Assert(Math.abs(draw(null, "Roboto Regular", "normal")) < 1.5);
    Assert(draw(null, "Roboto Regular", "italic") > 4, "A faked italic");
});

// }}}

// {{{ Outlines of glyphs as a Path2D

Tests.register("Canvas2D textPath gives what fillText draws", function() {
    var make = function() {
        var ctx = new Canvas(300, 120).getContext("2d");
        ctx.font = "bold 60px Georgia";
        ctx.fillStyle = "#000000";
        return ctx;
    };
    var text = make(), shape = make();
    var path = text.textPath("Hog a", 10, 80);

    Assert(path instanceof Path2D, "A Path2D");
    Assert(!path.isEmpty());

    var b = path.getBounds(), width = text.measureText("Hog a").width;

    Assert(b.left >= 10 && b.left < 16, "Starts at x : " + b.left);
    Assert(b.right <= 10 + width + 1 && b.right > 10 + width - 8, "As wide as the text : " + b.right + " and " + (10 + width));
    Assert(b.top < 45 && b.top > 30, "The top of the H : " + b.top);
    Assert(b.bottom > 88 && b.bottom < 100, "The g goes under the baseline : " + b.bottom);

    text.fillText("Hog a", 10, 80);
    shape.fill(path);

    var drawn = ink(text, 0, 0, 300, 120), filled = ink(shape, 0, 0, 300, 120);

    Assert(drawn > 2000, "Text was drawn : " + drawn);
    Assert(Math.abs(drawn - filled) < drawn * 0.04, "The same ink : " + drawn + " and " + filled);
    // The same places : the hole of the o, the stem of the H
    [[78, 62], [22, 60], [140, 60], [100, 95]].forEach(function(p) {
        Assert.equal(ink(shape, p[0], p[1], 2, 2) > 0, ink(text, p[0], p[1], 2, 2) > 0, "Pixel at " + p);
    });

    // The baseline and the alignment of the context
    text.textAlign = "center";
    var centered = text.textPath("Hog a", 150, 80).getBounds();
    near((centered.left + centered.right) / 2, 150, 4, "Centered");
    text.textAlign = "left";
    text.textBaseline = "top";
    Assert(text.textPath("Hog a", 10, 0).getBounds().top > 5, "Under its y with the top baseline");

    Assert(text.textPath("", 0, 0).isEmpty());
    Assert(text.textPath("   ", 0, 0).isEmpty(), "Spaces have no outline");
    Assert.equal(text.textPath("Hog a").getBounds().left, b.left - 10, "x and y are optional");
});

Tests.register("TextLayout outline of the lines", function() {
    var layout = create(words(40), {size: 20, width: 260});
    var all = lines(layout);

    Assert(all.length >= 3, "Several lines");

    var path = layout.outline(), b = path.getBounds();

    Assert(path instanceof Path2D);
    Assert(b.left >= -1 && b.right <= 261, "In the width of the layout : " + b.left + " to " + b.right);
    Assert(b.top >= 0 && b.bottom <= layout.height + 1, "And in its height : " + b.top + " to " + b.bottom);
    Assert(b.height > layout.height * 0.7, "All the lines : " + b.height);

    // One line : in its box
    var second = layout.outline(all[1].start, all[1].end).getBounds();

    Assert(second.top >= all[1].y - 1 && second.bottom <= all[1].y + all[1].height + 1,
        "The second line : " + second.top + " to " + second.bottom);
    Assert(second.width > all[1].width - 12 && second.width <= all[1].width + 1, "Its width : " + second.width);

    // One word of it
    var word = layout.wordAt(all[1].start + 1);
    var w = layout.outline(word[0], word[1]).getBounds();
    var c0 = layout.caretRect(word[0]), c1 = layout.caretRect(word[1], true);

    Assert(w.left >= c0.x - 2 && w.right <= c1.x + 2, "A word between its carets : " + w.left + " to " + w.right);

    Assert(layout.outline(5, 5).isEmpty());
    Assert(layout.outline(9000, 9999).isEmpty());

    // The same ink as draw()
    var a = new Canvas(280, 200).getContext("2d"), f = new Canvas(280, 200).getContext("2d");

    layout.draw(a, 10, 10);
    f.fillStyle = "#000000";
    f.translate(10, 10);
    f.fill(path);

    var drawn = ink(a, 0, 0, 280, 200), filled = ink(f, 0, 0, 280, 200);

    Assert(drawn > 1500, "Text was drawn : " + drawn);
    Assert(Math.abs(drawn - filled) < drawn * 0.08, "The same ink : " + drawn + " and " + filled);
});

// }}}

// {{{ The shaper (HarfBuzz). The layout doesn't use it yet : __shape() gives what it returns

Tests.register("TextShaper without features gives the glyphs of the font, one per character", function() {
    var layout = new TextLayout({});
    var text = "The quick brown fox, AVATAR Tomorrow: 0123456789";
    var r = layout.__shape(text, {font: "sans-serif", size: 20, features: "kern 0, liga 0, clig 0, calt 0"});

    Assert.equal(r.glyphs, text.length);
    Assert.equal(r.plain.glyphs, text.length);
    near(r.width, r.plain.width, 0.01, "The advances of HarfBuzz are the ones of Skia");
    Assert.equal(r.clusters.join(","), Array.from(text, function(c, i) { return i; }).join(","), "A cluster per character");
    Assert(r.ids.every(function(id) { return id > 0; }), "No missing glyph");
    Assert.equal(r.advances.length, text.length);
    Assert.equal(r.offsets.length, text.length);
    Assert.equal(r.unsafe.length, text.length);

    // The size scales the advances, nothing else
    var big = layout.__shape(text, {font: "sans-serif", size: 40, features: "kern 0, liga 0, clig 0, calt 0"});
    near(big.width, r.width * 2, 0.02, "Twice the size");
    Assert.equal(big.ids.join(","), r.ids.join(","));

    Assert.equal(layout.__shape("", {font: "sans-serif", size: 20}).glyphs, 0);
});

Tests.register("TextShaper kerns", function() {
    var layout = new TextLayout({});
    var text = "AVAVAV To Wa Ty LT";
    var kerned = layout.__shape(text, {font: "sans-serif", size: 40});
    var plain = layout.__shape(text, {font: "sans-serif", size: 40, features: "kern 0"});

    Assert.equal(kerned.glyphs, text.length);
    near(plain.width, plain.plain.width, 0.01, "Without kerning : the plain advances");
    Assert(kerned.width < plain.width - 2, "Kerned pairs are closer : " + kerned.width + " and " + plain.width);

    // Shaping word by word gives the same glyphs here (what a cache of words would do)
    var words = layout.__shape(text, {font: "sans-serif", size: 40, words: true});
    Assert.equal(words.ids.join(","), kerned.ids.join(","));
    Assert.equal(words.clusters.join(","), kerned.clusters.join(","));
});

Tests.register("TextShaper clusters : a letter and its accent", function() {
    var layout = new TextLayout({});
    // e + combining acute accent, twice, around an x
    var r = layout.__shape("e\u0301xe\u0301", {font: "sans-serif", size: 30});
    var e = layout.__shape("e", {font: "sans-serif", size: 30});
    var x = layout.__shape("x", {font: "sans-serif", size: 30});

    // Composed in one glyph, or a mark placed on its base : one cluster either way
    Assert(r.glyphs >= 3 && r.glyphs <= 5, "3 to 5 glyphs : " + r.glyphs);
    var clusters = r.clusters.filter(function(c, i) { return i == 0 || c != r.clusters[i - 1]; });
    Assert.equal(clusters.join(","), "0,2,3", "Three clusters, at the letters : " + r.clusters);
    near(r.width, e.width * 2 + x.width, 0.5, "The accents take no room");
    Assert(r.width < r.plain.width || r.glyphs < r.plain.glyphs || r.offsets.some(function(o) { return o[0] != 0 || o[1] != 0; })
        || r.plain.width == r.width, "Shaped");
});

Tests.register("TextShaper right to left : Arabic letters are joined, in visual order", function() {
    var layout = new TextLayout({});
    var word = "\u0633\u0644\u0627\u0645";
    var r = layout.__shape(word, {font: "sans-serif", size: 30, rtl: true, script: "Arab"});

    if (r.ids.some(function(id) { return id == 0; })) {
        // The font of the system has no Arabic : nothing to check (no font fallback in the shaper yet)
        return;
    }

    Assert(r.glyphs >= 2 && r.glyphs <= 4, "4 letters, the last two can be one ligature : " + r.glyphs);
    for (var i = 1; i < r.clusters.length; i++) {
        Assert(r.clusters[i] < r.clusters[i - 1], "Visual order : the last letter first, " + r.clusters);
    }

    // The first letter alone has its isolated form, another glyph than the one that joins the next letter
    var alone = layout.__shape(word[0], {font: "sans-serif", size: 30, rtl: true, script: "Arab"});
    Assert.equal(alone.glyphs, 1);
    Assert.notEqual(r.ids[r.ids.length - 1], alone.ids[0], "Initial form in the word");
    Assert(r.width > 10 && r.width < r.plain.width * 1.5, "A width : " + r.width);
});

Tests.register("TextShaper features, and a font without tables for them", function() {
    var layout = new TextLayout({});
    var digits = "1111 8888";
    var normal = layout.__shape(digits, {font: "sans-serif", size: 30});
    var tabular = layout.__shape(digits, {font: "sans-serif", size: 30, features: "tnum"});

    // Tabular figures : every digit has the same advance
    near(tabular.advances[0], tabular.advances[5], 0.01, "1 and 8 have the same advance with tnum");
    Assert(tabular.width >= normal.width - 0.01, "Not narrower");

    // An invalid feature is ignored
    var bad = layout.__shape(digits, {font: "sans-serif", size: 30, features: "?!, ,tnum"});
    near(bad.width, tabular.width, 0.01);

    // A font of the application (one file, loaded by the document) is shaped from its tables too
    var roboto = layout.__shape("Tomorrow AV", {font: "Roboto Regular", size: 30});
    Assert.equal(roboto.glyphs, 11);
    Assert(roboto.width > 50 && roboto.width <= roboto.plain.width + 0.01, "Kerned or not : " + roboto.width);
});

// }}}

// {{{ The layout shapes its paragraphs with it

// A family of the system whose "fi" is one glyph, undefined when there is none
function ligatureFont() {
    var probe = new TextLayout({});
    var names = ["Calibri", "Times New Roman", "Hoefler Text", "Baskerville", "Georgia", "serif", "sans-serif"];

    for (var i = 0; i < names.length; i++) {
        if (probe.__shape("fi", {font: names[i], size: 20}).glyphs == 1) {
            return names[i];
        }
    }
}

Tests.register("TextLayout shapes its text : kerning, and the features style", function() {
    var text = "AVAVAV To Wa Ty";
    var shaped = create(text, {size: 40, width: 2000});
    var unkerned = create(text, {size: 40, width: 2000, features: "kern 0"});
    var hook = shaped.__shape(text, {font: "sans-serif", size: 40});

    near(shaped.lineInfo(0).width, hook.width, 0.01, "The line is as wide as the shaped text");
    near(unkerned.lineInfo(0).width, hook.plain.width, 0.01, "Without kerning : the advances of the glyphs");
    Assert(shaped.lineInfo(0).width < unkerned.lineInfo(0).width - 2, "Kerned");
    Assert.equal(unkerned.styleAt(3).features, "kern 0");
    Assert.equal(shaped.styleAt(3).features, "");

    // The caret before a letter is where its glyph starts
    var x = 0;
    for (var i = 0; i <= 6; i++) {
        near(shaped.caretRect(i).x, x, 0.01, "caret " + i);
        x += hook.advances[i];
    }

    // A color or a link in a word doesn't move its letters : the runs of one font are shaped together
    var colored = create([{runs: ["AV", {text: "AV", color: "#c00"}, {text: "AV To", link: "x"}, " Wa Ty"]}],
        {size: 40, width: 2000});
    near(colored.lineInfo(0).width, shaped.lineInfo(0).width, 0.01, "Kerning between runs");
    Assert.equal(colored.styleAt(3).color, "#cc0000");

    // Features on a part of the text
    shaped.format(0, 6, {features: "kern 0"});
    var width = shaped.lineInfo(0).width;
    Assert(width > hook.width + 1 && width < hook.plain.width - 0.5, "Only AVAVAV lost its kerning : " + width);
    Assert.equal(shaped.styleAt(2).features, "kern 0");
    Assert.equal(shaped.styleAt(8).features, "");
    shaped.format(0, 6, {features: ""});
    near(shaped.lineInfo(0).width, hook.width, 0.01, "Kerned again");

    // fontFeatureSettings is the same style
    near(create(text, {size: 40, width: 2000, fontFeatureSettings: "kern 0"}).lineInfo(0).width, hook.plain.width, 0.01);
});

Tests.register("TextLayout ligatures : the caret stops between their letters", function() {
    var font = ligatureFont();

    if (!font) {
        // No font with a "fi" ligature on this system
        return;
    }

    var text = "fig find";
    var options = {font: font, size: 40, width: 2000};
    var layout = create(text, options);
    var hook = layout.__shape(text, options);

    Assert(hook.glyphs < text.length, "Two ligatures : " + hook.glyphs + " glyphs");
    near(layout.lineInfo(0).width, hook.width, 0.01);

    // One glyph for two letters : each has half of its width
    var c0 = layout.caretRect(0).x, c1 = layout.caretRect(1).x, c2 = layout.caretRect(2).x;
    near(c2 - c0, hook.advances[0], 0.01, "The ligature");
    near(c1 - c0, (c2 - c0) / 2, 0.01, "The caret in the middle of the ligature");
    Assert.equal(layout.moveCaret(0, "right").pos, 1);
    Assert.equal(layout.moveCaret(2, "left").pos, 1);
    Assert.equal(layout.hitTest(c1 + 1, 5).pos, 1);
    near(layout.selectionRects(1, 2)[0].width, (c2 - c0) / 2, 0.01, "Half of it selected");

    // Spaced letters aren't merged, as in CSS
    var apart = create(text, Object.assign({features: "liga 0, clig 0"}, options));
    var spaced = create(text, Object.assign({letterSpacing: 2}, options));
    Assert.equal(layout.__shape(text, Object.assign({features: "liga 0, clig 0"}, options)).glyphs, text.length,
        "No ligature with liga 0");
    near(spaced.lineInfo(0).width, apart.lineInfo(0).width + 2 * text.length, 0.01, "Letter spacing");
    near(spaced.caretRect(1).x, apart.caretRect(1).x + 2, 0.01);

    // unless the style asks for them
    var both = create(text, Object.assign({letterSpacing: 2, features: "liga"}, options));
    near(both.lineInfo(0).width, layout.lineInfo(0).width + 2 * text.length, 0.01, "Ligatures asked with spacing");

    // A word wider than its column is never cut inside a ligature
    var narrow = create("fififififififififififi", {font: font, size: 40, width: 100});
    Assert(narrow.lineCount > 2);
    lines(narrow).forEach(function(line) {
        Assert.equal(line.start % 2, 0, "A line starts with a ligature");
        Assert(line.width <= 100.01);
    });

    // A soft hyphen in it : the line breaks there, each part with its glyphs
    var word = "of\u00adfi\u00adcial";
    var whole = create(word, options);
    var cut = create(word, Object.assign({}, options, {width: whole.lineInfo(0).width - 10}));
    Assert.equal(whole.lineCount, 1);
    Assert.equal(cut.lineCount, 2);
    Assert.equal(cut.lineInfo(0).end, 6);
});

Tests.register("TextLayout graphemes : the caret takes a letter with its marks, a sequence of emojis", function() {
    var stops = function(text) {
        var layout = create(text, {width: 2000, size: 30});
        var out = [0], pos = 0;

        while (pos < text.length && out.length < 50) {
            pos = layout.moveCaret(pos, "right").pos;
            out.push(pos);
        }

        var back = [pos];

        while (pos > 0 && back.length < 50) {
            pos = layout.moveCaret(pos, "left").pos;
            back.push(pos);
        }

        Assert.equal(back.reverse().join(","), out.join(","), "The same stops backwards");

        // The caret never goes back
        for (var i = 1; i < out.length; i++) {
            Assert(layout.caretRect(out[i]).x >= layout.caretRect(out[i - 1]).x, "caret of " + out[i]);
        }

        return out.join(",");
    };

    // e + acute, a + diaeresis + macron, x
    Assert.equal(stops("e\u0301a\u0308\u0304x"), "0,2,5,6");
    // Man, woman, girl joined in a family, then x
    Assert.equal(stops("\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67x"), "0,8,9");
    // Thumbs up with a skin tone
    Assert.equal(stops("\ud83d\udc4d\ud83c\udffd!"), "0,4,5");
    // Two flags : pairs of regional indicators
    Assert.equal(stops("\ud83c\uddeb\ud83c\uddf7\ud83c\uddef\ud83c\uddf5."), "0,4,8,9");
    // Devanagari : a consonant and its vowel sign
    Assert.equal(stops("\u0915\u093f\u0924\u093e\u092c"), "0,2,4,5");
    // Thai : the vowels written above
    Assert.equal(stops("\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35"), "0,1,3,4,6");
    // A Hangul syllable written with its three jamos
    Assert.equal(stops("\u1112\u1161\u11ab\u1100"), "0,3,4");
    // A heart asked as an emoji (U+FE0F)
    Assert.equal(stops("\u2764\ufe0fa"), "0,2,3");

    // An accent takes no room : the font puts it on its letter
    var size = {width: 2000, size: 30};
    near(create("e\u0301e\u0301", size).lineInfo(0).width, create("ee", size).lineInfo(0).width, 0.5);
    near(create("e\u0301", size).caretRect(1).x, create("e\u0301", size).caretRect(2).x, 0.01,
        "Nothing between a letter and its accent");

    // The emojis of a sequence are one glyph, a skin tone changes the emoji it follows
    var one = create("\ud83d\udc68", size).lineInfo(0).width;
    Assert(one > 20, "An emoji : " + one);
    var family = create("\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67", size).lineInfo(0).width;
    Assert(family < one * 2, "A family is one glyph, not three : " + family + " and " + one);
    near(create("\ud83d\udc4d\ud83c\udffd", size).lineInfo(0).width, create("\ud83d\udc4d", size).lineInfo(0).width, 1);

    // The text of a script the font doesn't have : another font, shaped too
    var hindi = create("\u0928\u092e\u0938\u094d\u0924\u0947 abc", size);
    Assert(hindi.caretRect(6).x > 30, "Devanagari has a width : " + hindi.caretRect(6).x);
    var x = -1;
    for (var i = 0; i <= 10; i++) {
        Assert(hindi.caretRect(i).x >= x, "caret " + i);
        x = hindi.caretRect(i).x;
    }
});

Tests.register("TextLayout draws the marks on their letters", function() {
    var canvas = new Canvas(200, 120);
    var ctx = canvas.getContext("2d");
    var draw = function(text) {
        var layout = create(text, {size: 60, width: 190, color: "#000"});
        ctx.clearRect(0, 0, 200, 120);
        layout.draw(ctx, 10, 10);
        return layout;
    };

    var plain = draw("o");
    var width = plain.lineInfo(0).width;
    var letter = ink(ctx, 0, 0, 200, 120);
    Assert(letter > 200, "The letter is drawn : " + letter);

    // o with a circumflex and a tilde above it : more ink, all of it over the letter
    var marked = draw("o\u0302\u0303");
    // The width of the letter alone. Within 2 : a font that has no such marks leaves the whole cluster to
    // another one, whose "o" isn't as wide (Helvetica Neue, then Helvetica : 34.4 and 33.4 at this size),
    // where a mark that took room would add a quarter of the size
    near(marked.lineInfo(0).width, width, 2, "The marks take no room");
    Assert(ink(ctx, 0, 0, 200, 120) > letter * 1.15, "The marks are drawn");
    Assert.equal(ink(ctx, 10 + Math.ceil(width) + 6, 0, 100, 120), 0, "Nothing beside the letter");
    Assert.equal(ink(ctx, 0, 0, 4, 120), 0, "Nothing before the letter");

    // The outline has them too
    var bounds = marked.outline().getBounds();
    var plainBounds = create("o", {size: 60, width: 190}).outline().getBounds();
    Assert(bounds.top < plainBounds.top - 4, "The outline of the marks is above the letter : " + bounds.top + " and " + plainBounds.top);
    near(bounds.left, plainBounds.left, 3);
});

// }}}

// {{{ <ui-rich-text> (src/Embed/framework/ui/rich-text.js), driven by window.simulateMouse() and simulateKey()

const Elements = require("Elements");

const INSET = 10;
const STYLE = "width: 320, height: 240, fontFamily: 'sans-serif', fontSize: 14, color: '#000000', backgroundColor: '#ffffff'";

// The <ui-rich-text> of |nml| in the top left corner of the window, given to |callback| once laid out
function element(nml, callback) {
    var container = Elements.Create("section", {});
    container.style.position = "absolute";
    container.style.left = 0;
    container.style.top = 0;
    container.style.width = 320;
    container.style.height = 240;
    document.canvas.add(container);

    NML.CreateTree(nml, container, document.canvas.shadowRoot);

    setTimeout(function() {
        callback(container.getChildren()[0], container);
    }, 150);
}

// |steps| one after the other, a few frames apart (the mouse events are delivered by the frame)
function steps(list, end) {
    var i = 0;
    (function step() {
        if (i == list.length) {
            end();
            return;
        }
        try {
            list[i++]();
        } catch (e) {
            i = list.length;
            end(e);
            return;
        }
        setTimeout(step, 60);
    })();
}

// Ends an asynchronous test : the element is removed, and what a step threw is thrown again
function finish(container, next) {
    return function(error) {
        window.simulateKey("up", 16);
        container.removeFromParent();
        if (error) {
            throw error;
        }
        next();
    };
}

// Where the character |pos| is in the window (the element is in its corner)
function point(el, pos, upstream) {
    var r = el.layout.caretRect(pos, upstream);
    return {x: Math.ceil(INSET + r.x), y: Math.round(INSET + r.y + r.height / 2 - el.scrollOffset)};
}

function mouse(type, el, pos, upstream) {
    var p = point(el, pos, upstream);
    window.simulateMouse(type, p.x, p.y);
}

function key(code, mods) {
    window.simulateKey("press", code, mods || {});
}

const LEFT = 37, UP = 38, RIGHT = 39, DOWN = 40, HOME = 36, END = 35, BACKSPACE = 8, DELETE = 46, ENTER = 13;

Tests.registerAsync("RichText element reads its markup", function(next) {
    element('<ui-rich-text inset="10" style="' + STYLE + '">' +
        '<h2>Title here</h2>' +
        '<p align="justify">Some <b>bold</b> and <i>italic</i>\n   words with a <a href="https://example.org/x">link</a>.</p>' +
        'Loose text.' +
        '</ui-rich-text>', function(el, container) {
        var end = finish(container, next);

        steps([function() {
            var L = el.layout, text = el.plainText;

            Assert.equal(text, "Title here\nSome bold and italic words with a link.\nLoose text.");
            Assert(!el.value, "The markup isn't the value");
            near(L.styleAt(2).size, 14 * 1.55, 0.01, "Size of a h2");
            Assert.equal(L.styleAt(2).weight, 700);
            Assert.equal(L.styleAt(text.indexOf("bold") + 1).weight, 700);
            Assert.equal(L.styleAt(text.indexOf("and") + 1).weight, 400);
            Assert.equal(L.styleAt(text.indexOf("italic") + 1).italic, true);
            Assert.equal(L.styleAt(text.indexOf("Some")).align, "justify");
            Assert.equal(L.styleAt(text.indexOf("Loose")).features, "");

            var p = point(el, text.indexOf("link") + 2);
            Assert.equal(L.hitTest(p.x - INSET, p.y - INSET).link, "https://example.org/x");
            Assert.equal(L.width, 300, "The width of the element without its inset");
            Assert(L.lineCount >= 3);
        }], end);
    });
}, 3000);

Tests.registerAsync("RichText element selects with the mouse", function(next) {
    // Short enough to be all visible : a click on a line that is cut by the bottom scrolls it into view
    var first = words(45, 3), second = words(15, 5);

    element('<ui-rich-text inset="10" style="' + STYLE + '"><p>' + first + '</p><p>' + second + '</p></ui-rich-text>',
        function(el, container) {
        var end = finish(container, next);
        var L = el.layout;
        var a = L.lineInfo(1).start + 6, b = L.lineInfo(4).start + 20;
        var word = L.wordAt(L.lineInfo(2).start + 12);
        var selects = 0;

        el.on("select", function() { selects++; });

        steps([
            function() { mouse("click", el, a); },
            function() {
                Assert.equal(JSON.stringify(el.selection), JSON.stringify({start: a, end: a, anchor: a, focus: a}));
                Assert.equal(el.focused, true, "A click gives the focus");
                Assert.equal(selects, 1);
                mouse("dblclick", el, word[0] + 1);
            },
            function() {
                Assert.equal(el.selectedText, first.slice(word[0], word[1]), "A double click selects the word");
                Assert(!/\s/.test(el.selectedText));
            },
            // More than the time of a double click later
            function() {}, function() {}, function() {}, function() {}, function() {}, function() {}, function() {},
            function() { mouse("click", el, first.length + 10); },
            function() { mouse("click", el, first.length + 10); },
            function() { mouse("click", el, first.length + 10); },
            function() {
                Assert.equal(el.selectedText, second, "A triple click selects the paragraph");
            },
            function() {}, function() {}, function() {}, function() {}, function() {}, function() {}, function() {},
            // Downwards
            function() { mouse("down", el, a); },
            function() { mouse("move", el, b); },
            function() {
                Assert.equal(el.selection.anchor, a);
                Assert.equal(el.selection.focus, b, "The selection follows the mouse");
                mouse("up", el, b);
            },
            function() {
                Assert.equal(el.selectedText, first.slice(a, b));
                Assert(L.selectionRects(a, b).length >= 4, "A rectangle per line");
            },
            function() {}, function() {}, function() {}, function() {}, function() {}, function() {}, function() {},
            // Upwards
            function() { mouse("down", el, b); },
            function() { mouse("move", el, a); },
            function() { mouse("up", el, a); },
            function() {
                Assert.equal(el.selection.anchor, b);
                Assert.equal(el.selection.focus, a, "Upwards : the focus is before the anchor");
                Assert.equal(el.selectedText, first.slice(a, b));
            },
            function() {}, function() {}, function() {}, function() {}, function() {}, function() {}, function() {},
            // Shift + click moves the focus only
            function() { mouse("click", el, a); },
            function() {}, function() {}, function() {}, function() {}, function() {}, function() {}, function() {},
            function() {
                window.simulateKey("down", 16);
                mouse("click", el, b + 5);
            },
            function() {
                window.simulateKey("up", 16);
                Assert.equal(el.selection.anchor, a);
                Assert.equal(el.selection.focus, b + 5, "Shift + click extends the selection");
            }
        ], end);
    });
}, 8000);

Tests.registerAsync("RichText element selects with the keyboard", function(next) {
    var first = words(60, 11), second = words(30, 13);
    var buffer = null, stubbed = false;

    // The clipboard of the machine is left alone
    try {
        document.setPasteBuffer = function(text) { buffer = text; };
        stubbed = document.hasOwnProperty("setPasteBuffer");
    } catch (e) {}

    element('<ui-rich-text inset="10" style="' + STYLE + '"><p>' + first + '</p><p>' + second + '</p></ui-rich-text>',
        function(el, container) {
        var done = finish(container, next);
        var end = function(error) {
            delete document.setPasteBuffer;
            done(error);
        };
        var L = el.layout;
        var line = L.lineInfo(2), below = L.lineInfo(3);
        var start = line.start;
        var sel = function() { return [el.selection.anchor, el.selection.focus]; };

        steps([
            function() { mouse("click", el, start); },
            function() {
                Assert.equal(String(sel()), String([start, start]));

                key(RIGHT, {shift: true});
                key(RIGHT, {shift: true});
                key(RIGHT, {shift: true});
                Assert.equal(String(sel()), String([start, start + 3]), "Shift + right");
                key(LEFT, {shift: true});
                Assert.equal(String(sel()), String([start, start + 2]), "Shift + left");

                // A plain arrow leaves the selection by its side
                key(RIGHT);
                Assert.equal(String(sel()), String([start + 2, start + 2]));
                key(LEFT, {shift: true});
                key(LEFT);
                Assert.equal(String(sel()), String([start + 1, start + 1]));

                key(HOME);
                Assert.equal(String(sel()), String([start, start]), "Home");

                var word = L.wordAt(start);
                key(RIGHT, {ctrl: true});
                Assert.equal(el.selection.focus, L.moveCaret(start, "wordRight").pos, "Ctrl + right");
                Assert(el.selection.focus >= word[1]);
                key(LEFT, {ctrl: true});
                Assert.equal(String(sel()), String([start, start]), "Ctrl + left");

                key(RIGHT, {ctrl: true, shift: true});
                key(RIGHT, {ctrl: true, shift: true});
                Assert.equal(el.selectedText.trim().split(" ").length, 2, "Ctrl + Shift + right selects by word");
                Assert.equal(el.selection.anchor, start);

                key(END, {shift: true});
                Assert.equal(String(sel()), String([start, L.moveCaret(start, "lineEnd").pos]), "Shift + End");
                Assert.equal(el.selectedText.trim(), first.slice(line.start, line.end).trim(), "The line");

                key(HOME);
                key(RIGHT); key(RIGHT); key(RIGHT); key(RIGHT);
                var x = L.caretRect(start + 4).x;
                key(DOWN, {shift: true});
                Assert.equal(el.selection.anchor, start + 4);
                Assert(el.selection.focus >= below.start && el.selection.focus <= below.end, "Shift + down");
                near(L.caretRect(el.selection.focus).x, x, 8, "Under where it was");
                key(UP, {shift: true});
                key(UP, {shift: true});
                Assert(el.selection.focus < line.start, "Shift + up goes before the anchor");
                Assert.equal(el.selection.anchor, start + 4);
                Assert.equal(el.selection.start, el.selection.focus);

                key(END, {ctrl: true});
                Assert.equal(String(sel()), String([L.length, L.length]), "Ctrl + End");
                key(HOME, {ctrl: true, shift: true});
                Assert.equal(String(sel()), String([L.length, 0]), "Ctrl + Shift + Home");

                key(27);
                Assert.equal(el.hasSelection, false);

                key(65, {ctrl: true});
                Assert.equal(el.selectedText, first + "\n" + second, "Ctrl + A");

                if (stubbed) {
                    key(67, {ctrl: true});
                    Assert.equal(buffer, first + "\n" + second, "Ctrl + C");
                }

                // Not editable : nothing changes the text
                key(BACKSPACE);
                key(88, {ctrl: true});
                window.simulateText("x");
                Assert.equal(el.plainText, first + "\n" + second);
            }
        ], end);
    });
}, 5000);

Tests.registerAsync("RichText element edits its text", function(next) {
    element('<ui-rich-text editable="true" inset="10" value="Hello brave new world" style="' + STYLE + '"></ui-rich-text>',
        function(el, container) {
        var end = finish(container, next);
        var inputs = [];

        el.on("input", function(e) { inputs.push(e.value); });

        steps([
            function() {
                Assert.equal(el.plainText, "Hello brave new world");
                mouse("click", el, 5);
            },
            function() {
                Assert.equal(el.selection.focus, 5);

                window.simulateText("X");
                window.simulateText("Y");
                Assert.equal(el.plainText, "HelloXY brave new world");
                Assert.equal(el.value, "HelloXY brave new world", "The value follows");
                Assert.equal(el.selection.focus, 7);
                Assert.equal(inputs.length, 2);
                Assert.equal(inputs[1], "HelloXY brave new world");

                key(BACKSPACE);
                Assert.equal(el.plainText, "HelloX brave new world");
                key(DELETE);
                Assert.equal(el.plainText, "HelloXbrave new world");
                key(DELETE, {ctrl: true});
                Assert.equal(el.plainText, "HelloXnew world", "Ctrl + Delete removes a word");
                key(BACKSPACE, {ctrl: true});
                Assert.equal(el.plainText, "new world", "Ctrl + Backspace removes a word");
                Assert.equal(el.selection.focus, 0);

                // Typing replaces the selection
                key(RIGHT, {shift: true, ctrl: true});
                window.simulateText("old ");
                Assert.equal(el.plainText, "old world");

                key(ENTER);
                Assert.equal(el.plainText, "old \nworld", "Enter starts a paragraph");
                Assert.equal(el.layout.lineCount, 2);
                Assert.equal(el.layout.lineOf(el.selection.focus), 1);

                key(90, {ctrl: true});
                Assert.equal(el.plainText, "old world", "Ctrl + Z");
                key(90, {ctrl: true});
                Assert.equal(el.plainText, "new world");
                key(89, {ctrl: true});
                Assert.equal(el.plainText, "old world", "Ctrl + Y");
                key(90, {ctrl: true, shift: true});
                Assert.equal(el.plainText, "old \nworld", "Ctrl + Shift + Z");

                // Ctrl + B on a selection
                key(HOME, {ctrl: true});
                key(RIGHT, {shift: true, ctrl: true});
                key(66, {ctrl: true});
                Assert.equal(el.layout.styleAt(1).weight, 700, "Ctrl + B");
                Assert.equal(el.layout.styleAt(6).weight, 400);
                key(66, {ctrl: true});
                Assert.equal(el.layout.styleAt(1).weight, 400);

                // A value given from outside replaces everything
                el.value = "Another text";
            },
            function() {
                Assert.equal(el.plainText, "Another text");
                Assert.equal(el.selection.focus, 0);
            }
        ], end);
    });
}, 5000);

Tests.registerAsync("RichText element flows around a float that is dragged", function(next) {
    element('<ui-rich-text inset="10" style="' + STYLE + '"><p>' + words(120, 21) + '</p>' +
        '<section float="rect" margin="0" draggable="true" style="left: 110, top: 50, width: 80, height: 60, backgroundColor: \'#ff5500\'"></section>' +
        '</ui-rich-text>', function(el, container) {
        var end = finish(container, next);
        var L = el.layout;
        var float = null;
        var moves = 0;

        // The lines beside the float (in the text : without the inset) leave it alone
        var check = function(x, y, w, h) {
            var cut = 0;
            lines(L).forEach(function(line) {
                if (line.y + line.height <= y - INSET || line.y >= y + h - INSET) {
                    Assert.equal(line.pieces.length, 1, "A line away from the float is one piece");
                    return;
                }
                // A side too narrow for the next word stays empty
                cut += line.pieces.length == 2 ? 1 : 0;
                line.pieces.forEach(function(piece) {
                    Assert(piece.x + piece.width <= x - INSET + 0.01 || piece.x >= x + w - INSET - 0.01,
                        "Text beside the float, not under it");
                });
            });
            Assert(cut >= 2, "Lines are cut : " + cut);
        };

        el.on("floatmove", function() { moves++; });

        steps([
            function() {
                Assert.equal(el._floats.length, 1, "The child is a float");
                float = el._floats[0];
                Assert.equal([float.x, float.y, float.width, float.height].join(), "110,50,80,60");
                check(110, 50, 80, 60);
                window.simulateMouse("down", 150, 80);
            },
            function() { window.simulateMouse("move", 170, 110); },
            function() {
                Assert.equal([float.x, float.y].join(), "130,80", "The float follows the mouse");
                Assert.equal(float.el.left, 130);
                Assert.equal(float.el.top, 80);
                window.simulateMouse("move", 100, 140);
            },
            function() { window.simulateMouse("up", 100, 140); },
            function() {
                Assert.equal([float.x, float.y].join(), "60,110");
                Assert.equal(moves, 2);
                check(60, 110, 80, 60);
                Assert(L.layoutLines < L.lineCount, "The lines above the float were kept : " + L.layoutLines);
                Assert.equal(el.hasSelection, false, "Dragging a float selects nothing");

                el.removeFloat(float.el);
                L.layout();
                lines(L).forEach(function(line) { Assert.equal(line.pieces.length, 1); });
            }
        ], end);
    });
}, 5000);

Tests.registerAsync("RichText element scrolls with the wheel and while selecting", function(next) {
    var text = words(600, 31);

    element('<ui-rich-text inset="10" style="' + STYLE + '"><p>' + text + '</p></ui-rich-text>', function(el, container) {
        var end = finish(container, next);
        var L = el.layout;
        var start = L.lineInfo(3).start + 4;
        var visible = 0, scrolled = 0;

        steps([
            function() {
                Assert(el.maxScroll > 300, "More text than the element shows");
                Assert.equal(el.scrollOffset, 0);
                window.simulateMouse("wheel", 160, 120, 0, 90);
            },
            function() {},
            function() {
                Assert.equal(el.scrollOffset, 90, "The wheel scrolls the text");
                el.scrollTo(0);
                mouse("down", el, start);
            },
            function() {
                visible = L.hitTest(300, 240 - INSET).pos;
                // Under the element
                window.simulateMouse("move", 200, 300);
            },
            function() {}, function() {}, function() {}, function() {}, function() {},
            function() {
                scrolled = el.scrollOffset;
                Assert(scrolled > 20, "The text scrolls while the mouse is under it : " + scrolled);
                Assert.equal(el.selection.anchor, start);
                Assert(el.selection.focus > visible, "And the selection goes on");
            },
            function() {}, function() {},
            function() {
                Assert(el.scrollOffset > scrolled, "It keeps scrolling");
                // Back inside : it stops
                window.simulateMouse("move", 200, 120);
            },
            function() {},
            function() {
                scrolled = el.scrollOffset;
            },
            function() {}, function() {},
            function() {
                Assert.equal(el.scrollOffset, scrolled, "Inside, it doesn't scroll");
                window.simulateMouse("up", 200, 120);

                // The caret is kept in view
                key(END, {ctrl: true});
                Assert.equal(el.scrollOffset, el.maxScroll, "Ctrl + End shows the end");
                key(HOME, {ctrl: true});
                Assert.equal(el.scrollOffset, 0);
            }
        ], end);
    });
}, 6000);

// }}}

})();
