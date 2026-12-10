/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/WasapiOutput.h"

/* mmreg.h (ksmedia.h) needs the types of GDI */
#undef NOGDI
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <avrt.h>
#include <ksmedia.h>

#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>
#include <algorithm>

namespace Nidium {
namespace AV {

#define SAFE_RELEASE(p)   \
    if (p) {              \
        (p)->Release();   \
        (p) = nullptr;    \
    }

static const REFERENCE_TIME kHnsPerSecond = 10000000;

enum SampleKind
{
    kFloat32,
    kInt32,
    kInt16
};

struct WasapiOutput::Impl
{
    WasapiOutput *owner = nullptr;
    RenderCallback render = nullptr;
    void *user = nullptr;

    int sampleRate = 0, channels = 0, frames = 0;
    bool exclusive = false;

    IMMDevice *device = nullptr;
    IAudioClient *client = nullptr;
    IAudioRenderClient *renderClient = nullptr;
    IAudioClock *clock = nullptr;
    HANDLE event = nullptr;
    UINT32 bufferFrames = 0;
    /*
        What is kept in the buffer of the device (shared mode) : two periods
        (one played, one ready), not the whole buffer (about 3 periods).
    */
    UINT32 target = 0;
    SampleKind kind = kFloat32;
    int deviceChannels = 0;
    UINT64 clockFreq = 0;
    uint64_t written = 0;

    std::vector<float> scratch;

    std::thread thread;
    std::atomic<bool> stop{ false };

    std::mutex lock;
    std::condition_variable cond;
    bool ready = false;
    bool ok = false;
    std::string error;

    bool init();
    void run();
    void fill(UINT32 count);
    void release();
};

static void MakeFormat(WAVEFORMATEXTENSIBLE *fmt, int sampleRate, int channels, SampleKind kind)
{
    memset(fmt, 0, sizeof(*fmt));
    int bits                        = kind == kInt16 ? 16 : 32;
    fmt->Format.wFormatTag          = WAVE_FORMAT_EXTENSIBLE;
    fmt->Format.nChannels           = static_cast<WORD>(channels);
    fmt->Format.nSamplesPerSec      = sampleRate;
    fmt->Format.wBitsPerSample      = static_cast<WORD>(bits);
    fmt->Format.nBlockAlign         = static_cast<WORD>(channels * bits / 8);
    fmt->Format.nAvgBytesPerSec     = sampleRate * fmt->Format.nBlockAlign;
    fmt->Format.cbSize              = sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
    fmt->Samples.wValidBitsPerSample = static_cast<WORD>(kind == kInt32 ? 24 : bits);
    fmt->dwChannelMask = channels == 1 ? SPEAKER_FRONT_CENTER : (SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT);
    fmt->SubFormat     = kind == kFloat32 ? KSDATAFORMAT_SUBTYPE_IEEE_FLOAT : KSDATAFORMAT_SUBTYPE_PCM;
}

static IMMDevice *DefaultDevice()
{
    IMMDeviceEnumerator *enumerator = nullptr;
    IMMDevice *device               = nullptr;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                __uuidof(IMMDeviceEnumerator),
                                reinterpret_cast<void **>(&enumerator)))) {
        return nullptr;
    }
    if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device))) {
        device = nullptr;
    }
    enumerator->Release();
    return device;
}

/* COM on a thread that may have it already (in another mode) */
struct ComScope
{
    HRESULT hr;
    ComScope() : hr(CoInitializeEx(nullptr, COINIT_MULTITHREADED))
    {
    }
    ~ComScope()
    {
        if (SUCCEEDED(hr)) {
            CoUninitialize();
        }
    }
};

/*
    The period of the engine for blocks of |frames| : the smallest multiple
    of |fund| that holds a block. 0 if it isn't smaller than the default : the
    period of the engine is the same for every application, a stream that
    sets it keeps the others from setting theirs, so it's only set when it
    lowers the latency.
*/
static UINT32 LowLatencyPeriod(int frames, UINT32 dflt, UINT32 fund, UINT32 mn, UINT32 mx)
{
    if (fund == 0) {
        return 0;
    }
    UINT32 want = std::max<UINT32>(mn, ((frames + fund - 1) / fund) * fund);
    want        = std::min<UINT32>(want, mx);
    return want < dflt ? want : 0;
}

