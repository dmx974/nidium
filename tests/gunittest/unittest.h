/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef __TESTS_UNITTEST_H_
#define __TESTS_UNITTEST_H_

#include <gtest/gtest.h>

extern "C" int nl_running;
/* Used by the loop (C, src/Loop) */
extern "C" unsigned long _nl_seed;

#define NIDIUMJS_FIXTURE(name) \
class  name: public ::testing::Test {\
protected:\
    nl_global *net;\
    ::Nidium::Binding::NidiumJS *njs;\
    ::Nidium::Core::Context *context;\
    name(){\
        net = NL_init();\
        EXPECT_TRUE(net != NULL); \
        context = new ::Nidium::Core::Context(net);\
        njs = context->getNJS();\
    };\
    ~name() {\
        delete context;\
        NL_destroy(net);\
    };\
};

#endif

