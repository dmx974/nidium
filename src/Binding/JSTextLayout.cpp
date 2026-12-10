/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSTextLayout.h"

#include <math.h>
#include <string.h>

#include <algorithm>
#include <chrono>
#include <string>
#include <vector>

#include "Binding/JSArgs.h"
#include "Binding/JSCanvas2DContext.h"
#include "Binding/JSPath2D.h"
#include "Graphics/TextShaper.h"
#include "Binding/JSUtils.h"
#include "Graphics/SkiaContext.h"

#include "include/core/SkPath.h"
#include "include/core/SkPoint.h"
#include "include/utils/SkParsePath.h"

using Nidium::Graphics::SkiaContext;
using Nidium::Graphics::TextLayout;
using Nidium::Graphics::TextShaper;

namespace Nidium {
namespace Binding {

// {{{ Conversions
static uint32_t ToPosition(double value)
{
    if (!(value > 0)) {
        return 0;
    }

    return value >= 4294967294.0 ? UINT32_MAX - 1 : static_cast<uint32_t>(value);
}

static bool ToU16(JSContext *cx, JS::HandleValue value, std::u16string &out)
{
    JS::RootedString str(cx, JS::ToString(cx, value));

    if (!str) {
        return false;
    }

    size_t len = JS_GetStringLength(str);

    out.resize(len);

    return len == 0
           || JS_CopyStringChars(cx, mozilla::Range<char16_t>(&out[0], len), str);
}

static bool ToUTF8(JSContext *cx, JS::HandleValue value, std::string &out)
{
    JS::RootedString str(cx, JS::ToString(cx, value));

    if (!str) {
        return false;
    }

    JSAutoByteString bytes(cx, str);

    out = bytes.ptr() ? bytes.ptr() : "";

    return true;
}

/* A property that is given : neither undefined nor null */
static bool GetGiven(JSContext *cx, JS::HandleObject obj, const char *name,
                     JS::MutableHandleValue value, bool *given)
{
    if (!JS_GetProperty(cx, obj, name, value)) {
        return false;
    }

    *given = !value.isNullOrUndefined();

    return true;
}

static bool GetNumber(JSContext *cx, JS::HandleObject obj, const char *name,
                      float *out, bool *given)
{
    JS::RootedValue value(cx);
    double d;

    if (!GetGiven(cx, obj, name, &value, given)) {
        return false;
    }

    if (*given) {
        if (!JS::ToNumber(cx, value, &d)) {
            return false;
        }

        if (std::isfinite(d)) {
            *out = static_cast<float>(d);
        } else {
            *given = false;
        }
    }

    return true;
}

static bool GetString(JSContext *cx, JS::HandleObject obj, const char *name,
                      std::string &out, bool *given)
{
    JS::RootedValue value(cx);

    if (!GetGiven(cx, obj, name, &value, given)) {
        return false;
    }

    return !*given || ToUTF8(cx, value, out);
}

#define NIDIUM_TEXT_NUMBER(name, field, flag)                      \
    if (!GetNumber(cx, obj, name, &number, &given)) return false;  \
    if (given) {                                                   \
        field = number;                                            \
        *fields |= flag;                                           \
    }

#define NIDIUM_TEXT_BOOL(name, field, flag)                             \
    if (!JS_GetProperty(cx, obj, name, &value)) return false;           \
    if (!value.isUndefined()) {                                         \
        field = JS::ToBoolean(value);                                   \
        *fields |= flag;                                                \
    }

/* The properties of |obj| that describe characters change |style| */
static bool ParseCharStyle(JSContext *cx, JS::HandleObject obj,
                           TextLayout::CharStyle &style, uint32_t *fields)
{
    JS::RootedValue value(cx);
    std::string str;
    float number = 0;
    bool given   = false;

    for (const char *name : { "font", "fontFamily" }) {
        if (!GetString(cx, obj, name, str, &given)) return false;
        if (given) {
            style.family = str;
            *fields |= TextLayout::kChar_Family;
        }
    }

    NIDIUM_TEXT_NUMBER("size", style.size, TextLayout::kChar_Size)
    NIDIUM_TEXT_NUMBER("fontSize", style.size, TextLayout::kChar_Size)
    NIDIUM_TEXT_NUMBER("letterSpacing", style.letterSpacing, TextLayout::kChar_LetterSpacing)
    NIDIUM_TEXT_NUMBER("rise", style.rise, TextLayout::kChar_Rise)

    for (const char *name : { "features", "fontFeatureSettings" }) {
        if (!GetString(cx, obj, name, str, &given)) return false;
        if (given) {
            style.features = str;
            *fields |= TextLayout::kChar_Features;
        }
    }

    for (const char *name : { "weight", "fontWeight" }) {
        if (!GetGiven(cx, obj, name, &value, &given)) return false;
        if (!given) {
            continue;
        }

        if (value.isString()) {
            if (!ToUTF8(cx, value, str)) return false;

            if (str == "bold") {
                style.weight = 700;
            } else if (str == "normal") {
                style.weight = 400;
            } else {
                int weight = atoi(str.c_str());

                style.weight = weight > 0 ? weight : 400;
            }
        } else {
            double d;

            if (!JS::ToNumber(cx, value, &d)) return false;

            style.weight = std::isfinite(d) ? static_cast<int>(d) : 400;
        }

        style.weight = std::min(std::max(style.weight, 1), 1000);
        *fields |= TextLayout::kChar_Weight;
    }

    if (!JS_GetProperty(cx, obj, "bold", &value)) return false;
    if (!value.isUndefined()) {
        style.weight = JS::ToBoolean(value) ? 700 : 400;
        *fields |= TextLayout::kChar_Weight;
    }

    NIDIUM_TEXT_BOOL("italic", style.italic, TextLayout::kChar_Italic)
    NIDIUM_TEXT_BOOL("underline", style.underline, TextLayout::kChar_Underline)
    NIDIUM_TEXT_BOOL("strike", style.strike, TextLayout::kChar_Strike)

    if (!GetString(cx, obj, "color", str, &given)) return false;
    if (given) {
        style.color = SkiaContext::ParseColor(str.c_str());
        *fields |= TextLayout::kChar_Color;
    }

    for (const char *name : { "background", "backgroundColor" }) {
        if (!JS_GetProperty(cx, obj, name, &value)) return false;
        if (value.isUndefined()) {
            continue;
        }

        if (value.isNull()) {
            style.background = 0;
        } else {
            if (!ToUTF8(cx, value, str)) return false;
            style.background = SkiaContext::ParseColor(str.c_str());
        }
        *fields |= TextLayout::kChar_Background;
    }

    if (!JS_GetProperty(cx, obj, "link", &value)) return false;
    if (!value.isUndefined()) {
        if (value.isNull()) {
            style.link.clear();
        } else if (!ToUTF8(cx, value, style.link)) {
            return false;
        }
        *fields |= TextLayout::kChar_Link;
    }

    return true;
}

static bool ParseParaStyle(JSContext *cx, JS::HandleObject obj,
                           TextLayout::ParaStyle &style, uint32_t *fields)
{
    std::string str;
    float number = 0;
    bool given   = false;

    for (const char *name : { "align", "textAlign" }) {
        if (!GetString(cx, obj, name, str, &given)) return false;
        if (!given) {
            continue;
        }

        if (str == "center") {
            style.align = TextLayout::kAlign_Center;
        } else if (str == "right") {
            style.align = TextLayout::kAlign_Right;
        } else if (str == "justify") {
            style.align = TextLayout::kAlign_Justify;
        } else {
            style.align = TextLayout::kAlign_Left;
        }
        *fields |= TextLayout::kPara_Align;
    }

    NIDIUM_TEXT_NUMBER("lineHeight", style.lineHeight, TextLayout::kPara_LineHeight)
    NIDIUM_TEXT_NUMBER("indent", style.indent, TextLayout::kPara_Indent)
    NIDIUM_TEXT_NUMBER("spaceBefore", style.spaceBefore, TextLayout::kPara_SpaceBefore)
    NIDIUM_TEXT_NUMBER("spaceAfter", style.spaceAfter, TextLayout::kPara_SpaceAfter)
    NIDIUM_TEXT_NUMBER("marginLeft", style.marginLeft, TextLayout::kPara_MarginLeft)
    NIDIUM_TEXT_NUMBER("marginRight", style.marginRight, TextLayout::kPara_MarginRight)

    if (!GetNumber(cx, obj, "dropCap", &number, &given)) return false;
    if (given) {
        style.dropCap = std::min(std::max(static_cast<int>(number), 0), 12);
        *fields |= TextLayout::kPara_DropCap;
    }

    return true;
}

static bool ParseWrap(const std::string &str, TextLayout::Wrap *wrap)
{
    if (str == "both") {
        *wrap = TextLayout::kWrap_Both;
    } else if (str == "left") {
        *wrap = TextLayout::kWrap_Left;
    } else if (str == "right") {
        *wrap = TextLayout::kWrap_Right;
    } else if (str == "largest") {
        *wrap = TextLayout::kWrap_Largest;
    } else if (str == "none") {
        *wrap = TextLayout::kWrap_None;
    } else {
        return false;
    }

    return true;
}

/* The properties of |obj| that are given change |def| */
static bool ParseExclusion(JSContext *cx, JS::HandleObject obj,
                           TextLayout::ExclusionDef &def)
{
    JS::RootedValue value(cx);
    std::string str;
    float number = 0;
    bool given   = false;

    for (const char *name : { "type", "shape" }) {
        if (!GetString(cx, obj, name, str, &given)) return false;
        if (!given) {
            continue;
        }

        if (str == "rect") {
            def.type = TextLayout::ExclusionDef::kRect;
        } else if (str == "ellipse" || str == "circle") {
            def.type = TextLayout::ExclusionDef::kEllipse;
        } else if (str == "path") {
            def.type = TextLayout::ExclusionDef::kPath;
        } else {
            JS_ReportErrorUTF8(cx, "Unknown exclusion type \"%s\"", str.c_str());
            return false;
        }
    }

    if (!GetString(cx, obj, "wrap", str, &given)) return false;
    if (given && !ParseWrap(str, &def.wrap)) {
        JS_ReportErrorUTF8(cx, "Unknown wrap \"%s\"", str.c_str());
        return false;
    }

    if (!GetNumber(cx, obj, "x", &number, &given)) return false;
    if (given) def.x = number;
    if (!GetNumber(cx, obj, "y", &number, &given)) return false;
    if (given) def.y = number;
    if (!GetNumber(cx, obj, "width", &number, &given)) return false;
    if (given) def.width = std::max(number, 0.0f);
    if (!GetNumber(cx, obj, "height", &number, &given)) return false;
    if (given) def.height = std::max(number, 0.0f);
    if (!GetNumber(cx, obj, "margin", &number, &given)) return false;
    if (given) def.margin = std::max(number, 0.0f);
    if (!GetNumber(cx, obj, "radius", &number, &given)) return false;
    if (given) def.radius = std::max(number, 0.0f);

    if (!GetGiven(cx, obj, "path", &value, &given)) return false;
    if (given) {
        def.type = TextLayout::ExclusionDef::kPath;

        if (value.isString()) {
            if (!ToUTF8(cx, value, str)) return false;

            std::optional<SkPath> parsed = SkParsePath::FromSVGString(str.c_str());

            if (!parsed) {
                JS_ReportErrorUTF8(cx, "Invalid SVG path");
                return false;
            }

            def.path = *parsed;
        } else if (value.isObject()) {
            JS::RootedObject pathObj(cx, &value.toObject());
            bool isArray = false;

            if (JSPath2D *path2d = JSPath2D::GetInstance(pathObj)) {
                def.path = path2d->path();
            } else if (JS::IsArrayObject(cx, pathObj, &isArray) && isArray) {
                /* The points of a polygon : x0, y0, x1, y1... */
                uint32_t length = 0;
                std::vector<SkPoint> points;
                JS::RootedValue element(cx);

                if (!JS::GetArrayLength(cx, pathObj, &length)) return false;

                for (uint32_t i = 0; i + 1 < length; i += 2) {
                    double px, py;

                    if (!JS_GetElement(cx, pathObj, i, &element)
                        || !JS::ToNumber(cx, element, &px)
                        || !JS_GetElement(cx, pathObj, i + 1, &element)
                        || !JS::ToNumber(cx, element, &py)) {
                        return false;
                    }

                    points.push_back(SkPoint::Make(static_cast<float>(px),
                                                   static_cast<float>(py)));
                }

                def.path = SkPath::Polygon(SkSpan<const SkPoint>(points.data(), points.size()), true);
            } else {
                if (JS_IsExceptionPending(cx)) return false;

                JS_ReportErrorUTF8(cx, "path : a Path2D, an SVG path or an array of points");
                return false;
            }
        }
    }

    return true;
}

static JSObject *NewRect(JSContext *cx, const SkRect &rect)
{
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj || !JS_DefineProperty(cx, obj, "x", static_cast<double>(rect.fLeft), JSPROP_ENUMERATE)
        || !JS_DefineProperty(cx, obj, "y", static_cast<double>(rect.fTop), JSPROP_ENUMERATE)
        || !JS_DefineProperty(cx, obj, "width", static_cast<double>(rect.width()), JSPROP_ENUMERATE)
        || !JS_DefineProperty(cx, obj, "height", static_cast<double>(rect.height()), JSPROP_ENUMERATE)) {
        return nullptr;
    }

