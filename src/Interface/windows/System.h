/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef interface_windows_system_h__
#define interface_windows_system_h__

#include "SystemInterface.h"

namespace Nidium {
namespace Interface {

class System : public SystemInterface
{
public:
    System();
    ~System();
    float backingStorePixelRatio() override;
    const char *getCacheDirectory() override;
    const char *getEmbedDirectory() override;
    const char *getUserDirectory() override;
    void alert(const char *message, AlertType type = ALERT_INFO) override;
    const char *cwd() override;
    const char *getLanguage() override;
    void openURLInBrowser(const char *url) override;
    const char *execute(const char *cmd) override;
    bool launchApplication(const char *path,
        const std::vector<std::string> &args = {}) override;

private:
    char *m_EmbedPath = nullptr;
    void *m_InspectorProcess = nullptr;
};

} // namespace Interface
} // namespace Nidium

#endif
