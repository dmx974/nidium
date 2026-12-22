/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    The kernels of the audio effects (AV/dsp), run alone : no graph, no device.
    What an effect sounds like is measured by tests/jsunittest/AV/DSP.js.
*/
#include <algorithm>
#include <cmath>
#include <memory>
#include <stdio.h>
#include <string>
#include <thread>
#include <vector>

#include "unittest.h"

#include <AV/dsp/Denormals.h>
#include <AV/dsp/DeviceClock.h>
#include <AV/dsp/Kernels.h>
#include <AV/dsp/Peaks.h>

using namespace Nidium::AV;
using DSP::ParamSet;

namespace {

struct Channels
{
    const char *type;
    int in, out;
};

const Channels kAll[] = {
    { "eq", 2, 2 },         { "filter", 2, 2 },     { "ladder", 2, 2 },     { "compressor", 2, 2 },
    { "compressor", 4, 2 }, { "limiter", 2, 2 },    { "limiter", 4, 2 },    { "chorus", 2, 2 },
    { "flanger", 2, 2 },    { "ensemble", 2, 2 },   { "phaser", 2, 2 },     { "fdn-reverb", 1, 2 },
    { "fdn-reverb", 2, 2 }, { "convolver", 1, 2 },  { "convolver", 2, 2 },  { "analyser", 2, 2 },
    { "stereo-delay", 2, 2 }, { "tape-delay", 2, 2 }, { "saturator", 2, 2 }, { "bitcrusher", 2, 2 },
};
const int kBlock = 256;

std::unique_ptr<DSP::Kernel> Make(const char *type, int in, int out, int block = kBlock)
{
    const char *error = nullptr;
    std::unique_ptr<DSP::Kernel> kernel(DSP::Create(type, DSP::Format{ in, out, 48000, block }, &error));
    EXPECT_TRUE(kernel) << type << " : " << (error ? error : "");
    return kernel;
}

typedef std::vector<std::vector<float>> Signal;

/* The same noise on each run, another one per channel */
Signal Noise(int channels, int length)
{
    Signal s(channels, std::vector<float>(length));
    uint32_t seed = 12345;
    for (auto &channel : s) {
        for (float &x : channel) {
            seed = seed * 1103515245 + 12345;
            x    = 0.5f * (static_cast<float>(seed >> 8) / 8388608.f - 1);
        }
    }
    return s;
}

/* |input| through the kernel, by blocks of the sizes of |sizes|, one after the other and again */
Signal Through(DSP::Kernel *kernel, const Signal &input, int outputs, const std::vector<int> &sizes, bool inPlace = false)
{
    const int length = static_cast<int>(input[0].size());
    Signal from = input, to(outputs, std::vector<float>(length, 7.f));
    from.resize(std::max<size_t>(input.size(), outputs), std::vector<float>(length, 7.f));
    int at = 0;
    for (size_t i = 0; at < length; i++) {
        const int n = std::min(sizes[i % sizes.size()], length - at);
        std::vector<const float *> in;
        std::vector<float *> out;
        for (size_t ch = 0; ch < input.size(); ch++) {
            in.push_back(from[ch].data() + at);
        }
        for (int ch = 0; ch < outputs; ch++) {
            out.push_back((inPlace ? from[ch] : to[ch]).data() + at);
        }
        EXPECT_TRUE(kernel->process(in.data(), out.data(), n, at));
        at += n;
    }
    if (inPlace) {
        from.resize(outputs);
        return from;
    }
    return to;
}

void SetImpulse(DSP::Kernel *kernel, size_t length)
{
    if (std::string(kernel->getType()) == "convolver") {
        const Signal ir        = Noise(1, static_cast<int>(length));
        const float *channel[] = { ir[0].data() };
        ASSERT_TRUE(static_cast<DSPConvolver *>(kernel)->setImpulse(channel, 1, length));
    }
}

} // namespace

