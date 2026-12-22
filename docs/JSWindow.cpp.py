# Copyright 2016 Nidium Inc. All rights reserved.
# Use of this source code is governed by a MIT license
# that can be found in the LICENSE file.

from dokumentor import *

NamespaceDoc( "Window", """Window class.

It is not possible to create an instance of this class. 'global.window' is already available.""",
    SeesDocs( "global|global.window|Window" ),
    NO_Examples,
    products=["Frontend"]
)

NamespaceDoc( "MouseEvent", "Class that describes mouse events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples
)

NamespaceDoc( "MouseDrag", "Class that describes drag events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples
)

NamespaceDoc( "WindowEvent", "Class that describes window events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples,
    section="Window"
)

NamespaceDoc( "TextInputEvent", "Class that describes textinput events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples
)

NamespaceDoc( "keyEvent", "Class that describes key events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples
)

NamespaceDoc( "NMLEvent", "Class that describes events.",
    SeesDocs( "global.window|NMLEvent|Window|WindowEvent|keyEvent|TextInputEvent|MouseEvent|DragEvent" ),
    NO_Examples
)

EventDoc( "Window._onready", "Function that is called when the window is ready.",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", "WindowEvent", NO_Default, IS_Obligated ) ]
)

EventDoc( "Window._onclose", "Function that is called when the window will be closed.",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", "WindowEvent", NO_Default, IS_Obligated ) ]
)

EventDoc( "Window._onassetready", """Function that is called when the window has loaded all the assets.""",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([("data", "string in utf8 encoding", "string"),
                                                    ("tag", "tag name", "string"),
                                                    ("id", "id of the object", "string")]), NO_Default, IS_Obligated ) ]
)

EventDoc( "Window._onfocus", "Function that is called when the window receives the focus.",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    NO_Params
)

EventDoc( "Window._onblur", "Function that is called when the window looses the focus.",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    NO_Params
)

EventDoc( "Window._onmouseleave", "Function that is called when the mouse leaves the window : no mouse event comes until it's back.",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    NO_Params
)

EventDoc( "Window._onmousewheel", """Function that is called when the window gets an mouse wheel event.""",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([("xrel", "x relative position", "integer"),
                                                    ("yres", "x relative position", "integer"),
                                                    ("x_pos", "x position", "integer"),
                                                    ("y_pos", "y position", "integer")
                                                    ]), NO_Default, IS_Obligated ) ]
)

for i in ["_onkeydown", "_onkeyup" ]:
    EventDoc( "Window." + i, """Function that is called when the window gets an  " + i + " event.""",
        SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
        NO_Examples,
        [ ParamDoc( "event", "EventMessage", ObjectDoc([ ("keyCode", "keycode used", "integer"),
                                                         ("location", "location used", "integer"),
                                                         ("altKey", "alt used", "boolean"),
                                                         ("ctrlKey", "ctrl used", "boolean"),
                                                         ("shiftKey", "shift used", "boolean"),
                                                         ("metaKey", "meta used", "boolean"),
                                                         ("spaceKey", "space used", "boolean"),
                                                         ("repeat", "repeating", "boolean") ]), NO_Default, IS_Obligated ) ]
    )

EventDoc( "Window._ontextinput", """function that is called when the window gets an  " + i + " event.""",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([("val", "value (utf8)", "string")]), NO_Default, IS_Obligated ) ]
)

EventDoc( "Window._ontextedit", """Function that is called while a text is composed : after a dead key (the accent that waits for its letter), or with an input method (Japanese, Chinese...).

The text isn't typed yet : it replaces the one of the previous call, and an empty text ends the composition. What is typed in the end comes in `_ontextinput`.""",
    SeesDocs( "Window._ontextinput|Window.setTextInputArea" ),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([("val", "The text being composed, empty when the composition ends", "string"),
                                                    ("start", "Where the caret is in this text, in characters", "integer"),
                                                    ("length", "How many characters are selected after it", "integer")]), NO_Default, IS_Obligated ) ]
)

