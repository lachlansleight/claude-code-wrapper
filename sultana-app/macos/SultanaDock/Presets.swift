import Combine
import Foundation

/// Keeps this Mac's face preset in step with the hosted bridge.
///
/// A signed-in Mac is a device on the hosted bridge, and a device can be
/// given a face preset there: other emotions, verbs, sounds and colours than
/// the ones built in. It is never sent one. Like a robot, it asks which it
/// should run, downloads it if that is a different preset or a newer version,
/// and keeps it on disk so that it is there at the next launch.
///
/// The rules are the robots' own, inside SultanaCore (the "Stored presets"
/// part of sultana_core.h): what to ask, what an answer means, the 30 s trial
/// a new preset is on, and what to run when a trial is cut short. This class
/// is only the errands the core can't run for itself:
///
///   - a connection to the hosted bridge as this Mac, following no bus, on
///     which the bridge says `device.preset_changed` when the answer may have
///     changed. The Dock robot's own socket usually watches this Mac's bridge
///     and the relay only goes up, so neither would hear it;
///   - the two HTTP requests, made at launch, on connecting, and when told;
///   - telling the app when the engine has started again on another preset.
///
/// A Mac that isn't signed in runs the built-in face, and signing out
/// forgets whatever was stored.
///
/// Developer aid: SULTANA_PRESET_DIR keeps the presets somewhere else, so a
/// debug build beside the installed app doesn't share its store.
@MainActor
final class PresetSync: NSObject, ObservableObject {
    /// Which face is running, for Settings.
    @Published private(set) var summary = "Built-in"
    /// A preset that was refused, and why, if there is one.
    @Published private(set) var problem: String?

    /// The engine has started again, asleep and disconnected: a preset
    /// changed, or this Mac signed in or out.
    var onEngineRestarted: (() -> Void)?

    static let retryDelay: TimeInterval = 60
    static let maxRetries = 5
    /// How often to ask again while a preset's trial holds up the next one.
    static let trialPollDelay: TimeInterval = 5
    /// A little over the core's 30 s trial.
    static let trialLength: TimeInterval = 31

    private static let namesKey = "cloudPresetNames"

    private let engine: SultanaEngine
    private let cloud: CloudAccount
    private let socket = BridgeSocket()
    private let defaults = UserDefaults.standard
    private var cancellables: Set<AnyCancellable> = []
    private var started = false
    private var signedIn = false
    private var checking = false
    private var askAgain = false
    private var retries = 0
    private var retryTimer: Timer?
    private var trialTimer: Timer?
    /// Goes up whenever answers still on their way should be ignored.
    private var generation = 0

    init(engine: SultanaEngine, cloud: CloudAccount) {
        self.engine = engine
        self.cloud = cloud
    }

    static var directory: URL {
        if let override = ProcessInfo.processInfo.environment["SULTANA_PRESET_DIR"], !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Sultana/Presets", isDirectory: true)
    }

