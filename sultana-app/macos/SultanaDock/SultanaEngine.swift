import CoreGraphics
import Foundation

/// The sultana-bot-v4 firmware's behaviour, face and motion code, running
/// in-process through SultanaCore (robot/sultana-bot-v4/host/core/sultana_core.h).
///
/// Feed it the bridge's WebSocket text frames with `inject`, call `tick`
/// often, and read back the screen with `makeImage` and the arm angle with
/// `armOffsetDegrees`. The core is a single global instance and must only be
/// used from the main thread, so this class is too.
@MainActor
final class SultanaEngine {
    static let screenWidth = Int(SULTANA_SCREEN_WIDTH)
    static let screenHeight = Int(SULTANA_SCREEN_HEIGHT)
    private static let pixelCount = screenWidth * screenHeight

    /// Frames the firmware sends back to the bridge (`request_sessions`).
    var onSend: ((String) -> Void)?

    /// Increments whenever the screen's pixels change.
    private(set) var changeCount: UInt64 = 0

    /// When set, every call hands the firmware this time instead of the
    /// monotonic clock. Exact (log-clock) replays drive time from the log.
    var manualClockMs: UInt32?

    /// When non-nil, every frame the firmware pushes is folded into this
    /// FNV-1a hash, exactly like `sultana-replay --frame-hash`, so a replay in
    /// the app can be checked against the CLI frame for frame.
    var frameHash: UInt64?
    static let frameHashSeed: UInt64 = 1_469_598_103_934_665_603

    /// Frames pushed since the last reset (sultana_core_frame_count).
    var framesPushed: UInt32 { sultana_core_frame_count() }

    private(set) var seed: UInt32
    private var now: UInt32 { manualClockMs ?? MonotonicClock.nowMs() }
    private var lastFrame = [UInt16](repeating: 0, count: SultanaEngine.pixelCount)
    private let bitmap: CGContext

