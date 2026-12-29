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
#include "Binding/JSParagraph.h"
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
static inline int ContentTop(v8::Isolate *cx)
{
    return Context::GetObject<Frontend::Context>(cx)->getContentTop();
}

/* |y|, in the window, is in the title bar the framework draws above the application */
static inline bool OverTitleBar(v8::Isolate *cx, int y)
{
    int top = ContentTop(cx);

    return top > 0 && y < top;
}

// }}}

// {{{ Implementation
JSWindow::~JSWindow()
{
    if (m_Dragging) {
        /* cleanup drag files */
    }

};

void JSWindow::onReady(v8::Local<v8::Object> layout)
{
    v8::Local<v8::Value> arg[1];

    if (!layout.IsEmpty()) {
        v8::Local<v8::Object> rlayout = layout;
        arg[0] = JSUtils::ObjectOrNullValue(m_Cx, rlayout);
    } else {
        v8::Local<v8::Object> lobj = JSUtils::NewArray(m_Cx, 0);
        arg[0] = JSUtils::ObjectOrNullValue(m_Cx, lobj);
    }
    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> onready;
    if (JSUtils::GetProperty(m_Cx, obj, "_onready", &onready) && onready->IsObject()
        && JSUtils::IsCallable(onready.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, obj, onready, arg, &rval);
    }
}

/* After the module scripts of <assets> (NML::onAssetsBlockReady()) */
void JSWindow::onLoaded()
{
    Frontend::Context *context = Context::GetObject<Frontend::Context>(m_Cx);

    /* What the window shows from now on is the application : one frame at least */
    context->setApplicationReady();
    context->requestFrame();

    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> onloaded;
    if (JSUtils::GetProperty(m_Cx, obj, "_onloaded", &onloaded)
        && onloaded->IsObject() && JSUtils::IsCallable(onloaded.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, obj, onloaded,
                                   JSCallValues(), &rval);
    }
}

bool JSWindow::onClose()
{
    v8::Local<v8::Value> onclose;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_onbeforeclose", &onclose)
        && onclose->IsObject()
        && JSUtils::IsCallable(onclose.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, obj, onclose, JSCallValues(),
                             &rval);

        return (rval->IsUndefined() || rval->IsTrue());
    }

    return true;
}

void JSWindow::assetReady(const NMLTag &tag)
{
#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE)

    v8::Isolate *cx = m_Cx;
    v8::Local<v8::Value> jevent[1];

    v8::Local<v8::Object> event = JSUtils::NewObject(cx);
    jevent[0] = event;

    v8::Local<v8::Value> onassetready;
    v8::Local<v8::Object> obj = m_Instance;

    if (JSUtils::GetProperty(cx, obj, "_onassetready", &onassetready)
        && onassetready->IsObject()
        && JSUtils::IsCallable(onassetready.As<v8::Object>())) {

        v8::Local<v8::String> tagStr = JSUtils::NewString(cx, (const char *)tag.tag);
        v8::Local<v8::String> idStr = JSUtils::NewString(cx, (const char *)tag.id);
        v8::Local<v8::String> dataStr = JSUtils::NewStringWithEncoding(cx, (const char *)tag.content.data,
                                               tag.content.len, "utf8");
        EVENT_PROP("tag", tagStr);
        EVENT_PROP("id", idStr);
        EVENT_PROP("data", dataStr);        

        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(cx, event, onassetready, jevent, &rval);
    }
#undef EVENT_PROP
}

void JSWindow::windowFocus()
{
    v8::Local<v8::Value> onfocus;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_onfocus", &onfocus) && onfocus->IsObject()
        && JSUtils::IsCallable(onfocus.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, {}, onfocus,
                             JSCallValues(), &rval);
    }
}

void JSWindow::windowBlur()
{
    v8::Local<v8::Value> onblur;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_onblur", &onblur) && onblur->IsObject()
        && JSUtils::IsCallable(onblur.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, {}, onblur,
                             JSCallValues(), &rval);
    }
}

/*
    The "safeareachange" event, with what the system covers now at the edges of the window :
    { top, right, bottom, left }, in points
*/
/*
    What the system covers at the top of the area of the application : nothing once that is kept
    out of it (window.keepSafeArea(), see Frontend::Context::getContentTop())
*/
static double SafeTop(Frontend::Context *nctx, const float *area)
{
    return nctx->keepsSafeArea() ? 0 : static_cast<double>(area[0]);
}

void JSWindow::safeAreaChanged(const float *area)
{
    Frontend::Context *nctx = Context::GetObject<Frontend::Context>(m_Cx);
    /* The application has another height when its top moved : it's told first */
    bool moved = nctx->safeAreaChanged();

    if (moved) {
        if (Interface::UIInterface *ui = nctx->peekUI()) {
            this->fireResize(ui->getWidth(), ui->getHeight());
        }
    }

    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);

    if (obje.IsEmpty()) {
        return;
    }

    JSObjectBuilder obj(m_Cx, obje);

    obj.set("top", SafeTop(nctx, area));
    obj.set("right", static_cast<double>(area[1]));
    obj.set("bottom", static_cast<double>(area[2]));
    obj.set("left", static_cast<double>(area[3]));

    v8::Local<v8::Value> evVal = obj.jsval();

    this->fireJSEvent("safeareachange", evVal);
}

/* A place of the keyboard of the screen in the area of the application : nothing when it isn't there */
static double KeyboardTop(v8::Isolate *cx, const float *rect)
{
    return rect[2] > 0 && rect[3] > 0 ? static_cast<double>(rect[1]) - ContentTop(cx) : 0;
}

/*
    The "keyboardchange" event : where the keyboard of the screen goes (x, y, width, height in the
    area of the application, 0 when it leaves) and in how long (duration, in seconds), when it
    starts to move
*/
void JSWindow::keyboardChanged(const float *rect, double duration)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);

    if (obje.IsEmpty()) {
        return;
    }

    JSObjectBuilder obj(m_Cx, obje);

    obj.set("x", static_cast<double>(rect[0]));
    obj.set("y", KeyboardTop(m_Cx, rect));
    obj.set("width", static_cast<double>(rect[2]));
    obj.set("height", static_cast<double>(rect[3]));
    obj.set("duration", duration);

    v8::Local<v8::Value> evVal = obj.jsval();

    this->fireJSEvent("keyboardchange", evVal);
}

/* The "openurl" event : { url } */
void JSWindow::urlOpened(const char *url)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);

    if (obje.IsEmpty()) {
        return;
    }

    JSObjectBuilder obj(m_Cx, obje);

    obj.set("url", url);

    v8::Local<v8::Value> evVal = obj.jsval();

    this->fireJSEvent("openurl", evVal);
}

/* The "colorschemechange" event : { scheme : "light" or "dark" } */
void JSWindow::colorSchemeChanged(bool dark)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);

    if (obje.IsEmpty()) {
        return;
    }

    JSObjectBuilder obj(m_Cx, obje);

    obj.set("scheme", dark ? "dark" : "light");

    v8::Local<v8::Value> evVal = obj.jsval();

    this->fireJSEvent("colorschemechange", evVal);
}

/* The mouse left the window, or went to the part of the title bar that drags it */
void JSWindow::windowMouseLeave()
{
    /* The real mouse left the window while simulateMouse() drives the application */
    if (this->realMouseIgnored()) {
        return;
    }

    v8::Local<v8::Value> onleave;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_onmouseleave", &onleave) && onleave->IsObject()
        && JSUtils::IsCallable(onleave.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, {}, onleave,
                             JSCallValues(), &rval);
    }
}

/*
    The wheel turned by (xrel, yrel) points, positive away from the user and to
    the left: the "mousewheel" event of the canvas under the mouse and of its
    parents, which the DOM makes its "wheel" event of. Scrolling is another
    event (kScroll_type): this one is for what does something else with the
    wheel (a zoom, a list to flip through).
*/
void JSWindow::mouseWheel(double xrel, double yrel, int x, int y)
{
    /* Not the application (see mouseClick()) */
    if (OverTitleBar(m_Cx, y)) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY)


    /*
        |xrel| and |yrel| are positive when the wheel is rolled down or to the
        right, as the "scroll" events of the canvases (see Architecture/Wheel.md).

        The canvas under the mouse gets a "mousewheel" event too, which the
        DOM makes its "wheel" event of : positive away from the user, as the
        mouse events of 2016.
    */
    Context *nctx  = Context::GetObject<Frontend::Context>(m_Cx);
    InputEvent ev(InputEvent::kMouseWheel_Type, x, y);
    ev.m_ScrollX = -xrel;
    ev.m_ScrollY = -yrel;

    nctx->getInputHandler()->pushEvent(ev);

    /* The "wheel" event of the window */
    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Value> xrelv = v8::Number::New(m_Cx, xrel);
    v8::Local<v8::Value> yrelv = v8::Number::New(m_Cx, yrel);
    v8::Local<v8::Value> xv = v8::Integer::New(m_Cx, x);
    v8::Local<v8::Value> yv = v8::Integer::New(m_Cx, y - ContentTop(m_Cx));
    EVENT_PROP("xrel", xrelv);
    EVENT_PROP("yrel", yrelv);
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> onwheel;
    if (JSUtils::GetProperty(m_Cx, obj, "_onmousewheel", &onwheel)
        && onwheel->IsObject()
        && JSUtils::IsCallable(onwheel.As<v8::Object>())) {

        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, onwheel, jevent, &rval);
    }

    /* window.on("wheel", fn) / addEventListener, next to the _onmousewheel callback */
    {
        v8::Local<v8::Value> evv = event;
        this->fireJSEvent("wheel", evv);
    }

/*
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    this->fireJSEvent("wheel", obje);
    */

#undef EVENT_PROP
}

