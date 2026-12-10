/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/AudioInput.h"
#include "AV/WasapiOutput.h"

/* mmreg.h (ksmedia.h) needs the types of GDI */
#undef NOGDI
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <ksmedia.h>
#include <propsys.h>
#include <timeapi.h>

#include <condition_variable>
#include <thread>
#include <algorithm>

namespace Nidium {
namespace AV {

#define SAFE_RELEASE(p)   \
    if (p) {              \
        (p)->Release();   \
        (p) = nullptr;    \
    }

static const REFERENCE_TIME kHnsPerSecond = 10000000;

/* PKEY_Device_FriendlyName (functiondiscoverykeys_devpkey.h needs INITGUID) */
static const PROPERTYKEY kFriendlyName
    = { { 0xa45c254e, 0xdf1c, 0x4efd, { 0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0 } }, 14 };

namespace {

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

std::string Utf8(const wchar_t *w)
{
    if (w == nullptr) {
        return std::string();
    }
    int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
    std::string s(n > 0 ? n - 1 : 0, '\0');
    if (n > 1) {
        WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
    }
    return s;
}

std::wstring Wide(const std::string &s)
{
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, nullptr, 0);
    std::wstring w(n > 0 ? n - 1 : 0, L'\0');
    if (n > 1) {
        MultiByteToWideChar(CP_UTF8, 0, s.c_str(), -1, &w[0], n);
    }
    return w;
}

IMMDeviceEnumerator *Enumerator()
{
    IMMDeviceEnumerator *enumerator = nullptr;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                __uuidof(IMMDeviceEnumerator),
                                reinterpret_cast<void **>(&enumerator)))) {
        return nullptr;
    }
    return enumerator;
}

std::string FriendlyName(IMMDevice *device)
{
    std::string name;
    IPropertyStore *props = nullptr;
    if (SUCCEEDED(device->OpenPropertyStore(STGM_READ, &props))) {
        PROPVARIANT v;
        PropVariantInit(&v);
        if (SUCCEEDED(props->GetValue(kFriendlyName, &v)) && v.vt == VT_LPWSTR) {
            name = Utf8(v.pwszVal);
        }
        PropVariantClear(&v);
        props->Release();
    }
    return name;
}

/* The rate and the channels of the mixer of |device| */
bool MixFormat(IMMDevice *device, int *rate, int *channels)
{
    IAudioClient *client = nullptr;
    if (FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void **>(&client)))) {
        return false;
    }
    WAVEFORMATEX *mix = nullptr;
    bool ok           = SUCCEEDED(client->GetMixFormat(&mix));
    if (ok) {
        *rate     = mix->nSamplesPerSec;
        *channels = mix->nChannels;
        CoTaskMemFree(mix);
    }
    client->Release();
    return ok;
}

bool IsFloat(const WAVEFORMATEX *f)
{
    if (f->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        return true;
    }
    if (f->wFormatTag == WAVE_FORMAT_EXTENSIBLE) {
        const WAVEFORMATEXTENSIBLE *ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE *>(f);
        return IsEqualGUID(ext->SubFormat, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) && f->wBitsPerSample == 32;
    }
    return false;
}

} // namespace

// {{{ AudioInputWasapi
class AudioInputWasapi : public AudioInput
{
public:
    /* |deviceId| : the id of the endpoint, empty for the default one */
    AudioInputWasapi(const std::string &id, const std::string &deviceId, bool loopback)
        : AudioInput(id), m_DeviceId(deviceId), m_Loopback(loopback)
    {
    }

    ~AudioInputWasapi()
    {
        this->stop();
    }

    const char *backend() const override
    {
        return m_Loopback ? "wasapi-loopback" : "wasapi";
    }

    bool start(std::string *error) override
    {
        m_Stop   = false;
        m_Thread = std::thread([this]() { this->run(); });

        std::unique_lock<std::mutex> lock(m_ReadyLock);
        m_ReadyCond.wait(lock, [this]() { return m_Ready; });
        if (!m_Ok) {
            *error = m_Error;
            lock.unlock();
            m_Thread.join();
            return false;
        }
        return true;
    }

    void stop() override
    {
        if (m_Thread.joinable()) {
            m_Stop.store(true);
            if (m_Event) {
                SetEvent(m_Event);
            }
            m_Thread.join();
        }
    }

private:
    std::string m_DeviceId;
    bool m_Loopback;
    std::thread m_Thread;
    std::atomic<bool> m_Stop{ false };
    HANDLE m_Event = nullptr;

    std::mutex m_ReadyLock;
    std::condition_variable m_ReadyCond;
    bool m_Ready = false, m_Ok = false;
    std::string m_Error;

    void ready(bool ok, const char *error = nullptr)
    {
        std::lock_guard<std::mutex> guard(m_ReadyLock);
        m_Ok    = ok;
        m_Ready = true;
        if (error) {
            m_Error = error;
        }
        m_ReadyCond.notify_all();
    }

