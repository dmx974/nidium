/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The audio of iOS (NIDIUM_AUDIO_BACKEND=audiounit, which defines
    NIDIUM_AUDIO_AUDIOUNIT) : the AudioUnit of the system that is the speaker
    and the microphone (RemoteIO), and the session of the application
    (AVAudioSession), which says what it does with the sound. cubeb, the
    backend of macOS and Linux, doesn't build for iOS anymore (its AudioUnit
    backend calls the HAL of macOS everywhere).

    There is one device each way, where the session routes it (speaker,
    headphones, AirPods) : the microphones are the inputs of the session, one
    of them is chosen with setPreferredInput:.

    Upstream's file, with the output and the input of this tree : an
    AudioOutput that is opened once with the default device, and an
    AudioInput that writes what it hears in its ring (AudioInput.h). What
    upstream's has and this one doesn't : the type of the session an
    application chooses (AudioOutput::SessionType), the list of the outputs.

    The file is built without ARC : what is kept is retained by hand.
*/
#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>

#include <algorithm>
#include <atomic>
#include <mutex>
#include <string>
#include <vector>

#include "AudioInput.h"
#include "AudioOutput.h"
#include "Core/Utils.h"

namespace Nidium {
namespace AV {

/* The buses of RemoteIO : 0 is the speaker, 1 the microphone */
static const AudioUnitElement kOutputBus = 0;
static const AudioUnitElement kInputBus  = 1;
/* The most a callback is asked for at once */
static const UInt32 kMaxFrames = 4096;

// {{{ Session
/*
    The session plays (the sound isn't silenced by the switch of the phone,
    and stops the music of the others), and records too once a microphone
    was opened : that is asked once, and kept, since changing the category
    stops what plays for a moment.
*/
static std::mutex g_SessionLock;
static bool g_SessionRecords = false;

static bool SessionStart(bool record, int sampleRate, int latencyFrames)
{
    std::lock_guard<std::mutex> lock(g_SessionLock);

    @autoreleasepool {
        AVAudioSession *session = [AVAudioSession sharedInstance];
        NSError *error          = nil;

        if (record && !g_SessionRecords) {
            g_SessionRecords = true;
        }

        AVAudioSessionCategory category
            = g_SessionRecords ? AVAudioSessionCategoryPlayAndRecord : AVAudioSessionCategoryPlayback;
        AVAudioSessionCategoryOptions options
            = g_SessionRecords
                  ? AVAudioSessionCategoryOptionDefaultToSpeaker | AVAudioSessionCategoryOptionAllowBluetoothHFP
                  : 0;

        if (![session.category isEqualToString:category] || session.categoryOptions != options) {
            if (![session setCategory:category mode:AVAudioSessionModeDefault options:options error:&error]) {
                ndm_logf(NDM_LOG_ERROR, "Audio", "AVAudioSession : category refused (%s)",
                         error.localizedDescription.UTF8String);
                return false;
            }
        }

        /* What is wished : the session does what the hardware can */
        if (sampleRate > 0) {
            [session setPreferredSampleRate:sampleRate error:nil];
            if (latencyFrames > 0) {
                [session setPreferredIOBufferDuration:static_cast<double>(latencyFrames) / sampleRate
                                                error:nil];
            }
        }

        if (![session setActive:YES error:&error]) {
            ndm_logf(NDM_LOG_ERROR, "Audio", "AVAudioSession : can't be activated (%s)",
                     error.localizedDescription.UTF8String);
            return false;
        }
    }

    return true;
}

static AudioUnit CreateRemoteIO()
{
    AudioComponentDescription description = {};

    description.componentType         = kAudioUnitType_Output;
    description.componentSubType      = kAudioUnitSubType_RemoteIO;
    description.componentManufacturer = kAudioUnitManufacturer_Apple;

    AudioComponent component = AudioComponentFindNext(nullptr, &description);
    AudioUnit unit           = nullptr;

    if (!component || AudioComponentInstanceNew(component, &unit) != noErr) {
        return nullptr;
    }

    return unit;
}

/* Interleaved floats */
static AudioStreamBasicDescription StreamFormat(int channels, int sampleRate)
{
    AudioStreamBasicDescription format = {};

    format.mSampleRate       = sampleRate;
    format.mFormatID         = kAudioFormatLinearPCM;
    format.mFormatFlags      = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
    format.mChannelsPerFrame = channels;
    format.mBitsPerChannel   = 32;
    format.mFramesPerPacket  = 1;
    format.mBytesPerFrame    = sizeof(float) * channels;
    format.mBytesPerPacket   = format.mBytesPerFrame;

    return format;
}

static void DestroyUnit(AudioUnit unit)
{
    AudioOutputUnitStop(unit);
    AudioUnitUninitialize(unit);
    AudioComponentInstanceDispose(unit);
}
// }}}

// {{{ AudioUnitOutput
class AudioUnitOutput : public AudioOutput
{
public:
    ~AudioUnitOutput() override
    {
        this->close();
    }

