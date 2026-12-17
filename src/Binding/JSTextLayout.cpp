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

static bool ToU16(v8::Isolate *cx, v8::Local<v8::Value> value, std::u16string &out)
{
    v8::Local<v8::String> str = JSUtils::ToString(cx, value);

    if (str.IsEmpty()) {
        return false;
    }

    out = JSUtils::StringChars(cx, str);

    return true;
}

static bool ToUTF8(v8::Isolate *cx, v8::Local<v8::Value> value, std::string &out)
{
    v8::Local<v8::String> str = JSUtils::ToString(cx, value);

    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString bytes(cx, str);

    out = bytes.ptr() ? bytes.ptr() : "";

    return true;
}

/* A property that is given : neither undefined nor null */
static bool GetGiven(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name,
                     v8::Local<v8::Value> *value, bool *given)
{
    if (!JSUtils::GetProperty(cx, obj, name, value)) {
        return false;
    }

    *given = !(*value)->IsNullOrUndefined();

    return true;
}

static bool GetNumber(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name,
                      float *out, bool *given)
{
    v8::Local<v8::Value> value;
    double d;

    if (!GetGiven(cx, obj, name, &value, given)) {
        return false;
    }

    if (*given) {
        if (!JSUtils::ToNumber(cx, value, &d)) {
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

static bool GetString(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name,
                      std::string &out, bool *given)
{
    v8::Local<v8::Value> value;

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
    if (!JSUtils::GetProperty(cx, obj, name, &value)) return false;           \
    if (!value->IsUndefined()) {                                         \
        field = JSUtils::ToBoolean(cx, value);                                   \
        *fields |= flag;                                                \
    }

/* The properties of |obj| that describe characters change |style| */
static bool ParseCharStyle(v8::Isolate *cx, v8::Local<v8::Object> obj,
                           TextLayout::CharStyle &style, uint32_t *fields)
{
    v8::Local<v8::Value> value;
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

        if (value->IsString()) {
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

            if (!JSUtils::ToNumber(cx, value, &d)) return false;

            style.weight = std::isfinite(d) ? static_cast<int>(d) : 400;
        }

        style.weight = std::min(std::max(style.weight, 1), 1000);
        *fields |= TextLayout::kChar_Weight;
    }

    if (!JSUtils::GetProperty(cx, obj, "bold", &value)) return false;
    if (!value->IsUndefined()) {
        style.weight = JSUtils::ToBoolean(cx, value) ? 700 : 400;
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
        if (!JSUtils::GetProperty(cx, obj, name, &value)) return false;
        if (value->IsUndefined()) {
            continue;
        }

        if (value->IsNull()) {
            style.background = 0;
        } else {
            if (!ToUTF8(cx, value, str)) return false;
            style.background = SkiaContext::ParseColor(str.c_str());
        }
        *fields |= TextLayout::kChar_Background;
    }

    if (!JSUtils::GetProperty(cx, obj, "link", &value)) return false;
    if (!value->IsUndefined()) {
        if (value->IsNull()) {
            style.link.clear();
        } else if (!ToUTF8(cx, value, style.link)) {
            return false;
        }
        *fields |= TextLayout::kChar_Link;
    }

    return true;
}

static bool ParseParaStyle(v8::Isolate *cx, v8::Local<v8::Object> obj,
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
static bool ParseExclusion(v8::Isolate *cx, v8::Local<v8::Object> obj,
                           TextLayout::ExclusionDef &def)
{
    v8::Local<v8::Value> value;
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
            JSUtils::ReportError(cx, "Unknown exclusion type \"%s\"", str.c_str());
            return false;
        }
    }

    if (!GetString(cx, obj, "wrap", str, &given)) return false;
    if (given && !ParseWrap(str, &def.wrap)) {
        JSUtils::ReportError(cx, "Unknown wrap \"%s\"", str.c_str());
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

        if (value->IsString()) {
            if (!ToUTF8(cx, value, str)) return false;

            std::optional<SkPath> parsed = SkParsePath::FromSVGString(str.c_str());

            if (!parsed) {
                JSUtils::ReportError(cx, "Invalid SVG path");
                return false;
            }

            def.path = *parsed;
        } else if (value->IsObject()) {
            v8::Local<v8::Object> pathObj = value.As<v8::Object>();
            bool isArray = false;

            if (JSPath2D *path2d = JSPath2D::GetInstance(pathObj)) {
                def.path = path2d->path();
            } else if (JSUtils::IsArrayObject(cx, pathObj, &isArray) && isArray) {
                /* The points of a polygon : x0, y0, x1, y1... */
                uint32_t length = 0;
                std::vector<SkPoint> points;
                v8::Local<v8::Value> element;

                if (!JSUtils::GetArrayLength(cx, pathObj, &length)) return false;

                for (uint32_t i = 0; i + 1 < length; i += 2) {
                    double px, py;

                    if (!JSUtils::GetElement(cx, pathObj, i, &element)
                        || !JSUtils::ToNumber(cx, element, &px)
                        || !JSUtils::GetElement(cx, pathObj, i + 1, &element)
                        || !JSUtils::ToNumber(cx, element, &py)) {
                        return false;
                    }

                    points.push_back(SkPoint::Make(static_cast<float>(px),
                                                   static_cast<float>(py)));
                }

                def.path = SkPath::Polygon(SkSpan<const SkPoint>(points.data(), points.size()), true);
            } else {
                if (JSUtils::IsExceptionPending(cx)) return false;

                JSUtils::ReportError(cx, "path : a Path2D, an SVG path or an array of points");
                return false;
            }
        }
    }

    return true;
}

static v8::Local<v8::Object> NewRect(v8::Isolate *cx, const SkRect &rect)
{
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty() || !JSUtils::DefineProperty(cx, obj, "x", static_cast<double>(rect.fLeft), JSPROP_ENUMERATE)
        || !JSUtils::DefineProperty(cx, obj, "y", static_cast<double>(rect.fTop), JSPROP_ENUMERATE)
        || !JSUtils::DefineProperty(cx, obj, "width", static_cast<double>(rect.width()), JSPROP_ENUMERATE)
        || !JSUtils::DefineProperty(cx, obj, "height", static_cast<double>(rect.height()), JSPROP_ENUMERATE)) {
        return v8::Local<v8::Object>();
    }

    return obj;
}

static v8::Local<v8::Object> NewRange(v8::Isolate *cx, uint32_t start, uint32_t end)
{
    v8::Local<v8::Value> values[2];

    values[0] = v8::Number::New(cx, start);
    values[1] = v8::Number::New(cx, end);

    return JSUtils::NewArray(cx, values);
}
// }}}

// {{{ Content
JSTextLayout *JSTextLayout::Constructor(v8::Isolate *cx, JSCallArgs &args,
                                        v8::Local<v8::Object> obj)
{
    JSTextLayout *self = new JSTextLayout();

    if (args.length() > 0 && args[0]->IsObject()) {
        v8::Local<v8::Object> options = args[0].As<v8::Object>();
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

bool JSTextLayout::JS_setDefaultStyle(v8::Isolate *cx, JSCallArgs &args)
{
    if (!args[0]->IsObject()) {
        JSUtils::ReportError(cx, "setDefaultStyle() : an object is expected");
        return false;
    }

    v8::Local<v8::Object> obj = args[0].As<v8::Object>();
    uint32_t fields = 0;

    return ParseCharStyle(cx, obj, m_Layout.defaultCharStyle(), &fields)
           && ParseParaStyle(cx, obj, m_Layout.defaultParaStyle(), &fields);
}

/* A run : a string, { text, ...style } or { box: name, width, height } */
bool JSTextLayout::appendRun(v8::Isolate *cx, v8::Local<v8::Value> item,
                             const TextLayout::CharStyle &base)
{
    std::u16string text;

    if (!item->IsObject()) {
        if (!ToU16(cx, item, text)) {
            return false;
        }

        m_Layout.appendText(text.data(), text.size(), base);

        return true;
    }

    v8::Local<v8::Object> obj = item.As<v8::Object>();
    v8::Local<v8::Value> value;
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
bool JSTextLayout::appendParagraph(v8::Isolate *cx, v8::Local<v8::Value> item)
{
    TextLayout::ParaStyle para = m_Layout.defaultParaStyle();
    TextLayout::CharStyle base = m_Layout.defaultCharStyle();

    if (!item->IsObject()) {
        m_Layout.beginParagraph(para);

        return this->appendRun(cx, item, base);
    }

    v8::Local<v8::Object> obj = item.As<v8::Object>();
    v8::Local<v8::Value> runs;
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
        v8::Local<v8::Value> text;

        if (!GetGiven(cx, obj, "text", &text, &given)) {
            return false;
        }

        return !given || this->appendRun(cx, text, base);
    }

    bool isArray = false;

    if (!runs->IsObject()) {
        return this->appendRun(cx, runs, base);
    }

    v8::Local<v8::Object> array = runs.As<v8::Object>();

    if (!JSUtils::IsArrayObject(cx, array, &isArray)) {
        return false;
    }

    if (!isArray) {
        return this->appendRun(cx, runs, base);
    }

    uint32_t length = 0;
    v8::Local<v8::Value> element;

    if (!JSUtils::GetArrayLength(cx, array, &length)) {
        return false;
    }

    for (uint32_t i = 0; i < length; i++) {
        if (!JSUtils::GetElement(cx, array, i, &element) || !this->appendRun(cx, element, base)) {
            return false;
        }
    }

    return true;
}

bool JSTextLayout::JS_setContent(v8::Isolate *cx, JSCallArgs &args)
{
    m_Layout.clear();

    if (args[0]->IsNullOrUndefined()) {
        return true;
    }

    bool isArray = false;

    if (args[0]->IsObject()) {
        v8::Local<v8::Object> array = args[0].As<v8::Object>();

        if (!JSUtils::IsArrayObject(cx, array, &isArray)) {
            return false;
        }

        if (isArray) {
            uint32_t length = 0;
            v8::Local<v8::Value> element;

            if (!JSUtils::GetArrayLength(cx, array, &length)) {
                return false;
            }

            for (uint32_t i = 0; i < length; i++) {
                if (!JSUtils::GetElement(cx, array, i, &element)
                    || !this->appendParagraph(cx, element)) {
                    return false;
                }
            }

            return true;
        }
    }

    return this->appendParagraph(cx, args[0]);
}

bool JSTextLayout::JS_text(v8::Isolate *cx, JSCallArgs &args)
{
    double start = 0, end = 4294967295.0;

    if (!ConvertArgs(cx, args, 0, &start, &end)) {
        return false;
    }

    std::u16string text = m_Layout.text(ToPosition(start), ToPosition(end));
    v8::Local<v8::String> str       = JSUtils::NewStringUTF16(cx, text.data(), text.size());

    if (str.IsEmpty()) {
        return false;
    }

    args.rval().setString(str);

    return true;
}

bool JSTextLayout::JS_replace(v8::Isolate *cx, JSCallArgs &args)
{
    double start = 0, end = 0;
    bool coalesce = false;
    std::u16string text;

    if (!JSUtils::ToNumber(cx, args[0], &start) || !JSUtils::ToNumber(cx, args[1], &end)) {
        return false;
    }

    if (args.length() > 2 && !args[2]->IsNullOrUndefined() && !ToU16(cx, args[2], text)) {
        return false;
    }

    if (args.length() > 3) {
        coalesce = JSUtils::ToBoolean(cx, args[3]);
    }

    args.rval().setNumber(m_Layout.replace(ToPosition(start), ToPosition(end),
                                           text.data(), text.size(), coalesce));

    return true;
}

bool JSTextLayout::JS_format(v8::Isolate *cx, JSCallArgs &args)
{
    double start = 0, end = 0;

    if (!JSUtils::ToNumber(cx, args[0], &start) || !JSUtils::ToNumber(cx, args[1], &end)) {
        return false;
    }

    if (!args[2]->IsObject()) {
        JSUtils::ReportError(cx, "format() : an object is expected");
        return false;
    }

    v8::Local<v8::Object> obj = args[2].As<v8::Object>();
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

v8::Local<v8::Object> JSTextLayout::JS_styleAt(v8::Isolate *cx, double pos)
{
    const TextLayout::CharStyle &st  = m_Layout.charStyleAt(ToPosition(pos));
    const TextLayout::ParaStyle &par = m_Layout.paraStyleAt(ToPosition(pos));
    static const char *aligns[]      = { "left", "center", "right", "justify" };
    char color[64];

    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty()) {
        return v8::Local<v8::Object>();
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
bool JSTextLayout::JS_setFrames(v8::Isolate *cx, JSCallArgs &args)
{
    bool isArray = false;

    if (!args[0]->IsObject()) {
        JSUtils::ReportError(cx, "setFrames() : an array is expected");
        return false;
    }

    v8::Local<v8::Object> array = args[0].As<v8::Object>();

    if (!JSUtils::IsArrayObject(cx, array, &isArray)) {
        return false;
    }

    if (!isArray) {
        JSUtils::ReportError(cx, "setFrames() : an array is expected");
        return false;
    }

    uint32_t length = 0;
    std::vector<TextLayout::Frame> frames;
    v8::Local<v8::Value> element;
    v8::Local<v8::Object> obj;

    if (!JSUtils::GetArrayLength(cx, array, &length)) {
        return false;
    }

    for (uint32_t i = 0; i < length; i++) {
        TextLayout::Frame frame;
        bool given;

        if (!JSUtils::GetElement(cx, array, i, &element)) {
            return false;
        }

        if (!element->IsObject()) {
            JSUtils::ReportError(cx, "setFrames() : { x, y, width, height } is expected");
            return false;
        }

        obj = element.As<v8::Object>();

        if (!GetNumber(cx, obj, "x", &frame.x, &given)
            || !GetNumber(cx, obj, "y", &frame.y, &given)
            || !GetNumber(cx, obj, "width", &frame.width, &given)
            || !GetNumber(cx, obj, "height", &frame.height, &given)) {
            return false;
        }

        frames.push_back(frame);
    }

    if (frames.empty()) {
        JSUtils::ReportError(cx, "setFrames() : at least one frame is expected");
        return false;
    }

    /* Only the last one can have no limit */
    for (size_t i = 0; i + 1 < frames.size(); i++) {
        if (!(frames[i].height > 0)) {
            JSUtils::ReportError(cx, "setFrames() : only the last frame can have no height");
            return false;
        }
    }

    m_Layout.setFrames(frames);

    return true;
}

bool JSTextLayout::JS_addExclusion(v8::Isolate *cx, JSCallArgs &args)
{
    if (!args[0]->IsObject()) {
        JSUtils::ReportError(cx, "addExclusion() : an object is expected");
        return false;
    }

    v8::Local<v8::Object> obj = args[0].As<v8::Object>();
    TextLayout::ExclusionDef def;

    if (!ParseExclusion(cx, obj, def)) {
        return false;
    }

    args.rval().setInt32(m_Layout.addExclusion(def));

    return true;
}

bool JSTextLayout::JS_updateExclusion(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t id;

    if (!JSUtils::ToInt32(cx, args[0], &id)) {
        return false;
    }

    if (!args[1]->IsObject()) {
        JSUtils::ReportError(cx, "updateExclusion() : an object is expected");
        return false;
    }

    v8::Local<v8::Object> obj = args[1].As<v8::Object>();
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
bool JSTextLayout::JS_draw(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> ctxObj;
    double x = 0, y = 0, selStart = 0, selEnd = 0;
    v8::Local<v8::String> colorStr;
    SkColor color = SkColorSetARGB(0x59, 0x3d, 0x8b, 0xfd);

    if (!ConvertArgs(cx, args, 1, &ctxObj, &x, &y, &selStart, &selEnd, &colorStr)) {
        return false;
    }

    Canvas2DContext *ctx
        = !ctxObj.IsEmpty() ? Canvas2DContext::GetInstance(ctxObj) : nullptr;

    if (!ctx || !ctx->getSkiaContext()) {
        JSUtils::ReportError(cx, "draw() : a 2D context is expected");
        return false;
    }

    if (!colorStr.IsEmpty()) {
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

v8::Local<v8::Object> JSTextLayout::JS_hitTest(v8::Isolate *cx, double x, double y)
{
    TextLayout::HitResult hit
        = m_Layout.hitTest(static_cast<float>(x), static_cast<float>(y));
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty()) {
        return v8::Local<v8::Object>();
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

v8::Local<v8::Object> JSTextLayout::JS_caretRect(v8::Isolate *cx, double pos,
                                     std::optional<bool> upstream)
{
    SkRect rect;

    if (!m_Layout.caretRect(ToPosition(pos), upstream.value_or(false), rect)) {
        return v8::Local<v8::Object>();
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
bool JSTextLayout::JS_shapeRun(v8::Isolate *cx, JSCallArgs &args)
{
    std::u16string text;
    TextLayout::CharStyle style;
    std::string features, script, language;
    bool rtl = false, words = false, given = false;
    float repeat = 1;

    if (!ToU16(cx, args[0], text)) {
        return false;
    }

    if (args.length() > 1 && args[1]->IsObject()) {
        v8::Local<v8::Object> obj = args[1].As<v8::Object>();
        v8::Local<v8::Value> value;
        uint32_t fields = 0;

        if (!ParseCharStyle(cx, obj, style, &fields)
            || !GetString(cx, obj, "features", features, &given)
            || !GetString(cx, obj, "script", script, &given)
            || !GetString(cx, obj, "language", language, &given)
            || !GetNumber(cx, obj, "repeat", &repeat, &given)) {
            return false;
        }

        if (!JSUtils::GetProperty(cx, obj, "rtl", &value)) return false;
        rtl = JSUtils::ToBoolean(cx, value);
        if (!JSUtils::GetProperty(cx, obj, "words", &value)) return false;
        words = JSUtils::ToBoolean(cx, value);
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
        JSUtils::ReportError(cx, "__shape() : the font can't be shaped");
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

    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    v8::Local<v8::Object> plainObj = JSUtils::NewObject(cx);

    if (obj.IsEmpty() || plainObj.IsEmpty()) {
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
        v8::Local<v8::Object> ids = JSUtils::NewArray(cx, count);
        v8::Local<v8::Object> clusters = JSUtils::NewArray(cx, count);
        v8::Local<v8::Object> advances = JSUtils::NewArray(cx, count);
        v8::Local<v8::Object> offsets = JSUtils::NewArray(cx, count);
        v8::Local<v8::Object> unsafe = JSUtils::NewArray(cx, count);
        v8::Local<v8::Object> offset;

        if (ids.IsEmpty() || clusters.IsEmpty() || advances.IsEmpty() || offsets.IsEmpty() || unsafe.IsEmpty()) {
            return false;
        }

        for (uint32_t i = 0; i < count; i++) {
            const TextShaper::Glyph &glyph = glyphs[i];

            offset = JSUtils::NewArray(cx, 2);

            if (offset.IsEmpty()
                || !JSUtils::DefineElement(cx, offset, 0, v8::Number::New(cx, glyph.dx))
                || !JSUtils::DefineElement(cx, offset, 1, v8::Number::New(cx, glyph.dy))
                || !JSUtils::DefineElement(cx, ids, i, v8::Integer::NewFromUnsigned(cx, static_cast<uint32_t>(glyph.id)))
                || !JSUtils::DefineElement(cx, clusters, i, v8::Number::New(cx, glyph.cluster))
                || !JSUtils::DefineElement(cx, advances, i, v8::Number::New(cx, glyph.advance))
                || !JSUtils::DefineElement(cx, offsets, i, offset)
                || !JSUtils::DefineElement(cx, unsafe, i,
                                           v8::Boolean::New(cx, glyph.unsafeToBreak))) {
                return false;
            }
        }

        builder.set("ids", ids);
        builder.set("clusters", clusters);
        builder.set("advances", advances);
        builder.set("offsets", offsets);
        builder.set("unsafe", unsafe);
    }

    args.rval().setObject(obj);

    return true;
}

/* The glyphs as a Path2D, in the coordinates of the layout. Without arguments : all the text */
v8::Local<v8::Object> JSTextLayout::JS_outline(v8::Isolate *cx, std::optional<double> start, std::optional<double> end)
{
    uint32_t from = start ? ToPosition(*start) : 0;
    uint32_t to   = end ? ToPosition(*end) : m_Layout.length();

    return JSPath2D::CreatePath(cx, m_Layout.outline(from, to));
}

v8::Local<v8::Object> JSTextLayout::JS_selectionRects(v8::Isolate *cx, double start, double end)
{
    std::vector<SkRect> rects;

    m_Layout.selectionRects(ToPosition(start), ToPosition(end), rects);

    v8::Local<v8::Object> array = JSUtils::NewArray(cx, static_cast<uint32_t>(rects.size()));
    v8::Local<v8::Object> rect;

    if (array.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    for (size_t i = 0; i < rects.size(); i++) {
        rect = NewRect(cx, rects[i]);

        if (rect.IsEmpty() || !JSUtils::DefineElement(cx, array, static_cast<uint32_t>(i), rect)) {
            return v8::Local<v8::Object>();
        }
    }

    return array;
}

bool JSTextLayout::JS_moveCaret(v8::Isolate *cx, JSCallArgs &args)
{
    double pos = 0;
    v8::Local<v8::String> how;
    bool upstream = false;

    if (!ConvertArgs(cx, args, 2, &pos, &how, &upstream)) {
        return false;
    }

    JSAutoByteString name(cx, how);
    TextLayout::Move move = TextLayout::MoveFromName(name.ptr() ? name.ptr() : "");

    if (move == TextLayout::kMove_Unknown) {
        JSUtils::ReportError(cx, "moveCaret() : unknown move \"%s\"", name.ptr() ? name.ptr() : "");
        return false;
    }

    TextLayout::Position out = m_Layout.move(ToPosition(pos), upstream, move);
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty()) {
        return false;
    }

    JSObjectBuilder builder(cx, obj);

    builder.set("pos", static_cast<double>(out.pos));
    builder.set("upstream", out.upstream);

    args.rval().setObject(obj);

    return true;
}

v8::Local<v8::Object> JSTextLayout::JS_wordAt(v8::Isolate *cx, double pos)
{
    uint32_t start, end;

    m_Layout.wordAt(ToPosition(pos), start, end);

    return NewRange(cx, start, end);
}

v8::Local<v8::Object> JSTextLayout::JS_lineAt(v8::Isolate *cx, double pos, std::optional<bool> upstream)
{
    uint32_t start, end;

    m_Layout.lineAt(ToPosition(pos), upstream.value_or(false), start, end);

    return NewRange(cx, start, end);
}

v8::Local<v8::Object> JSTextLayout::JS_paragraphAt(v8::Isolate *cx, double pos)
{
    uint32_t start, end;

    m_Layout.paragraphAt(ToPosition(pos), start, end);

    return NewRange(cx, start, end);
}

int32_t JSTextLayout::JS_lineOf(double pos, std::optional<bool> upstream)
{
    return m_Layout.lineOf(ToPosition(pos), upstream.value_or(false));
}

v8::Local<v8::Object> JSTextLayout::JS_lineInfo(v8::Isolate *cx, double line)
{
    TextLayout::LineInfo info;

    if (!(line >= 0) || !m_Layout.lineInfo(ToPosition(line), info)) {
        return v8::Local<v8::Object>();
    }

    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    v8::Local<v8::Object> pieces = JSUtils::NewArray(cx, static_cast<uint32_t>(info.pieces.size()));
    v8::Local<v8::Object> piece;

    if (obj.IsEmpty() || pieces.IsEmpty()) {
        return v8::Local<v8::Object>();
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
        piece = JSUtils::NewObject(cx);

        if (piece.IsEmpty()) {
            return v8::Local<v8::Object>();
        }

        JSObjectBuilder pb(cx, piece);

        pb.set("x", static_cast<double>(info.pieces[i].x));
        pb.set("width", static_cast<double>(info.pieces[i].width));
        pb.set("start", static_cast<double>(info.pieces[i].start));
        pb.set("end", static_cast<double>(info.pieces[i].end));

        if (!JSUtils::DefineElement(cx, pieces, static_cast<uint32_t>(i), piece)) {
            return v8::Local<v8::Object>();
        }
    }

    builder.set("pieces", pieces);

    return obj;
}

v8::Local<v8::Object> JSTextLayout::JS_boxes(v8::Isolate *cx)
{
    std::vector<TextLayout::BoxInfo> boxes;

    m_Layout.boxes(boxes);

    v8::Local<v8::Object> array = JSUtils::NewArray(cx, static_cast<uint32_t>(boxes.size()));
    v8::Local<v8::Object> box;

    if (array.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    for (size_t i = 0; i < boxes.size(); i++) {
        box = NewRect(cx, boxes[i].rect);

        if (box.IsEmpty()) {
            return v8::Local<v8::Object>();
        }

        JSObjectBuilder builder(cx, box);

        builder.set("name", boxes[i].name.c_str());
        builder.set("pos", static_cast<double>(boxes[i].pos));

        if (!JSUtils::DefineElement(cx, array, static_cast<uint32_t>(i), box)) {
            return v8::Local<v8::Object>();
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
bool JSTextLayout::JSGetter_width(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.width());
    return true;
}

bool JSTextLayout::JSSetter_width(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    double width;

    if (!JSUtils::ToNumber(cx, vp, &width)) {
        return false;
    }

    if (width > 0 && std::isfinite(width)) {
        m_Layout.setWidth(static_cast<float>(width));
    }

    return true;
}

bool JSTextLayout::JSGetter_height(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.height());
    return true;
}

bool JSTextLayout::JSGetter_length(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.length());
    return true;
}

bool JSTextLayout::JSGetter_lineCount(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.lineCount());
    return true;
}

bool JSTextLayout::JSGetter_overflow(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(static_cast<double>(m_Layout.overflow()));
    return true;
}

bool JSTextLayout::JSGetter_layoutTime(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.lastLayoutMs());
    return true;
}

bool JSTextLayout::JSGetter_layoutLines(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Layout.lastLayoutLines());
    return true;
}

bool JSTextLayout::JSGetter_layoutCount(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(static_cast<double>(m_Layout.layoutCount()));
    return true;
}

bool JSTextLayout::JSGetter_canUndo(v8::Isolate *cx, JSRval vp)
{
    vp.setBoolean(m_Layout.canUndo());
    return true;
}

bool JSTextLayout::JSGetter_canRedo(v8::Isolate *cx, JSRval vp)
{
    vp.setBoolean(m_Layout.canRedo());
    return true;
}

bool JSTextLayout::JSGetter_minPieceWidth(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_MinPieceWidth);
    return true;
}

bool JSTextLayout::JSSetter_minPieceWidth(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    double value;

    if (!JSUtils::ToNumber(cx, vp, &value)) {
        return false;
    }

    if (value >= 0 && std::isfinite(value)) {
        m_MinPieceWidth = value;
        m_Layout.setMinPieceWidth(static_cast<float>(value));
    }

    return true;
}

bool JSTextLayout::JSGetter_maxJustify(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_MaxJustify);
    return true;
}

bool JSTextLayout::JSSetter_maxJustify(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    double value;

    if (!JSUtils::ToNumber(cx, vp, &value)) {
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

void JSTextLayout::RegisterObject(v8::Isolate *cx)
{
    JSTextLayout::ExposeClass(cx, "TextLayout");
}
// }}}

} // namespace Binding
} // namespace Nidium