EventDoc( "Window._onsystemtrayclick", """Function that is called when the window gets an  " + i + " event.""",
    SeesDocs( "Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([("id", "event id", "integer")]), NO_Default, IS_Obligated ) ]
)

for i in ["_onmousedown", "_onmouseup" ]:
    EventDoc( "Window." + i, """Function that is called when the window gets an  " + i + " event.""",
        SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
        NO_Examples,
        [ ParamDoc( "event", "EventMessage", ObjectDoc([ ("x_pos", "x position", "integer"),
                                                        ("y_pos", "y position", "integer"),
                                                        ("clientX", "client x position", "integer"),
                                                        ("clientY", "client y position", "integer"),
                                                        ("which", "mouse button", "integer") ]), NO_Default, IS_Obligated ) ]
    )

for i in ["_onFileDragEnter", "_onFileDragLeave", "_onFileDrag", "_onFileDragDrop" ]:
    EventDoc( "Window." + i, """function that is called when the window gets an  " + i + " event.  """,
        SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
        NO_Examples,
        [ ParamDoc( "event", "EventMessage", ObjectDoc([ ("x_pos", "x position", "integer"),
                                                        ("y_pos", "y position", "integer"),
                                                        ("clientX", "client x position", "integer"),
                                                        ("clientY", "client y position", "integer"),
                                                        ("files", "Array of filenames", "[string]") ]), NO_Default, IS_Obligated ) ]
    )

EventDoc( "Window._onmousemove", """function that is called when the window gets an  mousemovement event.""",
    SeesDocs( "global.window|Window|Window._onassetready|Window._onready|Window._onbeforeclose|Window._onfocus|Window._onblur|Window._onmousewheel|Window._onkeydown|Window._onkeyup|Window._ontextinput|Window._onsystemtrayclick|Window._onmousedown|Window._onmouseup|Window._onFileDragEnter|Window.onFileDragLeave|Window._onFileDrag|Window._onFileDrop|Window._onmousemove"),
    NO_Examples,
    [ ParamDoc( "event", "EventMessage", ObjectDoc([ ("x_pos", "x position", "integer"),
                                                        ("y_pos", "y position", "integer"),
                                                        ("xrel", "relative x position", "integer"),
                                                        ("yrel", "relative y position", "integer"),
                                                        ("clientX", "client x position", "integer"),
                                                        ("clientY", "client y position", "integer"),
                                                        ("files", "Array of filenames", "[string]") ]), NO_Default, IS_Obligated ) ]
)

topics = {"left": "integer", "top": "integer", "innerWidth": "integer", "innerHeight": "integer", "outerHeight": "integer", "title": "string" }
for i,typed in topics.items():
    FieldDoc( "Window." + i, "Set/Get the windows's " + i + " value.",
        SeesDocs( "'" + "|".join( topics.keys() )  + "'" ),
        NO_Examples,
        IS_Static, IS_Public, IS_ReadWrite,
        typed,
        NO_Default
    )

topics = { "cursor": "string", "titleBarColor": "integer", "titleBarControlOffsetX": "integer", "titleBarControlOffsetY": "integer" }
for i,typed in topics.items() :
    expl = ""
    if i == 'cursor':
        expl = "\nAllowed values are 'default'|'arrow'|'beam'|'text'|'pointer'|'grabbing'|'drag'|'hidden'|'none'|'col-resize'"
    FieldDoc( "Window." + i, "Set/Get the windows's " + i + " value.",
        SeesDocs( "'" +"|".join( topics.keys() )  + "'" ),
        NO_Examples,
        IS_Static, IS_Public, IS_ReadWrite,
        typed,
        NO_Default
    )

FunctionDoc( "Window.setSize", "Set the size of the window.",
    SeesDocs( "Window.center|Window.setPosition|Window.setSize" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "width", "The width to set to", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "heigth", "The heigth to set to", "integer", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.setTextInputArea", "Tells the system where the caret of the text being typed is : what an input method shows (the candidates of a composition, the emojis) is put next to it.",
    SeesDocs( "Window._ontextinput|Window._ontextedit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "x", "Left of the caret in the window", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "y", "Top of the caret in the window", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "width", "Width of the caret", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "height", "Height of the caret", "integer", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.startTextInput", """Says that a field text is typed in has the focus. Where the keyboard is on the screen (a touch screen) it comes, made for what the options say. With a keyboard, typed text always comes and this does nothing.""",
    SeesDocs( "Window.stopTextInput|Window.setTextInputState|Window.setTextInputLayout|Window._ontextinput" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "options", "What is typed", ObjectDoc([ ("type", "`text`, `email`, `url`, `tel`, `number`, `decimal`, `search` or `password`", "string"),
                                                       ("enterKey", "What the return key says : `enter`, `done`, `go`, `next`, `previous`, `search` or `send`", "string"),
                                                       ("autocapitalize", "`none`, `sentences`, `words` or `characters`", "string"),
                                                       ("autocorrect", "Whether the system corrects what is typed", "boolean"),
                                                       ("multiline", "Whether return makes a new line", "boolean")]), NO_Default, IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Window.keepSafeArea", """Keeps what the system covers at the top of the window (the status bar of a phone) out of the application, as the title bar of the framework is : the window the application sees starts under it, and `safeAreaInsets.top` is 0. The framework calls it for its applications unless the NML says `<application safearea="manual">`. Nothing changes where the system covers nothing.""",
    SeesDocs( "Window.safeAreaInsets|Window.contentTop" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "keep", "false gives the top of the window back to the application", "boolean", 'true', IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Window.stopTextInput", "Says that no field has the focus anymore : the keyboard of the screen goes.",
    SeesDocs( "Window.startTextInput" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FunctionDoc( "Window.setTextInputState", """Gives the system the field that has the focus as it is now. Where the system edits a copy of the field itself (its corrections, its input methods : iOS), the copy is this again.""",
    SeesDocs( "Window.startTextInput|Window._ontextselect" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "text", "The text of the field", "string", NO_Default, IS_Obligated ),
    ParamDoc( "selectionStart", "Start of its selection, in UTF-16 code units", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "selectionEnd", "End of its selection (its caret when it's the start)", "integer", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.setTextInputLayout", """Tells the system where the text of the field that has the focus is drawn. Where the system shows the caret and the selection itself, with its handles, its magnifier and its menu (iOS), it asks the paragraph where the text is, and the application doesn't draw them.""",
    SeesDocs( "Window.startTextInput|Window.setTextInputState" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "canvas", "The canvas of the field (null : not known)", "Canvas", NO_Default, IS_Obligated ),
    ParamDoc( "paragraph", "The paragraph that draws its text, whose offsets are the ones of the text", "Paragraph", NO_Default, IS_Obligated ),
    ParamDoc( "x", "Left of the paragraph in the canvas", "float", NO_Default, IS_Obligated ),
    ParamDoc( "y", "Top of the paragraph in the canvas", "float", NO_Default, IS_Obligated ),
    ParamDoc( "caretColor", "Color of the caret, 0xRRGGBBAA (the one of the system when it isn't given)", "integer", NO_Default, IS_Optional ) ],
    ReturnDoc( "True when the system draws the caret and the selection", "boolean" )
)

EventDoc( "Window._ontextselect", "Function that is called when the system selects in the field that has the focus : a correction, the caret moved on the keyboard of the screen.",
    SeesDocs( "Window.setTextInputState" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("start", "Start of the selection, in UTF-16 code units of the text given by `Window.setTextInputState`", "integer"),
                                                     ("end", "End of the selection", "integer")]), NO_Default, IS_Obligated ) ]
)

