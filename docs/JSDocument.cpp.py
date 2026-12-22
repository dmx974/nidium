# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

NamespaceDoc( "NidiumDocument", """Document class.

It is not possible to create an instance of this class. 'global.document' is already available.""",
    SeesDocs( "Window|Canvas|NidiumDocument|global.document|global.window" ),
    NO_Examples,
    products=["Server"]
)

FunctionDoc( "NidiumDocument.parse", "Parses a NML string and sets this as a document.",
    SeesDocs( "global.document|NidiumDocument.parse|NidiumDocument.loadFont" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "ast", "A NML string", "string", NO_Default, IS_Obligated ) ],
    ReturnDoc( "A document instance", "NidiumDocument" )
)

FunctionDoc( "NidiumDocument.getCanvasById", "Select an canvas element for further manipulation.",
    SeesDocs("global.document|NidiumDocument.getScreenData|NidiumDocument.getCanvasById" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "id", "Canvas identifier", "string", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The selected element or null", "Canvas", nullable=True )
)

FunctionDoc( "NidiumDocument.getCanvasAt", """The canvas an event of the mouse at a point of the application would be given first : the topmost one that shows there and takes the events of the mouse. Asked at once, from where the canvases were at the last frame.""",
    SeesDocs("global.document|NidiumDocument.getCanvasById" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "x", "Horizontal position in the application, in points", "float", NO_Default, IS_Obligated ),
      ParamDoc( "y", "Vertical position in the application, in points", "float", NO_Default, IS_Obligated ) ],
    ReturnDoc( "The canvas that is there or null", "Canvas", nullable=True )
)

FunctionDoc( "NidiumDocument.getScreenData", "Provides information about an canvas object.",
    SeesDocs("global.document|NidiumDocument.getScreenData|NidiumDocument.getCanvasById" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "element", "Canvas instance", "Canvas", NO_Default, IS_Obligated ) ],
    ReturnDoc( "dimensions", ObjectDoc([("width", "The width", "integer"),
                                        ("height", "The height", "integer"),
                                        ("data", "The content", "ArrayBuffer")]))
)

FunctionDoc( "NidiumDocument.getFrameStats", """Counts the frames since the application started.

A frame is run when something may have changed (some JavaScript ran, an event arrived, a `requestAnimationFrame()` callback waits), but the window is only drawn if what it displays changed: `drawn` doesn't change while the JavaScript that runs changes nothing that is visible.

A frame that is drawn only draws the parts of the window that changed: `partial` counts these frames and `pixels` what all the frames drew, in device pixels. With OpenGL the window is drawn in an image that keeps what was drawn (`windowBytes`), copied to the window at each frame drawn; `NIDIUM_NO_WINDOW_IMAGE=1` draws in the window instead, entirely each time.""",
    SeesDocs( "global.document|NidiumDocument.getScreenData|NidiumDocument.showFPS" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "counters", ObjectDoc([("frames", "The frames that were run", "integer"),
                                      ("drawn", "The ones of them that drew the window", "integer"),
                                      ("partial", "The ones of them that only drew a part of the window", "integer"),
                                      ("pixels", "The pixels drawn by all the frames", "integer"),
                                      ("mismatches", "With `NIDIUM_VERIFY_REDRAW=1`: the frames whose window wasn't the one a full redraw gives", "integer"),
                                      ("surfaces", "The surfaces of the canvases (the ones of the canvases destroyed less than 2 seconds ago included)", "integer"),
                                      ("surfacesUsed", "The ones of them that belong to a canvas", "integer"),
                                      ("surfaceBytes", "An estimate of their memory: 4 bytes per pixel, 40 more with multisampling", "integer"),
                                      ("windowBytes", "OpenGL: the bytes of the image the window is drawn in (4 per pixel, no stencil until Skia needs one), 0 with Metal or `NIDIUM_NO_WINDOW_IMAGE=1`", "integer")]))
)

