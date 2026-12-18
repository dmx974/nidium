/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/* What nidium uses of <pwd.h>, for Windows : see "Users and groups" in Port.cpp */
#ifndef port_windows_pwd_h__
#define port_windows_pwd_h__

#ifdef __cplusplus
extern "C" {
#endif

struct passwd
{
    char *pw_name;
    char *pw_passwd;
    unsigned int pw_uid;
    /* The primary group of the user of the process ; (unsigned int)-1 for any other user */
    unsigned int pw_gid;
    char *pw_gecos;
    /* The profile of the user of the process, empty for any other user */
    char *pw_dir;
    char *pw_shell;
};

/*
    A user of the domain of the user the process runs as, by its id or its name. The
    result belongs to the thread, until its next call. Null, with errno to 0, when there
    is no such user.
*/
struct passwd *getpwuid(unsigned int uid);
struct passwd *getpwnam(const char *name);

#ifdef __cplusplus
}
#endif

#endif