FieldDoc( "Window.openedURL", """The link the system gave the application to open (`nidium://...` on iOS : a link, or a QR code read by the camera of the phone), empty when there is none. It stays for an application that replaces this one with `document.run()` : who handles it sets it to an empty string.""",
    SeesDocs( "Window.openurl" ),
    [ExampleDoc( """if (window.openedURL.startsWith("nidium://notes/")) {
    openNote(window.openedURL);
    window.openedURL = "";
}""" )],
    IS_Static, IS_Public, IS_ReadWrite,
    "string",
    NO_Default
)

EventDoc( "Window.openurl", "Event fired when the system gives a link to open while the application runs.",
    SeesDocs( "Window.openedURL" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("url", "The link", "string")]), NO_Default, IS_Obligated ) ]
)

FieldDoc( "Window.colorScheme", """`dark` when the system is in its dark appearance, `light` otherwise : what `prefers-color-scheme` asks in a standard application. `NIDIUM_COLOR_SCHEME=dark` (or `light`) says it in the place of the system.""",
    SeesDocs( "Window.colorschemechange" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "string",
    NO_Default
)

EventDoc( "Window.colorschemechange", "Event fired when the appearance of the system becomes dark, or light.",
    SeesDocs( "Window.colorScheme" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("scheme", "`dark` or `light`", "string")]), NO_Default, IS_Obligated ) ]
)

