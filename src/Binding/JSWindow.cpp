/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSWindow.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <strings.h>
#include <math.h>
#include <sys/stat.h>

#include <algorithm>
#include <cmath>
#include <vector>

#include "Binding/JSFile.h"
#include "Binding/JSUtils.h"

#include "Interface/SystemInterface.h"
#include "Interface/UIInterface.h"

#include "Core/Path.h"
#include "Core/Utils.h"
#include "Frontend/Context.h"
#include "Frontend/InputHandler.h"
#include "Graphics/Image.h"
#include "Graphics/SkiaContext.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSImage.h"
#include "Binding/JSCanvas2DContext.h"

#include "include/core/SkBitmap.h"
#include "include/core/SkCanvas.h"
#include "include/core/SkData.h"
#include "include/core/SkPaint.h"
#include "include/core/SkStream.h"
#include "include/core/SkSurface.h"
#include <zlib.h>
#include "include/encode/SkPngEncoder.h"

using Nidium::Frontend::NML;
using Nidium::Frontend::NMLTag;
using Nidium::Frontend::Context;
using Nidium::Frontend::InputEvent;
using Nidium::Graphics::Image;
using Nidium::Graphics::SkiaContext;
using Nidium::Graphics::CanvasHandler;
using namespace Nidium::Interface;

namespace Nidium {
namespace Binding {

// {{{ Preamble
static JSClass MouseEvent_class = { "MouseEvent", 0};
static JSClass DragEvent_class = { "DragEvent", 0};
static JSClass TextEvent_class = { "TextInputEvent", 0};
static JSClass KeyEvent_class = { "KeyEvent", 0};
static JSClass NMLEvent_class = { "NMLEvent", 0};

/*
    Where the area of the application starts in the window : what JS gets and
    gives is relative to it (see Frontend::Context::getContentTop()), the
    events and the canvases are in the coordinates of the window
*/
static inline int ContentTop(JSContext *cx)
{
    return Context::GetObject<Frontend::Context>(cx)->getContentTop();
}

/* |y|, in the window, is in the title bar the framework draws above the application */
static inline bool OverTitleBar(JSContext *cx, int y)
{
    int top = ContentTop(cx);

    return top > 0 && y < top;
}

// }}}

// {{{ Implementation
/*
    The window is the global object, whose class has the tracer of the
    engine : its listeners are traced as roots instead.
*/
static void JSWindow_TraceEvents(JSTracer *trc, void *data)
{
    static_cast<JSWindow *>(data)->traceEvents(trc);
}

JSWindow::~JSWindow()
{
    if (m_Dragging) {
        /* cleanup drag files */
    }

    if (m_Cx) {
        JS_RemoveExtraGCRootsTracer(m_Cx, JSWindow_TraceEvents, this);
    }
};

void JSWindow::onReady(JS::HandleObject layout)
{
    JS::RootedValueArray<1> arg(m_Cx);

    if (layout) {
        JS::RootedObject rlayout(m_Cx, layout);
        arg[0].setObjectOrNull(rlayout);
    } else {
        JS::RootedObject lobj(m_Cx, JS::NewArrayObject(m_Cx, 0));
        arg[0].setObjectOrNull(lobj);
    }
    JS::RootedObject obj(m_Cx, m_Instance);
    JS::RootedValue onready(m_Cx);
    if (JS_GetProperty(m_Cx, obj, "_onready", &onready) && onready.isObject()
        && JS::IsCallable(&onready.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, obj, onready, arg, &rval);
    }
}

bool JSWindow::onClose()
{
    JS::RootedValue onclose(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_onbeforeclose", &onclose)
        && onclose.isObject()
        && JS::IsCallable(&onclose.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, obj, onclose, JS::HandleValueArray::empty(),
                             &rval);

        return (rval.isUndefined() || rval.toBoolean());
    }

    return true;
}

void JSWindow::assetReady(const NMLTag &tag)
{
#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE)

    JSContext *cx = m_Cx;
    JS::RootedValueArray<1> jevent(cx);

    JS::RootedObject event(cx, JS_NewObject(cx, &NMLEvent_class));
    jevent[0].set(JS::ObjectValue(*event));

    JS::RootedValue onassetready(cx);
    JS::RootedObject obj(cx, m_Instance);

    if (JS_GetProperty(cx, obj, "_onassetready", &onassetready)
        && onassetready.isObject()
        && JS::IsCallable(&onassetready.toObject())) {

        JS::RootedString tagStr(cx, JSUtils::NewString(cx, (const char *)tag.tag));
        JS::RootedString idStr(cx, JSUtils::NewString(cx, (const char *)tag.id));
        JS::RootedString dataStr(
            cx, JSUtils::NewStringWithEncoding(cx, (const char *)tag.content.data,
                                               tag.content.len, "utf8"));
        EVENT_PROP("tag", tagStr);
        EVENT_PROP("id", idStr);
        EVENT_PROP("data", dataStr);        

        JS::RootedValue rval(cx);
        JSUtils::CallFunctionValue(cx, event, onassetready, jevent, &rval);
    }
#undef EVENT_PROP
}

void JSWindow::windowFocus()
{
    JS::RootedValue onfocus(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_onfocus", &onfocus) && onfocus.isObject()
        && JS::IsCallable(&onfocus.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, nullptr, onfocus,
                             JS::HandleValueArray::empty(), &rval);
    }
}

void JSWindow::windowBlur()
{
    JS::RootedValue onblur(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_onblur", &onblur) && onblur.isObject()
        && JS::IsCallable(&onblur.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, nullptr, onblur,
                             JS::HandleValueArray::empty(), &rval);
    }
}

/* The mouse left the window, or went to the part of the title bar that drags it */
void JSWindow::windowMouseLeave()
{
    /* The real mouse left the window while simulateMouse() drives the application */
    if (this->realMouseIgnored()) {
        return;
    }

    JS::RootedValue cb(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_onmouseleave", &cb) && cb.isObject()
        && JS::IsCallable(&cb.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, nullptr, cb,
                             JS::HandleValueArray::empty(), &rval);
    }
}

void JSWindow::mouseWheel(int xrel, int yrel, int x, int y)
{
    /* Not the application (see mouseClick()) */
    if (OverTitleBar(m_Cx, y)) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY)


    /* Only the "wheel" event of the window : the canvases get the wheel as
       "scroll" events (kScroll_type, see UIInterface) */
    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &MouseEvent_class));
    JS::RootedValue xrelv(m_Cx, JS::Int32Value(xrel));
    JS::RootedValue yrelv(m_Cx, JS::Int32Value(yrel));
    JS::RootedValue xv(m_Cx, JS::Int32Value(x));
    JS::RootedValue yv(m_Cx, JS::Int32Value(y - ContentTop(m_Cx)));
    EVENT_PROP("xrel", xrelv);
    EVENT_PROP("yrel", yrelv);
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedObject obj(m_Cx, m_Instance);
    JS::RootedValue onwheel(m_Cx);
    if (JS_GetProperty(m_Cx, obj, "_onmousewheel", &onwheel)
        && onwheel.isObject()
        && JS::IsCallable(&onwheel.toObject())) {

        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, event, onwheel, jevent, &rval);
    }

    /* window.on("wheel", fn) / addEventListener, next to the _onmousewheel callback */
    {
        JS::RootedValue evv(m_Cx, JS::ObjectValue(*event));
        this->fireJSEvent("wheel", &evv);
    }

/*
    JS::RootedObject obje(cx, JSEvents::CreateEventObject(m_Cx));
    this->fireJSEvent("wheel", JS::ObjectValue(*obje));
    */

#undef EVENT_PROP
}

void JSWindow::keyupdown(
    int keycode, int mod, int state, int repeat, int location)
{
#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE)


    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &KeyEvent_class));
    JS::RootedValue keyV(m_Cx, JS::Int32Value(keycode));
    JS::RootedValue locationV(m_Cx, JS::Int32Value(location));
    JS::RootedValue alt(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Alt)));
    JS::RootedValue ctl(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Control)));
    JS::RootedValue shift(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Shift)));
    JS::RootedValue meta(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Meta)));
    JS::RootedValue space(m_Cx, JS::BooleanValue(keycode == 32));
    JS::RootedValue rep(m_Cx, JS::BooleanValue(!!(repeat)));
    EVENT_PROP("keyCode", keyV);
    EVENT_PROP("location", locationV);
    EVENT_PROP("altKey", alt);
    EVENT_PROP("ctrlKey", ctl);
    EVENT_PROP("shiftKey", shift);
    EVENT_PROP("metaKey", meta);
    EVENT_PROP("spaceKey", space);
    EVENT_PROP("repeat", rep);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedObject obj(m_Cx, m_Instance);
    JS::RootedValue onkeyupdown(m_Cx);
    if (JS_GetProperty(m_Cx, obj, (state ? "_onkeydown" : "_onkeyup"),
                       &onkeyupdown)
        && onkeyupdown.isObject()
        && JS::IsCallable(&onkeyupdown.toObject())) {

        JS::RootedValue rval(m_Cx);

        JSUtils::CallFunctionValue(m_Cx, event, onkeyupdown, jevent, &rval);
    }
#undef EVENT_PROP
}