TEST(DSP, Types)
{
    EXPECT_TRUE(DSP::HasType("eq"));
    EXPECT_TRUE(DSP::HasType("biquad"));
    /* A node of the graph, not a kernel of this directory */
    EXPECT_FALSE(DSP::HasType("input"));
    EXPECT_FALSE(DSP::HasType(""));

    const Channels refused[] = { { "clip", 1, 2 },       { "clip", 0, 9 },       { "eq", 1, 2 },         { "eq", 0, 0 },        { "eq", 9, 9 },
                                 { "compressor", 3, 2 }, { "fdn-reverb", 2, 1 }, { "convolver", 2, 1 },
                                 { "stereo-delay", 3, 3 }, { "analyser", 1, 2 }, { "nothing", 2, 2 } };
    for (const Channels &c : refused) {
        const char *error = nullptr;
        EXPECT_EQ(nullptr, DSP::Create(c.type, DSP::Format{ c.in, c.out, 48000, kBlock }, &error)) << c.type;
        EXPECT_NE(nullptr, error) << c.type;
    }
}

/* Bypassed, what comes in goes out, the outputs without input get the first one */
TEST(DSP, Bypass)
{
    const Signal input = Noise(4, kBlock * 8);
    for (const Channels &c : kAll) {
        const Signal in(input.begin(), input.begin() + c.in);
        auto kernel = Make(c.type, c.in, c.out);
        SetImpulse(kernel.get(), 1000);
        ASSERT_TRUE(kernel->params().push(kernel->params().find("bypass"), ParamSet::kEvent_Set, 1, 0, 0));
        const Signal out = Through(kernel.get(), in, c.out, { kBlock });
        for (int ch = 0; ch < c.out; ch++) {
            EXPECT_TRUE(out[ch] == in[ch < c.in ? ch : 0]) << c.type << " " << c.in << " " << ch;
        }
    }
}

/* The outputs can be the inputs, and are the same as when they aren't */
TEST(DSP, InPlace)
{
    const Signal input = Noise(4, kBlock * 40);
    for (const Channels &c : kAll) {
        const Signal in(input.begin(), input.begin() + c.in);
        auto a = Make(c.type, c.in, c.out), b = Make(c.type, c.in, c.out);
        SetImpulse(a.get(), 300);
        SetImpulse(b.get(), 300);
        const Signal out = Through(a.get(), in, c.out, { kBlock });
        EXPECT_TRUE(out == Through(b.get(), in, c.out, { kBlock }, true)) << c.type << " " << c.in;
        for (const auto &channel : out) {
            for (float x : channel) {
                ASSERT_TRUE(std::isfinite(x)) << c.type;
            }
        }
    }
}

/*
    Once its input is silent what an effect gives fades to nothing, and never
    through the numbers that are too small to be computed quickly.
*/
TEST(DSP, SilenceHasNoDenormals)
{
    Signal input(2, std::vector<float>(48000 * 12, 0.f));
    input[0][0] = input[1][0] = 1;
    size_t without = 0;

    for (const char *type : { "eq", "filter", "flanger", "phaser", "fdn-reverb", "stereo-delay" }) {
        size_t count[2] = { 0, 0 };
        for (int guarded = 0; guarded < 2; guarded++) {
            auto kernel = Make(type, 2, 2);
            if (kernel->params().find("b0.gain") >= 0) {
                kernel->params().push(kernel->params().find("b0.on"), ParamSet::kEvent_Set, 1, 0, 0);
                kernel->params().push(kernel->params().find("b0.gain"), ParamSet::kEvent_Set, 12, 0, 0);
            }
            Signal out;
            if (guarded) {
                const DSP::NoDenormals fast;
                out = Through(kernel.get(), input, 2, { kBlock });
            } else {
                out = Through(kernel.get(), input, 2, { kBlock });
            }
            for (const auto &channel : out) {
                count[guarded] += std::count_if(channel.begin(), channel.end(), [](float x) { return std::fpclassify(x) == FP_SUBNORMAL; });
            }
        }
        EXPECT_EQ(0u, count[1]) << type;
        without += count[0];
    }

    /* There are some otherwise, and the guard only lasts as long as it lives */
    EXPECT_GT(without, 0u);
    volatile float tiny = 1e-30f;
    EXPECT_EQ(FP_SUBNORMAL, std::fpclassify(tiny * 1e-10f));
}

