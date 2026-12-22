/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSSoundEngine.h"

#include <cmath>
#include <cstring>

#include "Binding/JSUtils.h"

using Nidium::AV::SoundEngine;

namespace Nidium {
namespace Binding {

// {{{ Commands
namespace {

typedef SoundEngine::Command Command;

/* The own properties of an object, one by one : read(name, value) */
template <typename F>
bool EachProperty(v8::Isolate *cx, v8::Local<v8::Value> value, F &&read)
{
    if (value.IsEmpty() || !value->IsObject()) {
        return true;
    }
    v8::Local<v8::Object> obj = value.As<v8::Object>();
    v8::Local<v8::Array> keys;
    if (!JSUtils::OwnKeys(cx, obj, &keys)) {
        return false;
    }
    for (uint32_t i = 0; i < keys->Length(); i++) {
        v8::HandleScope scope(cx);
        v8::Local<v8::Value> key, property;
        if (!JSUtils::GetElement(cx, keys, i, &key) || !JSUtils::GetProperty(cx, obj, key, &property)) {
            return false;
        }
        if (property->IsUndefined()) {
            continue;
        }
        JSAutoByteString name(cx, JSUtils::ToString(cx, key));
        if (!name.ptr() || !read(name.ptr(), property)) {
            return false;
        }
    }
    return true;
}

bool IsFinite(v8::Local<v8::Value> value, double *number)
{
    if (!value->IsNumber()) {
        return false;
    }
    *number = value.As<v8::Number>()->Value();
    return std::isfinite(*number);
}

/* What |find| gives for a name, kNone for what isn't a string */
int IdOf(v8::Isolate *cx, v8::Local<v8::Value> value, int (*find)(const char *))
{
    if (!value->IsString()) {
        return SoundEngine::kNone;
    }
    JSAutoByteString name(cx, value.As<v8::String>());
    return find(name.ptr());
}

uint64_t PatchOf(v8::Isolate *cx, v8::Local<v8::Value> value)
{
    if (!value->IsString() || value.As<v8::String>()->Length() == 0) {
        return 0;
    }
    JSAutoByteString name(cx, value.As<v8::String>());
    return SoundEngine::PatchId(name.ptr());
}

/* A bus by its name or its number : the first one for what doesn't exist */
int BusOf(v8::Isolate *cx, v8::Local<v8::Value> value)
{
    double number = 0;
    if (IsFinite(value, &number)) {
        return number >= 0 && number < 4 ? static_cast<int>(number) : 0;
    }
    return std::max(0, IdOf(cx, value, SoundEngine::BusId));
}

/* A number of a patch, which has names for some : { wave: "saw" } */
bool PatchValueOf(v8::Isolate *cx, int key, v8::Local<v8::Value> value, double *number)
{
    if (value->IsString()) {
        JSAutoByteString name(cx, value.As<v8::String>());
        *number = SoundEngine::PatchValue(key, name.ptr());
        return true;
    }
    if (value->IsBoolean()) {
        *number = value.As<v8::Boolean>()->Value();
        return true;
    }
    return IsFinite(value, number);
}

/* A MIDI number, or { f: Hz } */
bool ReadNote(v8::Isolate *cx, v8::Local<v8::Value> value, SoundEngine::Note *note, bool *given)
{
    *given            = IsFinite(value, &note->value);
    note->isFrequency = false;
    if (!*given && value->IsObject()) {
        v8::Local<v8::Value> frequency;
        if (!JSUtils::GetProperty(cx, value.As<v8::Object>(), "f", &frequency)) {
            return false;
        }
        *given = note->isFrequency = IsFinite(frequency, &note->value);
    }
    return true;
}

bool ReadOverrides(v8::Isolate *cx, v8::Local<v8::Value> value, std::unique_ptr<SoundEngine::Overrides> *out)
{
    if (!value->IsObject()) {
        return true;
    }
    out->reset(new SoundEngine::Overrides());
    return EachProperty(cx, value, [&](const char *name, v8::Local<v8::Value> v) {
        const int key = SoundEngine::PatchKeyId(name);
        double number;
        if (key != SoundEngine::kNone && PatchValueOf(cx, key, v, &number)) {
            (*out)->set(key, number);
        }
        return true;
    });
}

/* What a sound takes, and what goes with a note */
bool ReadParams(v8::Isolate *cx, v8::Local<v8::Value> value, Command *c)
{
    if (!value->IsObject()) {
        return true;
    }
    c->p.reset(new SoundEngine::Params());
    SoundEngine::Params &p = *c->p;

    return EachProperty(cx, value, [&](const char *name, v8::Local<v8::Value> v) {
        double number      = 0;
        const bool given   = IsFinite(v, &number);
        const bool invalid = v->IsNumber() && !given;

        if (!name[1] && name[0] >= 'x' && name[0] <= 'z' && !invalid) {
            p.placed = true;
        }
        if (strcmp(name, "bus") == 0) {
            if (!invalid) {
                p.bus = BusOf(cx, v);
            }
        } else if (given) {
            const int key = SoundEngine::ParamKeyId(name);
            if (key != SoundEngine::kNone) {
                p.set(key, number);
            }
        } else if (strcmp(name, "material") == 0) {
            p.material = IdOf(cx, v, SoundEngine::MaterialId);
        } else if (strcmp(name, "type") == 0) {
            p.motor = IdOf(cx, v, SoundEngine::MotorId);
        } else if (strcmp(name, "table") == 0) {
            p.grains = IdOf(cx, v, SoundEngine::GrainId);
        } else if (strcmp(name, "patch") == 0) {
            p.patch = PatchOf(cx, v);
        } else if (strcmp(name, "on") == 0) {
            p.off = v->IsFalse();
        } else if (strcmp(name, "doppler") == 0) {
            p.noDoppler = v->IsFalse();
        } else if (strcmp(name, "ov") == 0) {
            return ReadOverrides(cx, v, &c->ov);
        } else if (strcmp(name, "notes") == 0 && v->IsArray()) {
            c->notes.reset(new std::vector<SoundEngine::Note>());
            const uint32_t count = std::min(v.As<v8::Array>()->Length(), 128u);
            for (uint32_t i = 0; i < count; i++) {
                v8::Local<v8::Value> item;
                SoundEngine::Note note;
                bool isNote;
                if (!JSUtils::GetElement(cx, v.As<v8::Object>(), i, &item) || !ReadNote(cx, item, &note, &isNote)) {
                    return false;
                }
                if (isNote) {
                    c->notes->push_back(note);
                }
            }
        }
        return true;
    });
}

/* { wave: "saw", cut: 800, mod: [["lfo1", "pitch", 0.1]] } */
bool ReadPatch(v8::Isolate *cx, v8::Local<v8::Value> value, SoundEngine::Patch *patch)
{
    return EachProperty(cx, value, [&](const char *name, v8::Local<v8::Value> v) {
        const int key = SoundEngine::PatchKeyId(name);
        double number;
        if (key != SoundEngine::kNone) {
            if (PatchValueOf(cx, key, v, &number)) {
                patch->v[key] = number;
            }
            return true;
        }
        if (strcmp(name, "mod") != 0 || !v->IsArray()) {
            return true;
        }
        const uint32_t count = v.As<v8::Array>()->Length();
        if (count > static_cast<uint32_t>(SoundEngine::kMaxMods)) {
            JSUtils::ReportWarning(cx, "Sound : a patch has %d modulations at most", SoundEngine::kMaxMods);
        }
        for (uint32_t i = 0; i < count && patch->modCount < SoundEngine::kMaxMods; i++) {
            v8::Local<v8::Value> item, parts[3];
            if (!JSUtils::GetElement(cx, v.As<v8::Object>(), i, &item)) {
                return false;
            }
            if (!item->IsObject()) {
                continue;
            }
            for (uint32_t k = 0; k < 3; k++) {
                if (!JSUtils::GetElement(cx, item.As<v8::Object>(), k, &parts[k])) {
                    return false;
                }
            }
            if (IsFinite(parts[2], &number)) {
                SoundEngine::Mod &mod = patch->mods[patch->modCount++];
                mod.source            = std::max(0, IdOf(cx, parts[0], SoundEngine::ModSourceId));
                mod.destination       = std::max(0, IdOf(cx, parts[1], SoundEngine::ModDestinationId));
                mod.amount            = static_cast<float>(number);
            }
        }
        return true;
    });
}

bool ReadCues(v8::Isolate *cx, v8::Local<v8::Value> list, SoundEngine::Timeline *timeline)
{
    if (!list->IsArray()) {
        return true;
    }
    const uint32_t count = list.As<v8::Array>()->Length();
    for (uint32_t i = 0; i < count; i++) {
        v8::HandleScope scope(cx);
        v8::Local<v8::Value> item, t, c;
        double time;
        if (!JSUtils::GetElement(cx, list.As<v8::Object>(), i, &item)) {
            return false;
        }
        if (!item->IsObject()) {
            continue;
        }
        if (!JSUtils::GetProperty(cx, item.As<v8::Object>(), "t", &t)
            || !JSUtils::GetProperty(cx, item.As<v8::Object>(), "c", &c)) {
            return false;
        }
        std::vector<Command> commands;
        if (!IsFinite(t, &time)) {
            continue;
        }
        if (!SoundJS::ReadCommands(cx, c, &commands)) {
            return false;
        }
        for (Command &command : commands) {
            /* A timeline that replaces the timeline it's in : no */
            if (command.op != SoundEngine::kOp_Cues) {
                timeline->cues.push_back({ time, std::move(command) });
            }
        }
    }
    timeline->prepare();
    return true;
}

bool ReadCommand(v8::Isolate *cx, v8::Local<v8::Object> obj, std::vector<Command> *commands)
{
    static const struct
    {
        const char *name;
        SoundEngine::Op op;
        int (*find)(const char *);
    } OPS[] = {
        { "hit", SoundEngine::kOp_Hit, SoundEngine::HitId },
        { "loop", SoundEngine::kOp_Loop, SoundEngine::LoopId },
        { "set", SoundEngine::kOp_Set, nullptr },
        { "stop", SoundEngine::kOp_Stop, nullptr },
        { "amb", SoundEngine::kOp_Ambience, SoundEngine::AmbienceId },
        { "score", SoundEngine::kOp_Score, SoundEngine::ScoreId },
        { "listener", SoundEngine::kOp_Listener, nullptr },
        { "note", SoundEngine::kOp_Note, nullptr },
        { "bus", SoundEngine::kOp_Bus, SoundEngine::BusId },
        { "master", SoundEngine::kOp_Master, nullptr },
        { "duck", SoundEngine::kOp_Duck, nullptr },
        { "fx", SoundEngine::kOp_Effect, SoundEngine::EffectId },
        { "patch", SoundEngine::kOp_Patch, nullptr },
        { "cues", SoundEngine::kOp_Cues, nullptr },
        { "sync", SoundEngine::kOp_Sync, nullptr },
        { "seed", SoundEngine::kOp_Seed, nullptr },
        { "stopAll", SoundEngine::kOp_StopAll, nullptr },
        { "panic", SoundEngine::kOp_Panic, nullptr },
    };

    v8::Local<v8::Value> op, name, params, list;
    if (!JSUtils::GetProperty(cx, obj, "op", &op)) {
        return false;
    }
    if (!op->IsString()) {
        return true;
    }
    JSAutoByteString opName(cx, op.As<v8::String>());

    if (strcmp(opName.ptr(), "batch") == 0) {
        return JSUtils::GetProperty(cx, obj, "list", &list) && SoundJS::ReadCommands(cx, list, commands);
    }

    Command c;
    for (const auto &known : OPS) {
        if (strcmp(known.name, opName.ptr()) != 0) {
            continue;
        }
        c.op = known.op;
        if (!JSUtils::GetProperty(cx, obj, "name", &name) || !JSUtils::GetProperty(cx, obj, "p", &params)) {
            return false;
        }
        if (known.find) {
            c.name = IdOf(cx, name, known.find);
        }
    }

    /* The other fields of a command, whatever its op : each one means the same everywhere */
    const struct
    {
        const char *name;
        double *value;
    } NUMBERS[] = { { "vel", &c.vel },   { "dur", &c.dur },       { "level", &c.level }, { "fade", &c.fade },
                    { "gain", &c.gain }, { "amount", &c.amount }, { "t", &c.time },      { "tolerance", &c.tolerance } };
    auto readNumbers = [&]() {
        for (const auto &number : NUMBERS) {
            v8::Local<v8::Value> value;
            if (!JSUtils::GetProperty(cx, obj, number.name, &value)) {
                return false;
            }
            if (value->IsNumber()) {
                *number.value = value.As<v8::Number>()->Value();
            }
        }
        return true;
    };

    v8::Local<v8::Value> value;
    switch (c.op) {
        case SoundEngine::kOp_None:
            return true;
        case SoundEngine::kOp_Loop:
        case SoundEngine::kOp_Set:
        case SoundEngine::kOp_Stop: {
            if (!JSUtils::GetProperty(cx, obj, "id", &value)) {
                return false;
            }
            JSAutoByteString id(cx, JSUtils::ToString(cx, value));
            if (!id.ptr()) {
                return false;
            }
            c.id = SoundEngine::Id(id.ptr());
            if (!ReadParams(cx, params, &c) || (c.op == SoundEngine::kOp_Stop && !readNumbers())) {
                return false;
            }
            break;
        }
        case SoundEngine::kOp_Hit:
        case SoundEngine::kOp_Ambience:
            if (!ReadParams(cx, params, &c)) {
                return false;
            }
            break;
        case SoundEngine::kOp_Score:
        case SoundEngine::kOp_Bus:
        case SoundEngine::kOp_Master:
        case SoundEngine::kOp_Duck:
        case SoundEngine::kOp_StopAll:
            if (!ReadParams(cx, params, &c) || !readNumbers()) {
                return false;
            }
            break;
        case SoundEngine::kOp_Listener:
            c.listener.reset(new SoundEngine::Values<SoundEngine::kListener_Count>());
            if (!EachProperty(cx, params, [&](const char *key, v8::Local<v8::Value> v) {
                    const int id = SoundEngine::ListenerKeyId(key);
                    double number;
                    if (id != SoundEngine::kNone && IsFinite(v, &number)) {
                        c.listener->set(id, number);
                    }
                    return true;
                })) {
                return false;
            }
            break;
        case SoundEngine::kOp_Effect:
            c.effect.reset(new SoundEngine::Values<SoundEngine::kMaxEffectKeys>());
            if (!EachProperty(cx, params, [&](const char *key, v8::Local<v8::Value> v) {
                    const int id = SoundEngine::EffectKeyId(c.name, key);
                    double number;
                    if (id != SoundEngine::kNone && IsFinite(v, &number)) {
                        c.effect->set(id, number);
                    }
                    return true;
                })) {
                return false;
            }
            break;
        case SoundEngine::kOp_Note:
            /* The |ov| of the command, not the one of its |p| */
            if (!ReadParams(cx, params, &c)) {
                return false;
            }
            c.ov.reset();
            if (!JSUtils::GetProperty(cx, obj, "ov", &value) || !ReadOverrides(cx, value, &c.ov)
                || !JSUtils::GetProperty(cx, obj, "note", &value) || !ReadNote(cx, value, &c.note, &c.hasNote)
                || !JSUtils::GetProperty(cx, obj, "patch", &value) || !readNumbers()) {
                return false;
            }
            c.patch = PatchOf(cx, value);
            break;
        case SoundEngine::kOp_Patch:
            if (!JSUtils::GetProperty(cx, obj, "def", &value)) {
                return false;
            }
            if (!value->IsObject() || !name->IsString()) {
                return true;
            }
            c.def.reset(new SoundEngine::Patch());
            c.def->id = PatchOf(cx, name);
            if (!ReadPatch(cx, value, c.def.get())) {
                return false;
            }
            break;
        case SoundEngine::kOp_Cues:
            c.timeline.reset(new SoundEngine::Timeline());
            if (!JSUtils::GetProperty(cx, obj, "list", &list) || !ReadCues(cx, list, c.timeline.get())) {
                return false;
            }
            break;
        case SoundEngine::kOp_Sync:
            if (!JSUtils::GetProperty(cx, obj, "playing", &value) || !readNumbers()) {
                return false;
            }
            c.playing = !value->IsFalse();
            break;
        case SoundEngine::kOp_Seed:
            if (!JSUtils::GetProperty(cx, obj, "seed", &value) || !JSUtils::ToInt32(cx, value, &c.seed)) {
                return false;
            }
            break;
        case SoundEngine::kOp_Panic:
            break;
    }

    for (double *number : { &c.gain, &c.amount, &c.time }) {
        if (std::isinf(*number)) {
            *number = NAN;
        }
    }
    commands->push_back(std::move(c));

    return true;
}

} // namespace

bool SoundJS::ReadCommands(v8::Isolate *cx, v8::Local<v8::Value> value, std::vector<Command> *commands)
{
    if (value->IsArray()) {
        const uint32_t count = value.As<v8::Array>()->Length();
        for (uint32_t i = 0; i < count; i++) {
            v8::HandleScope scope(cx);
            v8::Local<v8::Value> item;
            if (!JSUtils::GetElement(cx, value.As<v8::Object>(), i, &item)) {
                return false;
            }
            if (item->IsObject() && !ReadCommand(cx, item.As<v8::Object>(), commands)) {
                return false;
            }
        }
        return true;
    }
    return !value->IsObject() || ReadCommand(cx, value.As<v8::Object>(), commands);
}

bool SoundJS::ReadOptions(v8::Isolate *cx, v8::Local<v8::Value> value, SoundEngine::Options *options)
{
    return EachProperty(cx, value, [&](const char *name, v8::Local<v8::Value> v) {
        double number;
        if (!IsFinite(v, &number)) {
            return true;
        }
        /* More voices than anybody hears would only take memory */
        const int count = static_cast<int>(std::min(256., std::max(0., number)));
        if (strcmp(name, "voices") == 0) {
            options->voices = count;
        } else if (strcmp(name, "modal") == 0) {
            options->modal = count;
        } else if (strcmp(name, "spatial") == 0) {
            options->spatial = count;
        } else if (strcmp(name, "seed") == 0) {
            return JSUtils::ToInt32(cx, v, &options->seed);
        }
        return true;
    });
}
// }}}

// {{{ Reports
v8::Local<v8::Object> SoundJS::Names(v8::Isolate *cx)
{
    static const struct
    {
        const char *name;
        SoundEngine::NameList list;
    } LISTS[] = { { "hits", SoundEngine::kNames_Hits },     { "loops", SoundEngine::kNames_Loops },
                  { "ambiences", SoundEngine::kNames_Ambiences }, { "scores", SoundEngine::kNames_Scores },
                  { "patches", SoundEngine::kNames_Patches },     { "materials", SoundEngine::kNames_Materials } };

    JSObjectBuilder names(cx);
    for (const auto &entry : LISTS) {
        v8::Local<v8::Array> list = JSUtils::NewArray(cx);
        uint32_t i                = 0;
        for (const char *const *name = SoundEngine::Names(entry.list); *name; name++) {
            JSUtils::SetElement(cx, list, i++, JSUtils::NewString(cx, *name));
        }
        names.set(entry.name, list);
    }
    return names.obj();
}

v8::Local<v8::Object> SoundJS::Report(v8::Isolate *cx, const SoundEngine::Meter &m)
{
    v8::Local<v8::Array> bands = JSUtils::NewArray(cx);
    for (uint32_t i = 0; i < 16; i++) {
        JSUtils::SetElement(cx, bands, i, v8::Number::New(cx, m.bands[i]));
    }

    JSObjectBuilder report(cx);
    report.set("time", m.time);
    report.set("peak", m.peak);
    report.set("rms", m.rms);
    report.set("bands", bands);
    report.set("voices", m.voices);
    report.set("loops", m.loops);
    report.set("panics", m.panics);
    report.set("reduction", m.reduction);
    report.set("limiting", m.limiting);
    report.set("blockMs", m.blockMs);
    report.set("blockMaxMs", m.blockMaxMs);
    report.set("blockFrames", m.blockFrames);
    report.set("timeline", m.timeline);
    if (m.score) {
        report.set("score", m.score);
    } else {
        report.set("score", v8::Null(cx));
    }
    report.set("level", m.level);
    return report.obj();
}
// }}}

// {{{ JSSoundEngine
JSFunctionSpec *JSSoundEngine::ListMethods()
{
    static JSFunctionSpec funcs[] = { CLASSMAPPER_FN(JSSoundEngine, cmd, 1),
                                      CLASSMAPPER_FN(JSSoundEngine, process, 3),
                                      CLASSMAPPER_FN(JSSoundEngine, meter, 0),
                                      CLASSMAPPER_FN(JSSoundEngine, names, 0),
                                      CLASSMAPPER_FN(JSSoundEngine, time, 0),
                                      JS_FS_END };
    return funcs;
}

JSPropertySpec *JSSoundEngine::ListProperties()
{
    static JSPropertySpec props[] = { CLASSMAPPER_PROP_G(JSSoundEngine, sampleRate),
                                      CLASSMAPPER_PROP_G(JSSoundEngine, latency), JS_PS_END };
    return props;
}

JSSoundEngine *JSSoundEngine::Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj)
{
    double sampleRate = 0;
    SoundEngine::Options options;

    if (!IsFinite(args[0], &sampleRate) || sampleRate < 8000 || sampleRate > 384000) {
        JSUtils::ThrowRangeError(cx, "SoundEngine : a sample rate from 8000 to 384000");
        return nullptr;
    }
    if (!SoundJS::ReadOptions(cx, args[1], &options)) {
        return nullptr;
    }

    return new JSSoundEngine(sampleRate, options);
}

/* cmd(command) : a command of SoundCore.js, or a list of them */
bool JSSoundEngine::JS_cmd(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<Command> commands;

    if (!SoundJS::ReadCommands(cx, args[0], &commands)) {
        return false;
    }
    for (Command &command : commands) {
        m_Engine.run(command);
    }
    return true;
}

/* process(left, right, frames, offset) : renders in two Float32Array */
bool JSSoundEngine::JS_process(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t frames = 0, offset = 0;

    if (!JSUtils::ToInt32(cx, args[2], &frames) || !JSUtils::ToInt32(cx, args[3], &offset)) {
        return false;
    }
    if (!JSUtils::IsTypedArrayOf<float>(args[0]) || !JSUtils::IsTypedArrayOf<float>(args[1])) {
        return JSUtils::ThrowTypeError(cx, "SoundEngine.process(left, right, frames, offset) : two Float32Array");
    }

    size_t leftSize = 0, rightSize = 0;
    float *left  = JSUtils::TypedArrayData<float>(args[0], &leftSize);
    float *right = JSUtils::TypedArrayData<float>(args[1], &rightSize);
    if (frames < 0 || offset < 0 || static_cast<size_t>(frames) + offset > std::min(leftSize, rightSize)) {
        return JSUtils::ThrowRangeError(cx, "SoundEngine.process() : more frames than the arrays have");
    }
    if (frames > 0) {
        m_Engine.process(left + offset, right + offset, frames);
    }
    return true;
}

bool JSSoundEngine::JS_meter(v8::Isolate *cx, JSCallArgs &args)
{
    SoundEngine::Meter meter;
    m_Engine.meter(&meter);
    args.rval().setObjectOrNull(SoundJS::Report(cx, meter));
    return true;
}

bool JSSoundEngine::JS_names(v8::Isolate *cx, JSCallArgs &args)
{
    args.rval().setObjectOrNull(SoundJS::Names(cx));
    return true;
}

bool JSSoundEngine::JS_time(v8::Isolate *cx, JSCallArgs &args)
{
    args.rval().setDouble(m_Engine.getTime());
    return true;
}

bool JSSoundEngine::JSGetter_sampleRate(v8::Isolate *cx, JSRval vp)
{
    vp.setDouble(m_Engine.getSampleRate());
    return true;
}

bool JSSoundEngine::JSGetter_latency(v8::Isolate *cx, JSRval vp)
{
    vp.setDouble(m_Engine.getLatency());
    return true;
}
// }}}

} // namespace Binding
} // namespace Nidium
