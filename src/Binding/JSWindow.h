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

#include <memory>
#include <vector>

namespace Nidium {
namespace Graphics {
  class CanvasHandler;
}

namespace Binding {

class JSWindow : public ClassMapperWithEvents<JSWindow>
{
public:

    JSWindow(NidiumJS *njs)
        : m_Dragging(false){};

    virtual ~JSWindow();

    static JSFunctionSpec *ListMethods();
    static JSPropertySpec *ListProperties();

    static JSClass *GetJSClass();

    static inline JSWindow *GetInstance(v8::Local<v8::Object> obj,
        v8::Isolate *cx = nullptr)
    {
        return ClassMapper<JSWindow>::GetInstanceSingleton();
    }

    /* The window is the global object : not an object of its class */
    static constexpr bool kInstanceOfContext = true;

    static inline JSWindow *GetInstanceUnsafe(v8::Local<v8::Object> obj,
        v8::Isolate *cx = nullptr)
    {
        return GetInstance(obj, cx);
    }

    void onReady(v8::Local<v8::Object> layout);
    void onLoaded();
    bool onClose();
    void assetReady(const Frontend::NMLTag &tag);
    void windowFocus();
    void windowBlur();
    void windowMouseLeave();
    /* What the system covers at the edges of the window changed : "safeareachange" */
    void safeAreaChanged(const float *area);
    /* The keyboard of the screen starts to move : "keyboardchange" */
    void keyboardChanged(const float *rect, double duration);
    /* The system gave a link to open : "openurl" */
    void urlOpened(const char *url);
    /* The system became dark, or light : "colorschemechange" */
    void colorSchemeChanged(bool dark);
    void resized(int width, int height);
    void fireResize(int width, int height);
    void mouseWheel(double xrel, double yrel, int x, int y);
    bool reverseScroll() const { return m_ReverseScroll; }
    /* |byFinger| : the mouse a finger makes, which simulated input doesn't make ignored (as its presses) */
    void mouseMove(int x, int y, int xrel, int yrel, bool byFinger = false);
    /* What a press or a release of the mouse can be, besides what it says (|flags| of mouseClick()) */
    enum MouseFlags {
        /* A release that isn't the end of a click : what was pressed is scrolled instead */
        kMouse_Cancelled = 1 << 0,
        /* Made of a finger on a touch screen : once it's released there is no pointer anymore, nothing is hovered */
        kMouse_Touch = 1 << 1,
    };

    void mouseClick(int x, int y, int state, int button, int clicks, int flags = 0);
    /*
        A finger of a touch screen : the "finger" event, { phase ("start", "move", "end",
        "cancel"), id (from 1), x, y }, in the area of the application. True when the application
        keeps the finger (preventDefault()) ; |pan| : what it may scroll (0 both, 1 horizontally,
        2 vertically), which the document says by setting "pan" ("x", "y") on the event.
    */
    bool finger(int phase, int id, float x, float y, int *pan = nullptr);
    void systemMenuClicked(const char *id);
    bool onHardwareKey(Frontend::InputEvent::Type evType);

    bool dragBegin(int x, int y, const char *const *files, size_t nfiles);
    bool dragUpdate(int x, int y);
    bool dragDroped(int x, int y);
    void dragLeave();
    void dragEnd();

    void textInput(const char *data);
    void textEdit(const char *data, int start = -1, int length = -1);
    /* The system selected in the field : "_ontextselect" */
    void textSelect(int start, int end);
    void keyupdown(int keycode, int mod, int state, int repeat, int location);

    void onKeyUpDown(int keyCode, int location, int mod, bool repeat, bool isUpKey);
    void onKeyPress(const char *c);
    void onCompositionStart();
    void onCompositionUpdate(const char *data);
    void onCompositionEnd();

    /* The id cancelFrameCallback() takes, as cancelAnimationFrame() */
    uint32_t addFrameCallback(v8::Local<v8::Value> cb);
    void cancelFrameCallback(uint32_t id);
    void callFrameCallbacks(double ts, bool garbage = false);
    /*
        Calls the "_onbeforelayout" function of the window, if it has one :
        in each frame, after the requestAnimationFrame() callbacks and
        before the layout is computed. What displays a document applies
        there what changed since the last frame.
    */
    void callBeforeLayout();
    bool callAfterLayout();
    /* How many times JS was entered by a hook of the layout that had nothing to do */
    uint64_t idleEntries() const
    {
        return m_IdleEntries;
    }
    /* A callback of requestAnimationFrame() waits for the next frame */
    bool hasFrameCallbacks() const
    {
        return !m_FrameCallbacks.empty();
    }

    void initDataBase();

    static JSWindow *
    RegisterObject(v8::Isolate *cx, int width, int height, v8::Local<v8::Object> doc);

    static JSWindow *GetObject(v8::Isolate *cx);
    static JSWindow *GetObject(NidiumJS *njs);

