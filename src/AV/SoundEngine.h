/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_soundengine_h__
#define av_soundengine_h__

#include <stdint.h>

#include <memory>
#include <vector>

namespace Nidium {
namespace AV {

/*
    The numbers of a patch, a voice of the synthesizer : X(name, default). Their order is the one of PATCH
    in SoundCore.js.
*/
#define NIDIUM_SOUND_PATCH_KEYS(X)                                                                 \
    X(kind, 0) X(wave, 2) X(pw, 0.5) X(uni, 1) X(spread, 12) X(wave2, 2) X(mix2, 0) X(semi2, 0)    \
    X(det2, 0) X(sub, 0) X(noise, 0) X(color, 0) X(level, 1) X(cratio, 1) X(ratio1, 1)             \
    X(index1, 0) X(fb, 0) X(ratio2, 1) X(index2, 0) X(idxEnv, 0) X(table, 0) X(pos, 0) X(ft, 1)    \
    X(cut, 20000) X(res, 0.707) X(envAmt, 0) X(key, 0) X(drive, 0) X(a, 0.005) X(d, 0.1) X(s, 1)   \
    X(r, 0.1) X(fa, 0.005) X(fd, 0.2) X(fs, 0) X(fr, 0.2) X(pEnv, 0) X(pDec, 0.05) X(l1r, 5)       \
    X(l1w, 0) X(l1d, 0) X(l2r, 0.3) X(l2w, 0) X(l2d, 0) X(gain, 0.5) X(pan, 0) X(rev, 0) X(del, 0) \
    X(cho, 0) X(bus, 0) X(dur, 0)

/* The numbers the sounds, the loops, the ambiences and the scores take */
#define NIDIUM_SOUND_PARAM_KEYS(X)                                                                 \
    X(intensity) X(size) X(pitch) X(decay) X(dur) X(note) X(count) X(vel) X(strum) X(severity)     \
    X(gain) X(pan) X(rev) X(del) X(cho) X(x) X(y) X(z) X(maxDistance) X(fade) X(level) X(seed)     \
    X(rpm) X(load) X(whine) X(density) X(jitter) X(pos) X(posJitter) X(spread) X(speed) X(slip)    \
    X(freq) X(buzz) X(motion) X(flow) X(splash) X(kind) X(mode) X(period) X(tone)

/* What the listener takes */
#define NIDIUM_SOUND_LISTENER_KEYS(X)                                                              \
    X(x) X(y) X(z) X(fx) X(fy) X(fz) X(rx) X(ry) X(rz) X(unit) X(ref) X(rolloff) X(air) X(doppler) \
    X(ux) X(uy) X(uz)

/*
    The procedural sound engine : voices, resonators, noises, engines, grains, ambiences and scores, mixed on
    four buses with a chorus, a delay and a reverb, then a compressor and a limiter.

    It's src/Embed/lib/SoundCore.js, function by function, in the same order, with the same numbers : the
    same commands give the same samples, which is what tests/jsunittest/AV/Sound.js checks. That file
    stays the reference (tools/sound/render.js renders with it) and is what plays where this one isn't built :
    change both. What is computed as a double there is one here, what is stored in a Float32Array is a float.

    One thread at a time : the one that makes the audio blocks gives the commands and calls process(), which
    allocates nothing and takes no lock. What JS has no limit for has one here (kMaxLoops...).
*/
class SoundEngine
{
public:
#define X(name, value) kPatch_##name,
    enum PatchKey { NIDIUM_SOUND_PATCH_KEYS(X) kPatch_Count };
#undef X
#define X(name) kParam_##name,
    enum ParamKey { NIDIUM_SOUND_PARAM_KEYS(X) kParam_Count };
#undef X
#define X(name) kListener_##name,
    enum ListenerKey { NIDIUM_SOUND_LISTENER_KEYS(X) kListener_Count };
#undef X

    /* The effects of the "fx" command, and the most numbers one of them has */
    enum Effect { kEffect_Reverb, kEffect_Delay, kEffect_Chorus, kEffect_Master, kEffect_Count };
    static const int kMaxEffectKeys = 12;

    /* Loops, waiting events and patches there can be at once : what comes after is ignored */
    static const int kMaxLoops   = 128;
    static const int kMaxEvents  = 1024;
    static const int kMaxPatches = 256;
    /* Modulations of a patch */
    static const int kMaxMods = 16;
    /* An id that names nothing */
    static const int kNone = -1;

    /* Some numbers among N, known by their key */
    template <int N>
    struct Values
    {
        static_assert(N <= 64, "One bit per key");

        struct Item
        {
            int key;
            double value;
        };

        uint64_t mask = 0;
        double v[N];

        Values() = default;
        Values(std::initializer_list<Item> items)
        {
            for (const Item &item : items) {
                this->set(item.key, item.value);
            }
        }
        void set(int key, double value)
        {
            v[key] = value;
            mask |= uint64_t(1) << key;
        }
        bool has(int key) const
        {
            return (mask >> key) & 1;
        }
        double get(int key, double byDefault) const
        {
            return this->has(key) ? v[key] : byDefault;
        }
        /* Object.assign() */
        void merge(const Values &other)
        {
            for (int i = 0; i < N; i++) {
                if (other.has(i)) {
                    this->set(i, other.v[i]);
                }
            }
        }
    };

    /* What a note changes of its patch */
    typedef Values<kPatch_Count> Overrides;

    /* What a command says of a sound (its |p|) */
    struct Params : public Values<kParam_Count>
    {
        using Values<kParam_Count>::Values;

