/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#import <Cocoa/Cocoa.h>

int main(int argc, char *argv[])
{
    @autoreleasepool {
        /*
            No window is opened again by the system : an application makes its own. After a few
            crashes it asked "reopen its windows?" before anything of nidium ran, and nidium
            waited for the answer, without a window, forever when it was a hidden one.
        */
        [[NSUserDefaults standardUserDefaults] registerDefaults:@{
            @"ApplePersistenceIgnoreState" : @YES,
            @"NSQuitAlwaysKeepsWindows" : @NO
        }];
    }

    return NSApplicationMain(argc, const_cast<const char **>(argv));
}