    bool JS_simulateMouse(v8::Isolate *cx,
                          v8::Local<v8::String> type,
                          double x,
                          double y,
                          std::optional<double> a,
                          std::optional<double> b);
    bool JS_simulateText(v8::Isolate *cx, v8::Local<v8::String> text);
    bool JS_simulateFileDialog(v8::Isolate *cx, v8::Local<v8::Value> choice);
    bool JS__systemEvent(v8::Isolate *cx,
                         v8::Local<v8::String> type,
                         v8::Local<v8::Value> a,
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
    NIDIUM_DECL_JSCALL(setFullscreen);
    NIDIUM_DECL_JSCALL(isFullscreen);
    NIDIUM_DECL_JSCALL(notify);
    NIDIUM_DECL_JSCALL(quit);
    NIDIUM_DECL_JSCALL(close);
    NIDIUM_DECL_JSCALL(open);
    NIDIUM_DECL_JSCALL(setSystemTray);
    NIDIUM_DECL_JSCALL(openURL);
    NIDIUM_DECL_JSCALL(haptic);
    void JS_setTextInputArea(v8::Isolate *cx, double x, double y, double width, double height);
    NIDIUM_DECL_JSCALL(startTextInput);
    void JS_stopTextInput(v8::Isolate *cx);
    void JS_keepSafeArea(v8::Isolate *cx, std::optional<bool> keep);
    bool JS_setTextInputLayout(v8::Isolate *cx,
                               class JSCanvas *canvas,
                               class JSParagraph *paragraph,
                               double x,
                               double y,
                               std::optional<double> caretColor);
    void JS_setTextInputState(v8::Isolate *cx, v8::Local<v8::String> text, double start, double end);
    bool JS_dragsWindowAt(v8::Isolate *cx, double x, double y);
    bool JS_resizeByUser(v8::Isolate *cx, v8::Local<v8::Object> sizes);
    void JS_scrollWheel(v8::Isolate *cx, double x, double y, double dx, double dy,
                        std::optional<int32_t> state, std::optional<int32_t> flags);
    void JS_touch(v8::Isolate *cx, v8::Local<v8::String> phase, double id, double x, double y);
    NIDIUM_DECL_JSCALL(exec);
    NIDIUM_DECL_JSCALL(openApplication);
    NIDIUM_DECL_JSCALL(openInspector);
    NIDIUM_DECL_JSCALL(_inspectorSession);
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
    NIDIUM_DECL_JSGETTERSETTER(contentTop);

    NIDIUM_DECL_JSGETTERSETTER(left);
    NIDIUM_DECL_JSGETTERSETTER(top);
    NIDIUM_DECL_JSGETTERSETTER(innerWidth);
    NIDIUM_DECL_JSGETTERSETTER(innerHeight);
    NIDIUM_DECL_JSGETTERSETTER(title);
    NIDIUM_DECL_JSGETTERSETTER(backdrop);
    NIDIUM_DECL_JSGETTERSETTER(cornerRadius);
    NIDIUM_DECL_JSGETTERSETTER(aspectRatio);
    NIDIUM_DECL_JSGETTERSETTER(scrollDirection);
    NIDIUM_DECL_JSGETTER(safeAreaInsets);
    NIDIUM_DECL_JSGETTER(keyboardRect);
    NIDIUM_DECL_JSGETTER(colorScheme);
    NIDIUM_DECL_JSGETTERSETTER(openedURL);
    NIDIUM_DECL_JSGETTERSETTER(keyboardResize);
    NIDIUM_DECL_JSGETTERSETTER(statusBarText);
    NIDIUM_DECL_JSGETTERSETTER(statusBarHidden);
    NIDIUM_DECL_JSGETTERSETTER(homeIndicatorHidden);
    NIDIUM_DECL_JSGETTERSETTER(edgeGesturesDeferred);
    NIDIUM_DECL_JSCALL(setAspectRatio);

private:
    bool dragEvent(const char *name, int x, int y);

    /*
        What requestAnimationFrame() registered : called in order by the
        next frame, unless cancelAnimationFrame() was given its id
    */
    struct FrameCallback
    {
        uint32_t m_Id;
        bool m_Cancelled = false;
        JSPersistent<v8::Value> m_Cb;

        FrameCallback(v8::Isolate *cx, uint32_t id, v8::Local<v8::Value> cb)
            : m_Id(id), m_Cb(cx, cb)
        {
        }
    };

    std::vector<std::unique_ptr<FrameCallback>> m_FrameCallbacks;
    /* The ones of the frame that is running */
    std::vector<std::unique_ptr<FrameCallback>> *m_RunningFrameCallbacks = nullptr;
    uint64_t m_IdleEntries = 0;
    uint32_t m_LastFrameCallbackId = 0;

    bool m_Dragging;
    JSHeap<v8::Object> m_DraggedFiles;

    /*
        While an application is driven by simulated input, the mouse of the
        system is ignored (a cursor passing over the window would move the
        hover of a test) : until 1 s after the last simulated event (see
        UIInterface::RealInputIgnored(), which also ignores the wheel and the
        keyboard). |m_Simulating| : the event given now is the simulated one.
    */
    bool m_Simulating = false;
    bool m_ReverseScroll = false;
    bool realMouseIgnored() const;

    /* simulateFileDialog() : what the next dialog gives, without showing it */
    bool m_HasSimulatedChoice = false;
    std::vector<std::string> m_SimulatedChoice;
    bool simulatedChoice(void *nof);
};

} // namespace Binding
} // namespace Nidium

#endif