    int deviceSampleRate() override
    {
        return static_cast<int>([AVAudioSession sharedInstance].sampleRate);
    }

    bool open(int channels, int sampleRate, int latencyFrames, Callback callback, void *user) override
    {
        if (m_Unit) {
            return false;
        }

        m_Callback      = callback;
        m_User          = user;
        m_SampleRate    = sampleRate;
        m_Channels      = channels;
        m_LatencyFrames = latencyFrames;

        if (!this->start()) {
            return false;
        }

        /*
            Another application took the audio (a call, Siri, an alarm) : the system stopped the
            unit, and starts nothing again by itself. Once it's over the session is made active
            again, and the unit started. When the media services of the system were reset (rare :
            the system calls it a crash of its daemon), the session and the unit are gone, and
            made again. Retained : no ARC here
        */
        NSNotificationCenter *center = [NSNotificationCenter defaultCenter];

        m_Observer = [[center addObserverForName:AVAudioSessionInterruptionNotification
                                          object:nil
                                           queue:nil
                                      usingBlock:^(NSNotification *note) {
                                        NSNumber *type = note.userInfo[AVAudioSessionInterruptionTypeKey];
                                        if (type.unsignedIntegerValue == AVAudioSessionInterruptionTypeEnded) {
                                            this->resume();
                                        }
                                      }] retain];
        m_ResetObserver = [[center addObserverForName:AVAudioSessionMediaServicesWereResetNotification
                                               object:nil
                                                queue:nil
                                           usingBlock:^(NSNotification *note) {
                                             this->rebuild();
                                           }] retain];

        return true;
    }

    void close() override
    {
        AudioUnit unit;

        for (void **observer : { &m_Observer, &m_ResetObserver }) {
            if (*observer) {
                [[NSNotificationCenter defaultCenter] removeObserver:(id)*observer];
                [(id)*observer release];
                *observer = nullptr;
            }
        }

        {
            std::lock_guard<std::mutex> lock(m_Lock);
            unit   = m_Unit;
            m_Unit = nullptr;
        }

        if (unit) {
            DestroyUnit(unit);
        }
    }

    double latency() override
    {
        std::lock_guard<std::mutex> lock(m_Lock);

        if (!m_Unit) {
            return 0;
        }

        /* What the hardware adds, and the buffer being played */
        AVAudioSession *session = [AVAudioSession sharedInstance];

        return session.outputLatency + session.IOBufferDuration;
    }

private:
    /* The session, and a unit that plays what the callback gives : m_Unit */
    bool start()
    {
        if (!SessionStart(false, m_SampleRate, m_LatencyFrames)) {
            return false;
        }

        AudioUnit unit = CreateRemoteIO();

        if (!unit) {
            ndm_log(NDM_LOG_ERROR, "Audio", "AudioUnit : no output");
            return false;
        }

        const int channels   = m_Channels;
        const int sampleRate = m_SampleRate;

        /* What is given to the speaker : the unit converts it to what the hardware wants */
        AudioStreamBasicDescription format = StreamFormat(channels, sampleRate);
        AURenderCallbackStruct render      = { &AudioUnitOutput::OnRender, this };

        OSStatus status = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat,
                                               kAudioUnitScope_Input, kOutputBus, &format, sizeof(format));
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioUnitProperty_MaximumFramesPerSlice,
                                          kAudioUnitScope_Global, 0, &kMaxFrames, sizeof(kMaxFrames));
        }
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback,
                                          kAudioUnitScope_Input, kOutputBus, &render, sizeof(render));
        }
        if (status == noErr) {
            status = AudioUnitInitialize(unit);
        }
        if (status == noErr) {
            status = AudioOutputUnitStart(unit);
        }

        if (status != noErr) {
            ndm_logf(NDM_LOG_ERROR, "Audio", "AudioUnit : failed to start the output (%d)",
                     static_cast<int>(status));
            DestroyUnit(unit);
            return false;
        }

        std::lock_guard<std::mutex> lock(m_Lock);
        m_Unit = unit;

        return true;
    }

    /* After a reset of the media services : the old unit is gone with them, a new one plays */
    void rebuild()
    {
        AudioUnit unit;

        {
            std::lock_guard<std::mutex> lock(m_Lock);
            unit   = m_Unit;
            m_Unit = nullptr;
        }

        if (!unit) {
            return;
        }

        DestroyUnit(unit);

        if (!this->start()) {
            ndm_log(NDM_LOG_ERROR, "Audio",
                    "AudioUnit : the output doesn't start again after a reset of the media services");
        }
    }

    static OSStatus OnRender(void *user,
                             AudioUnitRenderActionFlags *flags,
                             const AudioTimeStamp *time,
                             UInt32 bus,
                             UInt32 frames,
                             AudioBufferList *data)
    {
        AudioUnitOutput *self = static_cast<AudioUnitOutput *>(user);

        (void)flags;
        (void)time;
        (void)bus;

        /* Interleaved : one buffer */
        self->m_Callback(self->m_User, static_cast<float *>(data->mBuffers[0].mData),
                         static_cast<int>(frames));

        return noErr;
    }

    /* After an interruption */
    void resume()
    {
        std::lock_guard<std::mutex> lock(m_Lock);

        if (!m_Unit) {
            return;
        }

        if (![[AVAudioSession sharedInstance] setActive:YES error:nil]
            || AudioOutputUnitStart(m_Unit) != noErr) {
            ndm_log(NDM_LOG_ERROR, "Audio", "AudioUnit : the output doesn't start again after an interruption");
        }
    }

    AudioUnit m_Unit = nullptr;
    /* For m_Unit : the threads of the sources ask the latency */
    std::mutex m_Lock;
    void *m_Observer      = nullptr;
    void *m_ResetObserver = nullptr;
    Callback m_Callback   = nullptr;
    void *m_User          = nullptr;
    int m_SampleRate      = 0;
    int m_Channels        = 0;
    int m_LatencyFrames   = 0;
};

