/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/WebGPUPlatform.h"

#include <stdio.h>
#include <stdlib.h>

#include <algorithm>
#include <chrono>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include <dawn/native/DawnNative.h>
#include <dawn/platform/DawnPlatform.h>

namespace Nidium {
namespace Binding {

namespace {

class GPUPlatform : public dawn::platform::Platform
{
public:
    GPUPlatform() : m_Debug(getenv("NIDIUM_WEBGPU_DEBUG") != nullptr) {}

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
