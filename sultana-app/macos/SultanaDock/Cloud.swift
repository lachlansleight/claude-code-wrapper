import AppKit
import Foundation

/// A bus on the hosted bridge.
struct CloudBus: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
}

/// This Mac's place on a hosted bridge ("Sultana cloud"): signing in, and the
/// two things being signed in is for.
///
///   Sharing    the built-in bridge relays this Mac's agent events up to a
///              bus, so robots on other networks can follow them.
///   Following  the Dock robot watches a cloud bus instead of this Mac's own
///              bridge, so it shows agents running somewhere else.
///
/// Signing in is pairing, the same way a robot does it: the app asks the
/// server for a code, opens the dashboard with the code filled in, and once
/// the person confirms there the server hands this Mac its own device key.
/// The key lives in the Keychain; everything else in UserDefaults.
///
/// Environment variables override the stored values without changing them
/// (for running from Xcode): SULTANA_CLOUD_URL, SULTANA_CLOUD_KEY,
/// SULTANA_CLOUD_SHARE_BUS, SULTANA_CLOUD_FOLLOW_BUS.
@MainActor
final class CloudAccount: ObservableObject {
    enum State: Equatable {
        case signedOut
        /// Waiting for the person to confirm this code in the dashboard.
        case pairing(code: String)
        case signedIn
    }

    static let defaultServer = "https://sultanabridge.of.glass"
    private static let keychainAccount = "cloud-device-key"

    private enum Key {
        static let server = "cloudServer"
        static let deviceID = "cloudDeviceID"
        static let deviceName = "cloudDeviceName"
        static let shareBus = "cloudShareBus"
        static let shareRaw = "cloudShareRaw"
        static let followBus = "cloudFollowBus"
    }

    private let defaults = UserDefaults.standard
    private let environment = ProcessInfo.processInfo.environment

    @Published private(set) var state: State = .signedOut
    /// The hosted bridge's address. Only changeable while signed out.
    @Published var server: String { didSet { defaults.set(server, forKey: Key.server) } }
    @Published private(set) var deviceName: String?
    @Published private(set) var buses: [CloudBus] = []
    @Published private(set) var lastError: String?
    /// The bus this Mac's agents are relayed to, or nil to keep them here.
    @Published var shareBus: String? { didSet { defaults.set(shareBus, forKey: Key.shareBus) } }
    /// Relay raw hook payloads too. Nothing uses them yet; off unless asked.
    @Published var shareRaw: Bool { didSet { defaults.set(shareRaw, forKey: Key.shareRaw) } }
    /// The bus the Dock robot watches, or nil for this Mac's own bridge.
    @Published var followBus: String? { didSet { defaults.set(followBus, forKey: Key.followBus) } }
    /// What the built-in bridge last said about its relay: "connected",
    /// "unauthorized", "bus_not_found", "waiting", "connecting".
    @Published var relayState: String?
    /// The server says the bus the Dock robot follows isn't there.
    @Published var followBusMissing = false

    private(set) var deviceID: String?
    private var key: String
    private var pairingID: String?
    private var pollTimer: Timer?

    init() {
        server = environment["SULTANA_CLOUD_URL"] ?? defaults.string(forKey: Key.server) ?? Self.defaultServer
        deviceID = defaults.string(forKey: Key.deviceID)
        deviceName = defaults.string(forKey: Key.deviceName)
        shareBus = environment["SULTANA_CLOUD_SHARE_BUS"] ?? defaults.string(forKey: Key.shareBus)
        shareRaw = defaults.bool(forKey: Key.shareRaw)
        followBus = environment["SULTANA_CLOUD_FOLLOW_BUS"] ?? defaults.string(forKey: Key.followBus)
        // As with the bridge token: a key from the environment skips the
        // Keychain, which prompts after every rebuild of an ad-hoc signed app.
        if let fromEnvironment = environment["SULTANA_CLOUD_KEY"], !fromEnvironment.isEmpty {
            key = fromEnvironment
        } else {
            key = deviceID == nil ? "" : (Keychain.read(account: Self.keychainAccount) ?? "")
        }
        if !key.isEmpty { state = .signedIn }
    }