AudioOutput *AudioOutput::Create()
{
    return new AudioUnitOutput();
}

const char *AudioOutput::Backend()
{
    return "audiounit";
}
// }}}

// {{{ AudioUnitInput
/*
    A microphone : an input of the session, whose samples go in the ring of
    AudioInput at the rate and with the channels the session gives. An
    interruption (a call) is a gap in what is heard : the ring gets nothing
    until the unit runs again, which the readers see as a device that is late.
*/
class AudioUnitInput : public AudioInput
{
public:
    explicit AudioUnitInput(const std::string &id) : AudioInput(id)
    {
    }

    ~AudioUnitInput() override
    {
        this->stop();
    }

    const char *backend() const override
    {
        return "audiounit";
    }

    bool start(std::string *error) override
    {
        if (m_Unit) {
            return true;
        }

        if (!SessionStart(true, 0, 0)) {
            *error = "The audio session can't record";
            return false;
        }

        @autoreleasepool {
            AVAudioSession *session = [AVAudioSession sharedInstance];

            if (session.recordPermission == AVAudioSessionRecordPermissionDenied) {
                *error = "The microphone is denied to the application";
                return false;
            }

            if (!m_Id.empty() && m_Id != "default") {
                AVAudioSessionPortDescription *wanted = nil;

                for (AVAudioSessionPortDescription *port in session.availableInputs) {
                    if ([port.UID isEqualToString:@(m_Id.c_str())]) {
                        wanted = port;
                    }
                }

                if (!wanted) {
                    *error = "No such input";
                    return false;
                }

                [session setPreferredInput:wanted error:nil];
            }

            AVAudioSessionPortDescription *port = session.currentRoute.inputs.firstObject;

            m_Name       = port ? port.portName.UTF8String : "default";
            m_SampleRate = static_cast<int>(session.sampleRate);
            /* The ring is stereo : a microphone alone is given to both sides (AudioInput::write()) */
            m_Channels      = std::min(2, std::max(1, static_cast<int>(session.inputNumberOfChannels)));
            m_PeriodFrames  = static_cast<int>(session.IOBufferDuration * session.sampleRate);
            m_DeviceLatency = session.inputLatency + session.IOBufferDuration;
        }

        AudioUnit unit = CreateRemoteIO();

        if (!unit) {
            *error = "No input unit";
            return false;
        }

        /* Where the callback has the unit render what it heard : made here, not on its thread */
        m_Samples.assign(static_cast<size_t>(kMaxFrames) * m_Channels, 0.0f);

        UInt32 on = 1, off = 0;
        AudioStreamBasicDescription format = StreamFormat(m_Channels, m_SampleRate);
        AURenderCallbackStruct input       = { &AudioUnitInput::OnInput, this };

        /* The microphone only : nothing is played by this unit */
        OSStatus status = AudioUnitSetProperty(unit, kAudioOutputUnitProperty_EnableIO,
                                               kAudioUnitScope_Input, kInputBus, &on, sizeof(on));
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioOutputUnitProperty_EnableIO,
                                          kAudioUnitScope_Output, kOutputBus, &off, sizeof(off));
        }
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat,
                                          kAudioUnitScope_Output, kInputBus, &format, sizeof(format));
        }
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioUnitProperty_MaximumFramesPerSlice,
                                          kAudioUnitScope_Global, 0, &kMaxFrames, sizeof(kMaxFrames));
        }
        if (status == noErr) {
            status = AudioUnitSetProperty(unit, kAudioOutputUnitProperty_SetInputCallback,
                                          kAudioUnitScope_Global, kInputBus, &input, sizeof(input));
        }
        /* What the callback renders from, before it can be called */
        m_RenderUnit = unit;
        if (status == noErr) {
            status = AudioUnitInitialize(unit);
        }
        if (status == noErr) {
            status = AudioOutputUnitStart(unit);
        }

        if (status != noErr) {
            ndm_logf(NDM_LOG_ERROR, "Audio", "AudioUnit : failed to open the input (%d)",
                     static_cast<int>(status));
            DestroyUnit(unit);
            m_RenderUnit = nullptr;
            *error       = "The input can't be started";
            return false;
        }

        /*
            Another application took the audio (a call) : what was heard stops, and goes on once
            it's over. Retained : no ARC here
        */
        m_Observer = [[[NSNotificationCenter defaultCenter]
            addObserverForName:AVAudioSessionInterruptionNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *note) {
                      NSNumber *type = note.userInfo[AVAudioSessionInterruptionTypeKey];

                      m_Glitches.fetch_add(1, std::memory_order_relaxed);

                      if (type.unsignedIntegerValue == AVAudioSessionInterruptionTypeEnded) {
                          this->resume();
                      }
                    }] retain];

        std::lock_guard<std::mutex> lock(m_Lock);
        m_Unit = unit;

        return true;
    }

    void stop() override
    {
        AudioUnit unit;

        {
            std::lock_guard<std::mutex> lock(m_Lock);
            unit   = m_Unit;
            m_Unit = nullptr;
        }

        if (m_Observer) {
            /* ::id : in this class |id| is the one of AudioOutput */
            [[NSNotificationCenter defaultCenter] removeObserver:(::id)m_Observer];
            [(::id)m_Observer release];
            m_Observer = nullptr;
        }

        if (unit) {
            DestroyUnit(unit);
            m_RenderUnit = nullptr;
        }
    }