static bool IsFloatMix(const WAVEFORMATEX *mix)
{
    if (mix->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        return true;
    }
    if (mix->wFormatTag == WAVE_FORMAT_EXTENSIBLE) {
        const WAVEFORMATEXTENSIBLE *ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE *>(mix);
        return IsEqualGUID(ext->SubFormat, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) && mix->wBitsPerSample == 32;
    }
    return false;
}

void *WasapiOutput::BoostThreadPriority()
{
    DWORD taskIndex = 0;
    return AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIndex);
}

void WasapiOutput::RevertThreadPriority(void *handle)
{
    if (handle) {
        AvRevertMmThreadCharacteristics(static_cast<HANDLE>(handle));
    }
}

int WasapiOutput::MixSampleRate()
{
    ComScope com;
    IMMDevice *device = DefaultDevice();
    if (!device) {
        return 0;
    }
    int rate             = 0;
    IAudioClient *client = nullptr;
    if (SUCCEEDED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                   reinterpret_cast<void **>(&client)))) {
        WAVEFORMATEX *mix = nullptr;
        if (SUCCEEDED(client->GetMixFormat(&mix))) {
            rate = mix->nSamplesPerSec;
            CoTaskMemFree(mix);
        }
        client->Release();
    }
    device->Release();
    return rate;
}

int WasapiOutput::ProbePeriod(int sampleRate, int channels, int frames, bool exclusive)
{
    ComScope com;
    IMMDevice *device = DefaultDevice();
    if (!device) {
        return 0;
    }
    int period           = 0;
    IAudioClient *client = nullptr;
    if (SUCCEEDED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                   reinterpret_cast<void **>(&client)))) {
        REFERENCE_TIME def = 0, min = 0;
        client->GetDevicePeriod(&def, &min);
        WAVEFORMATEX *mix = nullptr;
        client->GetMixFormat(&mix);

        if (exclusive) {
            REFERENCE_TIME want = std::max<REFERENCE_TIME>(
                min, frames * kHnsPerSecond / std::max(sampleRate, 1));
            period = static_cast<int>(want * sampleRate / kHnsPerSecond);
        } else {
            period = static_cast<int>(def * sampleRate / kHnsPerSecond);
            IAudioClient3 *client3 = nullptr;
            if (mix && static_cast<int>(mix->nSamplesPerSec) == sampleRate
                && mix->nChannels == channels && IsFloatMix(mix)
                && SUCCEEDED(client->QueryInterface(__uuidof(IAudioClient3),
                                                    reinterpret_cast<void **>(&client3)))) {
                UINT32 dflt, fund, mn, mx;
                if (SUCCEEDED(client3->GetSharedModeEnginePeriod(mix, &dflt, &fund, &mn, &mx))) {
                    UINT32 want = LowLatencyPeriod(frames, dflt, fund, mn, mx);
                    if (want) {
                        period = static_cast<int>(want);
                    }
                }
                client3->Release();
            }
        }
        if (mix) {
            CoTaskMemFree(mix);
        }
        client->Release();
    }
    device->Release();
    return period;
}

WasapiOutput *WasapiOutput::Open(int sampleRate, int channels, int frames, bool exclusive,
                                 RenderCallback render, void *user, std::string *error)
{
    WasapiOutput *out = new WasapiOutput();
    Impl *impl        = new Impl();
    out->m_Impl       = impl;
    impl->owner       = out;
    impl->render      = render;
    impl->user        = user;
    impl->sampleRate  = sampleRate;
    impl->channels    = channels;
    impl->frames      = frames;
    impl->exclusive   = exclusive;

    impl->thread = std::thread([impl]() { impl->run(); });

    std::unique_lock<std::mutex> lk(impl->lock);
    impl->cond.wait(lk, [impl]() { return impl->ready; });
    if (!impl->ok) {
        if (error) {
            *error = impl->error;
        }
        lk.unlock();
        delete out;
        return nullptr;
    }
    return out;
}

