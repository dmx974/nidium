/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/* What nidium uses of <grp.h>, for Windows : see "Users and groups" in Port.cpp */
#ifndef port_windows_grp_h__
#define port_windows_grp_h__

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

struct group
{
    char *gr_name;
    char *gr_passwd;
    unsigned int gr_gid;
    /* Always empty : the members of a group aren't listed */
    char **gr_mem;
};

/* As getpwuid() and getpwnam() : the primary group of the process, or a group of its domain */
struct group *getgrgid(unsigned int gid);
struct group *getgrnam(const char *name);

/* The groups of a process are the ones of its token : these fail with EPERM */
int setgroups(size_t size, const unsigned int *list);
int initgroups(const char *user, unsigned int group);

#ifdef __cplusplus
}
#endif

#endif
