/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswindow_h__
#define binding_jswindow_h__

#include <string>
#include <vector>

#include "Frontend/NML.h"
#include "Binding/ClassMapperWithEvents.h"
#include "Frontend/InputHandler.h"
#include "Binding/JSGlobal.h"

namespace Nidium {
namespace Graphics {
  class CanvasHandler;
}

namespace Binding {

class JSWindow : public ClassMapperWithEvents<JSWindow>
{
public:

    JSWindow(NidiumJS *njs)
        : m_RequestedFrame(NULL), m_RunningFrame(NULL), m_LastFrameId(0),
          m_Dragging(false){};

    virtual ~JSWindow();

    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

    static JSClass *GetJSClass();

    static inline JSWindow *GetInstance(JSObject *obj,
        JSContext *cx = nullptr)
    {
        return ClassMapper<JSWindow>::GetInstanceSingleton();
    }

    static inline JSWindow *GetInstanceUnsafe(JS::HandleObject obj,
        JSContext *cx = nullptr)
    {
        return GetInstance(obj, cx);
    }

    void onReady(JS::HandleObject layout);
    bool onClose();
    void assetReady(const Frontend::NMLTag &tag);
    void windowFocus();
    void windowBlur();
    void windowMouseLeave();
    void resized(int width, int height);
    void mouseWheel(int xrel, int yrel, int x, int y);
    void mouseMove(int x, int y, int xrel, int yrel);
    void mouseClick(int x, int y, int state, int button, int clicks);
    void systemMenuClicked(const char *id);
    bool onHardwareKey(Frontend::InputEvent::Type evType);

    bool dragBegin(int x, int y, const char *const *files, size_t nfiles);
    bool dragUpdate(int x, int y);
    bool dragDroped(int x, int y);
    void dragLeave();
    void dragEnd();

    void textInput(const char *data);
    void textEdit(const char *data);
    void keyupdown(int keycode, int mod, int state, int repeat, int location);

    void onKeyUpDown(int keyCode, int location, int mod, bool repeat, bool isUpKey);
    void onKeyPress(const char *c);
    void onCompositionStart();
    void onCompositionUpdate(const char *data);
    void onCompositionEnd();

    /* The id cancelFrameCallback() takes, as cancelAnimationFrame() */
    uint32_t addFrameCallback(JS::MutableHandleValue cb);
    void cancelFrameCallback(uint32_t id);
    void callFrameCallbacks(double ts, bool garbage = false);
    /* A callback of requestAnimationFrame() waits for the next frame */
    bool hasFrameCallbacks() const
    {
        for (struct _requestedFrame *frame = m_RequestedFrame; frame; frame = frame->m_Next) {
            if (!frame->m_Cancelled) {
                return true;
            }
        }

        return false;
    }

    void initDataBase();

    static JSWindow *
    RegisterObject(JSContext *cx, int width, int height, JS::HandleObject doc);

    static JSWindow *GetObject(JSContext *cx);
    static JSWindow *GetObject(NidiumJS *njs);

    bool JS_simulateMouse(JSContext *cx,
                          JS::HandleString type,
                          double x,
                          double y,
                          std::optional<double> a,
                          std::optional<double> b);
    bool JS_simulateText(JSContext *cx, JS::HandleString text);
    bool JS_simulateFileDialog(JSContext *cx, JS::HandleValue choice);
    bool JS__systemEvent(JSContext *cx,
                         JS::HandleString type,
                         JS::HandleValue a,
                         std::optional<double> b,
                         std::optional<double> c,
                         std::optional<double> d);

protected:

    NIDIUM_DECL_JSCALL(requestAnimationFrame);
    NIDIUM_DECL_JSCALL(cancelAnimationFrame);
    NIDIUM_DECL_JSCALL(openFileDialog);
    NIDIUM_DECL_JSCALL(openDirDialog);
    NIDIUM_DECL_JSCALL(setSize);
    NIDIUM_DECL_JSCALL(center);
    NIDIUM_DECL_JSCALL(setPosition);
    NIDIUM_DECL_JSCALL(setFrame);
    NIDIUM_DECL_JSCALL(notify);
    NIDIUM_DECL_JSCALL(quit);
    NIDIUM_DECL_JSCALL(close);
    NIDIUM_DECL_JSCALL(open);
    NIDIUM_DECL_JSCALL(setSystemTray);
    NIDIUM_DECL_JSCALL(openURL);
    NIDIUM_DECL_JSCALL(exec);
    NIDIUM_DECL_JSCALL(openApplication);
    NIDIUM_DECL_JSCALL(openInspector);
    NIDIUM_DECL_JSCALL(simulateKey);
    NIDIUM_DECL_JSCALL(captureWindow);
    NIDIUM_DECL_JSCALL(alert);
    NIDIUM_DECL_JSCALL(minimize);
    NIDIUM_DECL_JSCALL(keepResponsive);
    NIDIUM_DECL_JSCALL(maximize);
    NIDIUM_DECL_JSCALL(restore);
    NIDIUM_DECL_JSCALL(setTitleBarArea);

    NIDIUM_DECL_JSGETTER(devicePixelRatio);
    NIDIUM_DECL_JSGETTER(maximized);
    NIDIUM_DECL_JSGETTER(customTitleBar);
    NIDIUM_DECL_JSGETTER(titleBarStyle);

    NIDIUM_DECL_JSGETTERSETTER(left);
    NIDIUM_DECL_JSGETTERSETTER(top);
    NIDIUM_DECL_JSGETTERSETTER(innerWidth);
    NIDIUM_DECL_JSGETTERSETTER(innerHeight);
    NIDIUM_DECL_JSGETTERSETTER(title);
    NIDIUM_DECL_JSGETTERSETTER(backdrop);
    NIDIUM_DECL_JSGETTERSETTER(cornerRadius);

private:
    bool dragEvent(const char *name, int x, int y);

    struct _requestedFrame
    {
        JS::PersistentRootedValue m_Cb;
        struct _requestedFrame *m_Next;
        uint32_t m_Id;
        bool m_Cancelled;
        _requestedFrame(JSContext *cx) : m_Cb(cx)
        {
            m_Next      = NULL;
            m_Id        = 0;
            m_Cancelled = false;
        }
    } * m_RequestedFrame;
    /* The callbacks of the frame being run (a callback can cancel the next ones) */
    struct _requestedFrame *m_RunningFrame;
    uint32_t m_LastFrameId;

    bool m_Dragging;
    JS::Heap<JSObject *> m_DraggedFiles;

    /*
        While an application is driven by simulated input, the mouse of the
        system is ignored (a cursor passing over the window would move the
        hover of a test) : until 1 s after the last simulated event (see
        UIInterface::RealInputIgnored(), which also ignores the wheel and the
        keyboard). |m_Simulating| : the event given now is the simulated one.
    */
    bool m_Simulating = false;
    bool realMouseIgnored() const;

    /* simulateFileDialog() : what the next dialog gives, without showing it */
    bool m_HasSimulatedChoice = false;
    std::vector<std::string> m_SimulatedChoice;
    bool simulatedChoice(void *nof);
};

} // namespace Binding
} // namespace Nidium

#endif