void JSWindow::keyupdown(
    int keycode, int mod, int state, int repeat, int location)
{
#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_ENUMERATE)


    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Value> keyV = v8::Integer::New(m_Cx, keycode);
    v8::Local<v8::Value> locationV = v8::Integer::New(m_Cx, location);
    v8::Local<v8::Value> alt = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Alt));
    v8::Local<v8::Value> ctl = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Control));
    v8::Local<v8::Value> shift = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Shift));
    v8::Local<v8::Value> meta = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Meta));
    v8::Local<v8::Value> space = v8::Boolean::New(m_Cx, keycode == 32);
    v8::Local<v8::Value> rep = v8::Boolean::New(m_Cx, !!(repeat));
    EVENT_PROP("keyCode", keyV);
    EVENT_PROP("location", locationV);
    EVENT_PROP("altKey", alt);
    EVENT_PROP("ctrlKey", ctl);
    EVENT_PROP("shiftKey", shift);
    EVENT_PROP("metaKey", meta);
    EVENT_PROP("spaceKey", space);
    EVENT_PROP("repeat", rep);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> onkeyupdown;
    if (JSUtils::GetProperty(m_Cx, obj, (state ? "_onkeydown" : "_onkeyup"),
                       &onkeyupdown)
        && onkeyupdown->IsObject()
        && JSUtils::IsCallable(onkeyupdown.As<v8::Object>())) {

        v8::Local<v8::Value> rval;

        JSUtils::CallFunctionValue(m_Cx, event, onkeyupdown, jevent, &rval);
    }
#undef EVENT_PROP
}

#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)
/*
    The text being composed : |start| is where its caret is and |length| what
    is selected after it, in characters (-1 when the system doesn't tell)
*/
void JSWindow::textEdit(const char *data, int start, int length)
{

    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::String> str = JSUtils::NewStringWithEncoding(m_Cx, data, strlen(data), "utf8");
    EVENT_PROP("val", str);
    EVENT_PROP("start", start);
    EVENT_PROP("length", length);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Value> ontextedit;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_ontextedit", &ontextedit)
        && ontextedit->IsObject()
        && JSUtils::IsCallable(ontextedit.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, ontextedit, jevent, &rval);
    }
}

void JSWindow::textSelect(int start, int end)
{
    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    EVENT_PROP("start", start);
    EVENT_PROP("end", end);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Value> ontextselect;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_ontextselect", &ontextselect)
        && ontextselect->IsObject()
        && JSUtils::IsCallable(ontextselect.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, ontextselect, jevent, &rval);
    }
}

void JSWindow::textInput(const char *data)
{

    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::String> str = JSUtils::NewStringWithEncoding(m_Cx, data, strlen(data), "utf8");
    EVENT_PROP("val", str);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Value> ontextinput;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_ontextinput", &ontextinput)
        && ontextinput->IsObject()
        && JSUtils::IsCallable(ontextinput.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, ontextinput, jevent, &rval);
    }

    /* window.on("textinput", fn) / addEventListener, next to the _ontextinput callback */
    {
        v8::Local<v8::Value> evv = event;
        this->fireJSEvent("textinput", evv);
    }
}
#undef EVENT_PROP

bool JSWindow::finger(int phase, int id, float x, float y, int *pan)
{
    static const char *phases[] = { "start", "move", "end", "cancel" };

    if (phase < 0 || phase > 3) {
        return false;
    }

    /*
        A finger that comes down on the title bar of the framework is for its buttons, which the
        mouse made of it presses : the listeners of the window don't get it, as with a title bar
        of the system (see mouseClick()). What follows of it is the one of a finger they don't know.
    */
    if (phase == 0 && OverTitleBar(m_Cx, static_cast<int>(y))) {
        return false;
    }

    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);

    if (obje.IsEmpty()) {
        return false;
    }

    JSObjectBuilder obj(m_Cx, obje);

    obj.set("phase", phases[phase]);
    obj.set("id", static_cast<int32_t>(id));
    obj.set("x", static_cast<double>(x));
    obj.set("y", static_cast<double>(y) - ContentTop(m_Cx));

    v8::Local<v8::Value> evVal = obj.jsval();

    this->fireJSEvent("finger", evVal);

    /* What the finger may scroll (touch-action : "x", "y", "none"), set on the event by the document */
    v8::Local<v8::Value> axis;

    if (pan && JSUtils::GetProperty(m_Cx, obje, "pan", &axis) && axis->IsString()) {
        JSAutoByteString value(m_Cx, axis.As<v8::String>());

        *pan = value.ptr() && strcmp(value.ptr(), "x") == 0 ? 1 : value.ptr() && strcmp(value.ptr(), "y") == 0 ? 2
               : value.ptr() && strcmp(value.ptr(), "none") == 0 ? 3 : 0;
    }

    v8::Local<v8::Value> prevented;

    return JSUtils::GetProperty(m_Cx, obje, "defaultPrevented", &prevented) && prevented->IsTrue();
}

void JSWindow::onKeyUpDown(int keyCode, int location, int mod, bool repeat, bool isUpKey)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    JSObjectBuilder obj(m_Cx, obje);

    v8::Local<v8::Value> space = v8::Boolean::New(m_Cx, keyCode == 32);
    v8::Local<v8::Value> repeatValue = v8::Boolean::New(m_Cx, !!(repeat));
    v8::Local<v8::Value> locationValue = v8::Integer::New(m_Cx, location);

    v8::Local<v8::Value> alt = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Alt));
    v8::Local<v8::Value> ctl = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Control));
    v8::Local<v8::Value> shift = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Shift));
    v8::Local<v8::Value> meta = v8::Boolean::New(m_Cx, !!(mod & InputEvent::kKeyModifier_Meta));

    obj.set("keyCode", keyCode);
    obj.set("location", locationValue);
    obj.set("repeat", repeatValue);
    obj.set("altKey", alt);
    obj.set("ctrlKey", ctl);
    obj.set("shiftKey", shift);
    obj.set("metaKey", meta);
    obj.set("spaceKey", space);

    v8::Local<v8::Value> evVal = obj.jsval();

    if (isUpKey) {
        this->fireJSEvent("keyup", evVal);
    } else {
        this->fireJSEvent("keydown", evVal);
    }
}

void JSWindow::onKeyPress(const char *c)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("char", c);

    v8::Local<v8::Value> evVal = obj.jsval();
    this->fireJSEvent("keypress", evVal);
}


void JSWindow::onCompositionStart()
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("data", "");

    v8::Local<v8::Value> evVal = obj.jsval();
    this->fireJSEvent("compositionstart", evVal);
}

void JSWindow::onCompositionUpdate(const char *data)
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    JSObjectBuilder obj(m_Cx, obje);

    v8::Local<v8::String> dataStr = JSUtils::NewStringWithEncoding(
                                   m_Cx, data, strlen(data), "utf8");

    obj.set("data", dataStr);

    v8::Local<v8::Value> evVal = obj.jsval();
    this->fireJSEvent("compositionupdate", evVal);
}

void JSWindow::onCompositionEnd()
{
    v8::Local<v8::Object> obje = JSEvents::CreateEventObject(m_Cx);
    JSObjectBuilder obj(m_Cx, obje);

    obj.set("data", "");

    v8::Local<v8::Value> evVal = obj.jsval();
    this->fireJSEvent("compositionend", evVal);
}

void JSWindow::systemMenuClicked(const char *id)
{
    v8::Isolate *cx = m_Cx;
    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);

    NIDIUM_JSOBJ_SET_PROP_CSTR(event, "id", id);
    v8::Local<v8::Value> ev[1];
    ev[0] = JSUtils::ObjectOrNullValue(cx, event);
    v8::Local<v8::Object> obj = m_Instance;
    JSOBJ_CALLFUNCNAME(obj, "_onsystemtrayclick", ev);
}