/* What a kernel gives doesn't depend on how its input is cut, but for the ones that need whole blocks */
TEST(DSP, BlocksOfAnySize)
{
    const Signal input = Noise(2, 48 * 200);
    for (const Channels &c : kAll) {
        if (c.in != 2 || c.out != 2) {
            continue;
        }
        auto a = Make(c.type, 2, 2), b = Make(c.type, 2, 2);
        const float *in[] = { input[0].data(), input[1].data() };
        Signal o(2, std::vector<float>(kBlock + 1));
        float *out[] = { o[0].data(), o[1].data() };
        EXPECT_FALSE(a->process(in, out, kBlock + 1, 0)) << c.type;
        EXPECT_FALSE(a->process(in, out, 0, 0)) << c.type;
        if (a->needsWholeBlocks()) {
            EXPECT_STREQ("convolver", c.type);
            EXPECT_FALSE(a->process(in, out, kBlock / 2, 0));
            continue;
        }
        /*
            Multiples of 16 : the coefficients of the filters are computed
            again every 16 samples of a block while they glide. The attack and
            the release of the dynamics are read once per piece of a block :
            they don't glide here
        */
        for (DSP::Kernel *kernel : { a.get(), b.get() }) {
            for (int p = 1; p < kernel->params().count(); p++) {
                const DSP::Param &param = kernel->params()[p];
                const std::string name  = param.name;
                if (name == "attack" || name == "release") {
                    continue;
                }
                kernel->params().push(p, ParamSet::kEvent_Ramp, param.def + (param.max - param.def) * 0.1f, 960, 4800);
            }
        }
        const Signal x = Through(a.get(), input, 2, { 240 }), y = Through(b.get(), input, 2, { 48, 192, 16, 80 });
        double worst = 0;
        for (int ch = 0; ch < 2; ch++) {
            for (size_t i = 0; i < x[ch].size(); i++) {
                worst = std::max<double>(worst, std::fabs(x[ch][i] - y[ch][i]));
            }
        }
        EXPECT_LT(worst, 1e-4) << c.type;
    }
}

// {{{ The parameters
namespace {

/* What a parameter is at each sample, read as a kernel does */
std::vector<float> Follow(ParamSet &params, int idx, int64_t time, int blocks, int size, std::vector<int> *changes = nullptr)
{
    std::vector<float> values;
    for (int b = 0; b < blocks; b++) {
        params.begin();
        for (int pos = 0; pos < size;) {
            params.apply(time + pos, [&](int p) {
                if (changes) {
                    changes->push_back(p);
                }
            });
            const int count = params.until(time + pos, size - pos);
            EXPECT_GT(count, 0);
            for (int i = 0; i < count; i++) {
                values.push_back(params[idx].next());
            }
            pos += count;
        }
        params.end();
        time += size;
    }
    return values;
}

} // namespace

namespace {

/* What a clip gives, block after block */
struct ClipRun
{
    std::unique_ptr<DSP::Kernel> kernel = Make("clip", 0, 2);
    DSPClip *clip                       = static_cast<DSPClip *>(kernel.get());
    int64_t time                        = 0;

    void push(const char *name, ParamSet::EventType type, float value, int64_t at = 0)
    {
        ASSERT_TRUE(kernel->params().push(kernel->params().find(name), type, value, at, at));
    }
    Signal play(int blocks)
    {
        Signal out(2);
        for (int i = 0; i < blocks; i++, time += kBlock) {
            float l[kBlock], r[kBlock];
            float *to[] = { l, r };
            std::fill_n(l, kBlock, 7.f);
            std::fill_n(r, kBlock, 7.f);
            EXPECT_TRUE(kernel->process(nullptr, to, kBlock, time));
            out[0].insert(out[0].end(), l, l + kBlock);
            out[1].insert(out[1].end(), r, r + kBlock);
        }
        return out;
    }
};

std::shared_ptr<DSPClip::Samples> MakeSamples(const Signal &signal, double rate = 48000)
{
    auto samples        = std::make_shared<DSPClip::Samples>();
    samples->channels   = signal;
    samples->length     = static_cast<int64_t>(signal[0].size());
    samples->sampleRate = rate;
    return samples;
}

} // namespace

/* From its sample to its last one, as they are, and nothing around */
TEST(Clip, PlaysFromItsSample)
{
    const Signal sound = Noise(2, 700);
    ClipRun run;

    EXPECT_FALSE(run.clip->isPlaying());
    run.clip->setSamples(MakeSamples(sound));
    run.push("play", ParamSet::kEvent_SetAt, 1, 300);
    EXPECT_TRUE(run.clip->isPlaying()) << "What waits has to be run";

    const Signal out = run.play(8);
    for (int ch = 0; ch < 2; ch++) {
        for (int i = 0; i < static_cast<int>(out[ch].size()); i++) {
            const float expected = i >= 300 && i < 1000 ? sound[ch][i - 300] : 0.f;
            ASSERT_EQ(expected, out[ch][i]) << "channel " << ch << ", sample " << i;
        }
    }
    EXPECT_FALSE(run.clip->isPlaying()) << "It ended";

    /* Again, from its start */
    run.push("play", ParamSet::kEvent_SetAt, 1, run.time);
    EXPECT_EQ(sound[0][0], run.play(1)[0][0]);
}

