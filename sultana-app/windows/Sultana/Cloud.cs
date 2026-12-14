using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Threading;

namespace Sultana;

/// <summary>A bus on the hosted bridge.</summary>
internal sealed record CloudBus(string Id, string Name);

/// <summary>Where the built-in bridge relays to: the hosted bridge, a bus there, and this PC's key.</summary>
internal sealed record CloudRelay(string Url, string Bus, string Key, bool Raw);

/// <summary>
/// This PC's place on a hosted bridge ("Sultana cloud"): signing in, and the
/// two things being signed in is for.
///
///   Sharing    the built-in bridge relays this PC's agent events up to a
///              bus, so robots on other networks can follow them.
///   Following  the desktop robot watches a cloud bus instead of this PC's own
///              bridge, so it shows agents running somewhere else.
///
/// Signing in is pairing, the same way a robot does it: the app asks the
/// server for a code, opens the dashboard with the code filled in, and once
/// the person confirms there the server hands this PC its own device key.
/// The key lives in Credential Manager; everything else in settings.json.
///
/// Environment variables override the stored values without changing them:
/// SULTANA_CLOUD_URL, SULTANA_CLOUD_KEY, SULTANA_CLOUD_SHARE_BUS,
/// SULTANA_CLOUD_FOLLOW_BUS.
/// </summary>
internal sealed class CloudAccount : Observable
{
    public enum Phase
    {
        SignedOut,
        /// <summary>Waiting for the person to confirm PairingCode in the dashboard.</summary>
        Pairing,
        SignedIn,
    }

    public const string DefaultServer = "https://sultanabridge.of.glass";
    public const string DeviceModel = "Sultana for Windows";
    private const string KeyCredential = "cloud-device-key";