    var isSignedIn: Bool { state == .signedIn }

    var serverURL: URL? {
        let trimmed = server.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let withScheme = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
        guard let url = URL(string: withScheme), url.host != nil else { return nil }
        return url
    }

    /// The server's host, for status lines.
    var serverName: String { serverURL?.host ?? server }

    func name(ofBus id: String) -> String { buses.first { $0.id == id }?.name ?? id }

    // MARK: What the rest of the app asks

    /// Where the built-in bridge should relay to, if this Mac is sharing.
    var relay: (url: String, bus: String, key: String, raw: Bool)? {
        guard isSignedIn, let bus = shareBus, let url = serverURL else { return nil }
        return (url.absoluteString, bus, key, shareRaw)
    }

    /// Where the Dock robot should connect, if it follows a cloud bus.
    var followEndpoint: BridgeEndpoint? {
        guard isSignedIn, let bus = followBus, let url = serverURL, let host = url.host else { return nil }
        let secure = url.scheme != "http"
        return BridgeEndpoint(
            host: host, port: url.port ?? (secure ? 443 : 80), token: key, secure: secure, bus: bus)
    }

    func dashboardURL(path: String = "/") -> URL? {
        serverURL.flatMap { URL(string: path, relativeTo: $0)?.absoluteURL }
    }

    /// Where this Mac connects as itself, following no bus: the connection
    /// it is told about its face preset on (PresetSync).
    var deviceEndpoint: BridgeEndpoint? {
        guard isSignedIn, let url = serverURL, let host = url.host else { return nil }
        let secure = url.scheme != "http"
        return BridgeEndpoint(host: host, port: url.port ?? (secure ? 443 : 80), token: key, secure: secure, bus: nil)
    }

    /// What this Mac tells the server about itself once connected, so the
    /// dashboard can show it: what it is, the bus its Dock robot follows, and
    /// the face preset it is running.
    func deviceStateFrame(preset: String, presetVersion: UInt32) -> String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let state: [String: Any] = [
            "type": "device.state", "kind": "app", "model": "Sultana for Mac", "fw": version,
            "name": deviceName ?? Self.macName, "bus": followBus as Any? ?? NSNull(),
            "preset": preset, "preset_version": presetVersion,
        ]
        let data = (try? JSONSerialization.data(withJSONObject: state)) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    private static var macName: String { Host.current().localizedName ?? "Mac" }

    // MARK: Signing in and out