/* A loop has no seam, also when a block has it several times ; a clip stops without a click, and goes on from there */
TEST(Clip, LoopsAndStops)
{
    const Signal sound(1, std::vector<float>(100, 1.f));
    Signal steps(1, std::vector<float>(100));
    for (int i = 0; i < 100; i++) {
        steps[0][i] = static_cast<float>(i);
    }
    ClipRun run;
    run.clip->setSamples(MakeSamples(steps));
    run.push("loop", ParamSet::kEvent_Set, 1);
    run.push("play", ParamSet::kEvent_Set, 1);
    const Signal out = run.play(3);
    for (int i = 0; i < 3 * kBlock; i++) {
        ASSERT_EQ(static_cast<float>(i % 100), out[0][i]);
        /* One channel is given to every output */
        ASSERT_EQ(out[0][i], out[1][i]);
    }

    run.clip->setSamples(MakeSamples(sound));
    run.play(1);
    run.push("play", ParamSet::kEvent_Set, 0);
    const Signal end = run.play(2);
    for (int i = 1; i < 2 * kBlock; i++) {
        ASSERT_LE(end[0][i], end[0][i - 1]);
        ASSERT_LE(end[0][i - 1] - end[0][i], 0.01f) << "A click";
    }
    EXPECT_EQ(0.f, end[0].back());
    EXPECT_FALSE(run.clip->isPlaying());
}

/* Another rate, another speed : the same sine, at the pitch it has to have */
TEST(Clip, SpeedAndRate)
{
    const double pi = 3.14159265358979323846;
    Signal sine(1, std::vector<float>(44100));
    for (size_t i = 0; i < sine[0].size(); i++) {
        sine[0][i] = static_cast<float>(sin(2 * pi * 441 * i / 44100));
    }
    ClipRun run;
    run.clip->setSamples(MakeSamples(sine, 44100));
    run.push("speed", ParamSet::kEvent_Set, 2);
    run.push("position", ParamSet::kEvent_Set, 0.25f);
    run.push("play", ParamSet::kEvent_Set, 1);
    const Signal out = run.play(16);
    const double phase = 2 * pi * 441 * 0.25;
    for (size_t i = 0; i < out[0].size(); i++) {
        ASSERT_NEAR(sin(phase + 2 * pi * 882 * i / 48000), out[0][i], 2e-3) << i;
    }
    EXPECT_NEAR(0.25 + 2 * 16 * kBlock / 48000., run.kernel->getMeter(run.kernel->findMeter("position")), 1e-3);
}

/* Bypassed, a source gives nothing, and one without samples too */
TEST(Clip, Silence)
{
    ClipRun run;
    run.push("play", ParamSet::kEvent_Set, 1);
    EXPECT_EQ(0.f, run.play(1)[0][10]);
    run.clip->setSamples(MakeSamples(Noise(2, 5000)));
    EXPECT_NE(0.f, run.play(1)[0][10]);
    run.push("bypass", ParamSet::kEvent_Set, 1);
    run.play(8);
    EXPECT_EQ(0.f, run.play(1)[0][10]);
    run.clip->setSamples(nullptr);
    run.play(1);
    EXPECT_FALSE(run.clip->isPlaying());
}

TEST(Spectrum, Decibels)
{
    std::vector<float> x;
    for (float g = 2e-10f; g < 1e3f; g *= 1.0037f) {
        x.push_back(g);
    }
    std::vector<float> db = x;
    DSP::GainsToDb(db.data(), static_cast<int>(db.size()));
    for (size_t i = 0; i < x.size(); i++) {
        ASSERT_NEAR(20 * log10(static_cast<double>(x[i])), db[i], 1e-4) << x[i];
    }
    float none[] = { 0, 1e-12f, -1, 1 };
    DSP::GainsToDb(none, 4);
    EXPECT_EQ(-200.f, none[0]);
    EXPECT_EQ(-200.f, none[1]);
    EXPECT_EQ(-200.f, none[2]);
    EXPECT_NEAR(0, none[3], 1e-6);
}

