/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsimage_h__
#define binding_jsimage_h__

#include "Core/Messages.h"
#include "Core/TaskManager.h"
#include "IO/Stream.h"
#include "Binding/ClassMapperWithEvents.h"

using Nidium::Core::Path;

namespace Nidium {
namespace Graphics {
    class Image;
}
namespace Binding {

class JSImage : public ClassMapperWithEvents<JSImage>, public Core::Managed
{
public:
    JSImage();
    virtual ~JSImage();
    static JSPropertySpec *ListProperties();
    static JSImage *Constructor(v8::Isolate *cx, JSCallArgs &args,
        v8::Local<v8::Object> obj);

    static Graphics::Image *JSObjectToImage(v8::Local<v8::Object> obj);
    static void RegisterObject(v8::Isolate *cx);
    static bool JSObjectIs(v8::Isolate *cx, v8::Local<v8::Object> obj);
    static v8::Local<v8::Object> BuildImageObject(v8::Isolate *cx,
                                      Graphics::Image *image,
                                      const char name[] = NULL);

    void onMessage(const Core::SharedMessages::Message &msg) override;
    void onMessageLost(const Core::SharedMessages::Message &msg) override;

    Graphics::Image *getImage() const {
        return m_Image;
    }

protected:
    NIDIUM_DECL_JSGETTERSETTER(src);
    NIDIUM_DECL_JSGETTER(width);
    NIDIUM_DECL_JSGETTER(height);
private:
    bool setupWithBuffer(buffer *buf);
    /* Decodes |bytes| (and takes them) on a worker, |load| comes once it's done */
    void decodeAsync(std::string *bytes);
    static void DecodeTask(Core::Task *task);
    void decoded(Graphics::Image *image);
    bool setupWithBytes(v8::Local<v8::Object> obj);
    void cancelLoad();

    Graphics::Image *m_Image;
    IO::Stream *m_Stream;
    Path *m_Path;
    /* The messages with the bytes of an image (src = buffer) that are on their way */
    uint32_t m_EncodedPending = 0;
    /* The |src| being decoded : an answer for another one is dropped */
    uint32_t m_LoadSerial = 0;
    /* What this image takes of the budget of decoded pixels (JSImage.cpp) */
    uint64_t m_Pinned = 0;
};

} // namespace Binding
} // namespace Nidium

#endif