#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)
/*
    The text being composed : |start| is where its caret is and |length| what
    is selected after it, in characters (-1 when the system doesn't tell)
*/
void JSWindow::textEdit(const char *data, int start, int length)
{

    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &TextEvent_class));
    JS::RootedString str(
        m_Cx, JSUtils::NewStringWithEncoding(m_Cx, data, strlen(data), "utf8"));
    EVENT_PROP("val", str);
    EVENT_PROP("start", start);
    EVENT_PROP("length", length);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedValue ontextedit(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_ontextedit", &ontextedit)
        && ontextedit.isObject()
        && JS::IsCallable(&ontextedit.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, event, ontextedit, jevent, &rval);
    }
}

void JSWindow::textInput(const char *data)
{

    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &TextEvent_class));
    JS::RootedString str(
        m_Cx, JSUtils::NewStringWithEncoding(m_Cx, data, strlen(data), "utf8"));
    EVENT_PROP("val", str);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedValue ontextinput(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_ontextinput", &ontextinput)
        && ontextinput.isObject()
        && JS::IsCallable(&ontextinput.toObject())) {
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, event, ontextinput, jevent, &rval);
    }

    /* window.on("textinput", fn) / addEventListener, next to the _ontextinput callback */
    {
        JS::RootedValue evv(m_Cx, JS::ObjectValue(*event));
        this->fireJSEvent("textinput", &evv);
    }
}
#undef EVENT_PROP

void JSWindow::onKeyUpDown(int keyCode, int location, int mod, bool repeat, bool isUpKey)
{
    JS::RootedObject obje(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JSObjectBuilder obj(m_Cx, obje);

    JS::RootedValue space(m_Cx, JS::BooleanValue(keyCode == 32));
    JS::RootedValue repeatValue(m_Cx, JS::BooleanValue(!!(repeat)));
    JS::RootedValue locationValue(m_Cx, JS::Int32Value(location));

    JS::RootedValue alt(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Alt)));
    JS::RootedValue ctl(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Control)));
    JS::RootedValue shift(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Shift)));
    JS::RootedValue meta(
        m_Cx, JS::BooleanValue(!!(mod & InputEvent::kKeyModifier_Meta)));

    obj.set("keyCode", keyCode);
    obj.set("location", locationValue);
    obj.set("repeat", repeatValue);
    obj.set("altKey", alt);
    obj.set("ctrlKey", ctl);
    obj.set("shiftKey", shift);
    obj.set("metaKey", meta);
    obj.set("spaceKey", space);

    JS::RootedValue evVal(m_Cx, obj.jsval());

    if (isUpKey) {
        this->fireJSEvent("keyup", &evVal);
    } else {
        this->fireJSEvent("keydown", &evVal);
    }
}