/* One thread makes them, the other one always reads one that is whole, and the last one in the end */
TEST(Spectrum, KeptForAnotherThread)
{
    const int kBins = 64;
    DSP::KeptSpectrum kept(kBins, -1, 0);
    std::atomic<bool> ended{ false };
    float out[kBins];
    EXPECT_FALSE(kept.read(out));

    std::thread writer([&]() {
        for (int i = 1; i <= 20000; i++) {
            std::fill_n(kept.input(), kBins * 2, 0.f);
            /* An impulse in the middle, where the window is 1 : the same magnitude everywhere */
            kept.input()[kBins] = static_cast<float>(i);
            kept.update();
        }
        ended = true;
    });
    float last = -300;
    int torn = 0, back = 0;
    for (bool more = true; more;) {
        more = !ended;
        if (kept.read(out)) {
            torn += *std::max_element(out, out + kBins) - *std::min_element(out, out + kBins) > 1e-3f;
            back += out[5] < last - 1e-3f;
            last = out[5];
        }
    }
    writer.join();
    EXPECT_EQ(0, torn);
    EXPECT_EQ(0, back);
    EXPECT_NEAR(DSP::GainToDb(20000 * 2.f / (0.35875f * kBins * 2)), last, 1e-2);
}

TEST(ParamSet, Events)
{
    ParamSet params;
    const int a = params.add("a", 0, -10, 10, 100), b = params.add("b", 1, 0, 2, 0);
    EXPECT_EQ(2, params.count());
    EXPECT_EQ(b, params.find("b"));
    EXPECT_EQ(-1, params.find("c"));
    EXPECT_FALSE(params.push(2, ParamSet::kEvent_Set, 0, 0, 0));
    EXPECT_FALSE(params.push(a, ParamSet::kEvent_Set, NAN, 0, 0));

    /* Before the first block a value is taken at once, then it glides over 100 samples */
    params.push(a, ParamSet::kEvent_Set, 4, 0, 0);
    std::vector<float> v = Follow(params, a, 0, 1, 64);
    EXPECT_EQ(4, v[0]);
    params.push(a, ParamSet::kEvent_Set, 5, 0, 0);
    v = Follow(params, a, 64, 2, 64);
    EXPECT_NEAR(4.01, v[0], 1e-4);
    EXPECT_NEAR(4.5, v[49], 1e-4);
    EXPECT_EQ(5, v[99]);
    EXPECT_EQ(5, v[127]);

    /* At its sample, out of order, over its range, and a ramp across blocks */
    std::vector<int> changes;
    params.push(a, ParamSet::kEvent_Ramp, -2, 260, 360);
    params.push(a, ParamSet::kEvent_SetAt, 99, 200, 200);
    params.push(b, ParamSet::kEvent_SetAt, 2, 201, 201);
    v = Follow(params, a, 192, 4, 64, &changes);
    EXPECT_EQ(5, v[7]);
    EXPECT_EQ(10, v[8]);
    EXPECT_EQ(10, v[67]);
    EXPECT_NEAR(10 - 0.12, v[68], 1e-4);
    EXPECT_NEAR(4, v[68 + 49], 1e-3);
    EXPECT_EQ(-2, v[68 + 99]);
    EXPECT_EQ(2, params[b].cur);
    EXPECT_EQ((std::vector<int>{ a, b, a }), changes);

    /* Cancelled : the ones to come go, the ramp under way stops */
    params.push(a, ParamSet::kEvent_Ramp, 8, 448, 548);
    params.push(a, ParamSet::kEvent_SetAt, 1, 600, 600);
    Follow(params, a, 448, 1, 50);
    params.push(a, ParamSet::kEvent_Cancel, 0, 0, 0);
    v = Follow(params, a, 498, 3, 64);
    EXPECT_NEAR(3, v[0], 1e-3);
    EXPECT_EQ(v[0], v[191]);

    /* Nothing reads the ring : it fills, and takes events again once it's read */
    for (int i = 0; i < ParamSet::kRingSize; i++) {
        ASSERT_TRUE(params.push(a, ParamSet::kEvent_SetAt, 1, 1000, 1000)) << i;
    }
    EXPECT_FALSE(params.push(a, ParamSet::kEvent_SetAt, 1, 1000, 1000));
    params.begin();
    params.end();
    EXPECT_TRUE(params.push(a, ParamSet::kEvent_SetAt, 1, 1000, 1000));
}
// }}}

