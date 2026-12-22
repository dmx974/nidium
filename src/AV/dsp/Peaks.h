/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_peaks_h__
#define av_dsp_peaks_h__

#include <stddef.h>
#include <stdint.h>
#include <string>
#include <vector>

namespace Nidium {
namespace AV {
namespace DSP {

/*
    What a waveform is drawn from at any zoom : the minimum and the maximum of
    every |first| samples of a channel, then of every |first| * |factor|, and
    so on until one pair says all of it. An hour at 48 kHz is 2.7 million pairs
    per channel at 64 samples each, a third more with the levels after.

    The samples are given as they come (add()), so a file is never whole in
    memory for its peaks. A pair holds every sample it's about : in 16 bits it's
    rounded outwards (what is out of -1..1 is cut there), and a sample that is
    no number counts for none.
*/
class Peaks
{
public:
    enum Type
    {
        kType_Int16,
        kType_Float
    };

    struct Options
    {
        int first  = 64;
        int factor = 4;
        Type type  = kType_Int16;
    };

    struct Level
    {
        /* Samples per pair */
        int64_t samples;
        size_t pairs;
        /* Per channel : minimum, maximum, minimum... The one of the type is used */
        std::vector<std::vector<int16_t>> ints;
        std::vector<std::vector<float>> floats;
    };

    static const int kMaxChannels = 32;
    static bool IsValid(const Options &options);

    /* |frames| : how many are expected, 0 if nobody knows */
    Peaks(int channels, const Options &options, size_t frames = 0);

    void add(const float *const *channels, size_t frames);
    /* After the last samples : makes the levels after the first one */
    void finish();

    const Options &options() const
    {
        return m_Options;
    }
    int channels() const
    {
        return static_cast<int>(m_Partial.size());
    }
    int64_t frames() const
    {
        return m_Frames;
    }
    std::vector<Level> &levels()
    {
        return m_Levels;
    }

    /*
        A file of peaks, to not compute them again. |key| is what they were made
        from, as whoever writes it says (the name, the size and the date of a
        sound...) : read() gives null for a file that has another one, that was
        made with other options, that is cut, or that isn't one. |tag| is a
        number kept with them. write() replaces the file at once.
    */
    bool write(const char *path, const std::string &key, int64_t tag) const;
    static Peaks *Read(const char *path, const std::string &key, const Options &options, int64_t *tag);

private:
    struct Partial
    {
        float min, max;
    };

    void store(Level &level, int channel, float min, float max);

    Options m_Options;
    int64_t m_Frames = 0;
    /* The pair being made of each channel, and the samples it has */
    std::vector<Partial> m_Partial;
    int m_Filled = 0;
    std::vector<Level> m_Levels;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