private:
    void resume()
    {
        std::lock_guard<std::mutex> lock(m_Lock);

        if (!m_Unit) {
            return;
        }

        if (![[AVAudioSession sharedInstance] setActive:YES error:nil]
            || AudioOutputUnitStart(m_Unit) != noErr) {
            ndm_log(NDM_LOG_ERROR, "Audio", "AudioUnit : the input doesn't start again after an interruption");
        }
    }

    static OSStatus OnInput(void *user,
                            AudioUnitRenderActionFlags *flags,
                            const AudioTimeStamp *time,
                            UInt32 bus,
                            UInt32 frames,
                            AudioBufferList *data)
    {
        AudioUnitInput *self = static_cast<AudioUnitInput *>(user);

        (void)data;

        if (frames > kMaxFrames) {
            return kAudioUnitErr_TooManyFramesToProcess;
        }

        AudioBufferList list;

        list.mNumberBuffers              = 1;
        list.mBuffers[0].mNumberChannels = self->m_Channels;
        list.mBuffers[0].mDataByteSize   = frames * sizeof(float) * self->m_Channels;
        list.mBuffers[0].mData           = self->m_Samples.data();

        OSStatus status = AudioUnitRender(self->m_RenderUnit, flags, time, bus, frames, &list);

        if (status == noErr) {
            self->write(self->m_Samples.data(), frames, self->m_Channels);
        }

        return status;
    }

    AudioUnit m_Unit = nullptr;
    /* m_Unit for the thread of the callback : set before it starts, cleared once it stopped */
    AudioUnit m_RenderUnit = nullptr;
    std::mutex m_Lock;
    std::vector<float> m_Samples;
    void *m_Observer = nullptr;
};

/* The inputs of the session, the one it listens to first */
void AudioInput::ListSystem(std::vector<Device> &list)
{
    @autoreleasepool {
        AVAudioSession *session                = [AVAudioSession sharedInstance];
        AVAudioSessionPortDescription *current = session.currentRoute.inputs.firstObject;

        for (AVAudioSessionPortDescription *port in session.availableInputs) {
            const bool isDefault = current ? [current.UID isEqualToString:port.UID] : list.empty();
            Device device{ port.UID.UTF8String, port.portName.UTF8String,
                           std::min(2, port.channels.count > 0 ? static_cast<int>(port.channels.count) : 1),
                           static_cast<int>(session.sampleRate), isDefault };

            if (isDefault) {
                list.insert(list.begin(), device);
            } else {
                list.push_back(device);
            }
        }
    }
}

AudioInput *AudioInput::CreateSystem(const std::string &id, std::string *error)
{
    (void)error;

    return new AudioUnitInput(id.empty() ? std::string("default") : id);
}
// }}}

} // namespace AV
} // namespace Nidium