    return obj;
}

static JSObject *NewRange(JSContext *cx, uint32_t start, uint32_t end)
{
    JS::RootedValueArray<2> values(cx);

    values[0].setNumber(start);
    values[1].setNumber(end);

    return JS::NewArrayObject(cx, values);
}
// }}}

// {{{ Content
JSTextLayout *JSTextLayout::Constructor(JSContext *cx, JS::CallArgs &args,
                                        JS::HandleObject obj)
{
    JSTextLayout *self = new JSTextLayout();

    if (args.length() > 0 && args[0].isObject()) {
        JS::RootedObject options(cx, &args[0].toObject());
        uint32_t fields = 0;
        float width     = 0;
        bool given      = false;

        if (!ParseCharStyle(cx, options, self->m_Layout.defaultCharStyle(), &fields)
            || !ParseParaStyle(cx, options, self->m_Layout.defaultParaStyle(), &fields)
            || !GetNumber(cx, options, "width", &width, &given)) {
            delete self;
            return nullptr;
        }

        if (given) {
            self->m_Layout.setWidth(width);
        }
    }

    return self;
}

bool JSTextLayout::JS_setDefaultStyle(JSContext *cx, JS::CallArgs &args)
{
    if (!args[0].isObject()) {
        JS_ReportErrorUTF8(cx, "setDefaultStyle() : an object is expected");
        return false;
    }

    JS::RootedObject obj(cx, &args[0].toObject());
    uint32_t fields = 0;

    return ParseCharStyle(cx, obj, m_Layout.defaultCharStyle(), &fields)
           && ParseParaStyle(cx, obj, m_Layout.defaultParaStyle(), &fields);
}

/* A run : a string, { text, ...style } or { box: name, width, height } */
bool JSTextLayout::appendRun(JSContext *cx, JS::HandleValue item,
                             const TextLayout::CharStyle &base)
{
    std::u16string text;

    if (!item.isObject()) {
        if (!ToU16(cx, item, text)) {
            return false;
        }

        m_Layout.appendText(text.data(), text.size(), base);

        return true;
    }

    JS::RootedObject obj(cx, &item.toObject());
    JS::RootedValue value(cx);
    TextLayout::CharStyle style = base;
    uint32_t fields             = 0;
    bool given                  = false;

    if (!ParseCharStyle(cx, obj, style, &fields)) {
        return false;
    }

    if (!GetString(cx, obj, "box", style.box, &given)) {
        return false;
    }

    if (given && !style.box.empty()) {
        if (!GetNumber(cx, obj, "width", &style.boxWidth, &given)
            || !GetNumber(cx, obj, "height", &style.boxHeight, &given)) {
            return false;
        }

        m_Layout.appendBox(style);

        return true;
    }

    style.box.clear();

    if (!GetGiven(cx, obj, "text", &value, &given)) {
        return false;
    }

    if (given) {
        if (!ToU16(cx, value, text)) {
            return false;
        }

        m_Layout.appendText(text.data(), text.size(), style);
    }

    return true;
}

/* A paragraph : a string, or { runs: [...] | text, ...styles } */
bool JSTextLayout::appendParagraph(JSContext *cx, JS::HandleValue item)
{
    TextLayout::ParaStyle para = m_Layout.defaultParaStyle();
    TextLayout::CharStyle base = m_Layout.defaultCharStyle();

    if (!item.isObject()) {
        m_Layout.beginParagraph(para);

        return this->appendRun(cx, item, base);
    }

    JS::RootedObject obj(cx, &item.toObject());
    JS::RootedValue runs(cx);
    uint32_t fields = 0;
    bool given      = false;

    if (!ParseParaStyle(cx, obj, para, &fields) || !ParseCharStyle(cx, obj, base, &fields)
        || !GetGiven(cx, obj, "runs", &runs, &given)) {
        return false;
    }

    m_Layout.beginParagraph(para);
    /* What an empty paragraph looks like */
    m_Layout.appendText(nullptr, 0, base);

    if (!given) {
        JS::RootedValue text(cx);

        if (!GetGiven(cx, obj, "text", &text, &given)) {
            return false;
        }

        return !given || this->appendRun(cx, text, base);
    }

    bool isArray = false;

    if (!runs.isObject()) {
        return this->appendRun(cx, runs, base);
    }

    JS::RootedObject array(cx, &runs.toObject());

    if (!JS::IsArrayObject(cx, array, &isArray)) {
        return false;
    }

    if (!isArray) {
        return this->appendRun(cx, runs, base);
    }

    uint32_t length = 0;
    JS::RootedValue element(cx);

    if (!JS::GetArrayLength(cx, array, &length)) {
        return false;
    }

    for (uint32_t i = 0; i < length; i++) {
        if (!JS_GetElement(cx, array, i, &element) || !this->appendRun(cx, element, base)) {
            return false;
        }
    }

    return true;
}

bool JSTextLayout::JS_setContent(JSContext *cx, JS::CallArgs &args)
{
    m_Layout.clear();

    if (args[0].isNullOrUndefined()) {
        return true;
    }

    bool isArray = false;

    if (args[0].isObject()) {
        JS::RootedObject array(cx, &args[0].toObject());

        if (!JS::IsArrayObject(cx, array, &isArray)) {
            return false;
        }

        if (isArray) {
            uint32_t length = 0;
            JS::RootedValue element(cx);

            if (!JS::GetArrayLength(cx, array, &length)) {
                return false;
            }

            for (uint32_t i = 0; i < length; i++) {
                if (!JS_GetElement(cx, array, i, &element)
                    || !this->appendParagraph(cx, element)) {
                    return false;
                }
            }

            return true;
        }
    }

    return this->appendParagraph(cx, args[0]);
}

bool JSTextLayout::JS_text(JSContext *cx, JS::CallArgs &args)
{
    double start = 0, end = 4294967295.0;

    if (!ConvertArgs(cx, args, 0, &start, &end)) {
        return false;
    }

    std::u16string text = m_Layout.text(ToPosition(start), ToPosition(end));
    JSString *str       = JS_NewUCStringCopyN(cx, text.data(), text.size());

    if (!str) {
        return false;
    }

    args.rval().setString(str);

    return true;
}

bool JSTextLayout::JS_replace(JSContext *cx, JS::CallArgs &args)
{
    double start = 0, end = 0;
    bool coalesce = false;
    std::u16string text;

    if (!JS::ToNumber(cx, args[0], &start) || !JS::ToNumber(cx, args[1], &end)) {
        return false;
    }

    if (args.length() > 2 && !args[2].isNullOrUndefined() && !ToU16(cx, args[2], text)) {
        return false;
    }

    if (args.length() > 3) {
        coalesce = JS::ToBoolean(args[3]);
    }

    args.rval().setNumber(m_Layout.replace(ToPosition(start), ToPosition(end),
                                           text.data(), text.size(), coalesce));

    return true;
}

bool JSTextLayout::JS_format(JSContext *cx, JS::CallArgs &args)
{
    double start = 0, end = 0;

    if (!JS::ToNumber(cx, args[0], &start) || !JS::ToNumber(cx, args[1], &end)) {
        return false;
    }

    if (!args[2].isObject()) {
        JS_ReportErrorUTF8(cx, "format() : an object is expected");
        return false;
    }

    JS::RootedObject obj(cx, &args[2].toObject());
    TextLayout::CharStyle chars;
    TextLayout::ParaStyle para;
    uint32_t charFields = 0, paraFields = 0;

    if (!ParseCharStyle(cx, obj, chars, &charFields)
        || !ParseParaStyle(cx, obj, para, &paraFields)) {
        return false;
    }

    if (paraFields) {
        m_Layout.setParaStyle(ToPosition(start), ToPosition(end), para, paraFields);
    }

    if (charFields) {
        m_Layout.setCharStyle(ToPosition(start), ToPosition(end), chars, charFields);
    }

    return true;
}

JSObject *JSTextLayout::JS_styleAt(JSContext *cx, double pos)
{
    const TextLayout::CharStyle &st  = m_Layout.charStyleAt(ToPosition(pos));
    const TextLayout::ParaStyle &par = m_Layout.paraStyleAt(ToPosition(pos));
    static const char *aligns[]      = { "left", "center", "right", "justify" };
    char color[64];

    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj) {
        return nullptr;
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("font", st.family.c_str());
    builder.set("size", static_cast<double>(st.size));
    builder.set("weight", st.weight);
    builder.set("italic", st.italic);
    builder.set("underline", st.underline);
    builder.set("strike", st.strike);
    builder.set("letterSpacing", static_cast<double>(st.letterSpacing));
    builder.set("features", st.features.c_str());

    SkiaContext::GetStringColor(st.color, color);
    builder.set("color", color);

    if (SkColorGetA(st.background)) {
        SkiaContext::GetStringColor(st.background, color);
        builder.set("background", color);
    }

    if (!st.link.empty()) {
        builder.set("link", st.link.c_str());
    }

    if (st.isBox()) {
        builder.set("box", st.box.c_str());
    }

    builder.set("align", aligns[par.align]);
    builder.set("lineHeight", static_cast<double>(par.lineHeight));
    builder.set("indent", static_cast<double>(par.indent));
    builder.set("spaceBefore", static_cast<double>(par.spaceBefore));
    builder.set("spaceAfter", static_cast<double>(par.spaceAfter));
    builder.set("dropCap", par.dropCap);

    return obj;
}

double JSTextLayout::JS_undo()
{
    return static_cast<double>(m_Layout.undo());
}

double JSTextLayout::JS_redo()
{
    return static_cast<double>(m_Layout.redo());
}
// }}}

// {{{ Geometry
bool JSTextLayout::JS_setFrames(JSContext *cx, JS::CallArgs &args)
{
    bool isArray = false;

    if (!args[0].isObject()) {
        JS_ReportErrorUTF8(cx, "setFrames() : an array is expected");
        return false;
    }

    JS::RootedObject array(cx, &args[0].toObject());

    if (!JS::IsArrayObject(cx, array, &isArray)) {
        return false;
    }

    if (!isArray) {
        JS_ReportErrorUTF8(cx, "setFrames() : an array is expected");
        return false;
    }

    uint32_t length = 0;
    std::vector<TextLayout::Frame> frames;
    JS::RootedValue element(cx);
    JS::RootedObject obj(cx);

    if (!JS::GetArrayLength(cx, array, &length)) {
        return false;
    }

    for (uint32_t i = 0; i < length; i++) {
        TextLayout::Frame frame;
        bool given;

        if (!JS_GetElement(cx, array, i, &element)) {
            return false;
        }

        if (!element.isObject()) {
            JS_ReportErrorUTF8(cx, "setFrames() : { x, y, width, height } is expected");
            return false;
        }

        obj = &element.toObject();

        if (!GetNumber(cx, obj, "x", &frame.x, &given)
            || !GetNumber(cx, obj, "y", &frame.y, &given)
            || !GetNumber(cx, obj, "width", &frame.width, &given)
            || !GetNumber(cx, obj, "height", &frame.height, &given)) {
            return false;
        }

        frames.push_back(frame);
    }

    if (frames.empty()) {
        JS_ReportErrorUTF8(cx, "setFrames() : at least one frame is expected");
        return false;
    }

    /* Only the last one can have no limit */
    for (size_t i = 0; i + 1 < frames.size(); i++) {
        if (!(frames[i].height > 0)) {
            JS_ReportErrorUTF8(cx, "setFrames() : only the last frame can have no height");
            return false;
        }
    }

    m_Layout.setFrames(frames);

    return true;
}

bool JSTextLayout::JS_addExclusion(JSContext *cx, JS::CallArgs &args)
{
    if (!args[0].isObject()) {
        JS_ReportErrorUTF8(cx, "addExclusion() : an object is expected");
        return false;
    }

    JS::RootedObject obj(cx, &args[0].toObject());
    TextLayout::ExclusionDef def;

    if (!ParseExclusion(cx, obj, def)) {
        return false;
    }

    args.rval().setInt32(m_Layout.addExclusion(def));

    return true;
}

bool JSTextLayout::JS_updateExclusion(JSContext *cx, JS::CallArgs &args)
{
    int32_t id;

    if (!JS::ToInt32(cx, args[0], &id)) {
        return false;
    }

    if (!args[1].isObject()) {
        JS_ReportErrorUTF8(cx, "updateExclusion() : an object is expected");
        return false;
    }

    JS::RootedObject obj(cx, &args[1].toObject());
    TextLayout::ExclusionDef def;

    if (!m_Layout.getExclusion(id, def)) {
        args.rval().setBoolean(false);
        return true;
    }

    if (!ParseExclusion(cx, obj, def)) {
        return false;
    }

    args.rval().setBoolean(m_Layout.updateExclusion(id, def));

    return true;
}

bool JSTextLayout::JS_removeExclusion(int32_t id)
{
    return m_Layout.removeExclusion(id);
}

void JSTextLayout::JS_clearExclusions()
{
    m_Layout.clearExclusions();
}

double JSTextLayout::JS_layout()
{
    m_Layout.layout();

    return m_Layout.height();
}
// }}}

// {{{ Drawing & queries
bool JSTextLayout::JS_draw(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedObject ctxObj(cx);
    double x = 0, y = 0, selStart = 0, selEnd = 0;
    JS::RootedString colorStr(cx);
    SkColor color = SkColorSetARGB(0x59, 0x3d, 0x8b, 0xfd);

    if (!ConvertArgs(cx, args, 1, &ctxObj, &x, &y, &selStart, &selEnd, &colorStr)) {
        return false;
    }

    Canvas2DContext *ctx = ctxObj ? Canvas2DContext::GetInstance(ctxObj) : nullptr;

    if (!ctx || !ctx->getSkiaContext()) {
        JS_ReportErrorUTF8(cx, "draw() : a 2D context is expected");
        return false;
    }

    if (colorStr) {
        JSAutoByteString bytes(cx, colorStr);

        if (bytes.ptr()) {
            color = SkiaContext::ParseColor(bytes.ptr());
        }
    }

    args.rval().setInt32(m_Layout.draw(ctx->getSkiaContext(), static_cast<float>(x),
                                       static_cast<float>(y), ToPosition(selStart),
                                       ToPosition(selEnd), color));

    return true;
}

JSObject *JSTextLayout::JS_hitTest(JSContext *cx, double x, double y)
{
    TextLayout::HitResult hit
        = m_Layout.hitTest(static_cast<float>(x), static_cast<float>(y));
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj) {
        return nullptr;
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("pos", static_cast<double>(hit.pos));
    builder.set("upstream", hit.upstream);
    builder.set("inside", hit.inside);
    builder.set("line", hit.line);

    if (hit.style >= 0) {
        const TextLayout::CharStyle &st = m_Layout.style(hit.style);

        if (!st.link.empty()) {
            builder.set("link", st.link.c_str());
        }

        if (st.isBox()) {
            builder.set("box", st.box.c_str());
        }
    }

    return obj;
}

JSObject *JSTextLayout::JS_caretRect(JSContext *cx, double pos,
                                     std::optional<bool> upstream)
{
    SkRect rect;

    if (!m_Layout.caretRect(ToPosition(pos), upstream.value_or(false), rect)) {
        return nullptr;
    }

    return NewRect(cx, rect);
}

/*
    __shape(text, style) : what HarfBuzz gives for |text| in the font of
    |style|, next to what the layout uses today (one glyph per code point).
    The layout doesn't shape yet : this measures and tests Graphics::TextShaper.

    |style| has the properties of a run (font, size, weight, italic), and
    features ("liga 0, tnum"), script ("Arab"), language ("tr"), rtl, words
    (each word shaped alone, as a cache of words would) and repeat (the
    shaping is done that many times : |time| is the first one, |best| the
    fastest).

    Returns { glyphs, width, time, best, plain: { glyphs, width, time } } in
    pixels and milliseconds, and for a text of 4096 characters at most the
    arrays ids, clusters, advances, offsets ([dx, dy] of each glyph) and unsafe.
*/
bool JSTextLayout::JS_shapeRun(JSContext *cx, JS::CallArgs &args)
{
    std::u16string text;
    TextLayout::CharStyle style;
    std::string features, script, language;
    bool rtl = false, words = false, given = false;
    float repeat = 1;

    if (!ToU16(cx, args[0], text)) {
        return false;
    }

    if (args.length() > 1 && args[1].isObject()) {
        JS::RootedObject obj(cx, &args[1].toObject());
        JS::RootedValue value(cx);
        uint32_t fields = 0;

        if (!ParseCharStyle(cx, obj, style, &fields)
            || !GetString(cx, obj, "features", features, &given)
            || !GetString(cx, obj, "script", script, &given)
            || !GetString(cx, obj, "language", language, &given)
            || !GetNumber(cx, obj, "repeat", &repeat, &given)) {
            return false;
        }

        if (!JS_GetProperty(cx, obj, "rtl", &value)) return false;
        rtl = JS::ToBoolean(value);
        if (!JS_GetProperty(cx, obj, "words", &value)) return false;
        words = JS::ToBoolean(value);
    }

    /* The font the layout would use for this style */
    SkFont font(TextLayout::ResolveTypeface(style.family, style.weight, style.italic), style.size);

    font.setSubpixel(true);
    font.setLinearMetrics(true);

    TextShaper::Options options;

    options.rtl      = rtl;
    options.features = features.empty() ? nullptr : features.c_str();
    options.script   = script.empty() ? nullptr : script.c_str();
    options.language = language.empty() ? nullptr : language.c_str();

    auto now = [] { return std::chrono::steady_clock::now(); };
    auto ms  = [](std::chrono::steady_clock::time_point from, std::chrono::steady_clock::time_point to) {
        return std::chrono::duration<double, std::milli>(to - from).count();
    };

    std::vector<TextShaper::Glyph> glyphs;
    double first = 0, best = 0;
    int passes   = std::min(std::max(static_cast<int>(repeat), 1), 1000);
    bool shaped  = true;

    for (int pass = 0; pass < passes && shaped; pass++) {
        glyphs.clear();

        auto t0 = now();

        if (words) {
            /* A word and the spaces that follow it, alone : no context */
            size_t start = 0;

            while (start < text.size() && shaped) {
                size_t end = start;

                while (end < text.size() && text[end] != ' ') end++;
                while (end < text.size() && text[end] == ' ') end++;

                size_t before = glyphs.size();

                shaped = TextShaper::Shape(font, text.data() + start, end - start, 0,
                                           end - start, glyphs, options);

                for (size_t i = before; i < glyphs.size(); i++) {
                    glyphs[i].cluster += static_cast<uint32_t>(start);
                }

                start = end;
            }
        } else {
            shaped = TextShaper::Shape(font, text.data(), text.size(), 0, text.size(),
                                       glyphs, options);
        }

        double elapsed = ms(t0, now());

        if (pass == 0) {
            first = best = elapsed;
        } else {
            best = std::min(best, elapsed);
        }
    }

    if (!shaped) {
        JS_ReportErrorUTF8(cx, "__shape() : the font can't be shaped");
        return false;
    }

    /* What the layout does today */
    auto p0 = now();
    std::vector<SkGlyphID> plain(text.size());
    size_t plainCount = font.textToGlyphs(text.data(), text.size() * sizeof(char16_t),
                                          SkTextEncoding::kUTF16, plain);

    plain.resize(std::min(plainCount, plain.size()));

    std::vector<SkScalar> plainWidths(plain.size());

    font.getWidths(plain, plainWidths);

    double plainTime  = ms(p0, now());
    double plainWidth = 0, width = 0;

    for (SkScalar w : plainWidths) {
        plainWidth += w;
    }
    for (const TextShaper::Glyph &glyph : glyphs) {
        width += glyph.advance;
    }

    JS::RootedObject obj(cx, JS_NewPlainObject(cx));
    JS::RootedObject plainObj(cx, JS_NewPlainObject(cx));

    if (!obj || !plainObj) {
        return false;
    }

    {
        JSObjectBuilder builder(cx, plainObj);

        builder.set("glyphs", static_cast<double>(plain.size()));
        builder.set("width", plainWidth);
        builder.set("time", plainTime);
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("glyphs", static_cast<double>(glyphs.size()));
    builder.set("width", width);
    builder.set("time", first);
    builder.set("best", best);
    builder.set("plain", plainObj);

    if (text.size() <= 4096) {
        uint32_t count = static_cast<uint32_t>(glyphs.size());
        JS::RootedObject ids(cx, JS::NewArrayObject(cx, count));
        JS::RootedObject clusters(cx, JS::NewArrayObject(cx, count));
        JS::RootedObject advances(cx, JS::NewArrayObject(cx, count));
        JS::RootedObject offsets(cx, JS::NewArrayObject(cx, count));
        JS::RootedObject unsafe(cx, JS::NewArrayObject(cx, count));
        JS::RootedObject offset(cx);

        if (!ids || !clusters || !advances || !offsets || !unsafe) {
            return false;
        }

        for (uint32_t i = 0; i < count; i++) {
            const TextShaper::Glyph &glyph = glyphs[i];

            offset = JS::NewArrayObject(cx, 2);

            if (!offset || !JS_DefineElement(cx, offset, 0, static_cast<double>(glyph.dx), JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, offset, 1, static_cast<double>(glyph.dy), JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, ids, i, static_cast<uint32_t>(glyph.id), JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, clusters, i, glyph.cluster, JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, advances, i, static_cast<double>(glyph.advance), JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, offsets, i, offset, JSPROP_ENUMERATE)
                || !JS_DefineElement(cx, unsafe, i,
                                     glyph.unsafeToBreak ? JS::TrueHandleValue : JS::FalseHandleValue,
                                     JSPROP_ENUMERATE)) {
                return false;
            }
        }

        builder.set("ids", ids);
        builder.set("clusters", clusters);
        builder.set("advances", advances);
        builder.set("offsets", offsets);
        builder.set("unsafe", unsafe);
    }

    args.rval().setObject(*obj);

    return true;
}

/* The glyphs as a Path2D, in the coordinates of the layout. Without arguments : all the text */
JSObject *JSTextLayout::JS_outline(JSContext *cx, std::optional<double> start, std::optional<double> end)
{
    uint32_t from = start ? ToPosition(*start) : 0;
    uint32_t to   = end ? ToPosition(*end) : m_Layout.length();

    return JSPath2D::CreatePath(cx, m_Layout.outline(from, to));
}

JSObject *JSTextLayout::JS_selectionRects(JSContext *cx, double start, double end)
{
    std::vector<SkRect> rects;

    m_Layout.selectionRects(ToPosition(start), ToPosition(end), rects);

    JS::RootedObject array(cx, JS::NewArrayObject(cx, rects.size()));
    JS::RootedObject rect(cx);

    if (!array) {
        return nullptr;
    }

    for (size_t i = 0; i < rects.size(); i++) {
        rect = NewRect(cx, rects[i]);

        if (!rect || !JS_DefineElement(cx, array, static_cast<uint32_t>(i), rect, JSPROP_ENUMERATE)) {
            return nullptr;
        }
    }

    return array;
}

bool JSTextLayout::JS_moveCaret(JSContext *cx, JS::CallArgs &args)
{
    double pos = 0;
    JS::RootedString how(cx);
    bool upstream = false;

    if (!ConvertArgs(cx, args, 2, &pos, &how, &upstream)) {
        return false;
    }

    JSAutoByteString name(cx, how);
    TextLayout::Move move = TextLayout::MoveFromName(name.ptr() ? name.ptr() : "");

    if (move == TextLayout::kMove_Unknown) {
        JS_ReportErrorUTF8(cx, "moveCaret() : unknown move \"%s\"", name.ptr() ? name.ptr() : "");
        return false;
    }

    TextLayout::Position out = m_Layout.move(ToPosition(pos), upstream, move);
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj) {
        return false;
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("pos", static_cast<double>(out.pos));
    builder.set("upstream", out.upstream);

    args.rval().setObject(*obj);

    return true;
}

JSObject *JSTextLayout::JS_wordAt(JSContext *cx, double pos)
{
    uint32_t start, end;

    m_Layout.wordAt(ToPosition(pos), start, end);

    return NewRange(cx, start, end);
}

JSObject *JSTextLayout::JS_lineAt(JSContext *cx, double pos, std::optional<bool> upstream)
{
    uint32_t start, end;

    m_Layout.lineAt(ToPosition(pos), upstream.value_or(false), start, end);

    return NewRange(cx, start, end);
}

JSObject *JSTextLayout::JS_paragraphAt(JSContext *cx, double pos)
{
    uint32_t start, end;

    m_Layout.paragraphAt(ToPosition(pos), start, end);

    return NewRange(cx, start, end);
}

int32_t JSTextLayout::JS_lineOf(double pos, std::optional<bool> upstream)
{
    return m_Layout.lineOf(ToPosition(pos), upstream.value_or(false));
}

JSObject *JSTextLayout::JS_lineInfo(JSContext *cx, double line)
{
    TextLayout::LineInfo info;

    if (!(line >= 0) || !m_Layout.lineInfo(ToPosition(line), info)) {
        return nullptr;
    }

    JS::RootedObject obj(cx, JS_NewPlainObject(cx));
    JS::RootedObject pieces(cx, JS::NewArrayObject(cx, info.pieces.size()));
    JS::RootedObject piece(cx);

    if (!obj || !pieces) {
        return nullptr;
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("x", static_cast<double>(info.x));
    builder.set("y", static_cast<double>(info.y));
    builder.set("width", static_cast<double>(info.width));
    builder.set("height", static_cast<double>(info.height));
    builder.set("baseline", static_cast<double>(info.baseline));
    builder.set("start", static_cast<double>(info.start));
    builder.set("end", static_cast<double>(info.end));
    builder.set("paragraph", static_cast<double>(info.paragraph));
    builder.set("frame", static_cast<double>(info.frame));

    for (size_t i = 0; i < info.pieces.size(); i++) {
        piece = JS_NewPlainObject(cx);

        if (!piece) {
            return nullptr;
        }

        JSObjectBuilder pb(cx, piece);

        pb.set("x", static_cast<double>(info.pieces[i].x));
        pb.set("width", static_cast<double>(info.pieces[i].width));
        pb.set("start", static_cast<double>(info.pieces[i].start));
        pb.set("end", static_cast<double>(info.pieces[i].end));

        if (!JS_DefineElement(cx, pieces, static_cast<uint32_t>(i), piece, JSPROP_ENUMERATE)) {
            return nullptr;
        }
    }

    builder.set("pieces", pieces);

    return obj;
}

JSObject *JSTextLayout::JS_boxes(JSContext *cx)
{
    std::vector<TextLayout::BoxInfo> boxes;

    m_Layout.boxes(boxes);

    JS::RootedObject array(cx, JS::NewArrayObject(cx, boxes.size()));
    JS::RootedObject box(cx);

    if (!array) {
        return nullptr;
    }

    for (size_t i = 0; i < boxes.size(); i++) {
        box = NewRect(cx, boxes[i].rect);

        if (!box) {
            return nullptr;
        }

        JSObjectBuilder builder(cx, box);

        builder.set("name", boxes[i].name.c_str());
        builder.set("pos", static_cast<double>(boxes[i].pos));

        if (!JS_DefineElement(cx, array, static_cast<uint32_t>(i), box, JSPROP_ENUMERATE)) {
            return nullptr;
        }
    }

    return array;
}

void JSTextLayout::JS_resetGoal()
{
    m_Layout.resetGoalX();
}
// }}}

// {{{ Properties
bool JSTextLayout::JSGetter_width(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.width());
    return true;
}

bool JSTextLayout::JSSetter_width(JSContext *cx, JS::MutableHandleValue vp)
{
    double width;

    if (!JS::ToNumber(cx, vp, &width)) {
        return false;
    }

    if (width > 0 && std::isfinite(width)) {
        m_Layout.setWidth(static_cast<float>(width));
    }

    return true;
}

bool JSTextLayout::JSGetter_height(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.height());
    return true;
}

bool JSTextLayout::JSGetter_length(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.length());
    return true;
}

