/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_denormals_h__
#define av_dsp_denormals_h__

#include <stdint.h>

#if defined(__x86_64__) || defined(_M_X64)
#include <immintrin.h>
#endif

namespace Nidium {
namespace AV {
namespace DSP {

/*
    For as long as it lives, the numbers under 1e-38 are zero on this thread.

    What goes around in an effect (a filter, a flanger, a reverb) once its
    input is silent gets smaller without ever being zero, and a processor takes
    up to a hundred times longer to compute with such numbers : 256 tracks that
    end together were a gap in the sound. Nobody hears them.

    Around native code only : JS counts on these numbers.
*/
class NoDenormals
{
public:
#if defined(__x86_64__) || defined(_M_X64)
    NoDenormals() : m_Before(_mm_getcsr())
    {
        /* What is computed (flush to zero), and what is read (denormals are zero) */
        _mm_setcsr(static_cast<unsigned int>(m_Before) | 0x8040);
    }
    ~NoDenormals()
    {
        _mm_setcsr(static_cast<unsigned int>(m_Before));
    }
#elif defined(__aarch64__)
    NoDenormals()
    {
        __asm__ __volatile__("mrs %0, fpcr" : "=r"(m_Before));
        __asm__ __volatile__("msr fpcr, %0" : : "r"(m_Before | (uint64_t(1) << 24)));
    }
    ~NoDenormals()
    {
        __asm__ __volatile__("msr fpcr, %0" : : "r"(m_Before));
    }
#else
    NoDenormals() = default;
#endif
    NoDenormals(const NoDenormals &) = delete;
    NoDenormals &operator=(const NoDenormals &) = delete;

private:
    uint64_t m_Before = 0;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