FieldDoc( "Window.safeAreaInsets", """What the system covers at the edges of the window (the status bar, the camera, the bar to go home of a phone) : `{ top, right, bottom, left }`, in points. Zeros on a desktop. What `env(safe-area-inset-*)` gives in a standard application.""",
    SeesDocs( "Window.safeareachange" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "object",
    NO_Default
)

EventDoc( "Window.safeareachange", "Event fired when what the system covers at the edges of the window changes (the device was turned).",
    SeesDocs( "Window.safeAreaInsets" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("top", "Points covered at the top", "float"),
                                                     ("right", "Points covered on the right", "float"),
                                                     ("bottom", "Points covered at the bottom", "float"),
                                                     ("left", "Points covered on the left", "float")]), NO_Default, IS_Obligated ) ]
)

FieldDoc( "Window.keyboardRect", """Where the keyboard of the screen is, or goes while it moves : `{ x, y, width, height }` in the application, zeros when it isn't there (always, with a real keyboard).""",
    SeesDocs( "Window.keyboardchange|Window.keyboardResize" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "object",
    NO_Default
)

EventDoc( "Window.keyboardchange", "Event fired when the keyboard of the screen starts to come, to go or to change its size.",
    SeesDocs( "Window.keyboardRect|Window.keyboardResize" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("x", "Left of the keyboard once there", "float"),
                                                     ("y", "Top of the keyboard once there", "float"),
                                                     ("width", "Its width, 0 when it goes", "float"),
                                                     ("height", "Its height, 0 when it goes", "float"),
                                                     ("duration", "How long it takes to get there, in seconds", "float")]), NO_Default, IS_Obligated ) ]
)

