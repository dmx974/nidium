/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsdocument_h__
#define binding_jsdocument_h__

#include <optional>
#include "Binding/ClassMapper.h"

#include "include/core/SkRefCnt.h"
#include "include/core/SkTypeface.h"


namespace Nidium {
namespace Binding {

// {{{ NidiumFont
class NidiumFont
{
public:
    sk_sp<SkTypeface> m_Typeface;

    enum Style
    {
        kFontStyle_Bold,
        kFontStyle_Normal,
        kFontStyle_Italic
    } m_Style;

    int m_Weight;

    NidiumFont *m_Next;
};
// }}}

// {{{ JSDocument
class JSDocument : public ClassMapper<JSDocument>
{
public:
    virtual ~JSDocument(){};

    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

    static bool m_ShowFPS;
    bool populateStyle(JSContext *cx,
                       const char *data,
                       size_t len,
                       const char *filename);
    static JSObject *RegisterObject(JSContext *cx);

    JS::Heap<JSObject *> m_Stylesheet;

    NIDIUM_DECL_JSTRACER()
    {
        JS::TraceEdge(trc, &m_Stylesheet, "JSDocument stylesheet");
    }

    Core::Hash<NidiumFont *> m_Fonts{64000};

    bool loadFont(const char *path,
                  const char *name,
                  int weight        = 400,
                  NidiumFont::Style = NidiumFont::kFontStyle_Normal);

    sk_sp<SkTypeface> getFont(const char *name);
protected:

    NIDIUM_DECL_JSCALL(run);
    /* A frame is running (see Context::isInFrame()) */
    NIDIUM_DECL_JSGETTER(inFrame);
    NIDIUM_DECL_JSCALL(showFPS);
    NIDIUM_DECL_JSCALL(setPasteBuffer);
    NIDIUM_DECL_JSCALL(getPasteBuffer);
    NIDIUM_DECL_JSCALL(loadFont);
    NIDIUM_DECL_JSCALL(getCanvasById);
    NIDIUM_DECL_JSCALL(getCanvasByIdx);
    NIDIUM_DECL_JSCALL(getScreenData);
    JSObject *JS_getFrameStats(JSContext *cx);
    JSObject *JS_getFrameRecords(JSContext *cx, std::optional<double> since, std::optional<bool> trace);
    JSObject *JS_getFrameChanges(JSContext *cx, double frame);
    JSObject *JS_getMemoryStats(JSContext *cx);
    NIDIUM_DECL_JSCALL(toDataArray);
    NIDIUM_DECL_JSCALL(parseNML);
    NIDIUM_DECL_JSCALL(addToRootCanvas);
};
// }}}

} // namespace Binding
} // namespace Nidium

#endif