bool JSWindow::onHardwareKey(InputEvent::Type evType)
{
    v8::Local<v8::Object> evObj = JSEvents::CreateEventObject(m_Cx);
    v8::Local<v8::Value> evValue;

    evValue = JSUtils::ObjectOrNullValue(m_Cx, evObj);

    const char *evName = InputEvent::GetName(evType);

    this->fireJSEvent(evName, evValue);

    v8::Local<v8::Value> defaultPrevented;
    if (JSUtils::GetProperty(m_Cx, evObj, "defaultPrevented", &defaultPrevented)) {
        if (defaultPrevented->IsBoolean() && defaultPrevented->IsTrue()) {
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
bool JSWindow::JS_simulateMouse(v8::Isolate *cx,
                                v8::Local<v8::String> type,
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

        /* Whole pixels, as they always were for a simulated wheel */
        ev.m_ScrollX = a ? static_cast<int>(*a) : 0;
        ev.m_ScrollY = b ? static_cast<int>(*b) : 0;
        ev.m_data[2] = 0; // velocityX
        ev.m_data[3] = 0; // velocityY
        ev.m_data[4] = InputEvent::kScrollState_move;
        ev.m_data[5] = 0; // consumed
        ev.m_data[6] = 0; // the notches of a wheel, not a gesture

        nctx->getInputHandler()->pushEvent(ev);
        this->mouseWheel(ev.m_ScrollX, ev.m_ScrollY, ix, iy);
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
bool JSWindow::JS_simulateKey(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 2 || !args[0]->IsString()) {
        JSUtils::ReportError(cx, "simulateKey(type, keyCode, options) : invalid arguments");
        return false;
    }

    JSAutoByteString ctype(cx, args[0].As<v8::String>());
    int32_t keyCode = 0;
    int32_t location = 0;
    bool repeat = false;
    int mod = 0;

    if (!ctype.ptr() || !JSUtils::ToInt32(cx, args[1], &keyCode)) {
        return false;
    }

    if (args.length() > 2 && args[2]->IsObject()) {
        v8::Local<v8::Object> opts = args[2].As<v8::Object>();
        v8::Local<v8::Value> v;
        static const struct {
            const char *name;
            int bit;
        } flags[] = { { "shift", InputEvent::kKeyModifier_Shift },
                      { "alt", InputEvent::kKeyModifier_Alt },
                      { "ctrl", InputEvent::kKeyModifier_Control },
                      { "meta", InputEvent::kKeyModifier_Meta } };

        for (const auto &flag : flags) {
            if (!JSUtils::GetProperty(cx, opts, flag.name, &v)) {
                return false;
            }
            if (JSUtils::ToBoolean(cx, v)) {
                mod |= flag.bit;
            }
        }

        if (!JSUtils::GetProperty(cx, opts, "location", &v)) {
            return false;
        }
        if (!v->IsUndefined() && !JSUtils::ToInt32(cx, v, &location)) {
            return false;
        }

        if (!JSUtils::GetProperty(cx, opts, "repeat", &v)) {
            return false;
        }
        repeat = JSUtils::ToBoolean(cx, v);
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
bool JSWindow::JS_simulateText(v8::Isolate *cx, v8::Local<v8::String> text)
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
    as the system gives it (SDLUIInterface::handleEvent()), which simulated
    input makes ignored for 1 s :
        _systemEvent("move", x, y)
        _systemEvent("wheel", x, y, dx, dy)      in steps of the wheel
        _systemEvent("keydown" | "keyup", key[, mod])   SDL keycode and modifiers
        _systemEvent("text", "typed")
    and what a platform tells of where the application is shown (UIInterface::environmentEvent()),
    in the points of the window :
        _systemEvent("colorscheme", dark)        1 : the system is dark, 0 : light
        _systemEvent("safearea", top, right, bottom, left)
        _systemEvent("keyboard", x, y, width, height)   the keyboard of the screen, zeros when it goes
        _systemEvent("textselect", start, end)   the system selected in the field that has the focus
        _systemEvent("openurl", "nidium://...")  the system gave a link to open
        _systemEvent("devicelost", 0)            the device of the GPU is lost (WindowRenderer::loseDevice())
*/
bool JSWindow::JS__systemEvent(v8::Isolate *cx,
                               v8::Local<v8::String> type,
                               v8::Local<v8::Value> a,
                               std::optional<double> b,
                               std::optional<double> c,
                               std::optional<double> d)
{
    JSAutoByteString ctype(cx, type);
    JSAutoByteString ctext;
    int32_t ia = 0;

    if (!ctype.ptr()) {
        return false;
    }

    if (a->IsString()) {
        v8::Local<v8::String> str = a.As<v8::String>();
        ctext.encodeUtf8(cx, str);
    } else {
        /* What can't be a number isn't an event : false, without an exception */
        v8::TryCatch notANumber(cx);

        if (!JSUtils::ToInt32(cx, a, &ia)) {
            return false;
        }
    }

    UIInterface *ui = Context::GetObject<Frontend::Context>(cx)->getUI();
    const int ib = b ? static_cast<int>(*b) : 0, ic = c ? static_cast<int>(*c) : 0, id = d ? static_cast<int>(*d) : 0;

    if (ctext.ptr() && !strcmp(ctype.ptr(), "openurl")) {
        ui->setOpenedURL(ctext.ptr());
        return true;
    }

    /* What any platform tells of where the application is shown, then the events of this one */
    if (!ctext.ptr() && ui->environmentEvent(ctype.ptr(), ia, ib, ic, id)) {
        return true;
    }

    return ui->systemEvent(ctype.ptr(), ia, ib, ic, id, ctext.ptr());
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
bool JSWindow::JS_captureWindow(v8::Isolate *cx, JSCallArgs &args)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    CanvasHandler *root = nctx ? nctx->getRootHandler() : nullptr;
    Canvas2DContext *ctx = root ? static_cast<Canvas2DContext *>(root->getContext()) : nullptr;

    if (!ctx || !ctx->getSkiaContext()) {
        JSUtils::ReportError(cx, "captureWindow() : the window has no surface");
        return false;
    }

    nctx->getUI()->makeMainGLCurrent();

    sk_sp<SkSurface> surface = ctx->getSkiaContext()->getSurface();

    if (!surface) {
        JSUtils::ReportError(cx, "captureWindow() : the window has no surface");
        return false;
    }

    const bool preview = args.length() && args[0]->IsNumber();
    // Scale on the GPU before readback. The inspector asks for the size
    // actually on screen. Keep ordinary screenshots at full resolution.
    if (preview) {
        const double edge = args[0].As<v8::Number>()->Value();
        if (!(edge >= 1 && edge <= 2048)) {
            JSUtils::ReportError(cx, "captureWindow() : invalid preview size");
            return false;
        }
        const int longest = std::max(surface->width(), surface->height());
        if (edge < longest) {
            const double scale = floor(edge) / longest;
            const int width = std::max(1, static_cast<int>(round(surface->width() * scale)));
            const int height = std::max(1, static_cast<int>(round(surface->height() * scale)));
            auto small = surface->makeSurface(width, height);
            if (!small) {
                JSUtils::ReportError(cx, "captureWindow() : cannot create preview surface");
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

    if (!bitmap.tryAllocPixels(info) || !Graphics::ReadGPUPixels(Graphics::SkiaContext::GetGrContext(), surface.get(), info, bitmap.getPixels(),
                                    bitmap.rowBytes(), 0, 0)) {
        JSUtils::ReportError(cx, "captureWindow() : failed to read the window");
        return false;
    }

    SkDynamicMemoryWStream stream;
    if (!(preview ? encodePreview(stream, bitmap.pixmap())
                  : SkPngEncoder::Encode(&stream, bitmap.pixmap(), {}))) {
        JSUtils::ReportError(cx, "captureWindow() : failed to encode the image");
        return false;
    }

    sk_sp<SkData> data = stream.detachAsData();

    if (args.length() > 0 && args[0]->IsString()) {
        JSAutoByteString cpath(cx, args[0].As<v8::String>());
        Core::Path resolved(cpath.ptr());
        const char *file = resolved.path();

        /* Core::Path refuses what is out of the directories of the application */
        if (!file || !resolved.GetScheme()->AllowSyncStream()) {
            JSUtils::ReportError(cx, "captureWindow() : invalid path %s", cpath.ptr());
            return false;
        }

        if (strncmp(file, "file://", 7) == 0) {
            file += 7;
        }

        FILE *fd = fopen(file, "wb");

        if (!fd) {
            JSUtils::ReportError(cx, "captureWindow() : can't write %s", cpath.ptr());
            return false;
        }

        size_t written = fwrite(data->data(), 1, data->size(), fd);
        fclose(fd);

        args.rval().setBoolean(written == data->size());

        return true;
    }

    v8::Local<v8::Object> buffer = JSUtils::NewArrayBufferWithCopiedContents(cx, data->size(), data->data());

    if (buffer.IsEmpty()) {
        return false;
    }

    args.rval().setObject(buffer);

    return true;
}

bool JSWindow::realMouseIgnored() const
{
    return !m_Simulating && UIInterface::RealInputIgnored();
}

void JSWindow::mouseClick(int x, int y, int state, int button, int clicks, int flags)
{
    /*
        What is made of a finger isn't asked again : the finger was let in, or not, when it came
        down (SDLUIInterface), and the press it made is let go whenever it starts to scroll
        (TouchScroll, at a tick : not while window.touch() runs)
    */
    if (!(flags & kMouse_Touch) && this->realMouseIgnored()) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)


    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);

    Context *nctx  = Context::GetObject<Frontend::Context>(m_Cx);
    InputEvent ev(state ? InputEvent::kMouseClick_Type
                        : InputEvent::kMouseClickRelease_Type,
                  x, y);

    ev.setData(0, button);
    bool cancelled = (flags & kMouse_Cancelled) != 0;

    ev.setData(1, flags);

    nctx->getInputHandler()->pushEvent(ev);

    /*
        Handle double click.
        clicks receiv the number of successive clicks.
        Only trigger for even number on release.
    */
    if (clicks % 2 == 0 && !state && !cancelled) {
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

    v8::Local<v8::Value> xv = v8::Integer::New(m_Cx, x);
    v8::Local<v8::Value> yv = v8::Integer::New(m_Cx, y - ContentTop(m_Cx));
    v8::Local<v8::Value> bv = v8::Integer::New(m_Cx, button);
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);
    EVENT_PROP("which", bv);

    v8::Local<v8::Value> truev = v8::True(m_Cx);

    if (cancelled) {
        EVENT_PROP("cancelled", truev);
    }

    if (flags & kMouse_Touch) {
        EVENT_PROP("touch", truev);
    }

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);
    v8::Local<v8::Value> onclick;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, (state ? "_onmousedown" : "_onmouseup"),
                       &onclick)
        && onclick->IsObject()
        && JSUtils::IsCallable(onclick.As<v8::Object>())) {

        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, onclick, jevent, &rval);
    }

    /* window.on("mousedown" | "mouseup", fn) / addEventListener, next to the _onmousedown/_onmouseup callbacks */
    {
        v8::Local<v8::Value> evv = event;
        this->fireJSEvent(state ? "mousedown" : "mouseup", evv);
    }
#undef EVENT_PROP
}

bool JSWindow::dragEvent(const char *name, int x, int y)
{
#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Value> xv = v8::Integer::New(m_Cx, x);
    v8::Local<v8::Value> yv = v8::Integer::New(m_Cx, y - ContentTop(m_Cx));
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);

    if (m_DraggedFiles) {
        v8::Local<v8::Object> drag = m_DraggedFiles;
        EVENT_PROP("files", drag);
    }

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Value> ondragevent;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, name, &ondragevent) && ondragevent->IsObject()
        && JSUtils::IsCallable(ondragevent.As<v8::Object>())) {
        v8::Local<v8::Value> rval;

        if (!JSUtils::CallFunctionValue(m_Cx, event, ondragevent, jevent, &rval)) {
            ndm_log(NDM_LOG_ERROR, "Window", "Failed to exec func");
            return false;
        }

        return rval->IsTrue();
    }

    return false;
#undef EVENT_PROP
}

