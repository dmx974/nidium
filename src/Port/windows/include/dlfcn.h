/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/* Native modules (DLLs), on LoadLibrary() (Port.cpp) */
#ifndef port_windows_dlfcn_h__
#define port_windows_dlfcn_h__

#ifdef __cplusplus
extern "C" {
#endif

#define RTLD_LAZY 1
#define RTLD_NOW 2
#define RTLD_GLOBAL 0
#define RTLD_LOCAL 0

void *dlopen(const char *path, int mode);
void *dlsym(void *handle, const char *symbol);
int dlclose(void *handle);
const char *dlerror(void);

#ifdef __cplusplus
}
#endif

#endif
