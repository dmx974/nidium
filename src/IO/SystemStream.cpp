/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "SystemStream.h"

#include "Interface/SystemInterface.h"
#include "Interface/UIInterface.h"
#include "Frontend/NML.h"
#include "Frontend/Context.h"

#include <string>

namespace Nidium {
namespace Interface {
class UIInterface;
extern UIInterface *__NidiumUI;
}

namespace IO {
// {{{ PrivateStream Implementation
const char *PrivateStream::m_BaseDir = nullptr;

const char *PrivateStream::GetBaseDir()
{
    if (m_BaseDir == nullptr) {
        m_BaseDir
            = Interface::SystemInterface::GetInstance()->getCacheDirectory();

        if (m_BaseDir == nullptr) {
            return nullptr;
        }

        Frontend::NML *nml
            = Nidium::Interface::__NidiumUI->getNidiumContext()->getNML();
        if (nml) {
            const char *appDir = nml->getIdentifier();
            char *destDir      = nullptr;
            std::string fallback;

            /*
                No <identifier>: the application still gets its own directory,
                named after the directory of the application and a hash of its
                path (instead of one "(null)" directory shared by all of them)
            */
            if (!appDir || !appDir[0]) {
                std::string root = Core::Path::GetRoot() ? Core::Path::GetRoot() : "";
                uint32_t hash    = 2166136261u;

                for (unsigned char c : root) {
                    hash = (hash ^ c) * 16777619u;
                }

                std::string name = root;
                while (!name.empty() && (name.back() == '/' || name.back() == '\\')) {
                    name.pop_back();
                }
                size_t slash = name.find_last_of("/\\");
                name         = slash == std::string::npos ? name : name.substr(slash + 1);

                std::string safe;
                for (char c : name) {
                    safe += (isalnum((unsigned char)c) || c == '-' || c == '_') ? c : '_';
                }

                char suffix[16];
                snprintf(suffix, sizeof(suffix), "-%08x", hash);
                fallback = "apps/" + (safe.empty() ? std::string("app") : safe) + suffix;
                appDir   = fallback.c_str();
            }

            if (asprintf(&destDir, "%s%s/", m_BaseDir, appDir) == -1) {
                return nullptr;
            }

            // Change dots to slashes, to avoid a cluttered directory structure
            for (int i = strlen(m_BaseDir) - 1; i < strlen(destDir); i++) {
                if (destDir[i] == '.') {
                    destDir[i] = '/';
                }
            }

            Core::Path::Makedirs(destDir);

            m_BaseDir = destDir;
        }
    }

    return m_BaseDir;
}
// }}}

// {{{ UserStream Implementation
const char *UserStream::GetBaseDir()
{
    return Interface::SystemInterface::GetInstance()->getUserDirectory();
}
// }}}
} // namespace IO
} // namespace Nidium
