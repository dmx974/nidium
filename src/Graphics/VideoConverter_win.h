/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_videoconverter_win_h__
#define graphics_videoconverter_win_h__

#include <windows.h>
#include <d3d11_4.h>

#include <stdint.h>

#include <memory>
#include <vector>

struct AVFrame;

namespace Nidium {
namespace Graphics {

/*
    The frames of D3D11VA are slices of a texture array of their decoder
    (NV12, or P010 for 10 bits) : the video processor of D3D11 converts them to
    RGBA, with the matrix and the range of each frame. Main thread, and with
    the lock of the device (AVD3D11VADeviceContext::lock) : the decoding threads
    use the same immediate context.
*/
class VideoConverter
{
public:
    /* A texture frames are converted in, of their size */
    struct Target
    {
        ID3D11Texture2D *m_Texture = nullptr;

        /* The view the processor writes, and the processor it was made for */
        ID3D11VideoProcessorOutputView *m_View = nullptr;
        uint64_t m_Processor                   = 0;

        void release();
    };

    /* Null when the device can't convert */
    static std::unique_ptr<VideoConverter> Create(ID3D11Device *device);
    ~VideoConverter();

    ID3D11Device *getDevice() const
    {
        return m_Device;
    }

    /* Asks the GPU to convert |frame|, and doesn't wait for it */
    bool convert(const AVFrame *frame, Target *target);

private:
    /* What converts the frames of one size from the textures of one size */
    struct Processor
    {
        uint64_t m_Id = 0;
        UINT m_InWidth = 0, m_InHeight = 0, m_OutWidth = 0, m_OutHeight = 0;
        DXGI_FORMAT m_Format                         = DXGI_FORMAT_UNKNOWN;
        ID3D11VideoProcessorEnumerator *m_Enumerator = nullptr;
        ID3D11VideoProcessor *m_Processor            = nullptr;
    };

    VideoConverter() = default;

    Processor *processorFor(const D3D11_TEXTURE2D_DESC &desc, UINT width, UINT height);
    void setColorSpaces(ID3D11VideoProcessor *processor, const AVFrame *frame);

    ID3D11Device *m_Device               = nullptr;
    ID3D11VideoDevice *m_VideoDevice     = nullptr;
    ID3D11VideoContext *m_VideoContext   = nullptr;
    ID3D11VideoContext1 *m_VideoContext1 = nullptr;

    /* The one used last is the last one */
    std::vector<Processor> m_Processors;
    uint64_t m_NextId = 1;
};

/* Releases a COM object and forgets it */
template <typename T>
void ReleaseCOM(T *&object)
{
    if (object) {
        object->Release();
        object = nullptr;
    }
}

} // namespace Graphics
} // namespace Nidium

#endif