    private static class Key
    {
        public const string Server = "cloudServer";
        public const string DeviceId = "cloudDeviceID";
        public const string DeviceName = "cloudDeviceName";
        public const string ShareBus = "cloudShareBus";
        public const string ShareRaw = "cloudShareRaw";
        public const string FollowBus = "cloudFollowBus";
    }

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(8) };
    private readonly SettingsStore store = SettingsStore.Shared;

    private Phase state = Phase.SignedOut;
    private string? pairingCode;
    private string server;
    private string? deviceName;
    private IReadOnlyList<CloudBus> buses = [];
    private string? lastError;
    private string? shareBus;
    private bool shareRaw;
    private string? followBus;
    private string? relayState;
    private bool followBusMissing;

    private string key;
    private string? pairingId;
    private DispatcherTimer? pollTimer;

    public Phase State
    {
        get => state;
        private set => Set(ref state, value);
    }

    /// <summary>The code to confirm in the dashboard, while pairing.</summary>
    public string? PairingCode
    {
        get => pairingCode;
        private set => Set(ref pairingCode, value);
    }

    /// <summary>The hosted bridge's address. Only changeable while signed out.</summary>
    public string Server
    {
        get => server;
        set { if (Set(ref server, value)) store.Set(Key.Server, value); }
    }

    public string? DeviceName
    {
        get => deviceName;
        private set => Set(ref deviceName, value);
    }

    public IReadOnlyList<CloudBus> Buses
    {
        get => buses;
        private set => Set(ref buses, value);
    }

    public string? LastError
    {
        get => lastError;
        private set => Set(ref lastError, value);
    }

    /// <summary>The bus this PC's agents are relayed to, or null to keep them here.</summary>
    public string? ShareBus
    {
        get => shareBus;
        set { if (Set(ref shareBus, value)) store.Set(Key.ShareBus, value); }
    }

    /// <summary>Relay raw hook payloads too. Nothing uses them yet; off unless asked.</summary>
    public bool ShareRaw
    {
        get => shareRaw;
        set { if (Set(ref shareRaw, value)) store.Set(Key.ShareRaw, value); }
    }

    /// <summary>The bus the desktop robot watches, or null for this PC's own bridge.</summary>
    public string? FollowBus
    {
        get => followBus;
        set { if (Set(ref followBus, value)) store.Set(Key.FollowBus, value); }
    }

    /// <summary>
    /// What the built-in bridge last said about its relay: "connected",
    /// "unauthorized", "bus_not_found", "waiting", "connecting".
    /// </summary>
    public string? RelayState
    {
        get => relayState;
        set => Set(ref relayState, value);
    }

    /// <summary>The server says the bus the desktop robot follows isn't there.</summary>
    public bool FollowBusMissing
    {
        get => followBusMissing;
        set => Set(ref followBusMissing, value);
    }

    public string? DeviceId { get; private set; }
    public bool ServerFromEnvironment { get; }

    public CloudAccount()
    {
        static string? Variable(string name) =>
            Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : null;
        ServerFromEnvironment = Variable("SULTANA_CLOUD_URL") != null;
        server = Variable("SULTANA_CLOUD_URL") ?? store.GetString(Key.Server) ?? DefaultServer;
        DeviceId = store.GetString(Key.DeviceId);
        deviceName = store.GetString(Key.DeviceName);
        shareBus = Variable("SULTANA_CLOUD_SHARE_BUS") ?? store.GetString(Key.ShareBus);
        shareRaw = store.GetBool(Key.ShareRaw) ?? false;
        followBus = Variable("SULTANA_CLOUD_FOLLOW_BUS") ?? store.GetString(Key.FollowBus);
        // As with the bridge token: a key from the environment skips Credential Manager.
        key = Variable("SULTANA_CLOUD_KEY") ?? (DeviceId == null ? "" : CredentialStore.Read(KeyCredential) ?? "");
        if (key.Length > 0) state = Phase.SignedIn;
    }

    public bool IsSignedIn => state == Phase.SignedIn;

    public Uri? ServerUrl
    {
        get
        {
            string trimmed = server.Trim();
            if (trimmed.Length == 0) return null;
            string withScheme = trimmed.Contains("://") ? trimmed : $"https://{trimmed}";
            return Uri.TryCreate(withScheme, UriKind.Absolute, out Uri? url) && url.Host.Length > 0
                && url.Scheme is "http" or "https"
                    ? url
                    : null;
        }
    }

    /// <summary>The server's host, for status lines.</summary>
    public string ServerName => ServerUrl?.Host ?? server;

    public string NameOfBus(string id) => buses.FirstOrDefault(bus => bus.Id == id)?.Name ?? id;

    // ---- What the rest of the app asks --------------------------------------------

    /// <summary>Where the built-in bridge should relay to, if this PC is sharing.</summary>
    public CloudRelay? Relay =>
        IsSignedIn && shareBus != null && ServerUrl is Uri url ? new CloudRelay(url.AbsoluteUri, shareBus, key, shareRaw) : null;

    /// <summary>Where the desktop robot should connect, if it follows a cloud bus.</summary>
    public BridgeEndpoint? FollowEndpoint
    {
        get
        {
            if (!IsSignedIn || followBus == null || ServerUrl is not Uri url) return null;
            return new BridgeEndpoint(url.Host, url.Port, key, Secure: url.Scheme != "http", Bus: followBus);
        }
    }

    public string? DashboardUrl(string path = "/") =>
        ServerUrl is Uri url ? new Uri(url, path).AbsoluteUri : null;

    /// <summary>
    /// Where this PC connects as itself, following no bus: the connection it
    /// is told about its face preset on (PresetSync).
    /// </summary>
    public BridgeEndpoint? DeviceEndpoint =>
        IsSignedIn && ServerUrl is Uri url
            ? new BridgeEndpoint(url.Host, url.Port, key, Secure: url.Scheme != "http", Bus: null)
            : null;

    /// <summary>
    /// What this PC tells the server about itself once connected, so the
    /// dashboard can show it: what it is, the bus its robot follows, and the
    /// face preset it is running.
    /// </summary>
    public string DeviceStateFrame(string preset, uint presetVersion) => new JsonObject
    {
        ["type"] = "device.state",
        ["kind"] = "app",
        ["model"] = DeviceModel,
        ["fw"] = AppPaths.Version,
        ["name"] = deviceName ?? Environment.MachineName,
        ["bus"] = followBus,
        ["preset"] = preset,
        ["preset_version"] = presetVersion,
    }.ToJsonString();

    // ---- Signing in and out ----------------------------------------------------------

    /// <summary>Ask the server for a pairing code and open the dashboard to confirm it.</summary>
    public async void SignIn()
    {
        if (state != Phase.SignedOut) return;
        if (ServerUrl == null)
        {
            LastError = "That server address isn't a web address.";
            return;
        }
        LastError = null;
        var body = new JsonObject { ["kind"] = "app", ["model"] = DeviceModel, ["name"] = Environment.MachineName };
        var (status, json) = await Request(HttpMethod.Post, "/api/pair/start", body, authorized: false);
        if (state != Phase.SignedOut) return;
        if (status != 200 || Text(json, "pairing_id") is not string id || Text(json, "user_code") is not string code)
        {
            LastError = status == 404
                ? $"{ServerName} is a bridge for one person, so there is nothing to sign in to."
                : status == null ? $"Can't reach {ServerName}." : $"{ServerName} refused ({status}).";
            return;
        }
        pairingId = id;
        PairingCode = code;
        State = Phase.Pairing;
        OpenPairingPage();
        double interval = json?["interval"] is JsonValue value && value.TryGetValue(out double seconds) ? seconds : 3;
        pollTimer = Ui.Every(TimeSpan.FromSeconds(Math.Max(1, interval)), Poll);
    }

    public void CancelSignIn()
    {
        if (state != Phase.Pairing) return;
        StopPolling();
        State = Phase.SignedOut;
    }

    /// <summary>Open the dashboard at the code (again, if the browser tab was closed).</summary>
    public void OpenPairingPage()
    {
        if (pairingCode != null && DashboardUrl($"/pair?code={Uri.EscapeDataString(pairingCode)}") is string url)
        {
            Ui.Open(url);
        }
    }

    private void StopPolling()
    {
        pollTimer?.Stop();
        pollTimer = null;
        pairingId = null;
        PairingCode = null;
    }

    private async void Poll()
    {
        if (pairingId is not string asked) return;
        var (status, json) = await Request(
            HttpMethod.Post, "/api/pair/poll", new JsonObject { ["pairing_id"] = asked }, authorized: false);
        if (pairingId != asked) return;
        if (status is 202 or null) return;  // not yet, or a blip: keep asking
        StopPolling();
        if (status != 200 || Text(json, "key") is not string newKey || Text(json, "device_id") is not string id)
        {
            State = Phase.SignedOut;
            LastError = "The code ran out before it was confirmed. Sign in again for a new one.";
            return;
        }
        key = newKey;
        DeviceId = id;
        DeviceName = Text(json, "name");
        CredentialStore.Write(KeyCredential, newKey);
        store.Set(Key.DeviceId, id);
        store.Set(Key.DeviceName, deviceName);
        // The bus picked while confirming is where this PC's agents go.
        // What the desktop robot shows is left alone.
        if (Text(json, "bus") is string bus) ShareBus = bus;
        State = Phase.SignedIn;
        RefreshBuses();
    }

    /// <summary>
    /// Forget this PC's key. The device stays listed in the dashboard until
    /// it is removed there.
    /// </summary>
    public void SignOut(string? because = null)
    {
        StopPolling();
        key = "";
        DeviceId = null;
        DeviceName = null;
        Buses = [];
        RelayState = null;
        FollowBusMissing = false;
        CredentialStore.Delete(KeyCredential);
        store.Remove(Key.DeviceId);
        store.Remove(Key.DeviceName);
        ShareBus = null;
        FollowBus = null;
        LastError = because;
        State = Phase.SignedOut;
    }

    // ---- Buses -------------------------------------------------------------------------

    public async void RefreshBuses()
    {
        if (!IsSignedIn) return;
        var (status, json) = await Request(HttpMethod.Get, "/api/buses", null, authorized: true);
        if (!IsSignedIn) return;
        if (status == 401)
        {
            SignOut("This PC was removed from the account. Sign in again to add it back.");
            return;
        }
        if (status != 200 || json?["buses"] is not JsonArray list)
        {
            LastError = status == null ? $"Can't reach {ServerName}." : null;
            return;
        }
        LastError = null;
        var found = new List<CloudBus>();
        foreach (JsonNode? entry in list)
        {
            if (Text(entry, "id") is string id) found.Add(new CloudBus(id, Text(entry, "name") ?? id));
        }
        if (!found.SequenceEqual(buses)) Buses = found;
    }

    // ---- HTTP ----------------------------------------------------------------------------

    private static string? Text(JsonNode? node, string name) =>
        node is JsonObject json && json[name] is JsonValue value && value.TryGetValue(out string? text) ? text : null;

    /// <summary>
    /// A request to the hosted bridge as this PC (its key), with the body and
    /// the answer as they are. A null status means there was no answer.
    /// </summary>
    public async Task<(int? Status, byte[]? Body)> Send(HttpMethod method, string path, byte[]? json)
    {
        if (!IsSignedIn || DashboardUrl(path) is not string url) return (null, null);
        try
        {
            using var request = new HttpRequestMessage(method, url);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            if (json != null)
            {
                request.Content = new ByteArrayContent(json);
                request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            }
            using HttpResponseMessage response = await Http.SendAsync(request);
            return ((int)response.StatusCode, await response.Content.ReadAsByteArrayAsync());
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            return (null, null);
        }
    }

    /// <summary>The status and JSON body of a request; a null status means no answer.</summary>
    private async Task<(int? Status, JsonNode? Json)> Request(HttpMethod method, string path, JsonObject? body, bool authorized)
    {
        if (DashboardUrl(path) is not string url) return (null, null);
        try
        {
            using var request = new HttpRequestMessage(method, url);
            if (authorized) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            if (body != null) request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            using HttpResponseMessage response = await Http.SendAsync(request);
            JsonNode? json = null;
            try
            {
                json = JsonNode.Parse(await response.Content.ReadAsStringAsync());
            }
            catch (JsonException) { }
            return ((int)response.StatusCode, json);
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            return (null, null);
        }
    }

    // ---- For Settings ----------------------------------------------------------------------

    /// <summary>A sentence on how sharing is going.</summary>
    public string? RelayDescription => Relay == null ? null : relayState switch
    {
        "connected" => $"Sharing to {NameOfBus(shareBus ?? "")}.",
        "unauthorized" => $"{ServerName} didn't accept this PC's key. Sign out and in again.",
        "bus_not_found" => "That bus no longer exists. Choose another.",
        "connecting" or null => $"Connecting to {ServerName}…",
        _ => $"Can't reach {ServerName}; events aren't being shared. Retrying.",
    };

    public bool RelayIsHealthy => relayState == "connected";
}
