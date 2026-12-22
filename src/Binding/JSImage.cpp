/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSImage.h"

#include <stdio.h>
#include <vector>

#include <string>
#include <atomic>

#include <nl_netlib.h>

#include "Binding/JSFile.h"
#include "Binding/JSUtils.h"

#include "Graphics/Image.h"

using Nidium::Core::SharedMessages;
using Nidium::Graphics::Image;
using Nidium::IO::Stream;
using Nidium::IO::File;

namespace Nidium {
namespace Binding {

bool JSImage::JSObjectIs(v8::Isolate *cx, v8::Local<v8::Object> obj)
{
    return JSImage::InstanceOf(obj);
}

Image *JSImage::JSObjectToImage(v8::Local<v8::Object> obj)
{
    JSImage *jsimage = GetInstance(obj);
    if (jsimage == nullptr) {
        return nullptr;
    }

    return jsimage->m_Image;
}

static int delete_stream(void *arg)
{
    Stream *stream = (Stream *)arg;

    delete stream;

    return 0;
}

/* What a worker decoded : the image (null when the bytes are no image), and the |src| it was for */
static const int kImageMessage_Decoded = (1 << 22) | 1;

struct ImageDecoded
{
    Image *image;
    uint32_t serial;
    /* What the image holds of the budget below */
    uint64_t pinned = 0;
};

/*
    The pixels of the images a worker decoded are kept (with their mipmaps) for as long as the Image
    lives, drawn or not: this is what is left of a budget for the whole process. An image that doesn't
    fit stays lazy, as it was before : the caches of Skia (bounded, they evict) hold its pixels once it's
    drawn. 256 MB is a few hundred of the pictures a UI has (a 256 x 256 one is 350 KB) or four photos
    of 12 Mpixels.
*/
static const uint64_t kPinnedBudget = 256ull << 20;
static std::atomic<uint64_t> g_Pinned{ 0 };

static bool ReservePinned(uint64_t bytes)
{
    uint64_t used = g_Pinned.load();

    while (used + bytes <= kPinnedBudget) {
        if (g_Pinned.compare_exchange_weak(used, used + bytes)) {
            return true;
        }
    }

    return false;
}

static void ReleasePinned(uint64_t bytes)
{
    g_Pinned.fetch_sub(bytes);
}

void JSImage::onMessageLost(const SharedMessages::Message &msg)
{
    if (msg.event() == kImageMessage_Decoded) {
        ImageDecoded *done = static_cast<ImageDecoded *>(msg.dataPtr());
        ReleasePinned(done->pinned);
        delete done->image;
        delete done;
    }
}

/* Forget what a previous |src| was loading: its stream, its bytes */
void JSImage::cancelLoad()
{
    if (m_Stream) {
        nl_global *net = (nl_global *)NidiumJS::GetContextPrivate(m_Cx);
        m_Stream->setListener(nullptr);
        timer_dispatch_async(delete_stream, m_Stream);
        m_Stream = nullptr;
    }
    this->delMessages();
    /* What a worker is decoding for the previous |src| is dropped when it comes */
    m_LoadSerial++;
}

/*
    src = ArrayBuffer or view (Uint8Array, DataView...) : the encoded image
    (PNG, JPEG, BMP, WebP, GIF, SVG...). The bytes are copied, |load| or
    |error| is fired later, as for a path.
*/
bool JSImage::setupWithBytes(v8::Local<v8::Object> obj)
{
    std::string *bytes = new std::string();
    {
        uint8_t *data = nullptr;
        size_t len    = 0;

        JSUtils::GetBufferData(obj, &data, &len);
        if (data && len) {
            bytes->assign(reinterpret_cast<const char *>(data), len);
        }
    }

    this->cancelLoad();
    this->root();
    this->decodeAsync(bytes);

    return true;
}

/*
    The pictures are decoded when they are loaded, by a worker : a decoder
    that is lazy would do it the first time the image is drawn, in the
    frame of the main thread (tens of ms for a photo).
*/
void JSImage::decodeAsync(std::string *bytes)
{
    if (bytes->empty() || Image::IsSVG(bytes->data(), bytes->size())) {
        /* A vector image has its fonts, loaded by the main thread */
        ImageDecoded *done = new ImageDecoded{
            bytes->empty() ? nullptr : Image::CreateFromEncoded(bytes->data(), bytes->size()),
            m_LoadSerial
        };

        delete bytes;

        if (!this->postMessage(done, kImageMessage_Decoded, true)) {
            delete done->image;
            delete done;
            this->unroot();
        }

        return;
    }

    Core::Task *task = new Core::Task();
    task->setFunction(JSImage::DecodeTask);
    task->setDisposer([](Core::Task *dropped) {
        delete static_cast<std::string *>(dropped->m_Args[0].toPtr());
    });
    task->m_Args[0].set(bytes);
    task->m_Args[1].set(static_cast<uint64_t>(m_LoadSerial));

    this->addTask(task);
}

/* In a worker */
void JSImage::DecodeTask(Core::Task *task)
{
    JSImage *self      = static_cast<JSImage *>(task->getObject());
    std::string *bytes = static_cast<std::string *>(task->m_Args[0].toPtr());
    Image *image       = Image::CreateFromEncoded(bytes->data(), bytes->size());

    delete bytes;

    uint64_t pinned = 0;

    /* The pixels are decoded here, not by the first draw, when the budget has room for them */
    if (image && !image->m_Image->isTextureBacked()) {
        /* The pixels and the mipmaps */
        uint64_t cost = static_cast<uint64_t>(image->m_Image->width()) * image->m_Image->height() * 16 / 3;
        sk_sp<SkImage> raster;

        if (ReservePinned(cost)) {
            raster = image->m_Image->makeRasterImage();
            if (raster) {
                pinned = cost;
            } else {
                ReleasePinned(cost);
            }
        } else {
            /* Over the budget : it stays lazy, decoded by its first draw */
            raster = image->m_Image;
        }

        if (raster) {
            /*
                A 2D context scales with mipmaps by default, and a recording
                makes them on the first draw (20 ms for a photo) if they aren't there
            */
            sk_sp<SkImage> mipmapped = pinned ? raster->withDefaultMipmaps() : nullptr;

            image->m_Image = mipmapped ? mipmapped : raster;
        } else {
            /* Not a picture after all */
            delete image;
            image = nullptr;
        }
    }

    ImageDecoded *done = new ImageDecoded{ image,
                                           static_cast<uint32_t>(task->m_Args[1].toInt64()),
                                           image ? pinned : 0 };
    if (!image) {
        ReleasePinned(pinned);
    }

    if (!self->postMessage(done, kImageMessage_Decoded, true)) {
        ReleasePinned(done->pinned);
        delete done->image;
        delete done;
    }
}

void JSImage::onMessage(const SharedMessages::Message &msg)
{

    switch (msg.event()) {
        case kImageMessage_Decoded: {
            ImageDecoded *done = static_cast<ImageDecoded *>(msg.dataPtr());
            Image *image       = done->image;
            uint32_t serial    = done->serial;
            uint64_t pinned    = done->pinned;
            delete done;

            if (serial != m_LoadSerial) {
                /* Another |src| was given since */
                ReleasePinned(pinned);
                delete image;
                break;
            }

            v8::Local<v8::Object> eventObj = JSEvents::CreateEventObject(m_Cx);
            v8::Local<v8::Value> eventValue = JSUtils::ObjectOrNullValue(m_Cx, eventObj);
            JSObjectBuilder obj(m_Cx, eventObj);

            if (!image) {
                obj.set("error", "Invalid data");
            }
            /* Before the event: its listener may give another |src| */
            this->unroot();
            if (image) {
                delete m_Image;
                ReleasePinned(m_Pinned);
                m_Image  = image;
                m_Pinned = pinned;
                this->fireJSEvent("load", eventValue);
            } else {
                this->fireJSEvent("error", eventValue);
            }

            break;
        }
        case Stream::kEvents_Error: {
            v8::Local<v8::Object> eventObj = JSEvents::CreateEventObject(m_Cx);
            v8::Local<v8::Value> eventValue;
            JSObjectBuilder obj(m_Cx, eventObj);
            char err[128];

            eventValue = JSUtils::ObjectOrNullValue(m_Cx, eventObj);

            snprintf(err, 128, "Stream error. Code : %d\n",
                     msg.m_Args[0].toInt());
            obj.set("error", err);

            this->unroot();
            this->fireJSEvent("error", eventValue);

            // XXX : Should we delete the stream here ?

            break;
        }
        case Stream::kEvents_ReadBuffer: {
            nl_global *net = (nl_global *)NidiumJS::GetContextPrivate(m_Cx);
            v8::Local<v8::Object> eventObj = JSEvents::CreateEventObject(m_Cx);
            v8::Local<v8::Value> eventValue;
            JSObjectBuilder obj(m_Cx, eventObj);

            eventValue = JSUtils::ObjectOrNullValue(m_Cx, eventObj);

            if (this->setupWithBuffer((buffer *)msg.m_Args[0].toPtr())) {
                /* |load| comes once it is decoded */
            } else {
                obj.set("error", "Invalid data");
                this->fireJSEvent("error", eventValue);
            }

            timer_dispatch_async(delete_stream, m_Stream);
            m_Stream = NULL;

            break;
        }
    }
}

bool JSImage::setupWithBuffer(buffer *buf)
{
    if (buf->used == 0) {
        this->unroot();

        return false;
    }

    /* Still rooted : the decoding ends with onMessage() */
    this->decodeAsync(new std::string(reinterpret_cast<const char *>(buf->data), buf->used));

    return true;
}

v8::Local<v8::Object> JSImage::BuildImageObject(v8::Isolate *cx, Image *image, const char name[])
{
    if (!image) {
        return {};
    }

    JSImage *nimg = new JSImage();

    nimg->m_Image = image;

    v8::Local<v8::Object> ret = JSImage::CreateObject(cx, nimg);

    return ret;
}

bool JSImage::JSSetter_src(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    if (m_Path) {
        delete(m_Path);
        m_Path = nullptr;
    }
    if (vp->IsNull()) {
        /*
            Its pixels are given back now, not once the collector finds the image dead : a picture that
            was read to make a texture of it has nothing else to do, and what it holds of the budget
            (kPinnedBudget) is what the next ones need to be decoded by a worker.
        */
        this->cancelLoad();
        this->unroot();
        delete m_Image;
        m_Image = nullptr;
        ReleasePinned(m_Pinned);
        m_Pinned = 0;

        return true;
    }
    if (vp->IsObject()) {
        v8::Local<v8::Object> bytesObj = vp.As<v8::Object>();
        if (bytesObj->IsArrayBuffer()
            || bytesObj->IsArrayBufferView()) {
            return this->setupWithBytes(bytesObj);
        }
    }
    if (vp->IsString()) {
        v8::Local<v8::String> vpStr = JSUtils::ToString(cx, vp);
        JSAutoByteString imgPath(cx, vpStr);

        this->cancelLoad();
        this->root();
        m_Path = new Path(imgPath.ptr());

        Stream *stream = Stream::Create(*m_Path);

        if (stream == NULL) {
            JSUtils::ReportError(cx, "Invalid path");
            /* The destructor would delete it again */
            delete(m_Path);
            m_Path = nullptr;
            this->unroot();
            return false;
        }

        m_Stream = stream;

        stream->setListener(this);
        stream->getContent();
    } else if (vp->IsObject()) {
        v8::Local<v8::Object> fileObj = JSUtils::ToObjectOrNull(vp);
        JSFile *jsfile = JSFile::GetInstance(fileObj);
        File *file = jsfile ? jsfile->getFile() : nullptr;

        if (!file) {

            return true;
        }

        jsfile->root();

        Stream *stream = Stream::Create(file->getFullPath());
        if (stream == NULL) {
            return true;
        }
        this->cancelLoad();
        m_Stream = stream;
        stream->setListener(this);
        stream->getContent();

    } else {

        return true;
    }
    return true;
}

bool JSImage::JSGetter_width(v8::Isolate *cx, JSRval vp)
{
    uint32_t dim = 0;
    if (m_Image) {
        dim = m_Image->getWidth();
    }
    v8::Local<v8::Value> dimVal = v8::Integer::New(cx, dim);
    vp.set(dimVal);

    return true;
}

bool JSImage::JSGetter_height(v8::Isolate *cx, JSRval vp)
{
    uint32_t dim = 0;

    if (m_Image) {
        dim = m_Image->getHeight();
    }
    v8::Local<v8::Value> dimVal = v8::Integer::New(cx, dim);
    vp.set(dimVal);

    return true;
}

bool JSImage::JSGetter_src(v8::Isolate *cx, JSRval vp)
{

    if (!m_Image) {
        v8::Local<v8::String> jStr = v8::String::Empty(cx);
        vp.setString(jStr);
    } else if (m_Path) {
        v8::Local<v8::String> jStr = JSUtils::NewString(cx, m_Path->path());
        vp.setString(jStr);
    } else {
        vp.setUndefined();
    }

    return true;
}

JSImage::JSImage()
    : m_Image(NULL), m_Stream(NULL), m_Path(NULL)
{
}

JSImage::~JSImage()
{
    /* A worker uses this object */
    this->cancelTasks();
    /* The bytes of a pending |src| are released by onMessageLost() */
    this->cleanupMessages();

    if (m_Path) {
        delete(m_Path);
    }
    if (m_Image != NULL) {
        delete m_Image;
    }
    ReleasePinned(m_Pinned);
    if (m_Stream) {
        m_Stream->setListener(NULL);
        delete m_Stream;
    }
}


JSPropertySpec *JSImage::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_GS(JSImage, src),
        CLASSMAPPER_PROP_G(JSImage, width),
        CLASSMAPPER_PROP_G(JSImage, height),
        JS_PS_END
    };

    return props;
}


JSImage *JSImage::Constructor(v8::Isolate *cx, JSCallArgs &args,
        v8::Local<v8::Object> obj)
{
    return new JSImage();
}

void JSImage::RegisterObject(v8::Isolate *cx)
{
    JSImage::ExposeClass(cx, "Image");
}

} // namespace Binding
} // namespace Nidium