void JSWindow::onKeyPress(const char *c)
{
    JS::RootedObject obje(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("char", c);

    JS::RootedValue evVal(m_Cx, obj.jsval());
    this->fireJSEvent("keypress", &evVal);
}


void JSWindow::onCompositionStart()
{
    JS::RootedObject obje(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("data", "");

    JS::RootedValue evVal(m_Cx, obj.jsval());
    this->fireJSEvent("compositionstart", &evVal);
}

void JSWindow::onCompositionUpdate(const char *data)
{
    JS::RootedObject obje(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JSObjectBuilder obj(m_Cx, obje);

    JS::RootedString dataStr(m_Cx, JSUtils::NewStringWithEncoding(
                                   m_Cx, data, strlen(data), "utf8"));

    obj.set("data", (JS::HandleString)(&dataStr));

    JS::RootedValue evVal(m_Cx, obj.jsval());
    this->fireJSEvent("compositionupdate", &evVal);
}

void JSWindow::onCompositionEnd()
{
    JS::RootedObject obje(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("data", "");

    JS::RootedValue evVal(m_Cx, obj.jsval());
    this->fireJSEvent("compositionend", &evVal);
}

void JSWindow::systemMenuClicked(const char *id)
{
    JSContext *cx = m_Cx;
    JS::RootedObject event(cx, JS_NewPlainObject(m_Cx));

    NIDIUM_JSOBJ_SET_PROP_CSTR(event, "id", id);
    JS::RootedValueArray<1> ev(cx);
    ev[0].setObjectOrNull(event);
    JS::RootedObject obj(cx, m_Instance);
    JSOBJ_CALLFUNCNAME(obj, "_onsystemtrayclick", ev);
}

bool JSWindow::onHardwareKey(InputEvent::Type evType)
{
    JS::RootedObject evObj(m_Cx, JSEvents::CreateEventObject(m_Cx));
    JS::RootedValue evValue(m_Cx);

    evValue.setObjectOrNull(evObj);

    const char *evName = InputEvent::GetName(evType);

    this->fireJSEvent(evName, &evValue);

    JS::RootedValue defaultPrevented(m_Cx);
    if (JS_GetProperty(m_Cx, evObj, "defaultPrevented", &defaultPrevented)) {
        if (defaultPrevented.isBoolean() && defaultPrevented.toBoolean()) {
            return true;
        }
    }

    return false;
}

/*
    A mouse event given to the application as if it came from the system
    (tests, agents driving the application) :
        simulateMouse("move", x, y)
        simulateMouse("down" | "up" | "click" | "dblclick", x, y, button = 1)
        simulateMouse("wheel", x, y, deltaX, deltaY) : pixels, as in the DOM
            (a positive deltaY scrolls the content down); the scrollable
            canvas under (x, y) gets a "scroll" event
    x and y are in the window (in the area of the application when the framework
    has its title bar above it). The canvas under (x, y) gets it at the next frame.
    Returns false for an unknown type.
*/
bool JSWindow::JS_simulateMouse(JSContext *cx,
                                JS::HandleString type,
                                double x,
                                double y,
                                std::optional<double> a,
                                std::optional<double> b)
{
    JSAutoByteString ctype(cx, type);
    const char *name = ctype.ptr();
    /* From the area of the application to the window */
    int ix = static_cast<int>(x), iy = static_cast<int>(y) + ContentTop(cx);
    int button = a ? static_cast<int>(*a) : 1;

    if (!name) {
        JS_ClearPendingException(cx);
        return false;
    }

    m_Simulating = true;
    /* Its events have the modifiers of the simulated keyboard, the real mouse is ignored */
    UIInterface::SimulatedInput();
    struct Done {
        bool &flag;
        ~Done() { flag = false; }
    } done{m_Simulating};

    if (!strcmp(name, "move")) {
        Context *nctx = Context::GetObject<Frontend::Context>(m_Cx);
        CanvasHandler *root = nctx->getRootHandler();
        this->mouseMove(ix, iy, ix - root->m_MousePosition.x, iy - root->m_MousePosition.y);
    } else if (!strcmp(name, "down")) {
        this->mouseClick(ix, iy, 1, button, 1);
    } else if (!strcmp(name, "up")) {
        this->mouseClick(ix, iy, 0, button, 1);
    } else if (!strcmp(name, "click")) {
        this->mouseClick(ix, iy, 1, button, 1);
        this->mouseClick(ix, iy, 0, button, 1);
    } else if (!strcmp(name, "dblclick")) {
        this->mouseClick(ix, iy, 1, button, 1);
        this->mouseClick(ix, iy, 0, button, 1);
        this->mouseClick(ix, iy, 1, button, 2);
        this->mouseClick(ix, iy, 0, button, 2);
    } else if (!strcmp(name, "wheel")) {
        /* What UIInterface does with SDL_EVENT_MOUSE_WHEEL */
        Context *nctx = Context::GetObject<Frontend::Context>(m_Cx);
        InputEvent ev(InputEvent::kScroll_type, ix, iy);

        ev.m_data[0] = a ? static_cast<int>(*a) : 0;
        ev.m_data[1] = b ? static_cast<int>(*b) : 0;
        ev.m_data[2] = 0; // velocityX
        ev.m_data[3] = 0; // velocityY
        ev.m_data[4] = InputEvent::kScrollState_move;
        ev.m_data[5] = 0; // consumed

        nctx->getInputHandler()->pushEvent(ev);
        this->mouseWheel(ev.m_data[0], ev.m_data[1], ix, iy);
    } else {
        return false;
    }

    return true;
}

/*
    A key given to the application as if it came from the keyboard (tests,
    agents) : the "keydown"/"keyup" events of window and the legacy
    _onkeydown/_onkeyup callbacks, as UIInterface gives them.
        simulateKey("down" | "up" | "press", keyCode,
                    { shift, ctrl, alt, meta, location, repeat })
    keyCode is the DOM one (13 Enter, 8 Backspace, 37 Left, 65 "A"...).
    "press" is a down then an up. The text a key types isn't part of it :
    simulateText() gives it. Returns false for an unknown type.
*/
bool JSWindow::JS_simulateKey(JSContext *cx, JS::CallArgs &args)
{
    if (args.length() < 2 || !args[0].isString()) {
        JS_ReportErrorUTF8(cx, "simulateKey(type, keyCode, options) : invalid arguments");
        return false;
    }

    JSAutoByteString ctype(cx, args[0].toString());
    int32_t keyCode = 0;
    int32_t location = 0;
    bool repeat = false;
    int mod = 0;

    if (!ctype.ptr() || !JS::ToInt32(cx, args[1], &keyCode)) {
        return false;
    }

    if (args.length() > 2 && args[2].isObject()) {
        JS::RootedObject opts(cx, &args[2].toObject());
        JS::RootedValue v(cx);
        static const struct {
            const char *name;
            int bit;
        } flags[] = { { "shift", InputEvent::kKeyModifier_Shift },
                      { "alt", InputEvent::kKeyModifier_Alt },
                      { "ctrl", InputEvent::kKeyModifier_Control },
                      { "meta", InputEvent::kKeyModifier_Meta } };

        for (const auto &flag : flags) {
            if (!JS_GetProperty(cx, opts, flag.name, &v)) {
                return false;
            }
            if (JS::ToBoolean(v)) {
                mod |= flag.bit;
            }
        }

        if (!JS_GetProperty(cx, opts, "location", &v)) {
            return false;
        }
        if (!v.isUndefined() && !JS::ToInt32(cx, v, &location)) {
            return false;
        }

        if (!JS_GetProperty(cx, opts, "repeat", &v)) {
            return false;
        }
        repeat = JS::ToBoolean(v);
    }

    const char *name = ctype.ptr();
    bool down = !strcmp(name, "down") || !strcmp(name, "press");
    bool up   = !strcmp(name, "up") || !strcmp(name, "press");

    if (!down && !up) {
        args.rval().setBoolean(false);
        return true;
    }

    /*
        The modifier keys held by the simulated keyboard : a key has them (as
        the mouse events, see UIInterface::GetKeyModifiers()), and a modifier
        key sets its own flag, as UIInterface does
    */
    int modBit = keyCode == 16   ? InputEvent::kKeyModifier_Shift
                 : keyCode == 18 ? InputEvent::kKeyModifier_Alt
                 : keyCode == 17 ? InputEvent::kKeyModifier_Control
                 : keyCode == 91 ? InputEvent::kKeyModifier_Meta
                                 : 0;
    int held   = UIInterface::GetSimulatedModifiers();

    mod |= held | modBit;

    if (down) {
        UIInterface::SetSimulatedModifiers(held | modBit);
    } else {
        UIInterface::SimulatedInput();
    }

    if (down) {
        this->onKeyUpDown(keyCode, location, mod, repeat, false);
        this->keyupdown(keyCode, mod, 1, repeat, location);
    }
    if (up) {
        this->onKeyUpDown(keyCode, location, mod, false, true);
        this->keyupdown(keyCode, mod, 0, false, location);
        UIInterface::SetSimulatedModifiers(UIInterface::GetSimulatedModifiers() & ~modBit);
    }

    args.rval().setBoolean(true);

    return true;
}

/*
    Text given to the application as if it was typed (the "keypress" event
    and _ontextinput, as UIInterface gives SDL_EVENT_TEXT_INPUT)
*/
bool JSWindow::JS_simulateText(JSContext *cx, JS::HandleString text)
{
    JSAutoByteString ctext(cx, text);

    if (!ctext.ptr()) {
        return false;
    }

    /* The real keyboard is ignored meanwhile */
    UIInterface::SimulatedInput();

    if (ctext.ptr()[0]) {
        this->onKeyPress(ctext.ptr());
        this->textInput(ctext.ptr());
    }

    return true;
}

/*
    For the tests : an event of the mouse, its wheel or the keyboard given
    as the system gives it (UIInterface::handleEvent()), which simulated
    input makes ignored for 1 s :
        _systemEvent("move", x, y)
        _systemEvent("wheel", x, y, dx, dy)      in steps of the wheel
        _systemEvent("keydown" | "keyup", key[, mod])   SDL keycode and modifiers
        _systemEvent("text", "typed")
*/
bool JSWindow::JS__systemEvent(JSContext *cx,
                               JS::HandleString type,
                               JS::HandleValue a,
                               std::optional<double> b,
                               std::optional<double> c,
                               std::optional<double> d)
{
    JSAutoByteString ctype(cx, type);
    JSAutoByteString ctext;
    int32_t ia = 0;

    if (!ctype.ptr()) {
        JS_ClearPendingException(cx);
        return false;
    }

    if (a.isString()) {
        JS::RootedString str(cx, a.toString());
        ctext.encodeUtf8(cx, str);
    } else if (!JS::ToInt32(cx, a, &ia)) {
        JS_ClearPendingException(cx);
        return false;
    }

    return Context::GetObject<Frontend::Context>(cx)->getUI()->systemEvent(
        ctype.ptr(), ia, b ? static_cast<int>(*b) : 0, c ? static_cast<int>(*c) : 0,
        d ? static_cast<int>(*d) : 0, ctext.ptr());
}

// The WIC and CoreGraphics Skia adapters ignore PNG filter/compression
// settings. Live preview has a single bounded format (RGBA8, no filters).
// Use fast deflate for that stream and leave file captures to Skia.
static bool encodePreview(SkWStream &out, const SkPixmap &pixels)
{
    const int stride = pixels.width() * 4 + 1;
    std::vector<uint8_t> rows(stride * pixels.height());
    for (int y = 0; y < pixels.height(); ++y) {
        memcpy(rows.data() + y * stride + 1, pixels.addr(0, y), stride - 1);
    }
    uLongf size = compressBound(static_cast<uLong>(rows.size()));
    std::vector<uint8_t> compressed(size);
    if (compress2(compressed.data(), &size, rows.data(), static_cast<uLong>(rows.size()),
                  Z_BEST_SPEED) != Z_OK) return false;

    auto write32 = [&](uint32_t n) {
        const uint8_t bytes[] = { uint8_t(n >> 24), uint8_t(n >> 16), uint8_t(n >> 8), uint8_t(n) };
        return out.write(bytes, 4);
    };
    auto chunk = [&](const char *name, const uint8_t *data, uint32_t n) {
        uLong crc = crc32(0, reinterpret_cast<const Bytef *>(name), 4);
        if (n) crc = crc32(crc, data, n);
        return write32(n) && out.write(name, 4) && (!n || out.write(data, n)) && write32(crc);
    };
    const int w = pixels.width(), h = pixels.height();
    const uint8_t header[] = { 0, 0, uint8_t(w >> 8), uint8_t(w), 0, 0, uint8_t(h >> 8), uint8_t(h),
                               8, 6, 0, 0, 0 };
    return out.write("\x89PNG\r\n\x1a\n", 8) && chunk("IHDR", header, sizeof(header))
        && chunk("IDAT", compressed.data(), static_cast<uint32_t>(size)) && chunk("IEND", nullptr, 0);
}

/*
    What the window shows, read back from its surface (no capture of the
    screen : it works for a window behind the others) :
        captureWindow()       an ArrayBuffer with a PNG
        captureWindow(edge)   preview PNG, longest edge at most edge pixels (1..2048)
        captureWindow(path)   writes the PNG there (a file the application can
                              write), returns true
    The size is the one of the surface, in device pixels. With OpenGL it's
    the back buffer : what the last frames drew (the same picture is drawn
    twice before frames are skipped), so give a change a frame or two.
*/
bool JSWindow::JS_captureWindow(JSContext *cx, JS::CallArgs &args)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    CanvasHandler *root = nctx ? nctx->getRootHandler() : nullptr;
    Canvas2DContext *ctx = root ? static_cast<Canvas2DContext *>(root->getContext()) : nullptr;

    if (!ctx || !ctx->getSkiaContext()) {
        JS_ReportErrorUTF8(cx, "captureWindow() : the window has no surface");
        return false;
    }

    nctx->getUI()->makeMainGLCurrent();

    sk_sp<SkSurface> surface = ctx->getSkiaContext()->getSurface();

    if (!surface) {
        JS_ReportErrorUTF8(cx, "captureWindow() : the window has no surface");
        return false;
    }

    const bool preview = args.length() && args[0].isNumber();
    // Scale on the GPU before readback. The inspector asks for the size
    // actually on screen. Keep ordinary screenshots at full resolution.
    if (preview) {
        const double edge = args[0].toNumber();
        if (!(edge >= 1 && edge <= 2048)) {
            JS_ReportErrorUTF8(cx, "captureWindow() : invalid preview size");
            return false;
        }
        const int longest = std::max(surface->width(), surface->height());
        if (edge < longest) {
            const double scale = floor(edge) / longest;
            const int width = std::max(1, static_cast<int>(round(surface->width() * scale)));
            const int height = std::max(1, static_cast<int>(round(surface->height() * scale)));
            auto small = surface->makeSurface(width, height);
            if (!small) {
                JS_ReportErrorUTF8(cx, "captureWindow() : cannot create preview surface");
                return false;
            }
            auto *canvas = small->getCanvas();
            canvas->scale(static_cast<float>(width) / surface->width(),
                          static_cast<float>(height) / surface->height());
            SkPaint paint;
            paint.setBlendMode(SkBlendMode::kSrc);
            surface->draw(canvas, 0, 0, SkSamplingOptions(SkFilterMode::kLinear), &paint);
            surface = std::move(small);
        }
    }

    SkBitmap bitmap;
    SkImageInfo info = SkImageInfo::Make(surface->width(), surface->height(),
                                         kRGBA_8888_SkColorType, preview ? kUnpremul_SkAlphaType : kPremul_SkAlphaType);

    if (!bitmap.tryAllocPixels(info) || !surface->readPixels(bitmap.pixmap(), 0, 0)) {
        JS_ReportErrorUTF8(cx, "captureWindow() : failed to read the window");
        return false;
    }

    SkDynamicMemoryWStream stream;
    if (!(preview ? encodePreview(stream, bitmap.pixmap())
                  : SkPngEncoder::Encode(&stream, bitmap.pixmap(), {}))) {
        JS_ReportErrorUTF8(cx, "captureWindow() : failed to encode the image");
        return false;
    }

    sk_sp<SkData> data = stream.detachAsData();

    if (args.length() > 0 && args[0].isString()) {
        JSAutoByteString cpath(cx, args[0].toString());
        Core::Path resolved(cpath.ptr());
        const char *file = resolved.path();

        /* Core::Path refuses what is out of the directories of the application */
        if (!file || !resolved.GetScheme()->AllowSyncStream()) {
            JS_ReportErrorUTF8(cx, "captureWindow() : invalid path %s", cpath.ptr());
            return false;
        }

        if (strncmp(file, "file://", 7) == 0) {
            file += 7;
        }

        FILE *fd = fopen(file, "wb");

        if (!fd) {
            JS_ReportErrorUTF8(cx, "captureWindow() : can't write %s", cpath.ptr());
            return false;
        }

        size_t written = fwrite(data->data(), 1, data->size(), fd);
        fclose(fd);

        args.rval().setBoolean(written == data->size());

        return true;
    }

    JSObject *buffer = JSUtils::NewArrayBufferWithCopiedContents(cx, data->size(), data->data());

    if (!buffer) {
        return false;
    }

    args.rval().setObject(*buffer);

    return true;
}

bool JSWindow::realMouseIgnored() const
{
    return !m_Simulating && UIInterface::RealInputIgnored();
}

void JSWindow::mouseClick(int x, int y, int state, int button, int clicks)
{
    if (this->realMouseIgnored()) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)


    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &MouseEvent_class));

    Context *nctx  = Context::GetObject<Frontend::Context>(m_Cx);
    InputEvent ev(state ? InputEvent::kMouseClick_Type
                        : InputEvent::kMouseClickRelease_Type,
                  x, y);

    ev.setData(0, button);

    nctx->getInputHandler()->pushEvent(ev);

    /*
        Handle double click.
        clicks receiv the number of successive clicks.
        Only trigger for even number on release.
    */
    if (clicks % 2 == 0 && !state) {
        InputEvent dcEv(InputEvent::kMouseDoubleClick_Type, x, y);

        dcEv.setData(0, button);
        nctx->getInputHandler()->pushEvent(dcEv);
    }

    /*
        A press on the title bar of the framework is for its buttons, whose
        canvas gets it : the listeners of the window don't, as with a title
        bar of the system. A release is always given : it may end what a
        press in the application started.
    */
    if (state && OverTitleBar(m_Cx, y)) {
        return;
    }

    JS::RootedValue xv(m_Cx, JS::Int32Value(x));
    JS::RootedValue yv(m_Cx, JS::Int32Value(y - ContentTop(m_Cx)));
    JS::RootedValue bv(m_Cx, JS::Int32Value(button));
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);
    EVENT_PROP("which", bv);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);
    JS::RootedValue onclick(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, (state ? "_onmousedown" : "_onmouseup"),
                       &onclick)
        && onclick.isObject()
        && JS::IsCallable(&onclick.toObject())) {

        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, event, onclick, jevent, &rval);
    }

    /* window.on("mousedown" | "mouseup", fn) / addEventListener, next to the _onmousedown/_onmouseup callbacks */
    {
        JS::RootedValue evv(m_Cx, JS::ObjectValue(*event));
        this->fireJSEvent(state ? "mousedown" : "mouseup", &evv);
    }
