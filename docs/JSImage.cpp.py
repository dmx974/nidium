# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

ClassDoc( "Image", "Image handling.",
    [SeeDoc( "Canvas.drawImage" ) ],
    [ExampleDoc( """var img = new Image();
var c = new Canvas(200, 200);
var ctx = c.getContext("2d");

document.canvas.add(c);

img.addEventListener("load", function() {
    ctx.drawImage(img, 0, 0);
});

img.addEventListener("error", function(ev) {
    console.log(ev.error);
});

img.src = "http://www.example.com/image.png";""")],
    NO_Extends,
    NO_Inherrits,
    products=["Frontend"]
)

FieldDoc( "Image.height", "Height of the image in pixels.",
    SeesDocs( "Image.src|Image.heigth|Image.width" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "Image.width", "Width of the image in pixels.",
    SeesDocs( "Image.src|Image.heigth|Image.width" ),
    NO_Examples,
    IS_Dynamic, IS_Public, IS_Readonly,
    "integer",
    NO_Default
)

FieldDoc( "Image.src", """What to load: the path or the URL of an image file, a `File`, or the encoded bytes of an image (an `ArrayBuffer`, a typed array or a `DataView`: PNG, JPEG, WebP, GIF, BMP, SVG...).

The bytes are copied, and the `load` or `error` event is fired later, as for a path. Giving another value before the event replaces what was being loaded.

`null` gives the pixels back at once: a picture that was only read to make a texture of it holds them until the image is collected otherwise, and the next ones wait for the room (256 MB of decoded pixels, then a picture is decoded by its first draw).

Reading `src` gives the path, or `undefined` for bytes.""",
    SeesDocs( "Image.src|Image.heigth|Image.width" ),
    [ExampleDoc( """var bytes = File.readSync("logo.png");   // an ArrayBuffer
var img = new Image();
img.onload = function() {
    console.log(img.width + "x" + img.height);
};
img.src = bytes;""")],
    IS_Dynamic, IS_Public, IS_ReadWrite,
    "string|File|ArrayBuffer|ArrayBufferView|null",
    "unknown"
)

ConstructorDoc( "Image", "Image loader.",
    NO_Sees,
    NO_Examples,
    NO_Params,
    ReturnDoc( "Image object", "Image" )
)

EventDoc( "Image.load", "Event triggered when the image is loaded.",
    NO_Sees,
    [ExampleDoc(""" var img = new Image();
img.addEventListener("load", function() {
    console.log("Image loaded ! ");
});
img.src = "http://www.example.com/image.png";""")],
    [ParamDoc( "event", "Event object", ObjectDoc([]), NO_Default, IS_Obligated ) ]
)

EventDoc( "Image.error", "Event triggered when an error happen during the loading of the image.",
    NO_Sees,
    [ExampleDoc(""" var img = new Image();
img.addEventListener("error", function() {
    console.log("Image loaded ! ");
});
img.src = "http://www.example.com/file_that_does_not_exist.png";""")],
    [ParamDoc( "event", "Event object", ObjectDoc([
            ("error", "Description of the error", "string")
        ]), NO_Default, IS_Obligated)
    ]
)

