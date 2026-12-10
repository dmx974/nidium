/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    Included before everything else when HarfBuzz is built with clang-cl : the
    NAN of some versions of the Windows SDK (10.0.20348) is an expression
    that clang doesn't accept in a constexpr, which HarfBuzz needs.
*/
#include <math.h>

#undef NAN
#define NAN __builtin_nanf("")