bool JSWindow::dragBegin(int x, int y, const char *const *files, size_t nfiles)
{
#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)

    if (m_Dragging) {
        return false;
    }
    m_Dragging = true; // Duh..

    m_DraggedFiles.set(m_Cx, JSUtils::NewArray(m_Cx, (int)nfiles));

    v8::Local<v8::Object> dragged = m_DraggedFiles;

    for (int i = 0; i < nfiles; i++) {
        v8::Local<v8::Value> val = JSFile::GenerateJSObject(m_Cx, files[i]);
        JSUtils::SetElement(m_Cx, dragged, i, val);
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

    m_DraggedFiles.reset();
    m_Dragging     = false;
}

void JSWindow::resized(int width, int height)
{
    Context::GetObject<Frontend::Context>(m_Cx)->sizeChanged(width, height);
}

void JSWindow::fireResize(int width, int height)
{
    v8::Local<v8::Object> ev = JSEvents::CreateEventObject(m_Cx);
    if (ev.IsEmpty()) {
        return;
    }
    JSObjectBuilder b(m_Cx, ev);
    b.set("width", width);
    b.set("height", nl_max(height - ContentTop(m_Cx), 0));
    v8::Local<v8::Value> evVal = b.jsval();
    this->fireJSEvent("resize", evVal);
}

void JSWindow::mouseMove(int x, int y, int xrel, int yrel, bool byFinger)
{
    if (!byFinger && this->realMouseIgnored()) {
        return;
    }

#define EVENT_PROP(name, val)                 \
    JSUtils::DefineProperty(m_Cx, event, name, val, \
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

    v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Value> xv = v8::Integer::New(m_Cx, x);
    v8::Local<v8::Value> yv = v8::Integer::New(m_Cx, y - ContentTop(m_Cx));
    v8::Local<v8::Value> xrelv = v8::Integer::New(m_Cx, xrel);
    v8::Local<v8::Value> yrelv = v8::Integer::New(m_Cx, yrel);
    EVENT_PROP("x", xv);
    EVENT_PROP("y", yv);
    EVENT_PROP("xrel", xrelv);
    EVENT_PROP("yrel", yrelv);
    EVENT_PROP("clientX", xv);
    EVENT_PROP("clientY", yv);

    v8::Local<v8::Value> jevent[1];
    jevent[0] = JSUtils::ObjectOrNullValue(m_Cx, event);

    v8::Local<v8::Value> onmove;
    v8::Local<v8::Object> obj = m_Instance;
    if (JSUtils::GetProperty(m_Cx, obj, "_onmousemove", &onmove) && onmove->IsObject()
        && JSUtils::IsCallable(onmove.As<v8::Object>())) {

        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, event, onmove, jevent, &rval);
    }

    /* window.on("mousemove", fn) / addEventListener, next to the _onmousemove callback */
    {
        v8::Local<v8::Value> evv = event;
        this->fireJSEvent("mousemove", evv);
    }
#undef EVENT_PROP
}


/*
    The pixels of a point : what a <canvas> of a standard application sizes its
    bitmap with, and what a WebGL context asks for ({ pixelRatio }).
    NIDIUM_DEVICE_PIXEL_RATIO=2 answers another number than the one of the
    display, to see on any machine what an application draws for a display that
    has it : such a canvas has these pixels and is stretched to the window, whose
    own pixels don't change.
*/
bool JSWindow::JSGetter_devicePixelRatio(v8::Isolate *cx,
    JSRval vp)
{
    static const double forced = []() {
        const char *value  = getenv("NIDIUM_DEVICE_PIXEL_RATIO");
        const double ratio = value ? strtod(value, nullptr) : 0;

        return ratio >= 0.125 && ratio <= 8 ? ratio : 0;
    }();

    vp.setNumber(forced > 0 ? forced
                            : static_cast<double>(
                                  Interface::SystemInterface::GetInstance()->backingStorePixelRatio()));

    return true;
}

bool JSWindow::JSGetter_maximized(v8::Isolate *cx, JSRval vp)
{
    vp.setBoolean(
        Context::GetObject<Frontend::Context>(cx)->getUI()->isWindowMaximized());

    return true;
}

/* <titlebar> : "system", "custom" or "nidium" */
bool JSWindow::JSGetter_titleBarStyle(v8::Isolate *cx, JSRval vp)
{
    Frontend::NML *nml = Context::GetObject<Frontend::Context>(cx)->getNML();
    v8::Local<v8::String> str = JSUtils::NewString(cx, nml ? nml->getMetaTitleBarStyle() : "system");

    if (str.IsEmpty()) {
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
/*
    safeAreaInsets : what the system covers at the edges of the window (the status bar, the
    camera, the bar to go home), { top, right, bottom, left } in points. Zeros on a desktop.

    These three are read while an application starts, by its document : from what the window
    object knows (peekUI()), without making a window that is to come.
*/
bool JSWindow::JSGetter_safeAreaInsets(v8::Isolate *cx, JSRval vp)
{
    const float *area         = Context::GetObject<Frontend::Context>(cx)->peekUI()->getSafeArea();
    v8::Local<v8::Object> obje = JSUtils::NewObject(cx);

    if (obje.IsEmpty()) {
        return false;
    }

    JSObjectBuilder obj(cx, obje);

    obj.set("top", SafeTop(Context::GetObject<Frontend::Context>(cx), area));
    obj.set("right", static_cast<double>(area[1]));
    obj.set("bottom", static_cast<double>(area[2]));
    obj.set("left", static_cast<double>(area[3]));

    vp.set(obj.jsval());

    return true;
}

/*
    keyboardRect : where the keyboard of the screen is (or goes, while it moves), { x, y, width,
    height } in the area of the application, all 0 when it isn't there. Zeros on a desktop.
*/
bool JSWindow::JSGetter_keyboardRect(v8::Isolate *cx, JSRval vp)
{
    const float *rect          = Context::GetObject<Frontend::Context>(cx)->peekUI()->getKeyboardRect();
    v8::Local<v8::Object> obje = JSUtils::NewObject(cx);

    if (obje.IsEmpty()) {
        return false;
    }

    JSObjectBuilder obj(cx, obje);

    obj.set("x", static_cast<double>(rect[0]));
    obj.set("y", KeyboardTop(cx, rect));
    obj.set("width", static_cast<double>(rect[2]));
    obj.set("height", static_cast<double>(rect[3]));

    vp.set(obj.jsval());

    return true;
}

/*
    openedURL : the link the system gave the application to open (nidium://...), "" when there is
    none. It stays for the application that replaces this one (document.run()) : who handles it
    sets it to "".
*/
bool JSWindow::JSGetter_openedURL(v8::Isolate *cx, JSRval vp)
{
    const std::string &url    = Context::GetObject<Frontend::Context>(cx)->peekUI()->getOpenedURL();
    v8::Local<v8::String> str = JSUtils::NewString(cx, url.c_str());

    if (str.IsEmpty()) {
        return false;
    }

    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_openedURL(v8::Isolate *cx, v8::Local<v8::Value> value)
{
    /* Only the system gives one */
    Context::GetObject<Frontend::Context>(cx)->peekUI()->clearOpenedURL();

    return true;
}

/* colorScheme : "dark" when the system is (its appearance), "light" otherwise */
bool JSWindow::JSGetter_colorScheme(v8::Isolate *cx, JSRval vp)
{
    const bool dark           = Context::GetObject<Frontend::Context>(cx)->peekUI()->isDark();
    v8::Local<v8::String> str = JSUtils::NewString(cx, dark ? "dark" : "light");

    if (str.IsEmpty()) {
        return false;
    }

    vp.setString(str);

    return true;
}

/*
    keyboardResize : what the window does while the keyboard of the screen comes or goes (a
    phone) : "animated" (its height follows the keyboard at each frame), "once" (it changes when
    the keyboard starts to move) or "none" (it doesn't : the keyboard is over it, keyboardRect
    says where)
*/
bool JSWindow::JSGetter_keyboardResize(v8::Isolate *cx, JSRval vp)
{
    const UIInterface::KeyboardResize resize
        = Context::GetObject<Frontend::Context>(cx)->peekUI()->getKeyboardResize();
    const char *mode = resize == UIInterface::kKeyboardResize_Once
                           ? "once"
                           : resize == UIInterface::kKeyboardResize_None ? "none" : "animated";
    v8::Local<v8::String> str = JSUtils::NewString(cx, mode);

    if (str.IsEmpty()) {
        return false;
    }

    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_keyboardResize(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    UIInterface *ui           = Context::GetObject<Frontend::Context>(cx)->peekUI();
    v8::Local<v8::String> str = JSUtils::ToString(cx, vp);

    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString mode(cx, str);

    if (mode.ptr() && strcmp(mode.ptr(), "once") == 0) {
        ui->setKeyboardResize(UIInterface::kKeyboardResize_Once);
    } else if (mode.ptr() && strcmp(mode.ptr(), "animated") == 0) {
        ui->setKeyboardResize(UIInterface::kKeyboardResize_Animated);
    } else if (mode.ptr() && strcmp(mode.ptr(), "none") == 0) {
        ui->setKeyboardResize(UIInterface::kKeyboardResize_None);
    }

    return true;
}

// {{{ The bars of the system (a phone)
/*
    statusBarText : the color of the text of the status bar, "dark" (for a light application),
    "light" (for a dark one) or "auto" (the one of the appearance of the system)
*/
bool JSWindow::JSGetter_statusBarText(v8::Isolate *cx, JSRval vp)
{
    const UIInterface::StatusBarText text
        = Context::GetObject<Frontend::Context>(cx)
              ->peekUI()
              ->getSystemBars()
              .statusBarText;
    v8::Local<v8::String> str = JSUtils::NewString(
        cx, text == UIInterface::kStatusBarText_Dark    ? "dark"
            : text == UIInterface::kStatusBarText_Light ? "light"
                                                        : "auto");

    if (str.IsEmpty()) {
        return false;
    }

    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_statusBarText(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    UIInterface *ui = Context::GetObject<Frontend::Context>(cx)->peekUI();
    v8::Local<v8::String> str = JSUtils::ToString(cx, vp);

    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString text(cx, str);
    UIInterface::SystemBars bars = ui->getSystemBars();

    if (!text.ptr()) {
        return true;
    }

    if (strcmp(text.ptr(), "dark") == 0) {
        bars.statusBarText = UIInterface::kStatusBarText_Dark;
    } else if (strcmp(text.ptr(), "light") == 0) {
        bars.statusBarText = UIInterface::kStatusBarText_Light;
    } else if (strcmp(text.ptr(), "auto") == 0) {
        bars.statusBarText = UIInterface::kStatusBarText_Auto;
    } else {
        /* Ignored, as a value CSS doesn't know */
        return true;
    }

    ui->setSystemBars(bars);

    return true;
}

/* A flag of the bars : read, and given back to the platform once changed */
static bool SystemBarFlag(v8::Isolate *cx,
                          bool UIInterface::SystemBars::*flag,
                          v8::Local<v8::Value> *set,
                          JSRval *get)
{
    UIInterface *ui = Context::GetObject<Frontend::Context>(cx)->peekUI();

    if (get) {
        get->setBoolean(ui->getSystemBars().*flag);
        return true;
    }

    UIInterface::SystemBars bars = ui->getSystemBars();

    bars.*flag = JSUtils::ToBoolean(cx, *set);
    ui->setSystemBars(bars);

    return true;
}

/* statusBarHidden : the status bar is hidden (what it covered is the application's : safeAreaInsets) */
bool JSWindow::JSGetter_statusBarHidden(v8::Isolate *cx, JSRval vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::statusBarHidden, nullptr,
                         &vp);
}

bool JSWindow::JSSetter_statusBarHidden(v8::Isolate *cx,
                                        v8::Local<v8::Value> vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::statusBarHidden, &vp,
                         nullptr);
}

/* homeIndicatorHidden : the bar to go home hides itself a moment after the screen was last touched */
bool JSWindow::JSGetter_homeIndicatorHidden(v8::Isolate *cx, JSRval vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::homeIndicatorHidden,
                         nullptr, &vp);
}

bool JSWindow::JSSetter_homeIndicatorHidden(v8::Isolate *cx,
                                            v8::Local<v8::Value> vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::homeIndicatorHidden, &vp,
                         nullptr);
}

/*
    edgeGesturesDeferred : a swipe from an edge of the screen goes to the application first, and to
    the system (home, notifications) only when it's done again (a game)
*/
bool JSWindow::JSGetter_edgeGesturesDeferred(v8::Isolate *cx, JSRval vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::edgeGesturesDeferred,
                         nullptr, &vp);
}

bool JSWindow::JSSetter_edgeGesturesDeferred(v8::Isolate *cx,
                                             v8::Local<v8::Value> vp)
{
    return SystemBarFlag(cx, &UIInterface::SystemBars::edgeGesturesDeferred,
                         &vp, nullptr);
}
// }}}

bool JSWindow::JSGetter_contentTop(v8::Isolate *cx, JSRval vp)
{
    vp.setInt32(ContentTop(cx));

    return true;
}

bool JSWindow::JSSetter_contentTop(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    int32_t top;

    if (!JSUtils::ToInt32(cx, vp, &top)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->setContentTop(top);

    return true;
}

bool JSWindow::JSGetter_customTitleBar(v8::Isolate *cx, JSRval vp)
{
    /* What the application asked for : the window may be to come (UIInterface::createWindow()) */
    vp.setBoolean(
        Context::GetObject<Frontend::Context>(cx)->peekUI()->wantsCustomTitleBar());

    return true;
}

/* A debugger paused in JS : the system doesn't mark the window as not responding */
bool JSWindow::JS_keepResponsive(v8::Isolate *cx, JSCallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->keepResponsive();

    return true;
}

bool JSWindow::JS_minimize(v8::Isolate *cx, JSCallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->minimizeWindow();

    return true;
}

bool JSWindow::JS_maximize(v8::Isolate *cx, JSCallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->maximizeWindow();

    return true;
}

bool JSWindow::JS_restore(v8::Isolate *cx, JSCallArgs &args)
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
bool JSWindow::JS_setTitleBarArea(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t height = 0;
    std::vector<UIInterface::WindowRect> exclude;

    if (args.length() < 1 || !JSUtils::ToInt32(cx, args[0], &height)) {
        if (!JSUtils::IsExceptionPending(cx)) {
            JSUtils::ReportError(cx, "setTitleBarArea() needs a height");
        }
        return false;
    }

    if (args.length() > 1 && args[1]->IsObject()) {
        v8::Local<v8::Object> list = args[1].As<v8::Object>();
        bool isArray;
        uint32_t len = 0;

        if (!JSUtils::IsArrayObject(cx, list, &isArray) || !isArray
            || !JSUtils::GetArrayLength(cx, list, &len)) {
            if (!JSUtils::IsExceptionPending(cx)) {
                JSUtils::ReportError(cx, "setTitleBarArea() : the second argument is an array of rectangles");
            }
            return false;
        }

        for (uint32_t i = 0; i < len; i++) {
            v8::Local<v8::Value> item;
            if (!JSUtils::GetElement(cx, list, i, &item)) {
                return false;
            }
            if (!item->IsObject()) {
                continue;
            }

            v8::Local<v8::Object> rect = item.As<v8::Object>();
            double values[4] = { 0, 0, 0, 0 };
            const char *names[4] = { "left", "top", "width", "height" };

            for (int j = 0; j < 4; j++) {
                v8::Local<v8::Value> v;
                if (!JSUtils::GetProperty(cx, rect, names[j], &v)
                    || !JSUtils::ToNumber(cx, v, &values[j])) {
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

bool JSWindow::JSGetter_left(v8::Isolate *cx,
    JSRval vp)
{
    int x;
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();
    NUI->getWindowPosition(&x, NULL);

    vp.setInt32(x);

    return true;
}

bool JSWindow::JSSetter_left(v8::Isolate *cx,
    v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JSUtils::ToInt32(cx, vp, &dval)) {
        return true;
    }

    NUI->setWindowPosition((int)dval, NIDIUM_WINDOWPOS_UNDEFINED_MASK);

    return true;
}

bool JSWindow::JSGetter_top(v8::Isolate *cx,
    JSRval vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int y;
    NUI->getWindowPosition(NULL, &y);
    vp.setInt32(y);

    return true;
}

bool JSWindow::JSSetter_top(v8::Isolate *cx,
    v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JSUtils::ToInt32(cx, vp, &dval)) {
        return true;
    }

    NUI->setWindowPosition(NIDIUM_WINDOWPOS_UNDEFINED_MASK, (int)dval);

    return true;
}

bool JSWindow::JSGetter_innerWidth(v8::Isolate *cx,
    JSRval vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    vp.setInt32(NUI->getWidth());

    return true;
}

bool JSWindow::JSSetter_innerWidth(v8::Isolate *cx,
    v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JSUtils::ToInt32(cx, vp, &dval)) {
        return true;
    }

    dval = nl_max(dval, 1);

    Context::GetObject<Frontend::Context>(cx)
        ->setWindowSize((int)dval, NUI->getHeight());

    return true;
}

bool JSWindow::JSGetter_innerHeight(v8::Isolate *cx,
    JSRval vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    /* The height of the area of the application */
    vp.setInt32(nl_max(NUI->getHeight() - ContentTop(m_Cx), 0));

    return true;
}

bool JSWindow::JSSetter_innerHeight(v8::Isolate *cx,
    v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    int32_t dval;

    if (!JSUtils::ToInt32(cx, vp, &dval)) {
        return true;
    }

    dval = nl_max(dval, 1);

    Context::GetObject<Frontend::Context>(cx)
        ->setWindowSize((int)NUI->getWidth(), (int)dval + ContentTop(cx));

    return true;
}

bool JSWindow::JSGetter_title(v8::Isolate *cx,
    JSRval vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    const char *title = NUI->getWindowTitle();
    v8::Local<v8::String> str = JSUtils::NewStringWithEncoding(
                                   m_Cx, title, strlen(title), "utf8");
    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_title(v8::Isolate *cx,
    v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(m_Cx)->getUI();

    v8::Local<v8::String> vpStr = JSUtils::ToString(cx, vp);

    if (vpStr.IsEmpty()) {
        return false;
    }

    JSAutoByteString title(cx, vpStr);
    NUI->setWindowTitle(title.ptr());

    return true;
}

/*
    window.backdrop : "acrylic", "mica", "blur", "transparent" or "none", what
    the pixels the application leaves transparent show. Throws if the system
    can't.
*/
bool JSWindow::JSGetter_backdrop(v8::Isolate *cx, JSRval vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    v8::Local<v8::String> str = JSUtils::NewString(cx, NUI->getWindowBackdrop());
    if (str.IsEmpty()) {
        return false;
    }
    vp.setString(str);

    return true;
}

bool JSWindow::JSSetter_backdrop(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    v8::Local<v8::String> str = JSUtils::ToString(cx, vp);
    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString backdrop(cx, str);
    if (!backdrop.ptr()) {
        return false;
    }
    if (!NUI->setWindowBackdrop(backdrop.ptr())) {
        JSUtils::ReportError(cx, "The backdrop \"%s\" isn't supported", backdrop.ptr());
        return false;
    }

    return true;
}

/* window.cornerRadius : the rounded corners of the window, in pixels */
bool JSWindow::JSGetter_cornerRadius(v8::Isolate *cx, JSRval vp)
{
    vp.setInt32(Context::GetObject<Frontend::Context>(cx)->getUI()->getWindowCornerRadius());

    return true;
}

bool JSWindow::JSSetter_cornerRadius(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    int32_t radius;

    if (!JSUtils::ToInt32(cx, vp, &radius)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowCornerRadius(radius);

    return true;
}

bool JSWindow::JSGetter_scrollDirection(v8::Isolate *cx, JSRval vp)
{
    v8::Local<v8::String> str = JSUtils::NewString(cx, m_ReverseScroll ? "reverse" : "normal");
    if (str.IsEmpty()) return false;
    vp.setString(str);
    return true;
}

bool JSWindow::JSSetter_scrollDirection(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    bool normal = false, reverse = false;
    if (vp->IsString()) {
        v8::Local<v8::String> str = vp.As<v8::String>();
        JSAutoByteString direction(cx, str);
        if (!direction.ptr()) return false;
        normal  = strcmp(direction.ptr(), "normal") == 0;
        reverse = strcmp(direction.ptr(), "reverse") == 0;
    }
    if (!normal && !reverse) {
        JSUtils::ReportError(cx, "window.scrollDirection expects 'normal' or 'reverse'");
        return false;
    }
    m_ReverseScroll = reverse;
    return true;
}

/* window.aspectRatio / window.setAspectRatio(ratio) : lock content width/height ratio (0 = unlocked) */
bool JSWindow::JSGetter_aspectRatio(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(Context::GetObject<Frontend::Context>(cx)->getUI()->getWindowAspectRatio());
    return true;
}

bool JSWindow::JSSetter_aspectRatio(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    double ratio = 0.0;
    if (!JSUtils::ToNumber(cx, vp, &ratio)) {
        return false;
    }
    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowAspectRatio(static_cast<float>(ratio));
    return true;
}

bool JSWindow::JS_setAspectRatio(v8::Isolate *cx, JSCallArgs &args)
{
    double ratio = 0.0;
    if (args.length() >= 1 && !JSUtils::ToNumber(cx, args[0], &ratio)) {
        return false;
    }
    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowAspectRatio(static_cast<float>(ratio));
    args.rval().setUndefined();
    return true;
}

struct _nidiumopenfile
{
    _nidiumopenfile(v8::Isolate *cx, v8::Local<v8::Value> cb, bool dirs)
        : m_Cx(cx), m_Cb(cx, cb), m_Dirs(dirs)
    {
    }

    v8::Isolate *m_Cx;
    JSPersistent<v8::Value> m_Cb;
    /* openDirDialog() : the user chose directories */
    bool m_Dirs;
};

static void
nidium_window_openfilecb(void *_nof, const char *lst[], uint32_t len)
{
    struct _nidiumopenfile *nof = (struct _nidiumopenfile *)_nof;
    v8::Local<v8::Object> arr = JSUtils::NewArray(nof->m_Cx, len);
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

        v8::Local<v8::Value> val = (JSFile::GenerateJSObject(
                                           nof->m_Cx, lst[i]));
        JSUtils::SetElement(nof->m_Cx, arr, i, val);
    }

    v8::Local<v8::Value> jarr[1];
    jarr[0] = arr;
    v8::Local<v8::Value> rval;
    v8::Local<v8::Value> cb = nof->m_Cb;
    v8::Local<v8::Object> global = nof->m_Cx->GetCurrentContext()->Global();
    JSUtils::CallFunctionValue(nof->m_Cx, global, cb, jarr, &rval);

    delete nof;
}

/*
    The next openFileDialog() or openDirDialog() gives |choice| (an array of
    paths, absolute or relative to the application; null : the user cancels)
    without showing the dialog, as if the user chose it (tests, agents). What
    it gives can be read, as what the user chooses.
*/
bool JSWindow::JS_simulateFileDialog(v8::Isolate *cx, v8::Local<v8::Value> choice)
{
    m_SimulatedChoice.clear();
    m_HasSimulatedChoice = true;

    if (choice->IsNullOrUndefined()) {
        return true;
    }

    bool isArray = false;
    v8::Local<v8::Object> arr;

    if (choice->IsObject()) {
        arr = choice.As<v8::Object>();
    }
    uint32_t len = 0;

    if (arr.IsEmpty() || !JSUtils::IsArrayObject(cx, arr, &isArray) || !isArray
        || !JSUtils::GetArrayLength(cx, arr, &len)) {
        m_HasSimulatedChoice = false;
        JSUtils::ReportError(cx, "simulateFileDialog() : an array of paths, or null");
        return false;
    }

    for (uint32_t i = 0; i < len; i++) {
        v8::Local<v8::Value> v;
        if (!JSUtils::GetElement(cx, arr, i, &v)) {
            m_HasSimulatedChoice = false;
            return false;
        }
        v8::Local<v8::String> str = JSUtils::ToString(cx, v);
        if (str.IsEmpty()) {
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

/*
    What the wheel or the trackpad does, for tests (the system can't be asked to
    scroll): with the mouse at (x, y), a scroll of (dx, dy) points. |state| is
    0 for the start of a gesture, 1 while it moves (the default), 2 for its
    end; |flags| 1 for a gesture, 3 for its momentum, 0 for a notch of a wheel.
*/
void JSWindow::JS_scrollWheel(v8::Isolate *cx, double x, double y, double dx, double dy,
                              std::optional<int32_t> state, std::optional<int32_t> flags)
{
    /* From the area of the application to the window, as simulateMouse() and touch() */
    Context::GetObject<Frontend::Context>(cx)->getUI()->scrollWheel(
        x, y + ContentTop(cx), dx, dy, state.value_or(InputEvent::kScrollState_move), flags.value_or(0));
}

/*
    touch(phase, id, x, y) : a finger of a touch screen, as the system gives one ("start", "move",
    "end", "cancel" ; |id| is any number that tells it from the others, x and y are in the area of
    the application), for tests : the application gets it, its mouse and what scrolls with it.
*/
void JSWindow::JS_touch(v8::Isolate *cx, v8::Local<v8::String> phase, double id, double x, double y)
{
    JSAutoByteString name(cx, phase);
    const char *what = name.ptr() ? name.ptr() : "";
    int value        = strcmp(what, "start") == 0    ? Interface::TouchScroll::kDown
                       : strcmp(what, "end") == 0    ? Interface::TouchScroll::kUp
                       : strcmp(what, "cancel") == 0 ? Interface::TouchScroll::kCancel
                                                     : Interface::TouchScroll::kMotion;

    /* The mouse made of it is a simulated one : the real one is ignored meanwhile (simulateMouse()) */
    m_Simulating = true;
    UIInterface::SimulatedInput();

    struct Done
    {
        bool &flag;
        ~Done()
        {
            flag = false;
        }
    } done{ m_Simulating };

    /* From the area of the application to the window */
    Context::GetObject<Frontend::Context>(cx)->getUI()->finger(value, static_cast<uint64_t>(id), static_cast<float>(x),
                                                               static_cast<float>(y) + ContentTop(cx));
}

/*
    Whether a press at this point of the window would move it : what the system is answered, as
    of the last frame (canvas.windowDrag, "app-region" in CSS). For tests : a press can't be made
    from a script.
*/
bool JSWindow::JS_dragsWindowAt(v8::Isolate *cx, double x, double y)
{
    return Context::GetObject<Frontend::Context>(cx)->isWindowDragAt(x, y);
}

/*
    The window takes these sizes (an array : a width, a height, a width...) one after the other,
    as it does when the user drags its edge : at each step the system tells the size and a frame
    is drawn from there, and nothing else runs between two steps (no timer, no frame of the
    display). For tests : an edge can't be dragged from a script, and setSize() goes another way.
*/
bool JSWindow::JS_resizeByUser(v8::Isolate *cx, v8::Local<v8::Object> sizes)
{
    uint32_t length = 0;
    std::vector<int> list;

    if (!JSUtils::GetArrayLength(cx, sizes, &length)) {
        return false;
    }

    for (uint32_t i = 0; i < length; i++) {
        v8::Local<v8::Value> value;
        int32_t size;

        if (!JSUtils::GetElement(cx, sizes, i, &value) || !JSUtils::ToInt32(cx, value, &size)) {
            return false;
        }

        list.push_back(size);
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->resizeByUser(std::move(list));

    return true;
}

bool JSWindow::JS_setSize(v8::Isolate *cx, JSCallArgs &args)
{
    double w, h;

    if (!ConvertArgs(cx, args, 2, &w, &h)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->setWindowSize(w, h + ContentTop(cx));

    return true;
}

/*
    haptic(kind, intensity) : the feedback of the system ("light", "medium", "heavy", "soft", "rigid" : an
    impact, of intensity 0 to 1 ; "success", "warning", "error" ; "selection"), or haptic([events]) : a pattern,
    each event { time, duration, intensity, sharpness } (seconds, and 0 to 1 ; a duration of 0 is a tap). True
    when it's played : false where there is no haptics (a desktop).
*/
bool JSWindow::JS_haptic(v8::Isolate *cx, JSCallArgs &args)
{
    UIInterface *ui = Context::GetObject<Frontend::Context>(cx)->peekUI();
    v8::Local<v8::Context> context = cx->GetCurrentContext();

    if (args[0]->IsArray()) {
        v8::Local<v8::Array> list = args[0].As<v8::Array>();
        std::vector<UIInterface::HapticEvent> events;

        for (uint32_t i = 0; i < list->Length() && i < 4096; i++) {
            v8::Local<v8::Value> item;

            if (!list->Get(context, i).ToLocal(&item) || !item->IsObject()) {
                return JSUtils::ReportError(
                    cx, "haptic() : each event of a pattern is an object");
            }

            UIInterface::HapticEvent event;
            v8::Local<v8::Object> obj = item.As<v8::Object>();
            auto number               = [&](const char *name, double fallback) {
                v8::Local<v8::Value> value;
                double out = fallback;

                if (JSUtils::GetProperty(cx, obj, name, &value)
                    && value->IsNumber()) {
                    out = value.As<v8::Number>()->Value();
                }

                return std::isfinite(out) ? out : fallback;
            };

            event.time      = std::max(number("time", 0), 0.0);
            event.duration  = std::max(number("duration", 0), 0.0);
            event.intensity = static_cast<float>(
                std::min(std::max(number("intensity", 1), 0.0), 1.0));
            event.sharpness = static_cast<float>(
                std::min(std::max(number("sharpness", 0.5), 0.0), 1.0));
            events.push_back(event);
        }

        args.rval().setBoolean(!events.empty() && ui->hapticPattern(events));

        return true;
    }

    static const char *const kinds[]
        = { "light",   "medium",  "heavy", "soft",     "rigid",
            "success", "warning", "error", "selection" };
    v8::Local<v8::String> str = JSUtils::ToString(cx, args[0]);

    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString kind(cx, str);
    double intensity = 1;

    if (args.length() > 1 && args[1]->IsNumber()) {
        intensity = args[1].As<v8::Number>()->Value();
    }

    for (size_t i = 0; kind.ptr() && i < sizeof(kinds) / sizeof(kinds[0]);
         i++) {
        if (strcmp(kind.ptr(), kinds[i]) == 0) {
            const float level = static_cast<float>(
                std::isfinite(intensity)
                    ? std::min(std::max(intensity, 0.0), 1.0)
                    : 1.0);

            args.rval().setBoolean(
                ui->haptic(static_cast<UIInterface::Haptic>(i), level));

            return true;
        }
    }

    return JSUtils::ReportError(cx,
                                "haptic() : \"%s\" isn't a feedback (light, "
                                "medium, heavy, soft, rigid, "
                                "success, warning, error, selection)",
                                kind.ptr() ? kind.ptr() : "");
}

bool JSWindow::JS_openURL(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> url;
    if (!ConvertArgs(cx, args, 1, &url)) {
        return false;
    }

    JSAutoByteString curl(cx, url);

    SystemInterface::GetInstance()->openURLInBrowser(curl.ptr());

    return true;
}

bool JSWindow::JS_exec(v8::Isolate *cx, JSCallArgs &args)
{

    v8::Local<v8::String> url;
    if (!ConvertArgs(cx, args, 1, &url)) {
        return false;
    }

    JSAutoByteString curl(cx, url);
    const char *ret = SystemInterface::GetInstance()->execute(curl.ptr());

    v8::Local<v8::String> retStr = JSUtils::NewString(cx, ret);
    args.rval().setString(retStr);

    return true;
}

/*
    window.openApplication(path) : another nidium, in its own window, runs
    the NML at |path| (relative to the application, as File). This one
    goes on.
*/
bool JSWindow::JS_openApplication(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> path;
    if (!ConvertArgs(cx, args, 1, &path)) {
        return false;
    }

    JSAutoByteString cpath(cx, path);
    Core::Path resolved(cpath.ptr());
    const char *file = resolved.path();

    if (!file || !resolved.GetScheme()->AllowSyncStream()) {
        JSUtils::ReportError(cx, "openApplication() : invalid path %s", cpath.ptr());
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
bool JSWindow::JS_openInspector(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> url;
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
bool JSWindow::JS__inspectorSession(v8::Isolate *cx, JSCallArgs &args)
{
    /*
        The preload asks at each startup, before the window exists
        (UIInterface::createWindow()) : only what marks the window needs it
    */
    auto *nctx = Context::GetObject<Frontend::Context>(cx);
    auto *ui   = nctx->peekUI();
    int port = args.length() > 1 && args[1]->IsInt32() ? args[1].As<v8::Int32>()->Value() : 0;
    if (args.length() && args[0]->IsString()) {
        JSAutoByteString op(cx, args[0].As<v8::String>());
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

bool JSWindow::JS_alert(v8::Isolate *cx, JSCallArgs &args)
{

    v8::Local<v8::String> msg;
    if (!ConvertArgs(cx, args, 1, &msg)) {
        return false;
    }

    JSAutoByteString cmsg(cx, msg);
    SystemInterface::GetInstance()->alert(cmsg.ptr());

    return true;
}

bool JSWindow::JS_openDirDialog(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Value> callback;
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
bool JSWindow::JS_openFileDialog(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> types;
    v8::Local<v8::Value> callback;
    if (!ConvertArgs(cx, args, 2, &types, &callback)) {
        return false;
    }

    bool isarray = false;

    /* null : any file. The handle of a null given as an object is empty */
    bool anyFile = types.IsEmpty() || types->IsNull();

    if (!anyFile
        && (!JSUtils::IsArrayObject(cx, types, &isarray) || !isarray)) {
        JSUtils::ReportError(cx, "First parameter must be an array or null");
        return false;
    }
    uint32_t len = 0;

    char **ctypes = NULL;

    if (!anyFile) {
        JSUtils::GetArrayLength(cx, types, &len);

        ctypes = (char **)malloc(sizeof(char *) * (len + 1));
        memset(ctypes, 0, sizeof(char *) * (len + 1));
        int j = 0;
        for (int i = 0; i < len; i++) {
            v8::Local<v8::Value> val;
            if (!NIDIUM_JS_QUIET(cx, JSUtils::GetElement(cx, types, i, &val))) {
                continue;
            }
            if (val->IsString()) {
                v8::Local<v8::String> valStr = JSUtils::ToString(cx, val);
                v8::Local<v8::String> str = valStr;
                JSAutoByteString chars(cx, str);
                if (chars.ptr()) {
                    ctypes[j] = strdup(chars.ptr());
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
                free(ctypes[i]);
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
            free(ctypes[i]);
        }
        free(ctypes);
    }
    return true;
}

bool JSWindow::JS_requestAnimationFrame(v8::Isolate *cx, JSCallArgs &args)
{
    if (!JSUtils::ReportIfNotFunction(cx, args[0])) {

        return false;
    }

    args.rval().setNumber(this->addFrameCallback(args[0]));

    return true;
}

bool JSWindow::JS_cancelAnimationFrame(v8::Isolate *cx, JSCallArgs &args)
{
    double id = 0;

    if (args.length() > 0 && args[0]->IsNumber()) {
        id = static_cast<uint32_t>(args[0].As<v8::Number>()->Value());
    }

    if (id >= 1 && id <= UINT32_MAX) {
        this->cancelFrameCallback(static_cast<uint32_t>(id));
    }

    return true;
}

bool JSWindow::JS_center(v8::Isolate *cx, JSCallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->centerWindow();

    return true;
}

bool JSWindow::JS_setPosition(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t x = NIDIUM_WINDOWPOS_UNDEFINED_MASK;
    int32_t y = NIDIUM_WINDOWPOS_UNDEFINED_MASK;

    if (!args[0]->IsNullOrUndefined() && !JSUtils::ToInt32(cx, args[0], &x)) {
        return false;
    }

    if (!args[1]->IsNullOrUndefined() && !JSUtils::ToInt32(cx, args[1], &y)) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowPosition(x, y);

    return true;
}

bool JSWindow::JS_notify(v8::Isolate *cx, JSCallArgs &args)
{
    bool sound = false;

    v8::Local<v8::String> title;
    v8::Local<v8::String> body;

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

bool JSWindow::JS_quit(v8::Isolate *cx, JSCallArgs &args)
{
    nl_global *net
        = static_cast<nl_global *>(NidiumJS::GetContextPrivate(cx));
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    // The JS context is destroyed by quit(), it can't be done while it's executing
    // this function
    timer_dispatch_async(nidium_window_quit, NUI);

    return true;
}

bool JSWindow::JS_close(v8::Isolate *cx, JSCallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    NUI->hideWindow();

    return true;
}

bool JSWindow::JS_open(v8::Isolate *cx, JSCallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();

    NUI->showWindow();

    return true;
}

bool JSWindow::JS_setSystemTray(v8::Isolate *cx, JSCallArgs &args)
{
    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();
    v8::Local<v8::Object> jobj = args[0].As<v8::Object>();
    if (jobj.IsEmpty()) {
        NUI->disableSysTray();
        return true;
    }

    NIDIUM_JS_INIT_OPT();

    SystemMenu &menu = NUI->getSystemMenu();
    menu.deleteItems();

    NIDIUM_JS_GET_OPT_TYPE(jobj, "icon", Object)
    {
        v8::Local<v8::Object> jsimg = JSUtils::ToObjectOrNull(__curopt);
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
        v8::Local<v8::Object> arr = JSUtils::ToObjectOrNull(__curopt);
        bool isarray;
        if (JSUtils::IsArrayObject(cx, arr, &isarray) && isarray) {
            uint32_t len;
            JSUtils::GetArrayLength(cx, arr, &len);

            /*
                The list is a FIFO
                Walk in inverse order to keep the same Array definition order
            */
            for (int i = len - 1; i >= 0; i--) {
                v8::Local<v8::Value> val;
                if (!NIDIUM_JS_QUIET(cx, JSUtils::GetElement(cx, arr, i, &val))) {
                    continue;
                }
                if (val->IsObject()) {
                    v8::Local<v8::Object> valObj = val.As<v8::Object>();
                    SystemMenuItem *menuItem = new SystemMenuItem();
                    NIDIUM_JS_GET_OPT_TYPE(valObj, "title", String)
                    {

                        JSAutoByteString ctitle;
                        v8::Local<v8::String> str = __curopt.As<v8::String>();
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
                        v8::Local<v8::String> str = __curopt.As<v8::String>();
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
void JSWindow::JS_setTextInputArea(v8::Isolate *cx, double x, double y, double width, double height)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->setTextInputArea(
        static_cast<int>(x), static_cast<int>(y) + ContentTop(cx),
        static_cast<int>(width), static_cast<int>(height));
}

/*
    startTextInput(options) : a field that text is typed in has the focus. Where the keyboard
    is on the screen it comes, made for what |options| says : { type, enterKey,
    autocapitalize (strings), autocorrect, multiline (booleans) } (Interface::TextInputOptions).
    stopTextInput() : no field has it anymore, the keyboard of the screen goes.
*/
bool JSWindow::JS_startTextInput(v8::Isolate *cx, JSCallArgs &args)
{
    Interface::TextInputOptions options;

    if (args.length() > 0 && args[0]->IsObject()) {
        v8::Local<v8::Object> obj = args[0].As<v8::Object>();
        v8::Local<v8::Value> val;

        auto string = [&](const char *name, std::string *out) -> bool {
            if (!JSUtils::GetProperty(cx, obj, name, &val)) {
                return false;
            }

            if (val->IsString()) {
                v8::Local<v8::String> str = val.As<v8::String>();
                JSAutoByteString bytes(cx, str);

                if (bytes.ptr()) {
                    *out = bytes.ptr();
                }
            }

            return true;
        };
        auto boolean = [&](const char *name, bool *out) -> bool {
            if (!JSUtils::GetProperty(cx, obj, name, &val)) {
                return false;
            }

            if (val->IsBoolean()) {
                *out = val->IsTrue();
            }

            return true;
        };

        if (!string("type", &options.type) || !string("enterKey", &options.enterKey)
            || !string("autocapitalize", &options.autocapitalize) || !boolean("autocorrect", &options.autocorrect)
            || !boolean("multiline", &options.multiline)) {
            return false;
        }
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->startTextInput(options);

    return true;
}

void JSWindow::JS_stopTextInput(v8::Isolate *cx)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->stopTextInput();
}

/*
    keepSafeArea([keep = true]) : what the system covers at the top of the window (the status bar
    of a phone) is kept out of the application, as the title bar of the framework is : the area
    of the application starts under it (window.contentTop has both), and safeAreaInsets.top is
    then 0. The other sides are left to the application. The framework asks for it, unless the
    NML says <application safearea="manual">. Nothing changes where the system covers nothing.
*/
void JSWindow::JS_keepSafeArea(v8::Isolate *cx, std::optional<bool> keep)
{
    Frontend::Context *nctx = Context::GetObject<Frontend::Context>(cx);
    int before              = nctx->getContentTop();

    nctx->keepSafeArea(keep.value_or(true));

    if (nctx->getContentTop() != before) {
        if (Interface::UIInterface *ui = nctx->peekUI()) {
            this->fireResize(ui->getWidth(), ui->getHeight());
        }
    }
}

/*
    setTextInputLayout(canvas, paragraph, x, y[, caretColor]) : where the text of the field that
    has the focus is drawn, |paragraph| at |x|, |y| in |canvas| (null : not known). Returns true
    when the system draws the caret and the selection (iOS), with its handles : the field doesn't.
*/
bool JSWindow::JS_setTextInputLayout(v8::Isolate *cx,
                                     JSCanvas *canvas,
                                     JSParagraph *paragraph,
                                     double x,
                                     double y,
                                     std::optional<double> caretColor)
{
    UIInterface *ui = Context::GetObject<Frontend::Context>(cx)->getUI();
    /* 0xRRGGBBAA, or the one of the system */
    const int64_t caret
        = caretColor && *caretColor >= 0 && *caretColor <= 0xffffffff ? static_cast<int64_t>(*caretColor) : -1;

    if (!canvas || !canvas->getHandler() || !paragraph) {
        return ui->setTextInputLayout(0, nullptr, 0, 0, caret);
    }

    return ui->setTextInputLayout(canvas->getHandler()->getIdentifier(), paragraph->paragraph(),
                                  static_cast<float>(x), static_cast<float>(y), caret);
}

/*
    setTextInputState(text, selectionStart, selectionEnd) : the field that has the focus, as it is
    now (UTF-16 offsets). The system keeps a copy of it where it edits it itself (iOS).
*/
void JSWindow::JS_setTextInputState(v8::Isolate *cx, v8::Local<v8::String> text, double start, double end)
{
    JSAutoByteString bytes(cx, text);

    Context::GetObject<Frontend::Context>(cx)->getUI()->setTextInputState(
        bytes.ptr() ? bytes.ptr() : "", static_cast<int>(start), static_cast<int>(end));
}

/*
    setFullscreen(on) : the window alone on its display, or back to what it was. Its size
    changes as when the user resizes it, a moment later (the system does it).
*/
bool JSWindow::JS_setFullscreen(v8::Isolate *cx, JSCallArgs &args)
{
    Context::GetObject<Frontend::Context>(cx)->getUI()->setWindowFullscreen(JSUtils::ToBoolean(cx, args[0]));

    return true;
}

bool JSWindow::JS_isFullscreen(v8::Isolate *cx, JSCallArgs &args)
{
    args.rval().setBoolean(Context::GetObject<Frontend::Context>(cx)->getUI()->isWindowFullscreen());

    return true;
}

bool JSWindow::JS_setFrame(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t x = 0, y = 0;
    int32_t w, h;

    if (args[0]->IsString()) {
        v8::Local<v8::String> xstr = args[0].As<v8::String>();
        JSAutoByteString cxstr(cx, xstr);

        if (strcmp(cxstr.ptr(), "center") == 0) {
            x = NIDIUM_WINDOWPOS_CENTER_MASK;
        } else if (!JSUtils::ToInt32(cx, args[0], &x)) {
            x = 0;
        }

    } else if (args[0]->IsNumber()) {
        JSUtils::ToInt32(cx, args[0], &x);
    } else {
        JSUtils::ReportError(cx, "setFrame() invalid position");

        return false;
    }
    if (args[1]->IsString()) {
        v8::Local<v8::String> ystr = args[1].As<v8::String>();
        JSAutoByteString cystr(cx, ystr);

        if (strcmp(cystr.ptr(), "center") == 0) {
            y = NIDIUM_WINDOWPOS_CENTER_MASK;
        } else if (!JSUtils::ToInt32(cx, args[1], &y)) {
            y = 0;
        }

    } else if (args[1]->IsNumber()) {
        JSUtils::ToInt32(cx, args[1], &y);
    } else {
        JSUtils::ReportError(cx, "setFrame() invalid position");

        return false;
    }
    if (JSUtils::ToInt32(cx, args[2], &w)) {
        w = nl_max(w, 1);
    } else {
        JSUtils::ReportError(cx, "setFrame() invalid width");

        return false;
    }

    if (JSUtils::ToInt32(cx, args[3], &h)) {
        h = nl_max(h, 1);

    } else {
        JSUtils::ReportError(cx, "setFrame() invalid height");

        return false;
    }


    Context::GetObject<Frontend::Context>(cx)
        ->setWindowFrame((int)x, (int)y, (int)w, (int)h + ContentTop(cx));

    return true;
}

uint32_t JSWindow::addFrameCallback(v8::Local<v8::Value> cb)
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

    NIDIUM_PROFILE_SCOPE("frame callbacks (its self time: the JS of requestAnimationFrame)");

    v8::Local<v8::Value> arg[1];
    /* The same clock as performance.now() */
    arg[0] = v8::Number::New(m_Cx, JSGlobal::TimeSinceOrigin(static_cast<uint64_t>(ts)));

    m_RunningFrameCallbacks = &frames;

    for (auto &frame : frames) {
        if (frame->m_Cancelled) {
            continue;
        }

        v8::Local<v8::Object> global = m_Cx->GetCurrentContext()->Global();
        v8::Local<v8::Value> cb = frame->m_Cb;
        v8::Local<v8::Value> rval;
        JSUtils::CallFunctionValue(m_Cx, global, cb, arg, &rval);
    }

    m_RunningFrameCallbacks = nullptr;
}

/*
    The two hooks of the layout run at each frame, and running JS is what asks for a frame
    (Context::needsFrame()): a hook that says it had nothing to do (true for the first, null
    for the second) isn't counted, or an application with a document would never be at rest.
    A hook that did something is: what it ran (the listeners of an event it fired, and the
    jobs of their promises) can have changed what is displayed after it looked.
*/
void JSWindow::callBeforeLayout()
{
    NIDIUM_PROFILE_SCOPE("before the layout (its self time: the JS of the DOM, styles and boxes)");

    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> hook;

    if (!obj.IsEmpty() && JSUtils::GetProperty(m_Cx, obj, "_onbeforelayout", &hook) && hook->IsObject()
        && JSUtils::IsCallable(hook.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        uint64_t before = JSAutoEntry::Count();

        if (JSUtils::CallFunctionValue(m_Cx, obj, hook, JSCallValues(), &rval)
            && rval->IsTrue()) {
            m_IdleEntries += JSAutoEntry::Count() - before;
        }
    }
}

/* True when the hook changed what was laid out : the layout is computed again */
bool JSWindow::callAfterLayout()
{
    NIDIUM_PROFILE_SCOPE("after the layout (its self time: the JS of the DOM)");

    v8::Local<v8::Object> obj = m_Instance;
    v8::Local<v8::Value> hook;

    if (!obj.IsEmpty() && JSUtils::GetProperty(m_Cx, obj, "_onafterlayout", &hook) && hook->IsObject()
        && JSUtils::IsCallable(hook.As<v8::Object>())) {
        v8::Local<v8::Value> rval;
        uint64_t before = JSAutoEntry::Count();

        if (!JSUtils::CallFunctionValue(m_Cx, obj, hook, JSCallValues(), &rval)) {
            return false;
        }

        if (rval->IsNull()) {
            m_IdleEntries += JSAutoEntry::Count() - before;
        }

        return JSUtils::ToBoolean(m_Cx, rval);
    }

    return false;
}

JSWindow *JSWindow::GetObject(v8::Isolate *cx)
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
        0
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
        CLASSMAPPER_PROP_G(JSWindow, safeAreaInsets),
        CLASSMAPPER_PROP_G(JSWindow, keyboardRect),
        CLASSMAPPER_PROP_G(JSWindow, colorScheme),
        CLASSMAPPER_PROP_GS(JSWindow, openedURL),
        CLASSMAPPER_PROP_GS(JSWindow, keyboardResize),
        CLASSMAPPER_PROP_GS(JSWindow, statusBarText),
        CLASSMAPPER_PROP_GS(JSWindow, statusBarHidden),
        CLASSMAPPER_PROP_GS(JSWindow, homeIndicatorHidden),
        CLASSMAPPER_PROP_GS(JSWindow, edgeGesturesDeferred),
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
        CLASSMAPPER_FN(JSWindow, setFullscreen, 1),
        CLASSMAPPER_FN(JSWindow, isFullscreen, 0),
        CLASSMAPPER_FN(JSWindow, notify, 2),
        CLASSMAPPER_FN(JSWindow, quit, 0),
        CLASSMAPPER_FN(JSWindow, close, 0),
        CLASSMAPPER_FN(JSWindow, open, 0),
        CLASSMAPPER_FN(JSWindow, setSystemTray, 1),
        CLASSMAPPER_FN(JSWindow, openURL, 1),
        CLASSMAPPER_FN(JSWindow, haptic, 1),
        CLASSMAPPER_FN_TYPED(JSWindow, setTextInputArea),
        CLASSMAPPER_FN(JSWindow, startTextInput, 0),
        CLASSMAPPER_FN_TYPED(JSWindow, stopTextInput),
        CLASSMAPPER_FN_TYPED(JSWindow, keepSafeArea),
        CLASSMAPPER_FN_TYPED(JSWindow, setTextInputState),
        CLASSMAPPER_FN_TYPED(JSWindow, setTextInputLayout),
        CLASSMAPPER_FN_TYPED(JSWindow, scrollWheel),
        CLASSMAPPER_FN_TYPED(JSWindow, touch),
        CLASSMAPPER_FN_TYPED(JSWindow, dragsWindowAt),
        CLASSMAPPER_FN_TYPED(JSWindow, resizeByUser),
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

JSWindow *JSWindow::RegisterObject(v8::Isolate *cx,
                                   int width,
                                   int height,
                                   v8::Local<v8::Object> docObj)
{
    v8::Local<v8::Object> globalObj = cx->GetCurrentContext()->Global();
    v8::Local<v8::Object> windowObj = globalObj;

    JSWindow *jwin = new JSWindow(NidiumJS::GetObject(cx));

    JSWindow::AssociateObject(cx, jwin, globalObj, true);
    jwin->setUniqueInstance();

    /* Its listeners are traced with its cell, which is a root : nothing wraps it */

    // Set the __nidium__ properties
    v8::Local<v8::Object> nidiumObj = JSUtils::NewObject(cx);

    v8::Local<v8::Value> val;

    v8::Local<v8::String> jVersion = JSUtils::NewString(cx, NIDIUM_VERSION_STR);
    JSUtils::DefineProperty(cx, nidiumObj, "version", jVersion,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    v8::Local<v8::String> jBuild = JSUtils::NewString(cx, NIDIUM_BUILD);
    JSUtils::DefineProperty(cx, nidiumObj, "build", jBuild,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    v8::Local<v8::String> jRevision = JSUtils::NewString(cx, NIDIUM_BUILD);
    JSUtils::DefineProperty(cx, nidiumObj, "revision", jRevision,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    /*
        __nidium__.profile : what JS times goes in the table of NIDIUM_NATIVE_PROFILE, as
        scopes that are opened and closed (Binding/NativeProfile.h)
    */
    v8::Local<v8::Object> profileObj = JSUtils::NewObject(cx);
    v8::Local<v8::Value> profileVal = profileObj;

    JSUtils::DefineProperty(cx, profileObj, "enabled", NativeProfile::s_Enabled,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JSUtils::DefineFunction(cx, profileObj, "begin", [](const v8::FunctionCallbackInfo<v8::Value> &info) {
        v8::Isolate *cx = info.GetIsolate();
        JSCallArgs args(info);

        if (NativeProfile::s_Enabled && args.get(0)->IsString()) {
            v8::Local<v8::String> name = args[0].As<v8::String>();
            JSAutoByteString cname(cx, name);

            NativeProfile::Begin(cname.ptr());
        }

    }, 1);
    JSUtils::DefineFunction(cx, profileObj, "end", [](const v8::FunctionCallbackInfo<v8::Value> &info) {
        NativeProfile::End();
    }, 0);
    JSUtils::DefineProperty(cx, nidiumObj, "profile", profileVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    val = nidiumObj;
    JSUtils::SetProperty(cx, windowObj, "__nidium__", val);


    return jwin;
}
// }}}

} // namespace Binding
} // namespace Nidium
