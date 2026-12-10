import CoreGraphics
import Foundation
import Security
import ServiceManagement

enum TurnEndBounce: String, CaseIterable, Identifiable {
    case off, once, untilActive
    var id: String { rawValue }
    var label: String {
        switch self {
        case .off: "Don't bounce"
        case .once: "Bounce once"
        case .untilActive: "Bounce until I switch to it"
        }
    }
}

enum BridgeMode: String, CaseIterable, Identifiable {
    /// The app runs the bridge itself (BuiltInBridge) on port 8787.
    case builtIn
    /// A bridge run some other way, here or on another computer.
    case external
    var id: String { rawValue }
    var label: String {
        switch self {
        case .builtIn: "Built-in bridge"
        case .external: "External bridge"
        }
    }
}

/// User settings. The bridge token lives in the Keychain; everything else in
/// UserDefaults. Environment variables override the stored connection
/// settings without changing them (handy when running from Xcode):
/// SULTANA_BRIDGE_MODE (builtIn or external), SULTANA_BRIDGE_PORT and
/// SULTANA_BRIDGE_TOKEN for either mode, SULTANA_BRIDGE_HOST for external.
@MainActor
final class AppPreferences: ObservableObject {
    private enum Key {
        static let bridgeMode = "bridgeMode"
        static let allowNetworkRobots = "allowNetworkRobots"
        static let bridgeTurnLogs = "bridgeTurnLogs"
        static let host = "bridgeHost"
        static let port = "bridgePort"
        static let turnEndBounce = "turnEndBounce"
        static let attentionBounce = "attentionBounce"
        static let dockFramesPerSecond = "dockFramesPerSecond"
        static let robotWindowVisible = "robotWindowVisible"
        static let robotWindowOnTop = "robotWindowOnTop"
        static let armColorHex = "armColorHex"
        static let bodyColorHex = "bodyColorHex"
        static let robotSize = "robotSize"
        static let robotCustomWidth = "robotCustomWidth"
        static let soundEnabled = "soundEnabled"
        /// Where AppKit saved the robot window's frame, which held its size
        /// before the size was a setting.
        static let legacyRobotFrame = "NSWindow Frame SultanaRobotWindow"
    }

    static let dockFrameRates = [30, 15, 10]
    /// The sultana plugin's hooks post to this port, so the built-in bridge
    /// always uses it.
    static let builtInPort = 8787

    private let defaults = UserDefaults.standard

    @Published var bridgeMode: BridgeMode { didSet { defaults.set(bridgeMode.rawValue, forKey: Key.bridgeMode) } }
    /// Whether the built-in bridge listens on every interface, so robots can
    /// reach it, or only on this Mac.
    @Published var allowNetworkRobots: Bool {
        didSet { defaults.set(allowNetworkRobots, forKey: Key.allowNetworkRobots) }
    }
    /// Per-turn hook logs from the built-in bridge, for making fixtures. No UI:
    /// defaults write com.lachlansleight.sultana.dock bridgeTurnLogs -bool YES
    let bridgeTurnLogs: Bool
    @Published var host: String { didSet { defaults.set(host, forKey: Key.host) } }
    @Published var port: Int { didSet { defaults.set(port, forKey: Key.port) } }
    @Published private(set) var token: String
    @Published var turnEndBounce: TurnEndBounce {
        didSet { defaults.set(turnEndBounce.rawValue, forKey: Key.turnEndBounce) }
    }
    @Published var attentionBounce: Bool { didSet { defaults.set(attentionBounce, forKey: Key.attentionBounce) } }
    @Published var dockFramesPerSecond: Int {
        didSet { defaults.set(dockFramesPerSecond, forKey: Key.dockFramesPerSecond) }
    }
    @Published var robotWindowVisible: Bool {
        didSet { defaults.set(robotWindowVisible, forKey: Key.robotWindowVisible) }
    }
    @Published var robotWindowOnTop: Bool {
        didSet { defaults.set(robotWindowOnTop, forKey: Key.robotWindowOnTop) }
    }
    /// The robot's arm colour, "#RRGGBB".
    @Published var armColorHex: String {
        didSet { defaults.set(armColorHex, forKey: Key.armColorHex) }
    }
    @Published var robotSize: RobotSize { didSet { defaults.set(robotSize.rawValue, forKey: Key.robotSize) } }
    /// The width for RobotSize.custom, in points.
    @Published var robotCustomWidth: Double {
        didSet { defaults.set(robotCustomWidth, forKey: Key.robotCustomWidth) }
    }
    /// The robot window's width in points, whichever kind of size is chosen.
    var robotWidth: CGFloat { robotSize.width ?? CGFloat(robotCustomWidth) }
    /// The robot's body colour, "#RRGGBB"; its rim is shaded darker.
    @Published var bodyColorHex: String {
        didSet { defaults.set(bodyColorHex, forKey: Key.bodyColorHex) }
    }