FunctionDoc( "NidiumDocument.getMemoryStats", """The memory of the application: the JavaScript heap, the surfaces of the canvases, and what each canvas with a context owns.

A canvas of the framework records what is drawn on it, without surface (see `Canvas.ownSurface`), until something needs its pixels: `reason` tells what it was. The record of a canvas that costs to draw again is kept as an image (`cached`) while it doesn't change. The sizes of the surfaces are estimates: 4 bytes per pixel, 40 more with multisampling; a WebGL canvas gives the one of its framebuffer (color, depth and stencil: 8 bytes per sample, and the texture that is composed: 4 bytes per pixel). The inspector shows it in its Memory view.""",
    SeesDocs( "global.document|NidiumDocument.getFrameStats|NidiumDocument.getFrameRecords" ),
    [ExampleDoc("""var m = document.getMemoryStats();
console.log((m.heap / 1048576).toFixed(1) + " MB of JS heap, " + m.surfaces + " surfaces");
m.canvases.forEach(function(c) {
    console.log(c.idx, c.type, c.width + "x" + c.height, c.recording ? "records" : c.reason, c.surface + c.record + c.cached);
});""")],
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "memory", ObjectDoc([("heap", "The bytes of the JavaScript heap", "integer"),
                                    ("gcNumber", "The garbage collections since the start", "integer"),
                                    ("surfaces", "The surfaces of the canvases (the ones of the canvases destroyed less than 2 seconds ago included)", "integer"),
                                    ("surfacesUsed", "The ones of them that belong to a canvas", "integer"),
                                    ("surfaceBytes", "An estimate of their memory", "integer"),
                                    ("canvases", "Each canvas with a context: `idx` (`Canvas.idx`), `type` (`\"2d\"` or `\"webgl\"`), `width` and `height` (device pixels), `surface` (bytes, 0 while it records), `samples`, `recording`, `record` (bytes of what it recorded, once composed), `cached` (bytes of the image of its record) and `reason`: why it has a surface (`\"own surface\"`, `\"window\"`, `\"pixels read\"`, `\"pixels written\"`, `\"blend mode\"`, `\"shader\"`, `\"clear() of a clipped part\"`, `\"clearRect() of a part\"`, `\"drawn over without clear()\"`, `\"used as an image\"`, `\"ownSurface = true\"`, `\"framebuffer\"` for WebGL, `\"\"` while it records)", "Array")]))
)

FunctionDoc( "NidiumDocument.getPasteBuffer", "Get the content of the paste buffer.",
    SeesDocs( "global.document|NidiumDocument.getPasteBuffer|NidiumDocument.setPasteBuffer" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "content", "PasteBuffer text", "string", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "NidiumDocument.setPasteBuffer", "Set the content of the paste buffer.",
    SeesDocs( "global.document|NidiumDocument.getPasteBuffer|NidiumDocument.setPasteBuffer" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "Paste buffer contents", "string")
)

FunctionDoc( "NidiumDocument.showFPS", "Display the number of frames per second.",
    SeesDocs( "global.document|NidiumDocument.showFPS|NidiumDocument.run" ),
    [ExampleDoc("""var canvas = new Canvas(200, 100);
var ctx = canvas.getContext("2d");
document.showFPS(true);
""")],
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "show", "Show it or hide it", "boolean", "false", IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "NidiumDocument.run", "Run another application in the place of this one, in the same window. `document.back()` comes back to this one.",
    SeesDocs( "global.document|NidiumDocument.showFPS|NidiumDocument.run" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "location", "Its NML, relative to the directory of this application", "string", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "NidiumDocument.back", "Go back to the application that ran this one with `document.run()`, in the same window. That application starts again, from its beginning.",
    SeesDocs( "NidiumDocument.run|NidiumDocument.canGoBack" ),
    [ExampleDoc("""if (!document.back()) {
    console.log("Nothing ran this application");
}""", run_code=False)],
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "False when no application ran this one", "boolean" )
)

FunctionDoc( "NidiumDocument.canGoBack", "Whether another application ran this one with `document.run()`: whether `document.back()` has somewhere to go.",
    SeesDocs( "NidiumDocument.run|NidiumDocument.back" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    ReturnDoc( "True if it can go back", "boolean" )
)

FieldDoc( "NidiumDocument.inFrame", """Whether a frame is running: its `requestAnimationFrame()` callbacks, the layout, the events of the canvases or the `paint()` of the elements. A debugger paused there must not change the tree of the canvases.""",
    SeesDocs( "Window.keepResponsive" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "boolean",
    NO_Default
)

FieldDoc( "NidiumDocument.stylesheet", "The Native Style sheet (NSS) that belongs to this document.",
    SeesDocs( "global.document|NidiumDocument.parse|NidiumDocument.stylesheet|NidiumDocument.loadFont" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    ObjectDoc([]),
    NO_Default
)

FunctionDoc( "NidiumDocument.loadFont", "Load a certain font.",
    SeesDocs( "global.document|NidiumDocument.parse|NidiumDocument.loadFont" ),
    [ExampleDoc("""document.loadFont({
    file: "private://assets/fonts/onesize.ttf",
    name: "OneSize"
});
"""), ExampleDoc("""document.loadFont({
    file : "private://modules/fontawesome/fontawesome.ttf",
    name : "fontAwesome"
});""")],
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "name", "Fontname or font filename", "string", NO_Default, IS_Obligated ) ],
    ReturnDoc( "success", "boolean" )
)