#undef EVENT_PROP
}

bool JSWindow::dragEvent(const char *name, int x, int y)
{
#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &DragEvent_class));
    JS::RootedValue xv(m_Cx, JS::Int32Value(x));
    JS::RootedValue yv(m_Cx, JS::Int32Value(y - ContentTop(m_Cx)));
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);

    if (m_DraggedFiles) {
        JS::RootedObject drag(m_Cx, m_DraggedFiles);
        EVENT_PROP("files", drag);
    }

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedValue ondragevent(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, name, &ondragevent) && ondragevent.isObject()
        && JS::IsCallable(&ondragevent.toObject())) {
        JS::RootedValue rval(m_Cx);

        if (!JSUtils::CallFunctionValue(m_Cx, event, ondragevent, jevent, &rval)) {
            ndm_log(NDM_LOG_ERROR, "Window", "Failed to exec func");
            return false;
        }

        return rval.toBoolean();
    }

    return false;
#undef EVENT_PROP
}

bool JSWindow::dragBegin(int x, int y, const char *const *files, size_t nfiles)
{
#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

    if (m_Dragging) {
        return false;
    }
    m_Dragging = true; // Duh..

    m_DraggedFiles = JS::NewArrayObject(m_Cx, (int)nfiles);
    NidiumLocalContext::RootObjectUntilShutdown(m_DraggedFiles);

    JS::RootedObject dragged(m_Cx, m_DraggedFiles);

    for (int i = 0; i < nfiles; i++) {
        JS::RootedValue val(
            m_Cx, JS::ObjectValue(*JSFile::GenerateJSObject(m_Cx, files[i])));
        JS_SetElement(m_Cx, dragged, i, val);
    }

    return this->dragEvent("_onFileDragEnter", x, y);
#undef EVENT_PROP
}

void JSWindow::dragLeave()
{
    if (!m_Dragging) {
        return;
    }
    this->dragEvent("_onFileDragLeave", 0, 0);
    this->dragEnd();
}

bool JSWindow::dragUpdate(int x, int y)
{
    if (!m_Dragging) {
        return false;
    }
    bool drag = this->dragEvent("_onFileDrag", x, y);

    return drag;
}

bool JSWindow::dragDroped(int x, int y)
{
    if (!m_Dragging) {
        return false;
    }

    return this->dragEvent("_onFileDrop", x, y);
}

void JSWindow::dragEnd()
{
    if (!m_Dragging) {
        return;
    }

    NidiumLocalContext::UnrootObject(m_DraggedFiles);

    m_DraggedFiles = NULL;
    m_Dragging     = false;
}

void JSWindow::resized(int width, int height)
{
    Context::GetObject<Frontend::Context>(m_Cx)->sizeChanged(width, height);
}

void JSWindow::fireResize(int width, int height)
{
    JS::RootedObject ev(m_Cx, JSEvents::CreateEventObject(m_Cx));
    if (!ev) {
        return;
    }
    JSObjectBuilder b(m_Cx, ev);
    b.set("width", width);
    b.set("height", ape_max(height - ContentTop(m_Cx), 0));
    JS::RootedValue evVal(m_Cx, b.jsval());
    this->fireJSEvent("resize", &evVal);
}

void JSWindow::mouseMove(int x, int y, int xrel, int yrel)
{
    if (this->realMouseIgnored()) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JS_DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

    Context *nctx = Context::GetObject<Frontend::Context>(m_Cx);

    CanvasHandler *rootHandler = nctx->getRootHandler();

    rootHandler->m_MousePosition.x = x;
    rootHandler->m_MousePosition.y = y;
    rootHandler->m_MousePosition.xrel += xrel;
    rootHandler->m_MousePosition.yrel += yrel;
    rootHandler->m_MousePosition.consumed = false;

    InputEvent ev(InputEvent::kMouseMove_Type, x, y);

    ev.setData(0, xrel);
    ev.setData(1, yrel);

    nctx->getInputHandler()->pushEvent(ev);

    JS::RootedObject event(m_Cx, JS_NewObject(m_Cx, &MouseEvent_class));
    JS::RootedValue xv(m_Cx, JS::Int32Value(x));
    JS::RootedValue yv(m_Cx, JS::Int32Value(y - ContentTop(m_Cx)));
    JS::RootedValue xrelv(m_Cx, JS::Int32Value(xrel));
    JS::RootedValue yrelv(m_Cx, JS::Int32Value(yrel));
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("xrel", xrelv);
    EVENT_PROP("yrel", yrelv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);

    JS::RootedValueArray<1> jevent(m_Cx);
    jevent[0].setObjectOrNull(event);

    JS::RootedValue onmove(m_Cx);
    JS::RootedObject obj(m_Cx, m_Instance);
    if (JS_GetProperty(m_Cx, obj, "_onmousemove", &onmove) && onmove.isObject()
        && JS::IsCallable(&onmove.toObject())) {

        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, event, onmove, jevent, &rval);
    }

    /* window.on("mousemove", fn) / addEventListener, next to the _onmousemove callback */
    {
        JS::RootedValue evv(m_Cx, JS::ObjectValue(*event));
        this->fireJSEvent("mousemove", &evv);
    }
#undef EVENT_PROP
}


/* The pixels of a point : what a <canvas> of a standard application sizes its bitmap with */
bool JSWindow::JSGetter_devicePixelRatio(JSContext *cx,
    JS::MutableHandleValue vp)
{
    vp.setNumber(static_cast<double>(
        Interface::SystemInterface::GetInstance()->backingStorePixelRatio()));

    return true;
}

bool JSWindow::JSGetter_maximized(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setBoolean(
        Context::GetObject<Frontend::Context>(cx)->getUI()->isWindowMaximized());

    return true;
}

