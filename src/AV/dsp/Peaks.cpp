/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/Peaks.h"

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <limits>
#include <memory>
#include <stdio.h>
#include <string.h>

namespace Nidium {
namespace AV {
namespace DSP {

static const float kInfinity = std::numeric_limits<float>::infinity();

/*
    The minimum and the maximum of |n| samples, with the ones |min| and |max|
    have. By lanes : the compiler makes vectors of them, which it can't of one
    minimum (the order of the comparisons would change what NaN gives).
*/
static void Range(const float *in, size_t n, float *min, float *max)
{
    const int kLanes = 16;
    float lo[kLanes], hi[kLanes];
    size_t i = 0;

    if (n >= static_cast<size_t>(kLanes)) {
        std::fill(lo, lo + kLanes, kInfinity);
        std::fill(hi, hi + kLanes, -kInfinity);
        for (; i + kLanes <= n; i += kLanes) {
            for (int k = 0; k < kLanes; k++) {
                const float x = in[i + k];
                lo[k]         = x < lo[k] ? x : lo[k];
                hi[k]         = x > hi[k] ? x : hi[k];
            }
        }
        for (int k = 0; k < kLanes; k++) {
            *min = std::min(*min, lo[k]);
            *max = std::max(*max, hi[k]);
        }
    }
    for (; i < n; i++) {
        *min = in[i] < *min ? in[i] : *min;
        *max = in[i] > *max ? in[i] : *max;
    }
}

static inline int16_t ToInt16(float x)
{
    return static_cast<int16_t>(std::max(-32768.f, std::min(32767.f, x)));
}

bool Peaks::IsValid(const Options &options)
{
    return options.first >= 1 && options.first <= 1 << 20 && options.factor >= 2 && options.factor <= 1 << 10;
}

Peaks::Peaks(int channels, const Options &options, size_t frames)
    : m_Options(options), m_Partial(channels, Partial{ kInfinity, -kInfinity })
{
    m_Levels.push_back(Level{ options.first, 0, {}, {} });
    Level &level = m_Levels[0];
    if (options.type == kType_Float) {
        level.floats.resize(channels);
    } else {
        level.ints.resize(channels);
    }
    const size_t expected = (frames / options.first + 1) * 2;
    for (auto &list : level.floats) {
        list.reserve(expected);
    }
    for (auto &list : level.ints) {
        list.reserve(expected);
    }
}

void Peaks::store(Level &level, int channel, float min, float max)
{
    if (min > max) {
        /* Nothing but NaN */
        min = max = 0;
    }
    if (m_Options.type == kType_Float) {
        level.floats[channel].push_back(min);
        level.floats[channel].push_back(max);
    } else {
        level.ints[channel].push_back(ToInt16(std::floor(min * 32768.f)));
        level.ints[channel].push_back(ToInt16(std::ceil(max * 32768.f)));
    }
}

void Peaks::add(const float *const *channels, size_t frames)
{
    const size_t first = m_Options.first;
    Level &level       = m_Levels[0];

    for (int ch = 0; ch < this->channels(); ch++) {
        const float *in = channels[ch];
        Partial pair    = m_Partial[ch];
        size_t filled   = m_Filled;
        for (size_t at = 0; at < frames;) {
            const size_t n = std::min(first - filled, frames - at);
            Range(in + at, n, &pair.min, &pair.max);
            at += n;
            filled += n;
            if (filled == first) {
                this->store(level, ch, pair.min, pair.max);
                pair   = Partial{ kInfinity, -kInfinity };
                filled = 0;
            }
        }
        m_Partial[ch] = pair;
    }
    m_Filled = static_cast<int>((m_Filled + frames) % first);
    m_Frames += frames;
}

/* Each |factor| pairs of |from| are one of |to| */
template <typename T>
static void Reduce(const std::vector<T> &from, std::vector<T> &to, size_t factor)
{
    const size_t count = from.size() / 2;
    to.resize((count + factor - 1) / factor * 2);
    for (size_t i = 0, o = 0; i < count; i += factor, o += 2) {
        const size_t end = std::min(count, i + factor);
        T min = from[i * 2], max = from[i * 2 + 1];
        for (size_t k = i + 1; k < end; k++) {
            min = std::min(min, from[k * 2]);
            max = std::max(max, from[k * 2 + 1]);
        }
        to[o]     = min;
        to[o + 1] = max;
    }
}

void Peaks::finish()
{
    if (m_Filled) {
        for (int ch = 0; ch < this->channels(); ch++) {
            this->store(m_Levels[0], ch, m_Partial[ch].min, m_Partial[ch].max);
        }
        m_Filled = 0;
    }
    m_Levels[0].pairs = static_cast<size_t>((m_Frames + m_Options.first - 1) / m_Options.first);

    while (m_Levels.back().pairs > 1) {
        const Level &from = m_Levels.back();
        Level to{ from.samples * m_Options.factor, (from.pairs + m_Options.factor - 1) / m_Options.factor, {}, {} };
        to.ints.resize(from.ints.size());
        to.floats.resize(from.floats.size());
        for (size_t ch = 0; ch < from.ints.size(); ch++) {
            Reduce(from.ints[ch], to.ints[ch], m_Options.factor);
        }
        for (size_t ch = 0; ch < from.floats.size(); ch++) {
            Reduce(from.floats[ch], to.floats[ch], m_Options.factor);
        }
        m_Levels.push_back(std::move(to));
    }
}

// {{{ Files
namespace {

/*
    Little endian, as every machine nidium runs on. The key follows, then the
    pairs of the first level, channel after channel : the others are made again,
    which is faster than reading them.
*/
struct Header
{
    char magic[8];
    int32_t channels;
    int32_t first, factor, type;
    int64_t frames;
    int64_t tag;
    uint64_t check;
    uint32_t keySize;
    uint32_t reserved;
};
const char kMagic[8] = { 'N', 'D', 'M', 'P', 'E', 'A', 'K', '1' };

/* FNV-1a, 8 bytes at a time : a file that was cut or damaged, not one somebody forged */
uint64_t Check(uint64_t hash, const void *data, size_t size)
{
    const char *bytes = static_cast<const char *>(data);
    for (; size >= 8; size -= 8, bytes += 8) {
        uint64_t word;
        memcpy(&word, bytes, 8);
        hash = (hash ^ word) * 1099511628211ULL;
        hash ^= hash >> 32;
    }
    for (; size; size--, bytes++) {
        hash = (hash ^ static_cast<unsigned char>(*bytes)) * 1099511628211ULL;
    }
    return hash;
}
const uint64_t kSeed = 14695981039346656037ULL;

struct FileCloser
{
    void operator()(FILE *file) const
    {
        fclose(file);
    }
};

template <typename T>
bool ReadPairs(FILE *file, std::vector<std::vector<T>> &channels, int count, size_t pairs, uint64_t *check)
{
    channels.assign(count, std::vector<T>());
    for (auto &channel : channels) {
        channel.resize(pairs * 2);
        if (fread(channel.data(), sizeof(T), channel.size(), file) != channel.size()) {
            return false;
        }
        *check = Check(*check, channel.data(), channel.size() * sizeof(T));
    }
    return true;
}

} // namespace

bool Peaks::write(const char *path, const std::string &key, int64_t tag) const
{
    const Level &level = m_Levels[0];
    Header header      = {};
    memcpy(header.magic, kMagic, sizeof(kMagic));
    header.channels = this->channels();
    header.first    = m_Options.first;
    header.factor   = m_Options.factor;
    header.type     = m_Options.type;
    header.frames   = m_Frames;
    header.tag      = tag;
    header.keySize  = static_cast<uint32_t>(key.size());

    std::vector<std::pair<const void *, size_t>> parts;
    parts.push_back({ key.data(), key.size() });
    for (const auto &channel : level.ints) {
        parts.push_back({ channel.data(), channel.size() * sizeof(int16_t) });
    }
    for (const auto &channel : level.floats) {
        parts.push_back({ channel.data(), channel.size() * sizeof(float) });
    }
    header.check = kSeed;
    for (const auto &part : parts) {
        header.check = Check(header.check, part.first, part.second);
    }

    /* Beside it, then renamed : who reads meanwhile has the one before, or this one */
    const std::string beside = std::string(path) + ".tmp";
    FILE *file               = fopen(beside.c_str(), "wb");
    if (!file) {
        return false;
    }
    bool ok = fwrite(&header, sizeof(header), 1, file) == 1;
    for (const auto &part : parts) {
        ok = ok && fwrite(part.first, 1, part.second, file) == part.second;
    }
    ok = fclose(file) == 0 && ok;
    if (ok) {
        /* Not rename() : the one of Windows replaces nothing */
        std::error_code error;
        std::filesystem::rename(beside, path, error);
        ok = !error;
    }
    if (!ok) {
        remove(beside.c_str());
    }
    return ok;
}

Peaks *Peaks::Read(const char *path, const std::string &key, const Options &options, int64_t *tag)
{
    std::unique_ptr<FILE, FileCloser> file(fopen(path, "rb"));
    Header header;
    if (!file || fread(&header, sizeof(header), 1, file.get()) != 1
        || memcmp(header.magic, kMagic, sizeof(kMagic)) != 0 || header.channels < 1 || header.channels > kMaxChannels
        || header.first != options.first || header.factor != options.factor || header.type != options.type
        || header.frames < 0 || header.keySize != key.size()) {
        return nullptr;
    }

    /* What the header says is what the file has : nothing is allocated for a header that lies */
    const uint64_t pairs = (static_cast<uint64_t>(header.frames) + options.first - 1) / options.first;
    const size_t sample  = options.type == kType_Float ? sizeof(float) : sizeof(int16_t);
    if (fseek(file.get(), 0, SEEK_END) != 0) {
        return nullptr;
    }
#ifdef _WIN32
    const int64_t size = _ftelli64(file.get());
#else
    const int64_t size = ftello(file.get());
#endif
    if (size < 0 || pairs > static_cast<uint64_t>(size)
        || static_cast<uint64_t>(size) != sizeof(header) + key.size() + pairs * 2 * sample * header.channels
        || fseek(file.get(), sizeof(header), SEEK_SET) != 0) {
        return nullptr;
    }

    std::string found(key.size(), '\0');
    if (fread(&found[0], 1, found.size(), file.get()) != found.size() || found != key) {
        return nullptr;
    }

    std::unique_ptr<Peaks> peaks(new Peaks(header.channels, options));
    Level &level   = peaks->m_Levels[0];
    uint64_t check = Check(kSeed, key.data(), key.size());
    const bool ok  = options.type == kType_Float
                         ? ReadPairs(file.get(), level.floats, header.channels, pairs, &check)
                         : ReadPairs(file.get(), level.ints, header.channels, pairs, &check);
    if (!ok || check != header.check) {
        return nullptr;
    }
    peaks->m_Frames = header.frames;
    peaks->finish();
    if (tag) {
        *tag = header.tag;
    }
    return peaks.release();
}
// }}}

} // namespace DSP
} // namespace AV
} // namespace Nidium
