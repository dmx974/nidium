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
    static v8::Local<v8::Object> RegisterObject(v8::Isolate *cx);

    Core::Hash<NidiumFont *> m_Fonts;

    bool loadFont(const char *path,
                  const char *name,
                  int weight        = 400,
                  NidiumFont::Style = NidiumFont::kFontStyle_Normal);

    sk_sp<SkTypeface> getFont(const char *name);

    /*
        The styles of an NSS file (<assets>, <style>) : a script that gives an
        object, whose properties are copied in document.stylesheet (the
        framework of 2016 reads it)
    */
    bool populateStyle(v8::Isolate *cx,
                       const char *data,
                       size_t len,
                       const char *filename);
protected:

    NIDIUM_DECL_JSCALL(run);
    /* To the application that ran this one with run() : false when there is none */
    bool JS_back(v8::Isolate *cx);
    bool JS_canGoBack(v8::Isolate *cx);
    /* A frame is running (see Context::isInFrame()) */
    NIDIUM_DECL_JSGETTER(inFrame);
    NIDIUM_DECL_JSCALL(showFPS);
    NIDIUM_DECL_JSCALL(setPasteBuffer);
    NIDIUM_DECL_JSCALL(getPasteBuffer);
    NIDIUM_DECL_JSCALL(loadFont);
    NIDIUM_DECL_JSCALL(getCanvasById);
    NIDIUM_DECL_JSCALL(getCanvasByIdx);
    v8::Local<v8::Object> JS_getCanvasAt(v8::Isolate *cx, double x, double y);
    NIDIUM_DECL_JSCALL(getScreenData);
    v8::Local<v8::Object> JS_getFrameStats(v8::Isolate *cx);
    v8::Local<v8::Object> JS_getFrameRecords(v8::Isolate *cx, std::optional<double> since, std::optional<bool> trace);
    v8::Local<v8::Object> JS_getFrameChanges(v8::Isolate *cx, double frame);
    v8::Local<v8::Object> JS_getMemoryStats(v8::Isolate *cx);
    NIDIUM_DECL_JSCALL(toDataArray);
    NIDIUM_DECL_JSCALL(parseNML);
    NIDIUM_DECL_JSCALL(addToRootCanvas);
};
// }}}

} // namespace Binding
} // namespace Nidium

#endif