FieldDoc( "Window.statusBarText", """The color of the text of the status bar of a phone : `dark` (for a light application), `light` (for a dark one) or `auto` (the one of the appearance of the system). Another text is ignored. Kept and read back on every platform, applied where the system has such a bar. `<statusbar>` in the `<meta>` of the NML says it from the start (`dark`, `light` or `hidden`).""",
    SeesDocs( "Window.statusBarHidden|Window.homeIndicatorHidden|Window.edgeGesturesDeferred|Window.safeAreaInsets" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "string",
    "auto"
)

FieldDoc( "Window.statusBarHidden", """The status bar of a phone is hidden : what it covered is the application's (`Window.safeAreaInsets`).""",
    SeesDocs( "Window.statusBarText|Window.safeAreaInsets" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "boolean",
    "false"
)

FieldDoc( "Window.homeIndicatorHidden", """The bar to go home of a phone hides itself a moment after the screen was last touched.""",
    SeesDocs( "Window.statusBarHidden|Window.edgeGesturesDeferred" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "boolean",
    "false"
)

FieldDoc( "Window.edgeGesturesDeferred", """A swipe from an edge of the screen of a phone goes to the application first, and to the system (home, notifications) only when it's done again. For a game.""",
    SeesDocs( "Window.homeIndicatorHidden|Window.finger" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "boolean",
    "false"
)

FunctionDoc( "Window.haptic", """Haptic feedback, on a phone : what the system plays for its own controls. An impact (`light`, `medium`, `heavy`, `soft`, `rigid`, with its intensity), a notification (`success`, `warning`, `error`) or `selection` ; or a pattern, an array of `{ time, duration, intensity, sharpness }` (seconds, and 0 to 1 ; a duration of 0 is a tap). Another kind throws.""",
    SeesDocs( "Window.finger" ),
    [ExampleDoc("""window.haptic("selection");
window.haptic("heavy", 0.6);
window.haptic([{ time: 0, intensity: 0.8 }, { time: 0.1, duration: 0.3, intensity: 0.4, sharpness: 0.2 }]);""")],
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "kind", "The feedback, or the events of a pattern", "string|[Object]", NO_Default, IS_Obligated ),
     ParamDoc( "intensity", "The intensity of an impact, 0 to 1", "float", 1, IS_Optional ) ],
    ReturnDoc( "true when it's played : false where there are no haptics (a desktop)", "boolean" )
)

FieldDoc( "Window.keyboardResize", """What the window does while the keyboard of the screen comes or goes : `animated` (its height follows the keyboard at each frame), `once` (it changes when the keyboard starts to move) or `none` (it doesn't : the keyboard is over the application, which reads `Window.keyboardRect`).""",
    SeesDocs( "Window.keyboardRect|Window.keyboardchange" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "string",
    "animated"
)

FunctionDoc( "Window.touch", """Gives the application a finger of a touch screen, as the system does, for tests : the `finger` event of the window, the mouse the first finger makes, and what scrolls under a finger that moves.""",
    SeesDocs( "Window.finger" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "phase", "`start`, `move`, `end` or `cancel`", "string", NO_Default, IS_Obligated ),
    ParamDoc( "id", "Which finger : any number, the same one from its start to its end", "integer", NO_Default, IS_Obligated ),
    ParamDoc( "x", "Where it is in the application, in points", "float", NO_Default, IS_Obligated ),
    ParamDoc( "y", "Where it is in the application, in points", "float", NO_Default, IS_Obligated ) ],
    NO_Returns
)

EventDoc( "Window.finger", """Event fired for each finger of a touch screen, at once. The first finger down is also the mouse (`mousedown`, `mouseup`... of the canvas under it, whose event says `touch`), and a finger that moves scrolls what scrolls under it. `preventDefault()` keeps the finger : on its start it makes no mouse and scrolls nothing, on a move it doesn't scroll. Setting `pan` to `x` or `y` on the start lets it scroll along that axis only.""",
    SeesDocs( "Window.touch" ),
    NO_Examples,
    [ParamDoc( "event", "Event object", ObjectDoc([ ("phase", "`start`, `move`, `end`, or `cancel` (the system took it : a gesture of its own, a call)", "string"),
                                                     ("id", "Which finger, from 1 : the same one from its start to its end", "integer"),
                                                     ("x", "Where it is in the application, in points", "float"),
                                                     ("y", "Where it is in the application, in points", "float")]), NO_Default, IS_Obligated ) ]
)

FunctionDoc( "Window.openURL", "Open an url in a new browser session.",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    [ParamDoc( "url", "The url to open", "string", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.exec", "Executes a command in the background.",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    [ParamDoc( "cmd", "The cmd with its arguments", "string", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.openApplication", """Starts another nidium, in its own window, running an NML. This application goes on.

Implemented on Windows for now (false elsewhere).""",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL" ),
    [ ExampleDoc( """window.openApplication("demos/hello/hello.nml");""" ) ],
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "path", "The NML, relative to the application (as File)", "string", NO_Default, IS_Obligated ) ],
    ReturnDoc( "true if the process was started", "boolean" )
)

FunctionDoc( "Window.openDirDialog", "Opens a directory selection dialog.",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    [CallbackDoc( "fn", "The callback function", [ParamDoc( "list", "List of the selected items", "[string]", NO_Default, IS_Obligated ) ] ) ],
    NO_Returns
)

FunctionDoc( "Window.openFileDialog", "Opens a file selection dialog.",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    [ParamDoc( "types", "list of allowed extensions or null", "[string]", NO_Default, IS_Obligated ),
      CallbackDoc( "fn", "The callback function", [ParamDoc( "list", "List of the selected items", "[string]", NO_Default, IS_Obligated ) ] ) ],
    NO_Returns
)

FunctionDoc( "Window.requestAnimationFrame", """Execute a callback for the next frame.

Frames follow the refresh rate of the display. An application that has nothing to draw doesn't get any: a callback that always asks for the next frame keeps the application drawing. The callbacks of a frame are called in the order they were registered.""",
    SeesDocs( "global.window|Window|Window.cancelAnimationFrame|Window.setFrame|global.performance" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ CallbackDoc( "fn", "The callback function", [ParamDoc( "timestamp", "Time of the frame in milliseconds (with decimals), on the clock of `performance.now()`. On macOS it is the time the frame will be displayed at, with regular steps (8.33ms at 120Hz); a longer step means that a refresh of the display was missed", "float", NO_Default, IS_Obligated ) ] ) ],
    ReturnDoc( "An id for Window.cancelAnimationFrame. The callbacks of a frame are called in the order they were asked", "integer" )
)

FunctionDoc( "Window.cancelAnimationFrame", "Cancels a callback given to Window.requestAnimationFrame, also from another callback of the same frame.",
    SeesDocs( "global.window|Window|Window.requestAnimationFrame" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "id", "What Window.requestAnimationFrame returned", "integer", NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.center", "Positions the window in the center.",
    SeesDocs( "global.window|Window|Window.center|Window.setPosition|Window.setSize" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FunctionDoc( "Window.center", "Positions the window in the center.",
    SeesDocs( "global.window|Window|Window.center|Window.setPosition|Window.setSize" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "x_pos", "X position", "integer", 0, IS_Obligated ),
     ParamDoc( "y_pos", "Y position", "integer", 0, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.notify", "Send a notification to the systemtray.",
    SeesDocs( "global.window|Window|Window.notify|Window.setSystemTray" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "title", "Title text", "string", NO_Default, IS_Obligated ),
     ParamDoc( "body", "Body text", "string", NO_Default, IS_Obligated ),
     ParamDoc( "sound", "Play sound", "boolean", 'false', IS_Optional ) ],
    NO_Returns
)

FunctionDoc( "Window.quit", "Quits this window instance.",
    SeesDocs( "global.window|Window|Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    NO_Params,
    NO_Returns
)

FunctionDoc( "Window.close", "Closes this window instance.",
    SeesDocs( "Window.exec|Window.openURL|Window.open|Window.close|Window.quit" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Slow,
    NO_Params,
    NO_Returns
)

FunctionDoc( "Window.notify", "Send a notification to the systemtray.",
    SeesDocs( "global.window|Window|Window.notify|Window.setSystemTray" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "config", "Systemtray", ObjectDoc([("icon", "Icon name", 'string'),
                                                    ("menu", "array of objects", ObjectDoc([('id', "identifier", "integer"),
                                                                                            ("title", "name", "string")], IS_Array))
                                                        ]), NO_Default, IS_Obligated ) ],
    NO_Returns
)

FunctionDoc( "Window.setFrame", "Execute a callback for the next frame.",
    SeesDocs( "global.window|Window|Window.requestAnimationFrame|Window.setFrame" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    [ ParamDoc( "x_pos", "x position", "integer|string", '0|center', IS_Obligated ),
      ParamDoc( "y_pos", "x position", "integer|string", '0|center', IS_Obligated ),
      ParamDoc( "hh", "? position", "integer", '0', IS_Obligated ),
      ParamDoc( "nn", "? position", "integer", '0', IS_Obligated ) ],
    NO_Returns
)

FieldDoc( "Window.canvas", "The main canvas instance.",
    SeesDocs( "global.window|Window|Canvas" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    'Canvas',
    NO_Default
)

NamespaceDoc( "Navigator", "Navigator/browser description.",
    SeesDocs("global.window|Window|Navigator|Window.navigator|Window.__nidium__"),
    [ExampleDoc("console.log(JSON.stringify(window.navigator));")]
)

navigator = {"language": ('string', "The systems language. Currently fixed on 'us-en'."),
            "vibrate": ('boolean', "Can this device vibrate (Currently fixed on 'false')."),
            "appName": ('string', "The browser name (currently fixed on 'nidium')."),
            "appVersion": ('string', "The browsers build version."),
            "platform": ('string', "The systems version ('Win32'|'iPhone Simulator'|'iPhone'|'Macintosh'|'Mac'|'MacOSX'|'FreeBSD'|'DragonFly'|'Linux'|'Unix'|'Posix'|'Unknown')."),
            "userAgent": ('string', 'The browser identification string.')
        }
for i, details in navigator.items():
    FieldDoc("Navigator." + i, "Details for this browser concerning: " + i + "\n" + details[1],
        SeesDocs("global.window|Window|Navigator|Window.navigator"),
        [ExampleDoc("console.log('" + i + " is now: ' +  window.navigator." + i + ");")],
        IS_Static, IS_Public, IS_Readonly,
        details[0],
        NO_Default
    )

FieldDoc("Window.navigator", "Details for this browser.",
    SeesDocs("global.window|Window|Navigator|Window.navigator|global.window"),
    [ExampleDoc("console.log(JSON.stringify(window.navigator));")],
    IS_Static, IS_Public, IS_Readonly,
    "Navigator",
    NO_Default
)

FieldDoc("Window.__nidium__", "Details for this browser's framework.",
    SeesDocs("global.window|Window|Navigator|Window.navigator|Window.__nidium__|global.window"),
    [ExampleDoc("console.log(JSON.stringify(window.navigator));")],
    IS_Static, IS_Public, IS_Readonly,
    ObjectDoc([("version", "The version of nidium", "string"),
                ("build", "The build identifier", "string"),
                ("revision", "The revision identifier", "string")]),
    NO_Default
)

FunctionDoc( "Window.setTitleBarArea", """Set the part of a custom title bar that drags the window.

Only for an application with `<titlebar>custom</titlebar>` in its `<meta>`: the window keeps its frame and the behaviors of the system (shadow, snap, double click, menu), but has no title bar, the application draws its own.
The top `height` pixels of the window drag it, but the rectangles of `exclude` (the buttons of the bar), which get the mouse events as the rest of the window.
Give it again when the layout changes (a resize).""",
    SeesDocs( "Window.customTitleBar|Window.minimize|Window.maximize|Window.restore|Window.maximized" ),
    [ExampleDoc( """// A bar of 44 pixels, with a close button on its right
var close = { left: window.innerWidth - 40, top: 7, width: 30, height: 30 };
window.setTitleBarArea(44, [close]);""" )],
    IS_Static, IS_Public, IS_Fast,
    [ParamDoc( "height", "Height of the title bar, from the top of the window", "integer", NO_Default, IS_Obligated ),
     ParamDoc( "exclude", "Rectangles of the bar that don't drag the window: `{left, top, width, height}`, in pixels of the window", "array", "[]", IS_Optional ) ],
    NO_Returns
)

for name, what in [("minimize", "Minimize the window."),
                   ("maximize", "Maximize the window."),
                   ("restore", "Restore the window, maximized or minimized, to its size.")]:
    FunctionDoc( "Window." + name, what,
        SeesDocs( "Window.minimize|Window.maximize|Window.restore|Window.maximized" ),
        NO_Examples,
        IS_Static, IS_Public, IS_Fast,
        NO_Params,
        NO_Returns
    )

FunctionDoc( "Window.keepResponsive", """Tells the system that the application is alive while its loop is held (a debugger paused in JavaScript), without handling any event: Windows marks as not responding a window that doesn't look at its messages for 5 seconds. Does nothing on the other systems.""",
    SeesDocs( "WebSocketServer.pump|NidiumDocument.inFrame" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Fast,
    NO_Params,
    NO_Returns
)

FieldDoc( "Window.maximized", "Whether the window is maximized.",
    SeesDocs( "Window.maximize|Window.restore" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "boolean",
    NO_Default
)

FieldDoc( "Window.customTitleBar", "Whether the application draws the title bar (`<titlebar>custom</titlebar>` in its `<meta>`, Windows only for now).",
    SeesDocs( "Window.setTitleBarArea" ),
    NO_Examples,
    IS_Static, IS_Public, IS_Readonly,
    "boolean",
    NO_Default
)

FieldDoc( "Window.contentTop", """Height of the title bar the framework draws above the application (`<titlebar>nidium</titlebar>`, what a window has on Windows unless its `<meta>` says otherwise), 0 when the window has no such bar.

The application is the part of the window under the bar, as with a title bar of the system: `innerHeight` and the `resize` event give the height of that part, the mouse events, `Window.simulateMouse` and the places of the canvases (`__top`, `getVisibleRect()`, a canvas with `position: "absolute"`) are relative to it. A canvas added at (0, 0) with the size of the window is therefore under the bar, not behind it.
`document.getScreenData()` gives that part of the window too; `Window.captureWindow` gives the whole window, with the bar.
The framework sets it, before the scripts of the application run. `Window.setTitleBarArea` is always from the top of the window.""",
    SeesDocs( "Window.customTitleBar|Window.setTitleBarArea|Window.innerHeight" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "integer",
    "0"
)

FieldDoc( "Window.backdrop", """What the pixels the application leaves transparent show (Windows): "acrylic", "mica" (Windows 11, acrylic on Windows 10), "blur", "transparent" (the desktop) or "none".
Also `<backdrop>` in the `<meta>` of the application. Throws if the system doesn't support it.""",
    SeesDocs( "Window.cornerRadius|Window.customTitleBar" ),
    [ExampleDoc( """window.backdrop = "acrylic";
document.getElementById("app").style.backgroundColor = "rgba(14, 16, 26, 0.6)";""" )],
    IS_Static, IS_Public, IS_ReadWrite,
    "string",
    "none"
)

FieldDoc( "Window.cornerRadius", """Radius of the rounded corners of the window, in pixels (Windows). Also `<radius>` in the `<meta>` of the application.
Windows 11 rounds the window itself; on Windows 10 the corners are cut, without antialiasing, and the window has no shadow.""",
    SeesDocs( "Window.backdrop|Window.customTitleBar" ),
    NO_Examples,
    IS_Static, IS_Public, IS_ReadWrite,
    "integer",
    "0"
)