/* <titlebar> : "system", "custom" or "nidium" */
bool JSWindow::JSGetter_titleBarStyle(JSContext *cx, JS::MutableHandleValue vp)
{
    Frontend::NML *nml = Context::GetObject<Frontend::Context>(cx)->getNML();
    JS::RootedString str(cx, JS_NewStringCopyZ(cx, nml ? nml->getMetaTitleBarStyle() : "system"));

    if (!str) {
        return false;
    }
    vp.setString(str);

    return true;
}

/* <titlebar>custom</titlebar> : the application draws the title bar */
/*
    window.contentTop : the height of the title bar the framework draws above
    the application (<titlebar>nidium</titlebar>), 0 otherwise. The application
    is under it : innerHeight, the mouse events, simulateMouse() and the
    places of the canvases are relative to what is left of the window. Set by
    the framework, before the scripts of the application run.
*/
bool JSWindow::JSGetter_contentTop(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setInt32(ContentTop(cx));

    return true;
}

bool JSWindow::JSSetter_contentTop(JSContext *cx, JS::MutableHandleValue vp)
{
    int32_t top;

    if (!JS::ToInt32(cx, vp, &top)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->setContentTop(top);

    return true;
}

bool JSWindow::JSGetter_customTitleBar(JSContext *cx, JS::MutableHandleValue vp)
{
    /* What the application asked for : the window may be to come (UIInterface::createWindow()) */
    vp.setBoolean(
        Context::GetObject<Frontend::Context>(cx)->peekUI()->wantsCustomTitleBar());

    return true;
}

/* A debugger paused in JS : the system doesn't mark the window as not responding */
bool JSWindow::JS_keepResponsive(JSContext *cx, JS::CallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->keepResponsive();

    return true;
}

bool JSWindow::JS_minimize(JSContext *cx, JS::CallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->minimizeWindow();

    return true;
}

bool JSWindow::JS_maximize(JSContext *cx, JS::CallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->maximizeWindow();

    return true;
}

bool JSWindow::JS_restore(JSContext *cx, JS::CallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->restoreWindow();

    return true;
}

/*
    window.setTitleBarArea(height, [{left, top, width, height}, ...]) : the top
    |height| pixels of the window drag it, but the rectangles (the buttons of
    the title bar), which get the mouse events. Only with a custom title bar.
    Always from the top of the window, whatever window.contentTop is.
*/
bool JSWindow::JS_setTitleBarArea(JSContext *cx, JS::CallArgs &args)
{
    int32_t height = 0;
    std::vector<UIInterface::WindowRect> exclude;

    if (args.length() < 1 || !JS::ToInt32(cx, args[0], &height)) {
        if (!JS_IsExceptionPending(cx)) {
            JS_ReportErrorUTF8(cx, "setTitleBarArea() needs a height");
        }
        return false;
    }

    if (args.length() > 1 && args[1].isObject()) {
        JS::RootedObject list(cx, &args[1].toObject());
        bool isArray;
        uint32_t len = 0;

        if (!JS::IsArrayObject(cx, list, &isArray) || !isArray
            || !JS::GetArrayLength(cx, list, &len)) {
            if (!JS_IsExceptionPending(cx)) {
                JS_ReportErrorUTF8(cx, "setTitleBarArea() : the second argument is an array of rectangles");
            }
            return false;
        }

        for (uint32_t i = 0; i < len; i++) {
            JS::RootedValue item(cx);
            if (!JS_GetElement(cx, list, i, &item)) {
                return false;
            }
            if (!item.isObject()) {
                continue;
            }

            JS::RootedObject rect(cx, &item.toObject());
            double values[4] = { 0, 0, 0, 0 };
            const char *names[4] = { "left", "top", "width", "height" };

            for (int j = 0; j < 4; j++) {
                JS::RootedValue v(cx);
                if (!JS_GetProperty(cx, rect, names[j], &v)
                    || !JS::ToNumber(cx, v, &values[j])) {
                    return false;
                }
            }

            exclude.push_back({ static_cast<int>(floor(values[0])),
                                static_cast<int>(floor(values[1])),
                                static_cast<int>(ceil(values[2])),
                                static_cast<int>(ceil(values[3])) });
        }
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setTitleBarArea(height, exclude);

    return true;
}

bool JSWindow::JSGetter_left(JSContext *cx,
    JS::MutableHandleValue vp)
{
    int x;
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();
    NUI->getWindowPosition(&x, NULL);

    vp.setInt32(x);

    return true;
}

bool JSWindow::JSSetter_left(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JS::ToInt32(cx, vp, &dval)) {
        return true;
    }

    NUI->setWindowPosition((int)dval, NIDIUM_WINDOWPOS_UNDEFINED_MASK);

    return true;
}

bool JSWindow::JSGetter_top(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int y;
    NUI->getWindowPosition(NULL, &y);
    vp.setInt32(y);

    return true;
}

bool JSWindow::JSSetter_top(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JS::ToInt32(cx, vp, &dval)) {
        return true;
    }

    NUI->setWindowPosition(NIDIUM_WINDOWPOS_UNDEFINED_MASK, (int)dval);

    return true;
}

bool JSWindow::JSGetter_innerWidth(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    vp.setInt32(NUI->getWidth());

    return true;
}

bool JSWindow::JSSetter_innerWidth(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JS::ToInt32(cx, vp, &dval)) {
        return true;
    }

    dval = ape_max(dval, 1);

    Context::GetObject<Frontend::Context>(cx)
        ->setWindowSize((int)dval, NUI->getHeight());

    return true;
}

bool JSWindow::JSGetter_innerHeight(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    /* The height of the area of the application */
    vp.setInt32(ape_max(NUI->getHeight() - ContentTop(m_Cx), 0));

    return true;
}

bool JSWindow::JSSetter_innerHeight(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JS::ToInt32(cx, vp, &dval)) {
        return true;
    }

    dval = ape_max(dval, 1);

    Context::GetObject<Frontend::Context>(cx)
        ->setWindowSize((int)NUI->getWidth(), (int)dval + ContentTop(cx));

    return true;
}