    /* The thread of the device : opens it, then reads its packets until stop() */
    void run()
    {
        ComScope com;
        IMMDeviceEnumerator *enumerator = Enumerator();
        IMMDevice *device               = nullptr;
        IAudioClient *client            = nullptr;
        IAudioCaptureClient *capture    = nullptr;
        WAVEFORMATEX *mix               = nullptr;
        void *task                      = nullptr;
        std::vector<float> scratch;
        bool silentFloat = false;

        HRESULT hr = E_FAIL;
        if (enumerator) {
            if (m_Loopback) {
                hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
            } else if (m_DeviceId.empty()) {
                hr = enumerator->GetDefaultAudioEndpoint(eCapture, eConsole, &device);
            } else {
                hr = enumerator->GetDevice(Wide(m_DeviceId).c_str(), &device);
            }
        }
        if (FAILED(hr) || !device) {
            SAFE_RELEASE(enumerator);
            this->ready(false, m_Loopback ? "No output device to listen to" : "No input device");
            return;
        }
        m_Name = FriendlyName(device);
        if (m_Loopback) {
            m_Name = "Loopback: " + m_Name;
        }

        hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void **>(&client));
        if (SUCCEEDED(hr)) {
            hr = client->GetMixFormat(&mix);
        }
        if (FAILED(hr)) {
            SAFE_RELEASE(client);
            SAFE_RELEASE(device);
            SAFE_RELEASE(enumerator);
            this->ready(false, "Cannot open the input device");
            return;
        }
        m_SampleRate = mix->nSamplesPerSec;
        m_Channels   = mix->nChannels;

        m_Event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        UINT32 period = 0;
        bool lowLatency = false;

        /* The smallest period of the engine (Windows 10), with the format of the mixer */
        if (!m_Loopback && IsFloat(mix)) {
            IAudioClient3 *client3 = nullptr;
            if (SUCCEEDED(client->QueryInterface(__uuidof(IAudioClient3), reinterpret_cast<void **>(&client3)))) {
                UINT32 dflt = 0, fund = 0, mn = 0, mx = 0;
                if (SUCCEEDED(client3->GetSharedModeEnginePeriod(mix, &dflt, &fund, &mn, &mx)) && mn > 0 && mn < dflt
                    && SUCCEEDED(client3->InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, mn, mix, nullptr))) {
                    period     = mn;
                    lowLatency = true;
                }
                client3->Release();
            }
        }
        if (!lowLatency) {
            /* Floats whatever the mixer has (AUTOCONVERTPCM) */
            WAVEFORMATEXTENSIBLE fmt;
            memset(&fmt, 0, sizeof(fmt));
            fmt.Format.wFormatTag           = WAVE_FORMAT_EXTENSIBLE;
            fmt.Format.nChannels            = static_cast<WORD>(m_Channels);
            fmt.Format.nSamplesPerSec       = m_SampleRate;
            fmt.Format.wBitsPerSample       = 32;
            fmt.Format.nBlockAlign          = static_cast<WORD>(m_Channels * 4);
            fmt.Format.nAvgBytesPerSec      = m_SampleRate * fmt.Format.nBlockAlign;
            fmt.Format.cbSize               = sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
            fmt.Samples.wValidBitsPerSample = 32;
            fmt.dwChannelMask = mix->wFormatTag == WAVE_FORMAT_EXTENSIBLE
                                    ? reinterpret_cast<WAVEFORMATEXTENSIBLE *>(mix)->dwChannelMask
                                    : (m_Channels == 1 ? SPEAKER_FRONT_CENTER : (SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT));
            fmt.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;

            DWORD flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                          | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            if (m_Loopback) {
                flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
            }
            hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0,
                                    reinterpret_cast<WAVEFORMATEX *>(&fmt), nullptr);
            REFERENCE_TIME dflt = 0, mn = 0;
            client->GetDevicePeriod(&dflt, &mn);
            period = static_cast<UINT32>(dflt * m_SampleRate / kHnsPerSecond);
        } else {
            hr = S_OK;
        }
        silentFloat = true;
        if (SUCCEEDED(hr)) {
            hr = client->SetEventHandle(m_Event);
        }
        if (SUCCEEDED(hr)) {
            hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void **>(&capture));
        }
        if (FAILED(hr)) {
            CoTaskMemFree(mix);
            SAFE_RELEASE(capture);
            SAFE_RELEASE(client);
            SAFE_RELEASE(device);
            SAFE_RELEASE(enumerator);
            char msg[96];
            snprintf(msg, sizeof(msg), "Cannot start the input device (0x%08lx)", static_cast<unsigned long>(hr));
            this->ready(false, msg);
            return;
        }
        CoTaskMemFree(mix);
        (void)silentFloat;

        REFERENCE_TIME latency = 0;
        client->GetStreamLatency(&latency);
        m_PeriodFrames  = std::max<UINT32>(period, 1);
        m_DeviceLatency = static_cast<double>(latency) / kHnsPerSecond
                          + static_cast<double>(m_PeriodFrames) / m_SampleRate;

        task = WasapiOutput::BoostThreadPriority();
        client->Start();
        this->ready(true);

        /*
            Loopback gives no packet while nothing plays : the time without
            packets is given as silence, so the clock of the ring goes on.
        */
        LARGE_INTEGER freq, last;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&last);
        const DWORD waitMs = std::max<DWORD>(2, static_cast<DWORD>(m_PeriodFrames * 2000 / m_SampleRate));
        bool first         = true;

        while (!m_Stop.load()) {
            WaitForSingleObject(m_Event, waitMs);
            if (m_Stop.load()) {
                break;
            }
            bool got      = false;
            UINT32 packet = 0;
            while (SUCCEEDED(capture->GetNextPacketSize(&packet)) && packet > 0) {
                BYTE *data   = nullptr;
                UINT32 count = 0;
                DWORD flags  = 0;
                if (FAILED(capture->GetBuffer(&data, &count, &flags, nullptr, nullptr))) {
                    break;
                }
                if ((flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY) && !first) {
                    m_Glitches.fetch_add(1, std::memory_order_relaxed);
                }
                first = false;
                this->write((flags & AUDCLNT_BUFFERFLAGS_SILENT) ? nullptr : reinterpret_cast<const float *>(data),
                            count, m_Channels);
                capture->ReleaseBuffer(count);
                got = true;
            }
            LARGE_INTEGER now;
            QueryPerformanceCounter(&now);
            if (got) {
                last = now;
            } else if (m_Loopback) {
                double idle = static_cast<double>(now.QuadPart - last.QuadPart) / freq.QuadPart;
                uint32_t frames = static_cast<uint32_t>(idle * m_SampleRate);
                if (frames >= static_cast<uint32_t>(m_PeriodFrames)) {
                    this->write(nullptr, frames, 2);
                    last.QuadPart += static_cast<LONGLONG>(static_cast<double>(frames) / m_SampleRate * freq.QuadPart);
                }
            }
        }

        client->Stop();
        WasapiOutput::RevertThreadPriority(task);
        SAFE_RELEASE(capture);
        SAFE_RELEASE(client);
        SAFE_RELEASE(device);
        SAFE_RELEASE(enumerator);
        CloseHandle(m_Event);
        m_Event = nullptr;
    }
};
// }}}

