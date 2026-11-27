import AVFoundation
import Foundation

/// The robot's sounds through this Mac's speakers.
///
/// The firmware's synth (robot/sultana-bot-v4/src/audio/Synth.h) runs inside
/// SultanaCore, which starts and stops its notes as each verb's timeline
/// plays. This class pulls the synth's samples from an audio thread and hands
/// them to the default output device. Off until `setEnabled(true)`; while off
/// the core drops notes, so nothing is waiting to be heard later.
@MainActor
final class SoundOutput {
    private var audio: AVAudioEngine?
    private var configurationObserver: NSObjectProtocol?
    private var enabled = false

    func setEnabled(_ enabled: Bool) {
        guard enabled != self.enabled else { return }
        self.enabled = enabled
        if enabled { start() } else { stop() }
    }

    private func start() {
        guard audio == nil else { return }
        let audio = AVAudioEngine()
        // Run the synth at the device's own rate, so nothing resamples it.
        let deviceRate = audio.outputNode.outputFormat(forBus: 0).sampleRate
        let rate = deviceRate > 0 ? deviceRate : 44_100
        guard let mono = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1) else { return }

        let source = AVAudioSourceNode(format: mono, renderBlock: Self.makeRenderBlock())
        audio.attach(source)
        audio.connect(source, to: audio.mainMixerNode, format: mono)
        sultana_core_audio_enable(true, rate)
        do {
            try audio.start()
        } catch {
            Log.app.error("sound output failed to start: \(error.localizedDescription, privacy: .public)")
            sultana_core_audio_enable(false, rate)
            return
        }
        self.audio = audio

        // Headphones plugged in, another output chosen: the engine stops and
        // has to be built again for the new device.
        configurationObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: audio, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.enabled else { return }
                self.stop()
                self.start()
            }
        }
    }

    private func stop() {
        if let configurationObserver { NotificationCenter.default.removeObserver(configurationObserver) }
        configurationObserver = nil
        audio?.stop()
        audio = nil
        sultana_core_audio_enable(false, 0)
    }

    /// The block the audio thread calls for samples. Made outside the main
    /// actor: it must not be tied to the main thread. SultanaCore's render
    /// call is the one core function that may be called from another thread.
    private nonisolated static func makeRenderBlock() -> AVAudioSourceNodeRenderBlock {
        { _, _, frameCount, audioBufferList in
            let buffers = UnsafeMutableAudioBufferListPointer(audioBufferList)
            guard let first = buffers.first, let samples = first.mData else { return noErr }
            sultana_core_audio_render(samples.assumingMemoryBound(to: Float.self), Int(frameCount))
            for other in buffers.dropFirst() {
                if let data = other.mData { memcpy(data, samples, Int(first.mDataByteSize)) }
            }
            return noErr
        }
    }
}