// {{{ The clock of an output that doesn't tell what it plays
/* How far the clock is from the device at worst, in ms, from |settled| on. Its calls are late as late(n) says */
template <typename Late>
static double WorstOf(double ppm, int block, int burst, double settled, Late late)
{
    DSP::DeviceClock clock;
    const double rate = 48000, real = rate * (1 + ppm * 1e-6);
    int64_t taken = 0, frames;
    double time, worst = 0, offset = 0;
    bool known = false;
    EXPECT_FALSE(clock.read(&frames, &time));
    for (int n = 0; taken < rate * 20; n++) {
        /* Calls for the frames played, |burst| blocks together */
        const double due = 1000 + taken / real;
        for (int i = 0; i < burst; i++) {
            taken += block;
            clock.took(block, due + late(n), rate);
        }
        EXPECT_TRUE(clock.read(&frames, &time));
        EXPECT_EQ(taken, frames);
        if (due > 1000 + settled) {
            /* A constant doesn't matter */
            const double error = time - (1000 + frames / real);
            if (!known) {
                offset = error;
                known  = true;
            }
            worst = std::max(worst, std::fabs(error - offset));
        }
    }
    return worst * 1000;
}

TEST(DeviceClock, FollowsTheDevice)
{
    uint32_t seed = 1;
    auto random   = [&seed]() {
        seed = seed * 1103515245 + 12345;
        return (seed >> 16) / 65536.0;
    };
    /* On time, in bursts, late by up to 3 ms one call in four on time, on another clock than the system */
    EXPECT_LT(WorstOf(0, 480, 1, 0, [](int) { return 0; }), 0.001);
    EXPECT_LT(WorstOf(0, 512, 4, 0, [](int) { return 0; }), 0.01);
    EXPECT_LT(WorstOf(0, 480, 1, 1, [&](int n) { return n % 4 ? random() * 0.003 : 0; }), 0.02);
    EXPECT_LT(WorstOf(80, 480, 1, 1, [&](int n) { return n % 4 ? random() * 0.003 : 0; }), 0.02);
    EXPECT_LT(WorstOf(-80, 480, 1, 1, [&](int n) { return n % 4 ? random() * 0.003 : 0; }), 0.02);
    /* The device took a block, then started 40 ms later : right after a second */
    EXPECT_LT(WorstOf(0, 480, 1, 1.1, [](int n) { return n ? 0.04 : 0; }), 0.01);
    /* Paused for a second */
    EXPECT_LT(WorstOf(0, 480, 1, 6, [](int n) { return n > 500 ? 1 : 0; }), 0.01);
}
// }}}

// {{{ Peaks
namespace {

float PeakOf(const DSP::Peaks::Level &level, int channel, size_t i)
{
    return level.floats.empty() ? level.ints[channel][i] / 32768.f : level.floats[channel][i];
}

/* Each pair has the minimum and the maximum of its samples, exactly or rounded outwards */
void CheckPeaks(DSP::Peaks &peaks, const Signal &sound)
{
    const int64_t length = static_cast<int64_t>(sound[0].size());
    const bool exact     = peaks.options().type == DSP::Peaks::kType_Float;
    const float step     = exact ? 0 : 1 / 32768.f;
    int64_t samples      = peaks.options().first;
    ASSERT_EQ(length, peaks.frames());
    for (const auto &level : peaks.levels()) {
        ASSERT_EQ(samples, level.samples);
        ASSERT_EQ(static_cast<size_t>((length + samples - 1) / samples), level.pairs);
        for (size_t ch = 0; ch < sound.size(); ch++) {
            ASSERT_EQ(level.pairs * 2, exact ? level.floats[ch].size() : level.ints[ch].size());
            for (size_t i = 0; i < level.pairs; i++) {
                const auto from  = sound[ch].begin() + i * samples;
                const auto to    = sound[ch].begin() + std::min<int64_t>(length, (i + 1) * samples);
                const auto range = std::minmax_element(from, to);
                const float min = PeakOf(level, static_cast<int>(ch), i * 2);
                const float max = PeakOf(level, static_cast<int>(ch), i * 2 + 1);
                ASSERT_LE(min, *range.first);
                ASSERT_GE(max, *range.second);
                ASSERT_LE(*range.first - min, step);
                ASSERT_LE(max - *range.second, step);
            }
        }
        samples *= peaks.options().factor;
    }
    ASSERT_LE(peaks.levels().back().pairs, 1u);
}

} // namespace