    /// Whether the robot's sounds play through this Mac. Off unless turned on.
    @Published var soundEnabled: Bool {
        didSet { defaults.set(soundEnabled, forKey: Key.soundEnabled) }
    }

    let environmentMode: BridgeMode?
    let environmentHost: String?
    let environmentPort: Int?
    let environmentToken: String?
    var hasEnvironmentOverride: Bool {
        environmentMode != nil || environmentHost != nil || environmentPort != nil || environmentToken != nil
    }

    init() {
        let storedHost = defaults.string(forKey: Key.host)
        let storedPort = defaults.integer(forKey: Key.port)
        host = storedHost ?? "127.0.0.1"
        port = storedPort == 0 ? Self.builtInPort : storedPort
        // Before there was a built-in bridge, everyone connected to an
        // external one. Keep those pointed at another address or port there.
        let pointsElsewhere =
            !["127.0.0.1", "localhost", "::1"].contains(storedHost ?? "127.0.0.1")
            || (storedPort != 0 && storedPort != Self.builtInPort)
        bridgeMode =
            BridgeMode(rawValue: defaults.string(forKey: Key.bridgeMode) ?? "")
            ?? (storedHost != nil && pointsElsewhere ? .external : .builtIn)
        allowNetworkRobots = defaults.bool(forKey: Key.allowNetworkRobots)
        bridgeTurnLogs = defaults.bool(forKey: Key.bridgeTurnLogs)
        turnEndBounce = TurnEndBounce(rawValue: defaults.string(forKey: Key.turnEndBounce) ?? "") ?? .once
        attentionBounce = defaults.object(forKey: Key.attentionBounce) as? Bool ?? true
        let fps = defaults.integer(forKey: Key.dockFramesPerSecond)
        dockFramesPerSecond = Self.dockFrameRates.contains(fps) ? fps : 30
        robotWindowVisible = defaults.bool(forKey: Key.robotWindowVisible)
        robotWindowOnTop = defaults.bool(forKey: Key.robotWindowOnTop)
        let storedArm = defaults.string(forKey: Key.armColorHex) ?? ""
        armColorHex = CGColor.fromHex(storedArm) == nil ? RobotLayout.defaultArmColorHex : storedArm
        let storedBody = defaults.string(forKey: Key.bodyColorHex) ?? ""
        bodyColorHex = CGColor.fromHex(storedBody) == nil ? RobotLayout.defaultBodyColorHex : storedBody
        let storedWidth = defaults.double(forKey: Key.robotCustomWidth)
        var customWidth = storedWidth > 0 ? Double(RobotSize.clamp(storedWidth)) : 320
        var size = RobotSize.medium
        if let stored = RobotSize(rawValue: defaults.string(forKey: Key.robotSize) ?? "") {
            size = stored
        } else if let width = Self.legacyRobotWidth(defaults) {
            // From before the size was a setting: keep whatever size the
            // robot was, as a preset if it was one.
            size = RobotSize.presets.first { abs(($0.width ?? 0) - width) < 1 } ?? .custom
            if size == .custom { customWidth = Double(RobotSize.clamp(width)) }
        }
        robotSize = size
        robotCustomWidth = customWidth
        soundEnabled = defaults.bool(forKey: Key.soundEnabled)

        let env = ProcessInfo.processInfo.environment
        environmentMode = env["SULTANA_BRIDGE_MODE"].flatMap { BridgeMode(rawValue: $0) }
        environmentHost = env["SULTANA_BRIDGE_HOST"].flatMap { $0.isEmpty ? nil : $0 }
        environmentPort = env["SULTANA_BRIDGE_PORT"].flatMap { Int($0) }
        environmentToken = env["SULTANA_BRIDGE_TOKEN"].flatMap { $0.isEmpty ? nil : $0 }
        // Skip the Keychain entirely when the environment supplies a token:
        // ad-hoc signed debug builds get a Keychain prompt after every rebuild.
        token = environmentToken == nil ? (Keychain.readToken() ?? "") : ""
    }

    /// The width in AppKit's saved frame string ("x y width height ...").
    private static func legacyRobotWidth(_ defaults: UserDefaults) -> CGFloat? {
        let fields = (defaults.string(forKey: Key.legacyRobotFrame) ?? "").split(separator: " ")
        guard fields.count >= 3, let width = Double(fields[2]), width > 0 else { return nil }
        return CGFloat(width)
    }

    var mode: BridgeMode { environmentMode ?? bridgeMode }