void *AudioInputRealtimeThread(bool on, void *handle)
{
    if (on) {
        timeBeginPeriod(1);
        return WasapiOutput::BoostThreadPriority();
    }
    WasapiOutput::RevertThreadPriority(handle);
    timeEndPeriod(1);
    return nullptr;
}

void AudioInput::ListSystem(std::vector<Device> &list)
{
    ComScope com;
    IMMDeviceEnumerator *enumerator = Enumerator();
    if (!enumerator) {
        return;
    }
    std::string defaultId;
    IMMDevice *def = nullptr;
    if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eCapture, eConsole, &def))) {
        LPWSTR wid = nullptr;
        if (SUCCEEDED(def->GetId(&wid))) {
            defaultId = Utf8(wid);
            CoTaskMemFree(wid);
        }
        def->Release();
    }

    IMMDeviceCollection *devices = nullptr;
    if (SUCCEEDED(enumerator->EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, &devices))) {
        UINT count = 0;
        devices->GetCount(&count);
        for (UINT i = 0; i < count; i++) {
            IMMDevice *device = nullptr;
            if (FAILED(devices->Item(i, &device))) {
                continue;
            }
            LPWSTR wid = nullptr;
            Device d{ "", FriendlyName(device), 0, 0, false };
            if (SUCCEEDED(device->GetId(&wid))) {
                d.id = Utf8(wid);
                CoTaskMemFree(wid);
            }
            MixFormat(device, &d.sampleRate, &d.channels);
            d.isDefault = d.id == defaultId;
            if (d.isDefault) {
                list.insert(list.begin(), d);
            } else {
                list.push_back(d);
            }
            device->Release();
        }
        devices->Release();
    }

    IMMDevice *out = nullptr;
    if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &out))) {
        Device d{ "loopback", "Loopback: " + FriendlyName(out), 0, 0, false };
        MixFormat(out, &d.sampleRate, &d.channels);
        list.push_back(d);
        out->Release();
    }
    enumerator->Release();
}

AudioInput *AudioInput::CreateSystem(const std::string &id, std::string *error)
{
    if (id == "loopback") {
        return new AudioInputWasapi(id, "", true);
    }
    return new AudioInputWasapi(id, id == "default" || id.empty() ? "" : id, false);
}

} // namespace AV
} // namespace Nidium