bool JSWindow::JSGetter_title(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    const char *title = NUI->getWindowTitle();
    JS::RootedString str(m_Cx, JSUtils::NewStringWithEncoding(
                                   m_Cx, title, strlen(title), "utf8"));
    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_title(JSContext *cx,
    JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    JS::RootedString vpStr(cx, JS::ToString(cx, vp));

    JSAutoByteString title(cx, vpStr);
    NUI->setWindowTitle(title.ptr());

    return true;
}

/*
    window.backdrop : "acrylic", "mica", "blur", "transparent" or "none", what
    the pixels the application leaves transparent show. Throws if the system
    can't.
*/
bool JSWindow::JSGetter_backdrop(JSContext *cx, JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    JSString *str = JS_NewStringCopyZ(cx, NUI->getWindowBackdrop());
    if (!str) {
        return false;
    }
    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_backdrop(JSContext *cx, JS::MutableHandleValue vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    JS::RootedString str(cx, JS::ToString(cx, vp));
    if (!str) {
        return false;
    }

    JSAutoByteString backdrop(cx, str);
    if (!backdrop.ptr()) {
        return false;
    }
    if (!NUI->setWindowBackdrop(backdrop.ptr())) {
        JS_ReportErrorUTF8(cx, "The backdrop \"%s\" isn't supported", backdrop.ptr());
        return false;
    }

    return true;
}

/* window.cornerRadius : the rounded corners of the window, in pixels */
bool JSWindow::JSGetter_cornerRadius(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setInt32(Context::GetObject<Frontend::Context>(cx)->getUI()->getWindowCornerRadius());

    return true;
}

bool JSWindow::JSSetter_cornerRadius(JSContext *cx, JS::MutableHandleValue vp)
{
    int32_t radius;

    if (!JS::ToInt32(cx, vp, &radius)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowCornerRadius(radius);

    return true;
}

bool JSWindow::JSGetter_scrollDirection(JSContext *cx, JS::MutableHandleValue vp)
{
    JSString *str = JS_NewStringCopyZ(cx, m_ReverseScroll ? "reverse" : "normal");
    if (!str) return false;
    vp.setString(str);
    return true;
}

bool JSWindow::JSSetter_scrollDirection(JSContext *cx, JS::MutableHandleValue vp)
{
    bool normal = false, reverse = false;
    if (vp.isString()) {
        JS::RootedString str(cx, vp.toString());
        if (!JS_StringEqualsAscii(cx, str, "normal", &normal)
            || !JS_StringEqualsAscii(cx, str, "reverse", &reverse)) return false;
    }
    if (!normal && !reverse) {
        JS_ReportErrorUTF8(cx, "window.scrollDirection expects 'normal' or 'reverse'");
        return false;
    }
    m_ReverseScroll = reverse;
    return true;
}

/* window.aspectRatio / window.setAspectRatio(ratio) : lock content width/height ratio (0 = unlocked) */
bool JSWindow::JSGetter_aspectRatio(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(Context::GetObject<Frontend::Context>(cx)->getUI()->getWindowAspectRatio());
    return true;
}

bool JSWindow::JSSetter_aspectRatio(JSContext *cx, JS::MutableHandleValue vp)
{
    double ratio = 0.0;
    if (!JS::ToNumber(cx, vp, &ratio)) {
        return false;
    }
    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowAspectRatio(static_cast<float>(ratio));
    return true;
}

bool JSWindow::JS_setAspectRatio(JSContext *cx, JS::CallArgs &args)
{
    double ratio = 0.0;
    if (args.length() >= 1 && !JS::ToNumber(cx, args[0], &ratio)) {
        return false;
    }
    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowAspectRatio(static_cast<float>(ratio));
    args.rval().setUndefined();
    return true;
}

struct _nidiumopenfile
{
    _nidiumopenfile(JSContext *cx, JS::HandleValue cb, bool dirs)
        : m_Cx(cx), m_Cb(cx, cb), m_Dirs(dirs)
    {
    }

    JSContext *m_Cx;
    JS::PersistentRootedValue m_Cb;
    /* openDirDialog() : the user chose directories */
    bool m_Dirs;
};

static void
nidium_window_openfilecb(void *_nof, const char *lst[], uint32_t len)
{
    struct _nidiumopenfile *nof = (struct _nidiumopenfile *)_nof;
    JS::RootedObject arr(nof->m_Cx, JS::NewArrayObject(nof->m_Cx, len));
    for (int i = 0; i < len; i++) {
        /*
            What the user chose can be used by the application : that file
            only, or that directory (openDirDialog())
        */
        if (nof->m_Dirs) {
            Core::Path::AllowDir(lst[i]);
        } else {
            Core::Path::AllowFile(lst[i]);
        }

        JS::RootedValue val(nof->m_Cx, JS::ObjectValue(*JSFile::GenerateJSObject(
                                           nof->m_Cx, lst[i])));
        JS_SetElement(nof->m_Cx, arr, i, val);
    }

    JS::RootedValueArray<1> jarr(nof->m_Cx);
    jarr[0].setObjectOrNull(arr);
    JS::RootedValue rval(nof->m_Cx);
    JS::RootedValue cb(nof->m_Cx, nof->m_Cb);
    JS::RootedObject global(nof->m_Cx, JS::CurrentGlobalOrNull(nof->m_Cx));
    JSUtils::CallFunctionValue(nof->m_Cx, global, cb, jarr, &rval);

    delete nof;
}

/*
    The next openFileDialog() or openDirDialog() gives |choice| (an array of
    paths, absolute or relative to the application; null : the user cancels)
    without showing the dialog, as if the user chose it (tests, agents). What
    it gives can be read, as what the user chooses.
*/
bool JSWindow::JS_simulateFileDialog(JSContext *cx, JS::HandleValue choice)
{
    m_SimulatedChoice.clear();
    m_HasSimulatedChoice = true;

    if (choice.isNullOrUndefined()) {
        return true;
    }

    bool isArray = false;
    JS::RootedObject arr(cx, choice.isObject() ? &choice.toObject() : nullptr);
    uint32_t len = 0;

    if (!arr || !JS::IsArrayObject(cx, arr, &isArray) || !isArray
        || !JS::GetArrayLength(cx, arr, &len)) {
        m_HasSimulatedChoice = false;
        JS_ReportErrorUTF8(cx, "simulateFileDialog() : an array of paths, or null");
        return false;
    }

    for (uint32_t i = 0; i < len; i++) {
        JS::RootedValue v(cx);
        if (!JS_GetElement(cx, arr, i, &v)) {
            m_HasSimulatedChoice = false;
            return false;
        }
        JS::RootedString str(cx, JS::ToString(cx, v));
        if (!str) {
            m_HasSimulatedChoice = false;
            return false;
        }
        JSAutoByteString cstr(cx, str);
        std::string path(cstr.ptr() ? cstr.ptr() : "");

        if (!path.empty() && !Core::Path::IsAbsolutePath(path.c_str()) && Core::Path::GetCwd()) {
            path = std::string(Core::Path::GetCwd()) + path;
        }

        /* Absolute and clean, as the dialog gives it */
        char *real = realpath(path.c_str(), nullptr);
        if (real) {
            path = real;
            free(real);
        }
        m_SimulatedChoice.push_back(path);
    }

    return true;
}

bool JSWindow::simulatedChoice(void *nof)
{
    if (!m_HasSimulatedChoice) {
        return false;
    }

    std::vector<std::string> choice = std::move(m_SimulatedChoice);
    std::vector<const char *> paths;

    m_HasSimulatedChoice = false;
    m_SimulatedChoice.clear();

    for (const std::string &path : choice) {
        paths.push_back(path.c_str());
    }

    nidium_window_openfilecb(nof, paths.empty() ? nullptr : paths.data(),
                             static_cast<uint32_t>(paths.size()));

    return true;
}

bool JSWindow::JS_setSize(JSContext *cx, JS::CallArgs &args)
{
    double w, h;

    if (!ConvertArgs(cx, args, 2, &w, &h)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->setWindowSize(w, h + ContentTop(cx));

    return true;
}

bool JSWindow::JS_openURL(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString url(cx);
    if (!ConvertArgs(cx, args, 1, &url)) {
        return false;
    }

    JSAutoByteString curl(cx, url);

    SystemInterface::GetInstance()->openURLInBrowser(curl.ptr());

    return true;
}

bool JSWindow::JS_exec(JSContext *cx, JS::CallArgs &args)
{

    JS::RootedString url(cx);
    if (!ConvertArgs(cx, args, 1, &url)) {
        return false;
    }

    JSAutoByteString curl(cx, url);
    const char *ret = SystemInterface::GetInstance()->execute(curl.ptr());

    JS::RootedString retStr(cx, JSUtils::NewString(cx, ret));
    args.rval().setString(retStr);

    return true;
}

/*
    window.openApplication(path) : another nidium, in its own window, runs
    the NML at |path| (relative to the application, as File). This one
    goes on.
*/
bool JSWindow::JS_openApplication(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString path(cx);
    if (!ConvertArgs(cx, args, 1, &path)) {
        return false;
    }

    JSAutoByteString cpath(cx, path);
    Core::Path resolved(cpath.ptr());
    const char *file = resolved.path();

    if (!file || !resolved.GetScheme()->AllowSyncStream()) {
        JS_ReportErrorUTF8(cx, "openApplication() : invalid path %s", cpath.ptr());
        return false;
    }

    if (strncmp(file, "file://", 7) == 0) {
        file += 7;
    }

    args.rval().setBoolean(SystemInterface::GetInstance()->launchApplication(file));

    return true;
}

/*
    window.openInspector(url) : the inspector of nidium (tools/inspector, next
    to src/Embed in the sources), in another nidium, connected to the DevTools
    server at |url| (--inspect=nidium). False without the sources or when the
    system can't start it.
*/
bool JSWindow::JS_openInspector(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString url(cx);
    if (!ConvertArgs(cx, args, 1, &url)) {
        return false;
    }

    JSAutoByteString curl(cx, url);
    const char *embed = SystemInterface::GetInstance()->getEmbedDirectory();

    args.rval().setBoolean(false);

    if (!embed || !curl.ptr()) {
        return true;
    }

    /* <root>/src/Embed/ : the inspector is <root>/tools/inspector/index.nml */
    std::string root(embed);
    const char *suffix = "src/Embed/";
    size_t len         = strlen(suffix);
    if (root.size() >= len && root.compare(root.size() - len, len, suffix) == 0) {
        root.resize(root.size() - len);
    } else {
        root += "../../";
    }
    std::string nml = root + "tools/inspector/index.nml";

    struct stat st;
    if (stat(nml.c_str(), &st) != 0) {
        return true;
    }

    std::vector<std::string> argv = { std::string("--target=") + curl.ptr() };
    args.rval().setBoolean(
        SystemInterface::GetInstance()->launchApplication(nml.c_str(), argv));

    return true;
}

// Internal handshake for preload, native DevTools and its local target.
bool JSWindow::JS__inspectorSession(JSContext *cx, JS::CallArgs &args)
{
    /*
        The preload asks at each startup, before the window exists
        (UIInterface::createWindow()) : only what marks the window needs it
    */
    auto *nctx = Context::GetObject<Frontend::Context>(cx);
    auto *ui   = nctx->peekUI();
    int port = args.length() > 1 && args[1].isInt32() ? args[1].toInt32() : 0;
    if (args.length() && args[0].isString()) {
        JSAutoByteString op(cx, args[0].toString());
        if (!op.ptr()) return false;
        if (!strcmp(op.ptr(), "offer")) nctx->getUI()->offerInspector(port);
        if (!strcmp(op.ptr(), "bind")) nctx->getUI()->bindInspector(port);
        if (!strcmp(op.ptr(), "focus")) {
            args.rval().setBoolean(ui->focusInspector(port));
            return true;
        }
        if (!strcmp(op.ptr(), "remember")) ui->inspectorPort = port;
        if (!strcmp(op.ptr(), "waiting")) {
            args.rval().setInt32(ui->waitingInspector());
            return true;
        }
    }
    args.rval().setInt32(ui->inspectorPort);
    return true;
}

bool JSWindow::JS_alert(JSContext *cx, JS::CallArgs &args)
{

    JS::RootedString msg(cx);
    if (!ConvertArgs(cx, args, 1, &msg)) {
        return false;
    }

    JSAutoByteString cmsg(cx, msg);
    SystemInterface::GetInstance()->alert(cmsg.ptr());

    return true;
}

bool JSWindow::JS_openDirDialog(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedValue callback(cx);
    if (!ConvertArgs(cx, args, 1, &callback)) {
        return false;
    }

    struct _nidiumopenfile *nof = new _nidiumopenfile(cx, callback, true);

    if (this->simulatedChoice(nof)) {
        return true;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->openFileDialog(
        NULL, nidium_window_openfilecb, nof,
        UIInterface::kOpenFile_CanChooseDir);

    return true;
}

/* TODO: leak if the user click "cancel" */
bool JSWindow::JS_openFileDialog(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedObject types(cx);
    JS::RootedValue callback(cx);
    if (!ConvertArgs(cx, args, 2, &types, &callback)) {
        return false;
    }

    bool isarray = false;

    /* null : any file */
    if (types && (!JS::IsArrayObject(cx, types, &isarray) || !isarray)) {
        JS_ReportErrorUTF8(cx, "First parameter must be an array or null");
        return false;
    }
    uint32_t len = 0;

    char **ctypes = NULL;

    if (types) {
        JS::GetArrayLength(cx, types, &len);

        ctypes = (char **)malloc(sizeof(char *) * (len + 1));
        memset(ctypes, 0, sizeof(char *) * (len + 1));
        int j = 0;
        for (int i = 0; i < len; i++) {
            JS::RootedValue val(cx);
            if (!JS_GetElement(cx, types, i, &val)) {
                JS_ClearPendingException(cx);
                continue;
            }
            if (val.isString()) {
                JS::RootedString valStr(cx, JS::ToString(cx, val));
                JS::RootedString str(cx, valStr);
                JS::UniqueChars chars = JS_EncodeStringToUTF8(cx, str);
                if (chars) {
                    ctypes[j] = chars.release();
                    j++;
                }
            }
        }
        ctypes[j] = NULL;
    }

    struct _nidiumopenfile *nof = new _nidiumopenfile(cx, callback, false);

    if (this->simulatedChoice(nof)) {
        if (ctypes) {
            for (int i = 0; i < len; i++) {
                JS_free(cx, ctypes[i]);
            }
            free(ctypes);
        }
        return true;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->openFileDialog(
        (const char **)ctypes, nidium_window_openfilecb, nof,
        UIInterface::kOpenFile_CanChooseFile
            | UIInterface::kOpenFile_AlloMultipleSelection);

    if (ctypes) {
        for (int i = 0; i < len; i++) {
            JS_free(cx, ctypes[i]);
        }
        free(ctypes);
    }
    return true;
}

bool JSWindow::JS_requestAnimationFrame(JSContext *cx, JS::CallArgs &args)
{
    if (!JSUtils::ReportIfNotFunction(cx, args[0])) {

        return false;
    }

    args.rval().setNumber(this->addFrameCallback(args[0]));

    return true;
}

bool JSWindow::JS_cancelAnimationFrame(JSContext *cx, JS::CallArgs &args)
{
    double id = 0;

    if (args.length() > 0 && args[0].isNumber()) {
        id = args[0].toNumber();
    }

    if (id >= 1 && id <= UINT32_MAX) {
        this->cancelFrameCallback(static_cast<uint32_t>(id));
    }

    return true;
}

bool JSWindow::JS_center(JSContext *cx, JS::CallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->centerWindow();

    return true;
}

bool JSWindow::JS_setPosition(JSContext *cx, JS::CallArgs &args)
{
    int x = (args[0].isUndefined() || args[0].isNull())
                ? NIDIUM_WINDOWPOS_UNDEFINED_MASK
                : args[0].toInt32();

    int y = (args[1].isUndefined() || args[1].isNull())
                ? NIDIUM_WINDOWPOS_UNDEFINED_MASK
                : args[1].toInt32();

    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowPosition(x, y);

    return true;
}

bool JSWindow::JS_notify(JSContext *cx, JS::CallArgs &args)
{
    bool sound = false;

    JS::RootedString title(cx);
    JS::RootedString body(cx);

    if (!ConvertArgs(cx, args, 2, &title, &body, &sound)) {
        return false;
    }

    JSAutoByteString ctitle;
    ctitle.encodeUtf8(cx, title);

    JSAutoByteString cbody;
    cbody.encodeUtf8(cx, body);

    SystemInterface::GetInstance()->sendNotification(ctitle.ptr(), cbody.ptr(),
                                                     sound);

    return true;
}

static int nidium_window_quit(void *arg)
{
    static_cast<UIInterface *>(arg)->quit();

    return 0;
}

bool JSWindow::JS_quit(JSContext *cx, JS::CallArgs &args)
{
    ape_global *ape
        = static_cast<ape_global *>(NidiumJS::GetContextPrivate(cx));
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    // The JS context is destroyed by quit(), it can't be done while it's executing
    // this function
    timer_dispatch_async(nidium_window_quit, NUI);

    return true;
}

bool JSWindow::JS_close(JSContext *cx, JS::CallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    NUI->hideWindow();

    return true;
}

bool JSWindow::JS_open(JSContext *cx, JS::CallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    NUI->showWindow();

    return true;
}

bool JSWindow::JS_setSystemTray(JSContext *cx, JS::CallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();
    JS::RootedObject jobj(cx, &args[0].toObject());
    if (!jobj.get()) {
        NUI->disableSysTray();
        return true;
    }

    NIDIUM_JS_INIT_OPT();

    SystemMenu &menu = NUI->getSystemMenu();
    menu.deleteItems();

    NIDIUM_JS_GET_OPT_TYPE(jobj, "icon", Object)
    {
        JS::RootedObject jsimg(cx, __curopt.toObjectOrNull());
        Image *skimage;
        if (JSImage::InstanceOf(jsimg)
            && (skimage = JSImage::JSObjectToImage(jsimg))) {

            std::vector<uint8_t> pixels(skimage->getSize());

            if (skimage->readPixels(pixels.data(), false, false)) {
                menu.setIcon(std::move(pixels), skimage->getWidth(),
                             skimage->getHeight());
            }
        }
    }

    NIDIUM_JS_GET_OPT_TYPE(jobj, "menu", Object)
    {
        JS::RootedObject arr(cx, __curopt.toObjectOrNull());
        bool isarray;
        if (JS::IsArrayObject(cx, arr, &isarray) && isarray) {
            uint32_t len;
            JS::GetArrayLength(cx, arr, &len);

            /*
                The list is a FIFO
                Walk in inverse order to keep the same Array definition order
            */
            for (int i = len - 1; i >= 0; i--) {
                JS::RootedValue val(cx);
                if (!JS_GetElement(cx, arr, i, &val)) {
                    JS_ClearPendingException(cx);
                    continue;
                }
                if (val.isObject()) {
                    JS::RootedObject valObj(cx, &val.toObject());
                    SystemMenuItem *menuItem = new SystemMenuItem();
                    NIDIUM_JS_GET_OPT_TYPE(valObj, "title", String)
                    {

                        JSAutoByteString ctitle;
                        JS::RootedString str(cx, __curopt.toString());
                        ctitle.encodeUtf8(cx, str);
                        menuItem->title(ctitle.ptr());
                    }
                    else
                    {
                        menuItem->title("");
                    }
                    NIDIUM_JS_GET_OPT_TYPE(valObj, "id", String)
                    {
                        JSAutoByteString cid;
                        JS::RootedString str(cx, __curopt.toString());
                        cid.encodeUtf8(cx, str);
                        menuItem->id(cid.ptr());
                    }
                    else
                    {
                        menuItem->id("");
                    }
                    menu.addItem(menuItem);
                }
            }
        }
    }

    NUI->enableSysTray();

    return true;
}

/*
    setTextInputArea(x, y, width, height) : where the caret of the text being
    typed is in the window. The system puts what an input method shows (the
    candidates of a composition, the emojis) next to it.
*/
void JSWindow::JS_setTextInputArea(JSContext *cx, double x, double y, double width, double height)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->setTextInputArea(
        static_cast<int>(x), static_cast<int>(y) + ContentTop(cx),
        static_cast<int>(width), static_cast<int>(height));
}

bool JSWindow::JS_setFrame(JSContext *cx, JS::CallArgs &args)
{
    int32_t x = 0, y = 0;
    int32_t w, h;

    if (args[0].isString()) {
        JS::RootedString xstr(cx, args[0].toString());
        JSAutoByteString cxstr(cx, xstr);

        if (strcmp(cxstr.ptr(), "center") == 0) {
            x = NIDIUM_WINDOWPOS_CENTER_MASK;
        } else if (!JS::ToInt32(cx, args[0], &x)) {
            x = 0;
        }

    } else if (args[0].isNumber()) {
        JS::ToInt32(cx, args[0], &x);
    } else {
        JS_ReportErrorUTF8(cx, "setFrame() invalid position");

        return false;
    }
    if (args[1].isString()) {
        JS::RootedString ystr(cx, args[1].toString());
        JSAutoByteString cystr(cx, ystr);

        if (strcmp(cystr.ptr(), "center") == 0) {
            y = NIDIUM_WINDOWPOS_CENTER_MASK;
        } else if (!JS::ToInt32(cx, args[1], &y)) {
            y = 0;
        }

    } else if (args[1].isNumber()) {
        JS::ToInt32(cx, args[1], &y);
    } else {
        JS_ReportErrorUTF8(cx, "setFrame() invalid position");

        return false;
    }
    if (JS::ToInt32(cx, args[2], &w)) {
        w = ape_max(w, 1);
    } else {
        JS_ReportErrorUTF8(cx, "setFrame() invalid width");

        return false;
    }

    if (JS::ToInt32(cx, args[3], &h)) {
        h = ape_max(h, 1);

    } else {
        JS_ReportErrorUTF8(cx, "setFrame() invalid height");

        return false;
    }


    Context::GetObject<Frontend::Context>(cx)
        ->setWindowFrame((int)x, (int)y, (int)w, (int)h + ContentTop(cx));

    return true;
}

uint32_t JSWindow::addFrameCallback(JS::HandleValue cb)
{
    if (++m_LastFrameCallbackId == 0) {
        m_LastFrameCallbackId = 1;
    }

    m_FrameCallbacks.push_back(
        std::make_unique<FrameCallback>(m_Cx, m_LastFrameCallbackId, cb));

    return m_LastFrameCallbackId;
}

void JSWindow::cancelFrameCallback(uint32_t id)
{
    for (auto it = m_FrameCallbacks.begin(); it != m_FrameCallbacks.end(); ++it) {
        if ((*it)->m_Id == id) {
            m_FrameCallbacks.erase(it);
            return;
        }
    }

    /* Cancelled by a callback of the same frame */
    if (m_RunningFrameCallbacks) {
        for (auto &frame : *m_RunningFrameCallbacks) {
            if (frame->m_Id == id) {
                frame->m_Cancelled = true;
                return;
            }
        }
    }
}

void JSWindow::callFrameCallbacks(double ts, bool garbage)
{
    /* The callbacks registered from now on are for the next frame */
    std::vector<std::unique_ptr<FrameCallback>> frames;
    frames.swap(m_FrameCallbacks);

    if (garbage || frames.empty()) {
        return;
    }

    JS::RootedValueArray<1> arg(m_Cx);
    /* The same clock as performance.now() */
    arg[0].setNumber(JSGlobal::TimeSinceOrigin(static_cast<uint64_t>(ts)));

    m_RunningFrameCallbacks = &frames;

    for (auto &frame : frames) {
        if (frame->m_Cancelled) {
            continue;
        }

        JS::RootedObject global(m_Cx, JS::CurrentGlobalOrNull(m_Cx));
        JS::RootedValue cb(m_Cx, frame->m_Cb);
        JS::RootedValue rval(m_Cx);
        JSUtils::CallFunctionValue(m_Cx, global, cb, arg, &rval);
    }

    m_RunningFrameCallbacks = nullptr;
}

void JSWindow::callBeforeLayout()
{
    JS::RootedObject obj(m_Cx, m_Instance);
    JS::RootedValue hook(m_Cx);

    if (obj && JS_GetProperty(m_Cx, obj, "_onbeforelayout", &hook) && hook.isObject()
        && JS::IsCallable(&hook.toObject())) {
        JS::RootedValue rval(m_Cx);

        JSUtils::CallFunctionValue(m_Cx, obj, hook, JS::HandleValueArray::empty(), &rval);
    }
}

/* True when the hook changed what was laid out : the layout is computed again */
bool JSWindow::callAfterLayout()
{
    JS::RootedObject obj(m_Cx, m_Instance);
    JS::RootedValue hook(m_Cx);

    if (obj && JS_GetProperty(m_Cx, obj, "_onafterlayout", &hook) && hook.isObject()
        && JS::IsCallable(&hook.toObject())) {
        JS::RootedValue rval(m_Cx);

        return JSUtils::CallFunctionValue(m_Cx, obj, hook, JS::HandleValueArray::empty(), &rval)
               && JS::ToBoolean(rval);
    }

    return false;
}

JSWindow *JSWindow::GetObject(JSContext *cx)
{
    return Context::GetObject<Frontend::Context>(cx)->getJSWindow();
}

JSWindow *JSWindow::GetObject(NidiumJS *njs)
{
    return Context::GetObject<Frontend::Context>(njs)->getJSWindow();
}
// }}}

// {{{ Registration

JSClass *JSWindow::GetJSClass()
{
    static JSClass global_class = {
        "Window",
        JSCLASS_GLOBAL_FLAGS_WITH_SLOTS(16),
        &JS::DefaultGlobalClassOps
    };

    return &global_class;
}


JSPropertySpec *JSWindow::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_G(JSWindow, devicePixelRatio),
        CLASSMAPPER_PROP_G(JSWindow, maximized),
        CLASSMAPPER_PROP_G(JSWindow, customTitleBar),
        CLASSMAPPER_PROP_G(JSWindow, titleBarStyle),
        CLASSMAPPER_PROP_GS(JSWindow, contentTop),
        CLASSMAPPER_PROP_GS(JSWindow, backdrop),
        CLASSMAPPER_PROP_GS(JSWindow, cornerRadius),
        CLASSMAPPER_PROP_GS(JSWindow, aspectRatio),
        CLASSMAPPER_PROP_GS(JSWindow, scrollDirection),
        CLASSMAPPER_PROP_GS(JSWindow, top),
        CLASSMAPPER_PROP_GS(JSWindow, left),
        CLASSMAPPER_PROP_GS(JSWindow, innerWidth),
        CLASSMAPPER_PROP_GS_ALIAS(JSWindow, outerWidth, innerWidth),
        CLASSMAPPER_PROP_GS(JSWindow, innerHeight),
        CLASSMAPPER_PROP_GS_ALIAS(JSWindow, outerHeight, innerHeight),
        CLASSMAPPER_PROP_GS(JSWindow, title),
        JS_PS_END
    };

    return props;
}

JSFunctionSpec *JSWindow::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSWindow, requestAnimationFrame, 1),
        CLASSMAPPER_FN(JSWindow, cancelAnimationFrame, 1),
        CLASSMAPPER_FN_TYPED(JSWindow, simulateMouse),
        CLASSMAPPER_FN(JSWindow, simulateKey, 2),
        CLASSMAPPER_FN_TYPED(JSWindow, simulateText),
        CLASSMAPPER_FN_TYPED(JSWindow, _systemEvent),
        CLASSMAPPER_FN_TYPED(JSWindow, simulateFileDialog),
        CLASSMAPPER_FN(JSWindow, captureWindow, 0),
        CLASSMAPPER_FN(JSWindow, openFileDialog, 2),
        CLASSMAPPER_FN(JSWindow, openDirDialog, 1),
        CLASSMAPPER_FN(JSWindow, setSize, 2),
        CLASSMAPPER_FN(JSWindow, setAspectRatio, 1),
        CLASSMAPPER_FN(JSWindow, center, 0),
        CLASSMAPPER_FN(JSWindow, setPosition, 2),
        CLASSMAPPER_FN(JSWindow, setFrame, 4),
        CLASSMAPPER_FN(JSWindow, notify, 2),
        CLASSMAPPER_FN(JSWindow, quit, 0),
        CLASSMAPPER_FN(JSWindow, close, 0),
        CLASSMAPPER_FN(JSWindow, open, 0),
        CLASSMAPPER_FN(JSWindow, setSystemTray, 1),
        CLASSMAPPER_FN(JSWindow, openURL, 1),
        CLASSMAPPER_FN_TYPED(JSWindow, setTextInputArea),
        CLASSMAPPER_FN(JSWindow, exec, 1),
        CLASSMAPPER_FN(JSWindow, openApplication, 1),
        CLASSMAPPER_FN(JSWindow, openInspector, 1),
        CLASSMAPPER_FN(JSWindow, _inspectorSession, 0),
        CLASSMAPPER_FN(JSWindow, alert, 1),
        CLASSMAPPER_FN(JSWindow, minimize, 0),
        CLASSMAPPER_FN(JSWindow, keepResponsive, 0),
        CLASSMAPPER_FN(JSWindow, maximize, 0),
        CLASSMAPPER_FN(JSWindow, restore, 0),
        CLASSMAPPER_FN(JSWindow, setTitleBarArea, 1),
        JS_FS_END
    };

    return funcs;
}