WasapiOutput::~WasapiOutput()
{
    if (m_Impl) {
        m_Impl->stop.store(true);
        if (m_Impl->event) {
            SetEvent(m_Impl->event);
        }
        if (m_Impl->thread.joinable()) {
            m_Impl->thread.join();
        }
        delete m_Impl;
    }
}

void WasapiOutput::Impl::release()
{
    if (client) {
        client->Stop();
    }
    SAFE_RELEASE(clock);
    SAFE_RELEASE(renderClient);
    SAFE_RELEASE(client);
    SAFE_RELEASE(device);
    if (event) {
        CloseHandle(event);
        event = nullptr;
    }
}

bool WasapiOutput::Impl::init()
{
    device = DefaultDevice();
    if (!device) {
        error = "No output device";
        return false;
    }
    if (FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void **>(&client)))) {
        error = "Activate(IAudioClient) failed";
        return false;
    }

    WAVEFORMATEX *mix = nullptr;
    if (FAILED(client->GetMixFormat(&mix))) {
        error = "GetMixFormat() failed";
        return false;
    }

    Info &info      = owner->m_Info;
    info.sampleRate = sampleRate;
    deviceChannels  = channels;
    HRESULT hr      = E_FAIL;

    if (exclusive) {
        REFERENCE_TIME def = 0, min = 0;
        client->GetDevicePeriod(&def, &min);
        REFERENCE_TIME period
            = std::max<REFERENCE_TIME>(min, frames * kHnsPerSecond / sampleRate);

        WAVEFORMATEXTENSIBLE fmt;
        const SampleKind kinds[] = { kFloat32, kInt32, kInt16 };
        bool supported           = false;
        for (SampleKind k : kinds) {
            MakeFormat(&fmt, sampleRate, channels, k);
            if (client->IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, &fmt.Format, nullptr) == S_OK) {
                kind      = k;
                supported = true;
                break;
            }
        }
        if (!supported) {
            CoTaskMemFree(mix);
            error = "The device doesn't take this format in exclusive mode";
            return false;
        }

        hr = client->Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                                period, period, &fmt.Format, nullptr);
        if (hr == AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED) {
            /* The period the device wants : from the size of its buffer */
            UINT32 aligned = 0;
            client->GetBufferSize(&aligned);
            period = static_cast<REFERENCE_TIME>(
                (static_cast<double>(kHnsPerSecond) * aligned / sampleRate) + 0.5);
            SAFE_RELEASE(client);
            if (FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                        reinterpret_cast<void **>(&client)))) {
                CoTaskMemFree(mix);
                error = "Activate(IAudioClient) failed";
                return false;
            }
            hr = client->Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                                    period, period, &fmt.Format, nullptr);
        }
        info.mode = kExclusive;
    } else {
        IAudioClient3 *client3 = nullptr;
        bool lowLatency = static_cast<int>(mix->nSamplesPerSec) == sampleRate
                          && mix->nChannels == channels && IsFloatMix(mix)
                          && SUCCEEDED(client->QueryInterface(
                              __uuidof(IAudioClient3), reinterpret_cast<void **>(&client3)));
        if (lowLatency) {
            UINT32 dflt = 0, fund = 0, mn = 0, mx = 0;
            hr = client3->GetSharedModeEnginePeriod(mix, &dflt, &fund, &mn, &mx);
            UINT32 want = SUCCEEDED(hr) ? LowLatencyPeriod(frames, dflt, fund, mn, mx) : 0;
            if (want) {
                hr = client3->InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, want,
                                                          mix, nullptr);
            } else {
                hr = E_FAIL;
            }
            if (getenv("NIDIUM_AUDIO_DEBUG")) {
                fprintf(stderr,
                        "[audio] engine periods : default %u, fundamental %u, min %u, max %u ; "
                        "asked %u : 0x%08lx\n",
                        dflt, fund, mn, mx, want, static_cast<unsigned long>(hr));
            }
            if (hr == AUDCLNT_E_ENGINE_PERIODICITY_LOCKED) {
                /*
                    Another application set the period of the engine : its
                    period is the one every stream gets. Still worth it if
                    it's smaller than the default.
                */
                UINT32 current     = 0;
                WAVEFORMATEX *cfmt = nullptr;
                if (SUCCEEDED(client3->GetCurrentSharedModeEnginePeriod(&cfmt, &current))) {
                    CoTaskMemFree(cfmt);
                }
                client3->Release();
                client3 = nullptr;
                SAFE_RELEASE(client);
                if (FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                            reinterpret_cast<void **>(&client)))) {
                    CoTaskMemFree(mix);
                    error = "Activate(IAudioClient) failed";
                    return false;
                }
                hr = E_FAIL;
                if (current && current < dflt
                    && SUCCEEDED(client->QueryInterface(__uuidof(IAudioClient3),
                                                        reinterpret_cast<void **>(&client3)))) {
                    hr = client3->InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                                                              current, mix, nullptr);
                }
                if (getenv("NIDIUM_AUDIO_DEBUG")) {
                    fprintf(stderr, "[audio] engine period locked at %u : 0x%08lx\n", current,
                            static_cast<unsigned long>(hr));
                }
            }
            if (client3) {
                client3->Release();
            }
            if (SUCCEEDED(hr)) {
                kind      = kFloat32;
                info.mode = kSharedLowLatency;
            } else {
                /* A client can't be initialized twice */
                SAFE_RELEASE(client);
                if (FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                            reinterpret_cast<void **>(&client)))) {
                    CoTaskMemFree(mix);
                    error = "Activate(IAudioClient) failed";
                    return false;
                }
                lowLatency = false;
            }
        }
        if (!lowLatency) {
            WAVEFORMATEXTENSIBLE fmt;
            MakeFormat(&fmt, sampleRate, channels, kFloat32);
            kind = kFloat32;
            hr   = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                                    AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                                        | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                                        | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                                    0, 0, &fmt.Format, nullptr);
            info.mode = kShared;
        }
    }
    CoTaskMemFree(mix);

    if (FAILED(hr)) {
        char buf[96];
        snprintf(buf, sizeof(buf), "IAudioClient initialization failed (0x%08lx)",
                 static_cast<unsigned long>(hr));
        error = buf;
        return false;
    }

    event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!event || FAILED(client->SetEventHandle(event))) {
        error = "SetEventHandle() failed";
        return false;
    }
    if (FAILED(client->GetBufferSize(&bufferFrames))
        || FAILED(client->GetService(__uuidof(IAudioRenderClient),
                                     reinterpret_cast<void **>(&renderClient)))) {
        error = "GetService(IAudioRenderClient) failed";
        return false;
    }
    if (SUCCEEDED(client->GetService(__uuidof(IAudioClock), reinterpret_cast<void **>(&clock)))) {
        clock->GetFrequency(&clockFreq);
    }

    REFERENCE_TIME latency = 0, def = 0, min = 0;
    client->GetStreamLatency(&latency);
    client->GetDevicePeriod(&def, &min);

    info.bufferFrames  = static_cast<int>(bufferFrames);
    info.streamLatency = static_cast<double>(latency) / kHnsPerSecond;
    if (info.mode == kExclusive) {
        info.periodFrames = static_cast<int>(bufferFrames);
    } else if (info.mode == kSharedLowLatency) {
        IAudioClient3 *client3 = nullptr;
        UINT32 period          = 0;
        WAVEFORMATEX *fmt      = nullptr;
        if (SUCCEEDED(client->QueryInterface(__uuidof(IAudioClient3),
                                             reinterpret_cast<void **>(&client3)))) {
            if (SUCCEEDED(client3->GetCurrentSharedModeEnginePeriod(&fmt, &period))) {
                CoTaskMemFree(fmt);
            }
            client3->Release();
        }
        info.periodFrames = period ? static_cast<int>(period) : static_cast<int>(bufferFrames / 2);
    } else {
        info.periodFrames = static_cast<int>(def * sampleRate / kHnsPerSecond);
    }

    scratch.resize(static_cast<size_t>(bufferFrames) * channels);

    target = bufferFrames;
    if (info.mode != kExclusive && info.periodFrames > 0) {
        target = std::min<UINT32>(bufferFrames, 2 * static_cast<UINT32>(info.periodFrames));
    }

    /* The first buffer : silence */
    BYTE *data = nullptr;
    if (SUCCEEDED(renderClient->GetBuffer(target, &data))) {
        renderClient->ReleaseBuffer(target, AUDCLNT_BUFFERFLAGS_SILENT);
        written += target;
    }

    if (FAILED(client->Start())) {
        error = "IAudioClient::Start() failed";
        return false;
    }
    return true;
}