TEST(Peaks, HaveEverySample)
{
    for (int length : { 0, 1, 63, 64, 65, 20000 }) {
        const Signal sound = Noise(2, length);
        for (int first : { 1, 4, 64, 100 }) {
            for (auto type : { DSP::Peaks::kType_Int16, DSP::Peaks::kType_Float }) {
                DSP::Peaks::Options options;
                options.first  = first;
                options.factor = first == 100 ? 3 : 4;
                options.type   = type;
                DSP::Peaks peaks(2, options, length / 2);
                /* As a decoder gives them */
                const int sizes[] = { 1, 1152, 17, 4096, 64 };
                for (int at = 0, i = 0; at < length; i++) {
                    const int n       = std::min(sizes[i % 5], length - at);
                    const float *in[] = { sound[0].data() + at, sound[1].data() + at };
                    peaks.add(in, n);
                    at += n;
                }
                peaks.finish();
                CheckPeaks(peaks, sound);
            }
        }
    }
}

TEST(Peaks, StrangeSamples)
{
    std::vector<float> sound(64 * 3, NAN);
    sound[70]         = 0.25f;
    sound[130]        = 7;
    sound[131]        = -INFINITY;
    const float *in[] = { sound.data() };
    DSP::Peaks peaks(1, DSP::Peaks::Options());
    peaks.add(in, sound.size());
    peaks.finish();
    EXPECT_EQ((std::vector<int16_t>{ 0, 0, 8192, 8192, -32768, 32767 }), peaks.levels()[0].ints[0]);
    EXPECT_EQ((std::vector<int16_t>{ -32768, 32767 }), peaks.levels()[1].ints[0]);

    DSP::Peaks::Options options;
    options.factor = 1;
    EXPECT_FALSE(DSP::Peaks::IsValid(options));
    options.factor = 2;
    options.first  = 0;
    EXPECT_FALSE(DSP::Peaks::IsValid(options));
}

TEST(Peaks, Files)
{
    const char *path   = "./peaks-test.peaks";
    const Signal sound = Noise(2, 50001);
    const float *in[]  = { sound[0].data(), sound[1].data() };
    for (auto type : { DSP::Peaks::kType_Int16, DSP::Peaks::kType_Float }) {
        DSP::Peaks::Options options;
        options.type = type;
        DSP::Peaks peaks(2, options);
        peaks.add(in, sound[0].size());
        peaks.finish();
        ASSERT_TRUE(peaks.write(path, "a sound", 44100));
        /* Again, over the one that is there */
        ASSERT_TRUE(peaks.write(path, "a sound", 44100));

        int64_t tag = 0;
        std::unique_ptr<DSP::Peaks> read(DSP::Peaks::Read(path, "a sound", options, &tag));
        ASSERT_TRUE(read);
        EXPECT_EQ(44100, tag);
        CheckPeaks(*read, sound);

        /* Of another sound, with other options, or no file */
        DSP::Peaks::Options other = options;
        other.first               = 32;
        EXPECT_EQ(nullptr, DSP::Peaks::Read(path, "b sound", options, &tag));
        EXPECT_EQ(nullptr, DSP::Peaks::Read(path, "a sound", other, &tag));
        EXPECT_EQ(nullptr, DSP::Peaks::Read("./no-such.peaks", "a sound", options, &tag));

        /* Damaged, then cut */
        FILE *file = fopen(path, "r+b");
        ASSERT_TRUE(file);
        fseek(file, 1000, SEEK_SET);
        const int byte = fgetc(file);
        fseek(file, 1000, SEEK_SET);
        fputc(byte ^ 1, file);
        fclose(file);
        EXPECT_EQ(nullptr, DSP::Peaks::Read(path, "a sound", options, &tag));
        file = fopen(path, "wb");
        ASSERT_TRUE(file);
        fputs("NDMPEAK1", file);
        fclose(file);
        EXPECT_EQ(nullptr, DSP::Peaks::Read(path, "a sound", options, &tag));
    }
    remove(path);
}
// }}}
