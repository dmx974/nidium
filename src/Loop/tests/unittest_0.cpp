/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "unittest.h"

#include <nl_netlib.h>

namespace {

/*
    A test that stops at a failed assertion leaves its loop : the next one
    then gets no loop (one per thread) and crashes, and what is read is a
    crash instead of the failure. What a test left is destroyed after it.
*/
class LoopCleaner : public ::testing::EmptyTestEventListener
{
    void OnTestEnd(const ::testing::TestInfo &) override
    {
        nl_global *left = NL_get();

        if (left != NULL) {
            NL_destroy(left);
        }
    }
};

int RegisterLoopCleaner()
{
    ::testing::UnitTest::GetInstance()->listeners().Append(new LoopCleaner());

    return 0;
}

const int g_LoopCleaner = RegisterLoopCleaner();

} // namespace