JSWindow *JSWindow::RegisterObject(JSContext *cx,
                                   int width,
                                   int height,
                                   JS::HandleObject docObj)
{
    JS::RootedObject globalObj(cx, JS::CurrentGlobalOrNull(cx));
    JS::RootedObject windowObj(cx, globalObj);

    JSWindow *jwin = new JSWindow(NidiumJS::GetObject(cx));

    JSWindow::AssociateObject(cx, jwin, globalObj, true);
    jwin->setUniqueInstance();

    JS_AddExtraGCRootsTracer(cx, JSWindow_TraceEvents, jwin);

    // Set the __nidium__ properties
    JS::RootedObject nidiumObj(cx, JS_NewPlainObject(cx));

    JS::RootedValue val(cx);

    JS::RootedString jVersion(cx, JS_NewStringCopyZ(cx, NIDIUM_VERSION_STR));
    JS_DefineProperty(cx, nidiumObj, "version", jVersion,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    JS::RootedString jBuild(cx, JS_NewStringCopyZ(cx, NIDIUM_BUILD));
    JS_DefineProperty(cx, nidiumObj, "build", jBuild,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    JS::RootedString jRevision(cx, JS_NewStringCopyZ(cx, NIDIUM_BUILD));
    JS_DefineProperty(cx, nidiumObj, "revision", jRevision,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    val = JS::ObjectValue(*nidiumObj);
    JS_SetProperty(cx, windowObj, "__nidium__", val);


    return jwin;
}
// }}}

} // namespace Binding
} // namespace Nidium