bool JSTextLayout::JSGetter_lineCount(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.lineCount());
    return true;
}

bool JSTextLayout::JSGetter_overflow(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(static_cast<double>(m_Layout.overflow()));
    return true;
}

bool JSTextLayout::JSGetter_layoutTime(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.lastLayoutMs());
    return true;
}

bool JSTextLayout::JSGetter_layoutLines(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_Layout.lastLayoutLines());
    return true;
}

bool JSTextLayout::JSGetter_layoutCount(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(static_cast<double>(m_Layout.layoutCount()));
    return true;
}

bool JSTextLayout::JSGetter_canUndo(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setBoolean(m_Layout.canUndo());
    return true;
}

bool JSTextLayout::JSGetter_canRedo(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setBoolean(m_Layout.canRedo());
    return true;
}

bool JSTextLayout::JSGetter_minPieceWidth(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_MinPieceWidth);
    return true;
}

bool JSTextLayout::JSSetter_minPieceWidth(JSContext *cx, JS::MutableHandleValue vp)
{
    double value;

    if (!JS::ToNumber(cx, vp, &value)) {
        return false;
    }

    if (value >= 0 && std::isfinite(value)) {
        m_MinPieceWidth = value;
        m_Layout.setMinPieceWidth(static_cast<float>(value));
    }

    return true;
}

