/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jstextlayout_h__
#define binding_jstextlayout_h__

#include <optional>

#include "Binding/ClassMapper.h"
#include "Graphics/TextLayout.h"

namespace Nidium {
namespace Binding {

/*
    TextLayout : rich text laid out and drawn natively (Graphics::TextLayout).
    The object only has the text, its styles and its geometry : the element
    that shows it (<ui-rich-text>) has the caret, the selection and the
    events.
*/
class JSTextLayout : public ClassMapper<JSTextLayout>
{
public:
    JSTextLayout() = default;

    static JSTextLayout *
    Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj);
    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();
    static void RegisterObject(v8::Isolate *cx);

    Graphics::TextLayout &layout()
    {
        return m_Layout;
    }

protected:
    NIDIUM_DECL_JSCALL(setContent);
    NIDIUM_DECL_JSCALL(setDefaultStyle);
    NIDIUM_DECL_JSCALL(text);
    NIDIUM_DECL_JSCALL(setFrames);
    NIDIUM_DECL_JSCALL(addExclusion);
    NIDIUM_DECL_JSCALL(updateExclusion);
    bool JS_removeExclusion(int32_t id);
    void JS_clearExclusions();
    double JS_layout();
    NIDIUM_DECL_JSCALL(draw);
    NIDIUM_DECL_JSCALL(shapeRun);
    v8::Local<v8::Object> JS_hitTest(v8::Isolate *cx, double x, double y);
    v8::Local<v8::Object> JS_caretRect(v8::Isolate *cx, double pos, std::optional<bool> upstream);
    v8::Local<v8::Object> JS_selectionRects(v8::Isolate *cx, double start, double end);
    v8::Local<v8::Object> JS_outline(v8::Isolate *cx, std::optional<double> start, std::optional<double> end);
    NIDIUM_DECL_JSCALL(moveCaret);
    v8::Local<v8::Object> JS_wordAt(v8::Isolate *cx, double pos);
    v8::Local<v8::Object> JS_lineAt(v8::Isolate *cx, double pos, std::optional<bool> upstream);
    v8::Local<v8::Object> JS_paragraphAt(v8::Isolate *cx, double pos);
    int32_t JS_lineOf(double pos, std::optional<bool> upstream);
    v8::Local<v8::Object> JS_lineInfo(v8::Isolate *cx, double line);
    v8::Local<v8::Object> JS_boxes(v8::Isolate *cx);
    NIDIUM_DECL_JSCALL(replace);
    NIDIUM_DECL_JSCALL(format);
    v8::Local<v8::Object> JS_styleAt(v8::Isolate *cx, double pos);
    double JS_undo();
    double JS_redo();
    void JS_resetGoal();

    NIDIUM_DECL_JSGETTERSETTER(width);
    NIDIUM_DECL_JSGETTER(height);
    NIDIUM_DECL_JSGETTER(length);
    NIDIUM_DECL_JSGETTER(lineCount);
    NIDIUM_DECL_JSGETTER(overflow);
    NIDIUM_DECL_JSGETTER(layoutTime);
    NIDIUM_DECL_JSGETTER(layoutLines);
    NIDIUM_DECL_JSGETTER(layoutCount);
    NIDIUM_DECL_JSGETTER(canUndo);
    NIDIUM_DECL_JSGETTER(canRedo);
    NIDIUM_DECL_JSGETTERSETTER(minPieceWidth);
    NIDIUM_DECL_JSGETTERSETTER(maxJustify);

private:
    bool appendParagraph(v8::Isolate *cx, v8::Local<v8::Value> item);
    bool appendRun(v8::Isolate *cx, v8::Local<v8::Value> item,
                   const Graphics::TextLayout::CharStyle &base);

    Graphics::TextLayout m_Layout;
    double m_MinPieceWidth = 36;
    double m_MaxJustify    = 4;
};

} // namespace Binding
} // namespace Nidium

#endif