        /* MaterialId(), MotorId(), GrainId(), PatchId() : what isn't given is kNone, or 0 for the patch */
        int material   = kNone;
        int motor      = kNone;
        int grains     = kNone;
        uint64_t patch = 0;
        /* A bus, kNone when it isn't given */
        int bus = kNone;
        /* |x|, |y| or |z| is given, a number or not */
        bool placed = false;
        /* |on| and |doppler| are false */
        bool off       = false;
        bool noDoppler = false;

        void assign(const Params &other);
    };

    /* A MIDI number, or a frequency */
    struct Note
    {
        double value = 0;
        bool isFrequency = false;
    };

    struct Mod
    {
        int source      = 0;
        int destination = 0;
        float amount    = 0;
    };

    struct Patch
    {
        uint64_t id = 0;
        double v[kPatch_Count];
        int modCount = 0;
        Mod mods[kMaxMods];

        /* The defaults */
        Patch();
    };

    /* The name an application gives to a loop. As in JS, the ones that are integers come first, in order */
    struct Id
    {
        uint64_t hash  = 0;
        uint32_t index = UINT32_MAX;

        Id() = default;
        explicit Id(const char *name);
        bool operator==(const Id &other) const
        {
            return hash == other.hash;
        }
    };

    enum Op
    {
        kOp_None, kOp_Hit, kOp_Loop, kOp_Set, kOp_Stop, kOp_Ambience, kOp_Score, kOp_Listener, kOp_Note,
        kOp_Bus, kOp_Master, kOp_Duck, kOp_Effect, kOp_Patch, kOp_Cues, kOp_Sync, kOp_Seed, kOp_StopAll,
        kOp_Panic
    };

    struct Timeline;

    /* One command, with what the op it has reads. The numbers are finite, or NaN when they aren't given */
    struct Command
    {
        Op op = kOp_None;
        /* A hit, a loop, an ambience, a score, a bus or an effect : HitId()... */
        int name = kNone;
        Id id;
        uint64_t patch = 0;
        Note note;
        bool hasNote = false;
        double vel, dur, level, fade, gain, amount, time, tolerance;
        int32_t seed = 0;
        bool playing = true;
        std::unique_ptr<Params> p;
        /* The |ov| of a note, or of the |p| of the "note" and "chord" hits */
        std::unique_ptr<Overrides> ov;
        std::unique_ptr<std::vector<Note>> notes;
        std::unique_ptr<Values<kListener_Count>> listener;
        std::unique_ptr<Values<kMaxEffectKeys>> effect;
        std::unique_ptr<Patch> def;
        std::unique_ptr<Timeline> timeline;

        Command();
        Command(Command &&other) noexcept;
        Command &operator=(Command &&other) noexcept;
        ~Command();
    };

    struct Cue
    {
        double time = 0;
        Command command;
    };

    /* The cues of the "cues" command, with the memory a seek needs */
    struct Timeline
    {
        struct Loop
        {
            Id id;
            int name;
            Params p;
        };

        std::vector<Cue> cues;
        std::vector<std::pair<int, const Command *>> states;
        std::vector<Loop> loops;
        std::vector<const Cue *> held;

        /* Sorts the cues, and allocates */
        void prepare();
    };

    struct Options
    {
        int voices   = 0;
        int modal    = 0;
        int spatial  = 0;
        int32_t seed = 0;
    };

    /* What happened since the last report */
    struct Meter
    {
        double time, peak, rms, bands[16];
        int voices, loops, panics;
        double reduction, limiting, blockMs, blockMaxMs, blockFrames, timeline, level;
        /* Null without a score */
        const char *score;
    };

    /* Computes its tables : some ten milliseconds */
    SoundEngine(double sampleRate, const Options &options);
    ~SoundEngine();
    SoundEngine(const SoundEngine &) = delete;
    SoundEngine &operator=(const SoundEngine &) = delete;

    /* Takes the timeline of a "cues" command */
    void run(Command &command);
    void process(float *left, float *right, int frames);
    void meter(Meter *report);

    double getSampleRate() const;
    /* Seconds since the engine started */
    double getTime() const;
    /* Samples between a sound and its output : the limiter looks ahead */
    int getLatency() const;

    /* {{{ Names, for who makes the commands. kNone (0 for a patch) for what doesn't exist */
    enum NameList { kNames_Hits, kNames_Loops, kNames_Ambiences, kNames_Scores, kNames_Patches, kNames_Materials };
    /* Ends with a null pointer. The patches are the ones of the engine */
    static const char *const *Names(NameList list);

    static int HitId(const char *name);
    static int LoopId(const char *name);
    static int AmbienceId(const char *name);
    static int ScoreId(const char *name);
    static int MaterialId(const char *name);
    static int MotorId(const char *name);
    static int GrainId(const char *name);
    static int BusId(const char *name);
    static int EffectId(const char *name);
    static int EffectKeyId(int effect, const char *name);
    static int PatchKeyId(const char *name);
    static int ParamKeyId(const char *name);
    static int ListenerKeyId(const char *name);
    static uint64_t PatchId(const char *name);
    /* The number a name stands for in a patch : { wave: "saw" }. 0 when it stands for nothing */
    static double PatchValue(int key, const char *name);
    static int ModSourceId(const char *name);
    static int ModDestinationId(const char *name);
    /* }}} */

private:
    struct State;
    std::unique_ptr<State> m_State;
};

} // namespace AV
} // namespace Nidium

#endif