bool JSTextLayout::JSGetter_maxJustify(JSContext *cx, JS::MutableHandleValue vp)
{
    vp.setNumber(m_MaxJustify);
    return true;
}

bool JSTextLayout::JSSetter_maxJustify(JSContext *cx, JS::MutableHandleValue vp)
{
    double value;

    if (!JS::ToNumber(cx, vp, &value)) {
        return false;
    }

    if (value >= 0 && std::isfinite(value)) {
        m_MaxJustify = value;
        m_Layout.setMaxJustify(static_cast<float>(value));
    }

    return true;
}
// }}}

// {{{ Registration
JSFunctionSpec *JSTextLayout::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSTextLayout, setContent, 1),
        CLASSMAPPER_FN(JSTextLayout, setDefaultStyle, 1),
        CLASSMAPPER_FN(JSTextLayout, text, 0),
        CLASSMAPPER_FN(JSTextLayout, setFrames, 1),
        CLASSMAPPER_FN(JSTextLayout, addExclusion, 1),
        CLASSMAPPER_FN(JSTextLayout, updateExclusion, 2),
        CLASSMAPPER_FN_TYPED(JSTextLayout, removeExclusion),
        CLASSMAPPER_FN_TYPED(JSTextLayout, clearExclusions),
        CLASSMAPPER_FN_TYPED(JSTextLayout, layout),
        CLASSMAPPER_FN(JSTextLayout, draw, 1),
        CLASSMAPPER_FN_TYPED(JSTextLayout, hitTest),
        CLASSMAPPER_FN_TYPED(JSTextLayout, caretRect),
        CLASSMAPPER_FN_TYPED(JSTextLayout, selectionRects),
        CLASSMAPPER_FN_TYPED(JSTextLayout, outline),
        CLASSMAPPER_FN_ALIAS(JSTextLayout, __shape, 1, shapeRun),
        CLASSMAPPER_FN(JSTextLayout, moveCaret, 2),
        CLASSMAPPER_FN_TYPED(JSTextLayout, wordAt),
        CLASSMAPPER_FN_TYPED(JSTextLayout, lineAt),
        CLASSMAPPER_FN_TYPED(JSTextLayout, paragraphAt),
        CLASSMAPPER_FN_TYPED(JSTextLayout, lineOf),
        CLASSMAPPER_FN_TYPED(JSTextLayout, lineInfo),
        CLASSMAPPER_FN_TYPED(JSTextLayout, boxes),
        CLASSMAPPER_FN(JSTextLayout, replace, 2),
        CLASSMAPPER_FN(JSTextLayout, format, 3),
        CLASSMAPPER_FN_TYPED(JSTextLayout, styleAt),
        CLASSMAPPER_FN_TYPED(JSTextLayout, undo),
        CLASSMAPPER_FN_TYPED(JSTextLayout, redo),
        CLASSMAPPER_FN_TYPED(JSTextLayout, resetGoal),
        JS_FS_END
    };

    return funcs;
}

JSPropertySpec *JSTextLayout::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_GS(JSTextLayout, width),
        CLASSMAPPER_PROP_G(JSTextLayout, height),
        CLASSMAPPER_PROP_G(JSTextLayout, length),
        CLASSMAPPER_PROP_G(JSTextLayout, lineCount),
        CLASSMAPPER_PROP_G(JSTextLayout, overflow),
        CLASSMAPPER_PROP_G(JSTextLayout, layoutTime),
        CLASSMAPPER_PROP_G(JSTextLayout, layoutLines),
        CLASSMAPPER_PROP_G(JSTextLayout, layoutCount),
        CLASSMAPPER_PROP_G(JSTextLayout, canUndo),
        CLASSMAPPER_PROP_G(JSTextLayout, canRedo),
        CLASSMAPPER_PROP_GS(JSTextLayout, minPieceWidth),
        CLASSMAPPER_PROP_GS(JSTextLayout, maxJustify),
        JS_PS_END
    };

    return props;
}

void JSTextLayout::RegisterObject(JSContext *cx)
{
    JSTextLayout::ExposeClass(cx, "TextLayout");
}
// }}}

} // namespace Binding
} // namespace Nidium