void WasapiOutput::Impl::fill(UINT32 count)
{
    if (count == 0) {
        return;
    }
    BYTE *data = nullptr;
    if (FAILED(renderClient->GetBuffer(count, &data))) {
        return;
    }

    float *out = kind == kFloat32 ? reinterpret_cast<float *>(data) : scratch.data();
    render(user, out, static_cast<int>(count));

    const size_t n = static_cast<size_t>(count) * channels;
    if (kind == kInt32) {
        int32_t *dst = reinterpret_cast<int32_t *>(data);
        for (size_t i = 0; i < n; i++) {
            float v = std::min(std::max(out[i], -1.f), 1.f);
            dst[i]  = static_cast<int32_t>(v * 2147483392.f);
        }
    } else if (kind == kInt16) {
        int16_t *dst = reinterpret_cast<int16_t *>(data);
        for (size_t i = 0; i < n; i++) {
            float v = std::min(std::max(out[i], -1.f), 1.f);
            dst[i]  = static_cast<int16_t>(v * 32767.f);
        }
    }
    renderClient->ReleaseBuffer(count, 0);
    written += count;
}

void WasapiOutput::Impl::run()
{
    ComScope com;

    bool initialized = this->init();
    {
        std::lock_guard<std::mutex> lk(lock);
        ok    = initialized;
        ready = true;
    }
    cond.notify_all();
    if (!initialized) {
        this->release();
        return;
    }

    DWORD taskIndex = 0;
    HANDLE task     = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIndex);

    const bool exclusiveMode = owner->m_Info.mode == kExclusive;
    double measured          = -1;

    while (!stop.load()) {
        DWORD w = WaitForSingleObject(event, 200);
        if (stop.load()) {
            break;
        }
        if (w != WAIT_OBJECT_0) {
            /* No event for 200 ms : the device stopped (unplugged...) */
            owner->m_Glitches++;
            continue;
        }

        if (exclusiveMode) {
            this->fill(bufferFrames);
        } else {
            UINT32 padding = 0;
            if (FAILED(client->GetCurrentPadding(&padding))) {
                continue;
            }
            if (padding < target) {
                this->fill(target - padding);
            }
        }

        /* What was written and isn't played yet */
        if (clock && clockFreq) {
            UINT64 pos = 0, qpc = 0;
            if (SUCCEEDED(clock->GetPosition(&pos, &qpc))) {
                double played = static_cast<double>(pos) * sampleRate / clockFreq;
                double ahead  = (static_cast<double>(written) - played) / sampleRate;
                measured      = measured < 0 ? ahead : measured + (ahead - measured) * 0.02;
                owner->m_Measured.store(measured, std::memory_order_relaxed);

                /* The clock : |qpc| is in 100 ns units of the performance counter */
                uint32_t seq = owner->m_ClockSeq.load(std::memory_order_relaxed);
                owner->m_ClockSeq.store(seq + 1, std::memory_order_relaxed);
                std::atomic_thread_fence(std::memory_order_release);
                owner->m_ClockFrames.store(static_cast<int64_t>(played), std::memory_order_relaxed);
                owner->m_ClockTime.store(static_cast<double>(qpc) * 1e-7, std::memory_order_relaxed);
                owner->m_ClockSeq.store(seq + 2, std::memory_order_release);
            }
        }
    }

    if (task) {
        AvRevertMmThreadCharacteristics(task);
    }
    this->release();
}

} // namespace AV
} // namespace Nidium