    /// The endpoint to connect to, environment overrides applied.
    var endpoint: BridgeEndpoint {
        switch mode {
        case .builtIn:
            BridgeEndpoint(
                host: "127.0.0.1", port: environmentPort ?? Self.builtInPort, token: environmentToken ?? token)
        case .external:
            BridgeEndpoint(
                host: environmentHost ?? host, port: environmentPort ?? port, token: environmentToken ?? token)
        }
    }

    /// How to run the built-in bridge; `relay` is where it should pass this
    /// Mac's events on to, if anywhere (CloudAccount.relay).
    func builtInConfiguration(relay: (url: String, bus: String, key: String, raw: Bool)?) -> BuiltInBridge.Configuration {
        BuiltInBridge.Configuration(
            host: allowNetworkRobots ? "0.0.0.0" : "127.0.0.1", port: environmentPort ?? Self.builtInPort,
            token: environmentToken ?? token, turnLogs: bridgeTurnLogs,
            upstreamURL: relay?.url, upstreamBus: relay?.bus, upstreamKey: relay?.key, upstreamRaw: relay?.raw ?? false)
    }

    /// The built-in bridge needs a token for the clients that connect to it
    /// (this app and robots), so make one the first time it runs.
    func ensureToken() {
        guard environmentToken == nil, token.isEmpty else { return }
        var bytes = [UInt8](repeating: 0, count: 24)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return }
        token = bytes.map { String(format: "%02x", $0) }.joined()
        Keychain.writeToken(token)
    }

    func saveToken(_ token: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != self.token else { return }
        Keychain.writeToken(trimmed)
        self.token = trimmed
    }

    func saveConnection(host: String, port: Int, token: String) {
        self.host = host.trimmingCharacters(in: .whitespacesAndNewlines)
        self.port = port
        saveToken(token)
    }
}

/// Open at login, through SMAppService (macOS 13+). Registers the app at
/// its current location, so register a copy in /Applications rather than a
/// build in DerivedData.
enum LoginItem {
    static var status: SMAppService.Status { SMAppService.mainApp.status }
    static var isEnabled: Bool { status == .enabled }

    static func setEnabled(_ enabled: Bool) throws {
        if enabled {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    }
}

/// The app's secrets, stored as generic passwords in the login Keychain: the
/// bridge token, and this Mac's key on a hosted bridge.
enum Keychain {
    private static let service = "com.lachlansleight.sultana.dock"
    private static let tokenAccount = "bridge-token"

    private static func baseQuery(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func readToken() -> String? { read(account: tokenAccount) }

    @discardableResult
    static func writeToken(_ token: String) -> Bool {
        write(account: tokenAccount, value: token, label: "Sultana bridge token")
    }

    static func read(account: String) -> String? {
        var query = baseQuery(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            if status != errSecItemNotFound { Log.app.error("keychain read failed: \(status)") }
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    static func write(account: String, value: String, label: String) -> Bool {
        let data = Data(value.utf8)
        let update = SecItemUpdate(baseQuery(account) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if update == errSecSuccess { return true }
        var add = baseQuery(account)
        add[kSecValueData as String] = data
        add[kSecAttrLabel as String] = label
        let status = SecItemAdd(add as CFDictionary, nil)
        if status != errSecSuccess { Log.app.error("keychain write failed: \(status)") }
        return status == errSecSuccess
    }

    static func delete(account: String) {
        let status = SecItemDelete(baseQuery(account) as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound { Log.app.error("keychain delete failed: \(status)") }
    }
}

/// Values worth importing from the bridge's .env file.
struct DotEnv {
    var token: String?
    var port: Int?
    var host: String?

    init(contentsOf url: URL) throws {
        let text = try String(contentsOf: url, encoding: .utf8)
        for raw in text.split(whereSeparator: \.isNewline) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.hasPrefix("#"), let eq = line.firstIndex(of: "=") else { continue }
            let key = line[..<eq].trimmingCharacters(in: .whitespaces)
            var value = line[line.index(after: eq)...].trimmingCharacters(in: .whitespaces)
            if value.count >= 2, let first = value.first, first == "\"" || first == "'", value.last == first {
                value = String(value.dropFirst().dropLast())
            }
            switch key {
            case "BRIDGE_TOKEN": token = value
            case "BRIDGE_PORT": port = Int(value)
            case "BRIDGE_HOST": host = value
            default: break
            }
        }
    }

    /// A host to connect to: the bind address, unless it binds everywhere.
    var connectHost: String? {
        guard let host, !host.isEmpty else { return nil }
        return host == "0.0.0.0" || host == "::" ? "127.0.0.1" : host
    }
}