    /// Ask the server for a pairing code and open the dashboard to confirm it.
    func signIn() {
        guard state == .signedOut else { return }
        guard serverURL != nil else {
            lastError = "That server address isn't a web address."
            return
        }
        lastError = nil
        let body: [String: Any] = ["kind": "app", "model": "Sultana for Mac", "name": Self.macName]
        request("POST", "/api/pair/start", body: body, authorized: false) { [weak self] status, json in
            guard let self, self.state == .signedOut else { return }
            guard status == 200, let id = json?["pairing_id"] as? String, let code = json?["user_code"] as? String
            else {
                self.lastError =
                    status == 404
                    ? "\(self.serverName) is a bridge for one person, so there is nothing to sign in to."
                    : status == nil ? "Can't reach \(self.serverName)." : "\(self.serverName) refused (\(status!))."
                return
            }
            self.pairingID = id
            self.state = .pairing(code: code)
            if let url = self.dashboardURL(path: "/pair?code=\(code)") { NSWorkspace.shared.open(url) }
            let interval = (json?["interval"] as? Double) ?? 3
            self.pollTimer = Timer.scheduledTimer(withTimeInterval: max(1, interval), repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.poll() }
            }
        }
    }

    func cancelSignIn() {
        guard case .pairing = state else { return }
        stopPolling()
        state = .signedOut
    }

    /// Open the dashboard again, for when the browser tab was closed.
    func reopenPairingPage() {
        guard case .pairing(let code) = state, let url = dashboardURL(path: "/pair?code=\(code)") else { return }
        NSWorkspace.shared.open(url)
    }

    private func stopPolling() {
        pollTimer?.invalidate()
        pollTimer = nil
        pairingID = nil
    }

    private func poll() {
        guard let pairingID else { return }
        request("POST", "/api/pair/poll", body: ["pairing_id": pairingID], authorized: false) {
            [weak self] status, json in
            guard let self, self.pairingID == pairingID else { return }
            if status == 202 || status == nil { return }  // not yet, or a blip: keep asking
            self.stopPolling()
            guard status == 200, let key = json?["key"] as? String, let id = json?["device_id"] as? String else {
                self.state = .signedOut
                self.lastError = "The code ran out before it was confirmed. Sign in again for a new one."
                return
            }
            self.key = key
            self.deviceID = id
            self.deviceName = json?["name"] as? String
            Keychain.write(account: Self.keychainAccount, value: key, label: "Sultana cloud device key")
            self.defaults.set(id, forKey: Key.deviceID)
            self.defaults.set(self.deviceName, forKey: Key.deviceName)
            // The bus picked while confirming is where this Mac's agents go.
            // What the Dock robot shows is left alone.
            if let bus = json?["bus"] as? String { self.shareBus = bus }
            self.state = .signedIn
            self.refreshBuses()
        }
    }

    /// Forget this Mac's key. The device stays listed in the dashboard until
    /// it is removed there.
    func signOut(because reason: String? = nil) {
        stopPolling()
        key = ""
        deviceID = nil
        deviceName = nil
        buses = []
        relayState = nil
        followBusMissing = false
        Keychain.delete(account: Self.keychainAccount)
        defaults.removeObject(forKey: Key.deviceID)
        defaults.removeObject(forKey: Key.deviceName)
        shareBus = nil
        followBus = nil
        lastError = reason
        state = .signedOut
    }

    // MARK: Buses

    func refreshBuses() {
        guard isSignedIn else { return }
        request("GET", "/api/buses", body: nil, authorized: true) { [weak self] status, json in
            guard let self, self.isSignedIn else { return }
            if status == 401 {
                self.signOut(because: "This Mac was removed from the account. Sign in again to add it back.")
                return
            }
            guard status == 200, let list = json?["buses"] as? [[String: Any]] else {
                self.lastError = status == nil ? "Can't reach \(self.serverName)." : nil
                return
            }
            self.lastError = nil
            self.buses = list.compactMap { entry in
                guard let id = entry["id"] as? String else { return nil }
                return CloudBus(id: id, name: entry["name"] as? String ?? id)
            }
        }
    }

    // MARK: HTTP

    /// A request to the hosted bridge as this Mac (its key), with the body
    /// and the answer as they are. `status` is nil if there was no answer.
    func send(
        _ method: String, _ path: String, json body: Data?,
        completion: @escaping @MainActor (_ status: Int?, _ data: Data?) -> Void
    ) {
        guard isSignedIn, let url = dashboardURL(path: path) else {
            completion(nil, nil)
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = method
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode
            DispatchQueue.main.async {
                MainActor.assumeIsolated { completion(status, data) }
            }
        }.resume()
    }

    private func request(
        _ method: String, _ path: String, body: [String: Any]?, authorized: Bool,
        completion: @escaping @MainActor (_ status: Int?, _ json: [String: Any]?) -> Void
    ) {
        guard let url = dashboardURL(path: path) else {
            completion(nil, nil)
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = method
        if authorized { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async {
                MainActor.assumeIsolated { completion(status, json) }
            }
        }.resume()
    }
}

extension CloudAccount {
    /// A sentence on how sharing is going, for Settings.
    var relayDescription: String? {
        guard relay != nil else { return nil }
        switch relayState {
        case "connected": return "Sharing to \(name(ofBus: shareBus ?? ""))."
        case "unauthorized": return "\(serverName) didn't accept this Mac's key. Sign out and in again."
        case "bus_not_found": return "That bus no longer exists. Choose another."
        case "connecting", nil: return "Connecting to \(serverName)…"
        default: return "Can't reach \(serverName); events aren't being shared. Retrying."
        }
    }

    var relayIsHealthy: Bool { relayState == "connected" }
}