    /// Load whatever preset is kept, and start asking. Call once at launch,
    /// before the engine is connected to anything.
    func start() {
        guard !started else { return }
        started = true
        socket.delegate = self
        signedIn = cloud.isSignedIn
        engine.beginPresets(directory: signedIn ? Self.directory : nil)
        engineRestarted()
        cloud.$state.dropFirst().removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.accountChanged() }
            .store(in: &cancellables)
        connect()
    }

    /// Drop the connection (the Mac is going to sleep, or the app is quitting).
    func pause() {
        socket.stop()
    }

    /// Connect again, which asks again.
    func resume() {
        guard started else { return }
        connect()
    }

    /// What to send as `device.state`, here and on the Dock robot's socket.
    var deviceStateFrame: String {
        cloud.deviceStateFrame(preset: engine.presetID, presetVersion: engine.presetVersion)
    }

    // MARK: Signing in and out

    private func accountChanged() {
        let now = cloud.isSignedIn
        guard now != signedIn else { return }  // only showing a pairing code
        signedIn = now
        generation += 1
        checking = false
        askAgain = false
        retries = 0
        retryTimer?.invalidate()
        retryTimer = nil
        if now {
            engine.beginPresets(directory: Self.directory)
        } else {
            engine.forgetPresets()
            defaults.removeObject(forKey: Self.namesKey)
        }
        engineRestarted()
        connect()
    }

    private func connect() {
        if let endpoint = cloud.deviceEndpoint {
            socket.start(endpoint)
        } else {
            socket.stop()
        }
    }

    // MARK: Asking

    /// Ask the bridge which preset to run, and do what the answer calls for.
    func check() {
        guard signedIn else { return }
        if checking {
            // Told again while asking: what was asked may be out of date.
            askAgain = true
            return
        }
        checking = true
        retryTimer?.invalidate()
        retryTimer = nil
        let asked = generation
        cloud.send("POST", "/api/device/preset/check", json: engine.presetCheckBody()) { [weak self] status, data in
            guard let self, asked == self.generation else { return }
            self.rememberName(in: data)
            self.act(on: self.engine.presetCheckAnswer(status: status, body: data))
        }
    }

    private func act(on action: SultanaEngine.PresetAction) {
        DebugDump.shared?.event("preset: \(action), running \(engine.presetID) version \(engine.presetVersion)")
        switch action {
        case .fetch:
            let asked = generation
            cloud.send("GET", engine.presetBlobPath, json: nil) { [weak self] status, data in
                guard let self, asked == self.generation else { return }
                self.act(on: self.engine.presetBlob(status: status, bytes: data))
            }
            return  // still asking
        case .restarted:
            retries = 0
            engineRestarted()
            finishAsking()
            // Say what is running now, and learn whether that is still wanted.
            check()
        case .askAgain:
            finishAsking()
            check()
        case .askLater:
            finishAsking()
            if retries < Self.maxRetries {
                retries += 1
                askAfter(Self.retryDelay)
            }
        case .wait:
            finishAsking()
            askAfter(Self.trialPollDelay)
        case .nothing:
            retries = 0
            finishAsking()
        }
        describe()
    }

    private func finishAsking() {
        checking = false
        if askAgain {
            askAgain = false
            check()
        }
    }

    private func askAfter(_ delay: TimeInterval) {
        retryTimer?.invalidate()
        retryTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.check() }
        }
    }

    // MARK: The engine starting again

    private func engineRestarted() {
        Log.app.info(
            "face preset: \(self.engine.presetID, privacy: .public) version \(self.engine.presetVersion)\(self.engine.presetOnTrial ? " (on trial)" : "", privacy: .public)"
        )
        onEngineRestarted?()
        announce()
        describe()
        // When the trial is over the preset is kept, and anything refused
        // before it is forgotten: say so in Settings, and to the bridge.
        trialTimer?.invalidate()
        trialTimer = nil
        if engine.presetOnTrial {
            trialTimer = Timer.scheduledTimer(withTimeInterval: Self.trialLength, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.describe()
                    self?.check()
                }
            }
        }
    }

    private func announce() {
        if socket.isOpen { socket.send(deviceStateFrame) }
    }

    // MARK: For Settings

    /// The bridge's answer carries the preset's name, which the blob doesn't.
    private func rememberName(in answer: Data?) {
        guard let answer,
            let json = try? JSONSerialization.jsonObject(with: answer) as? [String: Any],
            let preset = json["preset"] as? [String: Any],
            let id = preset["id"] as? String, let name = preset["name"] as? String
        else { return }
        defaults.set([id: name], forKey: Self.namesKey)
    }

    private func name(of id: String) -> String {
        (defaults.dictionary(forKey: Self.namesKey) as? [String: String])?[id] ?? id
    }

    private func describe() {
        if engine.presetIsBuiltIn {
            summary = "Built-in"
        } else {
            let trying = engine.presetOnTrial ? ", trying it out" : ""
            summary = "\(name(of: engine.presetID)), version \(engine.presetVersion)\(trying)"
        }
        problem = engine.refusedPreset.map { refused in
            "Version \(refused.version) of \(name(of: refused.id)) wasn't used: \(refused.reason)."
        }
    }
}

extension PresetSync: BridgeSocketDelegate {
    func bridgeSocket(_ socket: BridgeSocket, didChangeStatus status: BridgeSocket.Status) {}

    func bridgeSocketDidOpen(_ socket: BridgeSocket) {
        announce()
    }

    func bridgeSocketDidClose(_ socket: BridgeSocket) {}

    func bridgeSocket(_ socket: BridgeSocket, didReceive text: String) {
        // This connection follows no bus, so little arrives on it: the
        // bridge's greeting, and word that the preset may have changed. Either
        // is a reason to ask. The frame itself carries nothing to trust.
        guard text.contains("\"hello\"") || text.contains("\"device.preset_changed\""),
            let data = text.data(using: .utf8),
            let frame = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let type = frame["type"] as? String, type == "hello" || type == "device.preset_changed"
        else { return }
        check()
    }
}
