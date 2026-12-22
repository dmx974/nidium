/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/VideoConverter_win.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/pixfmt.h>
}

namespace Nidium {
namespace Graphics {

/* Sizes of videos that play together : over this, the one used the longest ago goes */
static const size_t kMaxProcessors = 16;

void VideoConverter::Target::release()
{
    ReleaseCOM(m_View);
    ReleaseCOM(m_Texture);
    m_Processor = 0;
}

std::unique_ptr<VideoConverter> VideoConverter::Create(ID3D11Device *device)
{
    std::unique_ptr<VideoConverter> converter(new VideoConverter());
    ID3D11DeviceContext *immediate = nullptr;

    converter->m_Device = device;
    device->AddRef();
    device->GetImmediateContext(&immediate);

    bool ok = immediate
              && SUCCEEDED(device->QueryInterface(__uuidof(ID3D11VideoDevice),
                                                  (void **)&converter->m_VideoDevice))
              && SUCCEEDED(immediate->QueryInterface(__uuidof(ID3D11VideoContext),
                                                     (void **)&converter->m_VideoContext));

    if (ok) {
        /* Optional : BT.2020 */
        immediate->QueryInterface(__uuidof(ID3D11VideoContext1),
                                  (void **)&converter->m_VideoContext1);
    }

    ReleaseCOM(immediate);

    return ok ? std::move(converter) : nullptr;
}

VideoConverter::~VideoConverter()
{
    for (Processor &processor : m_Processors) {
        ReleaseCOM(processor.m_Processor);
        ReleaseCOM(processor.m_Enumerator);
    }

    ReleaseCOM(m_VideoContext1);
    ReleaseCOM(m_VideoContext);
    ReleaseCOM(m_VideoDevice);
    ReleaseCOM(m_Device);
}

VideoConverter::Processor *
VideoConverter::processorFor(const D3D11_TEXTURE2D_DESC &desc, UINT width, UINT height)
{
    for (size_t i = m_Processors.size(); i-- > 0;) {
        Processor &found = m_Processors[i];

        if (found.m_InWidth == desc.Width && found.m_InHeight == desc.Height
            && found.m_OutWidth == width && found.m_OutHeight == height
            && found.m_Format == desc.Format) {
            if (i + 1 < m_Processors.size()) {
                std::swap(found, m_Processors.back());
            }

            return &m_Processors.back();
        }
    }

    Processor made;

    made.m_Id        = m_NextId++;
    made.m_InWidth   = desc.Width;
    made.m_InHeight  = desc.Height;
    made.m_OutWidth  = width;
    made.m_OutHeight = height;
    made.m_Format    = desc.Format;

    D3D11_VIDEO_PROCESSOR_CONTENT_DESC content = {};
    content.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    content.InputWidth       = desc.Width;
    content.InputHeight      = desc.Height;
    content.OutputWidth      = width;
    content.OutputHeight     = height;
    content.Usage            = D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;

    UINT in = 0, out = 0;

    if (FAILED(m_VideoDevice->CreateVideoProcessorEnumerator(&content, &made.m_Enumerator))
        || FAILED(made.m_Enumerator->CheckVideoProcessorFormat(desc.Format, &in))
        || !(in & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_INPUT)
        || FAILED(
            made.m_Enumerator->CheckVideoProcessorFormat(DXGI_FORMAT_R8G8B8A8_UNORM, &out))
        || !(out & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_OUTPUT)
        || FAILED(m_VideoDevice->CreateVideoProcessor(made.m_Enumerator, 0, &made.m_Processor))) {
        ReleaseCOM(made.m_Enumerator);
        return nullptr;
    }

    /* No automatic processing (denoise, edges...) of the driver */
    m_VideoContext->VideoProcessorSetStreamAutoProcessingMode(made.m_Processor, 0, FALSE);
    m_VideoContext->VideoProcessorSetStreamFrameFormat(made.m_Processor, 0,
                                                       D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);

    RECT rect = { 0, 0, (LONG)width, (LONG)height };

    m_VideoContext->VideoProcessorSetStreamSourceRect(made.m_Processor, 0, TRUE, &rect);
    m_VideoContext->VideoProcessorSetStreamDestRect(made.m_Processor, 0, TRUE, &rect);
    m_VideoContext->VideoProcessorSetOutputTargetRect(made.m_Processor, TRUE, &rect);

    if (m_Processors.size() >= kMaxProcessors) {
        ReleaseCOM(m_Processors.front().m_Processor);
        ReleaseCOM(m_Processors.front().m_Enumerator);
        m_Processors.erase(m_Processors.begin());
    }

    m_Processors.push_back(made);

    return &m_Processors.back();
}

/* The color space of the frame, as the video processor takes it */
void VideoConverter::setColorSpaces(ID3D11VideoProcessor *processor, const AVFrame *frame)
{
    bool full    = frame->color_range == AVCOL_RANGE_JPEG;
    bool bt709   = frame->colorspace == AVCOL_SPC_BT709
                 || (frame->colorspace == AVCOL_SPC_UNSPECIFIED && frame->height > 576);
    bool bt2020  = frame->colorspace == AVCOL_SPC_BT2020_NCL
                  || frame->colorspace == AVCOL_SPC_BT2020_CL;

    if (m_VideoContext1) {
        DXGI_COLOR_SPACE_TYPE input;

        if (bt2020) {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P2020
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P2020;
        } else if (bt709) {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P709
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709;
        } else {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P601
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P601;
        }

        m_VideoContext1->VideoProcessorSetStreamColorSpace1(
            processor, 0, input);
        m_VideoContext1->VideoProcessorSetOutputColorSpace1(
            processor, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);

        return;
    }

    D3D11_VIDEO_PROCESSOR_COLOR_SPACE input = {};
    input.YCbCr_Matrix  = bt709 || bt2020 ? 1 : 0;
    input.Nominal_Range = full ? D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255
                               : D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;

    D3D11_VIDEO_PROCESSOR_COLOR_SPACE output = {};
    output.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255;

    m_VideoContext->VideoProcessorSetStreamColorSpace(
        processor, 0, &input);
    m_VideoContext->VideoProcessorSetOutputColorSpace(
        processor, &output);
}

bool VideoConverter::convert(const AVFrame *frame, Target *target)
{
    ID3D11Texture2D *texture = reinterpret_cast<ID3D11Texture2D *>(frame->data[0]);
    D3D11_TEXTURE2D_DESC desc;

    texture->GetDesc(&desc);

    Processor *processor = this->processorFor(desc, frame->width, frame->height);

    if (!processor) {
        return false;
    }

    if (target->m_Processor != processor->m_Id) {
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC viewDesc = {};
        viewDesc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;

        ReleaseCOM(target->m_View);
        target->m_Processor = 0;

        if (FAILED(m_VideoDevice->CreateVideoProcessorOutputView(
                target->m_Texture, processor->m_Enumerator, &viewDesc, &target->m_View))) {
            return false;
        }

        target->m_Processor = processor->m_Id;
    }

    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC inputDesc = {};
    inputDesc.ViewDimension        = D3D11_VPIV_DIMENSION_TEXTURE2D;
    inputDesc.Texture2D.ArraySlice = (UINT)(intptr_t)frame->data[1];

    ID3D11VideoProcessorInputView *input = nullptr;

    if (FAILED(m_VideoDevice->CreateVideoProcessorInputView(texture, processor->m_Enumerator,
                                                            &inputDesc, &input))) {
        return false;
    }

    this->setColorSpaces(processor->m_Processor, frame);

    D3D11_VIDEO_PROCESSOR_STREAM stream = {};
    stream.Enable                       = TRUE;
    stream.pInputSurface                = input;

    bool ok = SUCCEEDED(m_VideoContext->VideoProcessorBlt(processor->m_Processor, target->m_View,
                                                          0, 1, &stream));

    ReleaseCOM(input);

    return ok;
}

} // namespace Graphics
} // namespace Nidium