    init(seed: UInt32 = UInt32.random(in: 1...UInt32.max)) {
        self.seed = seed
        bitmap = CGContext(
            data: nil, width: Self.screenWidth, height: Self.screenHeight, bitsPerComponent: 8,
            bytesPerRow: Self.screenWidth * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!

        let me = Unmanaged.passUnretained(self).toOpaque()
        sultana_core_set_send_callback({ json, user in
            guard let json, let user else { return }
            let engine = Unmanaged<SultanaEngine>.fromOpaque(user).takeUnretainedValue()
            let text = String(cString: json)
            MainActor.assumeIsolated { engine.onSend?(text) }
        }, me)
        sultana_core_set_log_callback({ line, _ in
            guard let line else { return }
            Log.core.debug("\(String(cString: line), privacy: .public)")
        }, nil)
        sultana_core_init(MonotonicClock.nowMs(), seed)
    }

    /// Back to the state the robot boots into: asleep, disconnected.
    /// Optionally with a new RNG seed.
    func reset(seed newSeed: UInt32? = nil) {
        if let newSeed { seed = newSeed }
        sultana_core_init(now, seed)
        startedAgain()
    }

    /// The core has gone back to asleep and disconnected, by reset() or
    /// because its face preset changed.
    private func startedAgain() {
        for i in lastFrame.indices { lastFrame[i] = 0 }
        changeCount += 1
    }

    // MARK: Face presets

    /// What the core says to do next in the exchange with the hosted bridge
    /// (the SULTANA_PRESETS_* values in sultana_core.h).
    enum PresetAction: Int32 {
        /// Nothing more to do.
        case nothing = 0
        /// Download the blob and hand it to `presetBlob`.
        case fetch = 1
        /// The preset changed and the engine started again: asleep and
        /// disconnected, until told otherwise.
        case restarted = 2
        /// Ask again now: there is a refusal to report.
        case askAgain = 3
        /// The bridge couldn't be asked. Ask again in a minute.
        case askLater = 4
        /// A preset is on trial; ask again once it isn't.
        case wait = 5
    }

    /// The preset the engine is running: "builtin", or a stored preset's ID.
    var presetID: String { String(cString: sultana_core_preset_id()) }
    var presetVersion: UInt32 { sultana_core_preset_version() }
    var presetIsBuiltIn: Bool { presetID == "builtin" }
    /// A new preset is on trial until the engine has run 30 s on it.
    var presetOnTrial: Bool { sultana_core_presets_on_trial() }

    /// A preset the core refused and won't fetch again, with the reason.
    var refusedPreset: (id: String, version: UInt32, reason: String)? {
        var id = [CChar](repeating: 0, count: 24)
        var reason = [CChar](repeating: 0, count: 64)
        var version: UInt32 = 0
        guard sultana_core_presets_refused(&id, id.count, &version, &reason, reason.count) else { return nil }
        return (String(cString: id), version, String(cString: reason))
    }

    /// Keep downloaded presets in `directory` and run whichever is kept
    /// there. nil is a Mac that isn't signed in: the built-in, with anything
    /// stored left alone. The engine starts again.
    func beginPresets(directory: URL?) {
        if let directory {
            directory.path.withCString { sultana_core_presets_begin($0) }
        } else {
            sultana_core_presets_begin(nil)
        }
        startedAgain()
    }

    /// Signing out: forget every stored preset and run the built-in. The
    /// engine starts again.
    func forgetPresets() {
        sultana_core_presets_forget()
        startedAgain()
    }

    /// The body of the request that asks the bridge which preset to run.
    func presetCheckBody() -> Data {
        var buffer = [CChar](repeating: 0, count: 512)
        let length = sultana_core_presets_check_body(&buffer, buffer.count)
        return Data(bytes: buffer, count: length)
    }

    /// The bridge's answer to that request. `status` is nil if there was none.
    func presetCheckAnswer(status: Int?, body: Data?) -> PresetAction {
        let body = body ?? Data()
        let raw = body.withUnsafeBytes { bytes in
            sultana_core_presets_check_answer(
                Int32(status ?? 0), bytes.bindMemory(to: CChar.self).baseAddress, bytes.count)
        }
        return finish(raw)
    }

    /// Where to GET the preset's blob from.
    var presetBlobPath: String {
        var buffer = [CChar](repeating: 0, count: 96)
        sultana_core_presets_blob_path(&buffer, buffer.count)
        return String(cString: buffer)
    }

    /// The downloaded blob. `status` is nil if the download got no answer.
    func presetBlob(status: Int?, bytes: Data?) -> PresetAction {
        let bytes = bytes ?? Data()
        let raw = bytes.withUnsafeBytes { buffer in
            sultana_core_presets_blob(
                Int32(status ?? 0), buffer.bindMemory(to: UInt8.self).baseAddress, buffer.count)
        }
        return finish(raw)
    }

    private func finish(_ raw: Int32) -> PresetAction {
        let action = PresetAction(rawValue: raw) ?? .nothing
        if action == .restarted { startedAgain() }
        return action
    }

    func setConnected(_ connected: Bool) {
        sultana_core_set_connected(connected, now)
    }

    /// One received WebSocket text frame. False if it wasn't JSON.
    @discardableResult
    func inject(_ text: String) -> Bool {
        var text = text
        return text.withUTF8 { utf8 in
            utf8.withMemoryRebound(to: CChar.self) { chars in
                sultana_core_inject(chars.baseAddress, chars.count, now)
            }
        }
    }

    /// One iteration of the firmware's loop(). True if the screen changed.
    func tick() -> Bool {
        guard sultana_core_tick(now), let frame = sultana_core_frame565() else {
            return false
        }
        let bytes = Self.pixelCount * MemoryLayout<UInt16>.size
        if var hash = frameHash {
            let raw = UnsafeRawBufferPointer(start: frame, count: bytes)
            for byte in raw { hash = (hash ^ UInt64(byte)) &* 1_099_511_628_211 }
            frameHash = hash
        }
        let changed = lastFrame.withUnsafeMutableBytes { last -> Bool in
            if memcmp(last.baseAddress!, frame, bytes) == 0 { return false }
            memcpy(last.baseAddress!, frame, bytes)
            return true
        }
        if changed { changeCount += 1 }
        return changed
    }

    /// The current screen as a square image (360x360 on sultana-bot-v4; the panel is round).
    func makeImage() -> CGImage? {
        guard let data = bitmap.data else { return nil }
        sultana_core_frame_rgba(data.assumingMemoryBound(to: UInt8.self))
        return bitmap.makeImage()
    }

    /// The arm offset the firmware last commanded, in degrees (±45,
    /// fractional). The robot's gear mirrors it: one arm at +θ, the other at −θ.
    var armOffsetDegrees: Double { Double(sultana_core_arm_offset_deg()) }

    /// The mood ring's colour as the screen shows it (rounded to the
    /// panel's 5, 6 and 5 bits, like every pixel of the frame), or nil when
    /// the firmware draws no ring (black).
    var moodRingColor: CGColor? {
        var rgb: [UInt8] = [0, 0, 0]
        sultana_core_led_ring_rgb(&rgb)
        if rgb[0] == 0 && rgb[1] == 0 && rgb[2] == 0 { return nil }
        let red = (rgb[0] & 0xF8) | (rgb[0] >> 5)
        let green = (rgb[1] & 0xFC) | (rgb[1] >> 6)
        let blue = (rgb[2] & 0xF8) | (rgb[2] >> 5)
        return CGColor(
            colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
            components: [CGFloat(red) / 255, CGFloat(green) / 255, CGFloat(blue) / 255, 1])
    }

    /// Debug snapshot: verb, expression, valence/activation, latch, …
    func stateJSON() -> String {
        var buffer = [CChar](repeating: 0, count: 1024)
        sultana_core_state_json(&buffer, buffer.count)
        return String(cString: buffer)
    }
}
