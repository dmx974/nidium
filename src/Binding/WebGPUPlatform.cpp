/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/WebGPUPlatform.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include <dawn/native/DawnNative.h>
#include <dawn/platform/DawnPlatform.h>

#include "Core/CacheFiles.h"
#include "Interface/SystemInterface.h"

namespace Nidium {
namespace Binding {

namespace {

/*
    What Dawn compiled, from one run to the next : a shader in the language of
    the system, a pipeline of the driver. Its key has everything they depend on
    (the source, the version of Dawn, the GPU, its options), and it makes again
    what a new driver refuses.

    The threads that compile call it, and the main one.
*/
class ShaderFiles : public dawn::platform::CachingInterface
{
public:
    explicit ShaderFiles(const std::string &dir) : m_Dir(dir) {}

    /* Dawn asks for the size, then for the data : the file is read once */
    size_t FindKey(std::span<const std::byte> key) override
    {
        Found &found = Last();

        found.file = this->fileOf(key);
        if (Core::CacheFiles::Read(found.file, &found.data, &found.length) != Core::CacheFiles::kRead_Done) {
            found.length = 0;
        }

        return found.length;
    }

    size_t LoadData(std::span<const std::byte> key, std::span<std::byte> dest) override
    {
        Found &found = Last();

        if (!found.data || found.length != dest.size() || found.file != this->fileOf(key)) {
            return 0;
        }

        memcpy(dest.data(), found.data.get(), found.length);
        found.data.reset();

        return found.length;
    }

    void StoreData(std::span<const std::byte> key, std::span<const std::byte> src) override
    {
        Core::CacheFiles::Write(this->fileOf(key), src.data(), src.size());

        /* Once per run, when it added to the directory */
        if (!m_Trimmed.exchange(true)) {
            std::thread([dir = m_Dir] { Core::CacheFiles::Trim(dir, kExtension, kMaxBytes); }).detach();
        }
    }

private:
    static constexpr const char *kExtension = ".gpu";
    static constexpr uint64_t kMaxBytes     = 128 * 1024 * 1024;

    struct Found
    {
        std::string file;
        std::unique_ptr<uint8_t[]> data;
        size_t length = 0;
    };

    static Found &Last()
    {
        static thread_local Found found;

        return found;
    }

    std::string fileOf(std::span<const std::byte> key) const
    {
        return m_Dir + Core::CacheFiles::Name(key.data(), key.size(), std::string(), 'g', kExtension);
    }

    const std::string m_Dir;
    std::atomic<bool> m_Trimmed{ false };
};

class GPUPlatform : public dawn::platform::Platform
{
public:
    GPUPlatform() : m_Debug(getenv("NIDIUM_WEBGPU_DEBUG") != nullptr)
    {
        const char *cache = Interface::SystemInterface::GetInstance()->getCacheDirectory();

        if (cache && !getenv("NIDIUM_NO_SHADER_CACHE")) {
            const std::string dir = Core::CacheFiles::Directory((std::string(cache) + "webgpu/").c_str());

            if (!dir.empty()) {
                m_Files = std::make_unique<ShaderFiles>(dir);
            }
        }
    }

    dawn::platform::CachingInterface *GetCachingInterface() override
    {
        return m_Files.get();
    }

    std::unique_ptr<dawn::platform::WorkerTaskPool> CreateWorkerTaskPool() override
    {
        const char *asked = getenv("NIDIUM_WEBGPU_THREADS");
        int threads       = asked ? atoi(asked) : static_cast<int>(std::thread::hardware_concurrency()) - 1;

        return dawn::platform::WorkerTaskPool::CreateDawnDefault(std::clamp(threads, asked ? 1 : 2, asked ? 64 : 8));
    }

    double MonotonicallyIncreasingTime() override
    {
        return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
    }

    /* The durations Dawn measures, in microseconds */
    void HistogramCustomCountsHPC(const char *name, int sample, int min, int max, int bucketCount) override
    {
        if (!m_Debug) {
            return;
        }

        char line[256];
        int length;
        {
            std::lock_guard<std::mutex> lock(m_Lock);
            Sum &sum = m_Sums[name];

            sum.count++;
            sum.microseconds += sample;
            length = snprintf(line, sizeof(line), "[webgpu] %s: %.1f ms (%d, %.0f ms in all)\n", name,
                              sample / 1000.0, sum.count, sum.microseconds / 1000.0);
        }
        fwrite(line, 1, std::min(static_cast<size_t>(length), sizeof(line) - 1), stderr);
    }

private:
    struct Sum
    {
        int count           = 0;
        double microseconds = 0;
    };

    const bool m_Debug;
    std::unique_ptr<ShaderFiles> m_Files;
    std::mutex m_Lock;
    std::map<std::string, Sum> m_Sums;
};

} // namespace

WGPUInstance CreateGPUInstance()
{
    /* Dawn uses it until the process ends */
    static GPUPlatform *platform = new GPUPlatform();
    WGPUInstanceDescriptor descriptor = WGPU_INSTANCE_DESCRIPTOR_INIT;
    /* What a canvas waits for when it shows what was drawn (GPUSwapChain::present()) */
    static const WGPUInstanceFeatureName features[] = { WGPUInstanceFeatureName_TimedWaitAny };
    dawn::native::DawnInstanceDescriptor host;

    host.platform                   = platform;
    descriptor.nextInChain          = reinterpret_cast<WGPUChainedStruct *>(&host);
    descriptor.requiredFeatureCount = 1;
    descriptor.requiredFeatures     = features;

    return wgpuCreateInstance(&descriptor);
}

} // namespace Binding
} // namespace Nidium
