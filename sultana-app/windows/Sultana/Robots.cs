using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json;
using System.Windows.Threading;

namespace Sultana;

/// <summary>
/// Robots connected to the bridge, from its GET /api/clients: a robot is a
/// WebSocket client whose User-Agent is arduinoWebSockets' fixed
/// `arduino-WebSocket-Client`. Polled every 3 s while Settings shows it.
/// </summary>
internal sealed class RobotMonitor(AppPreferences preferences) : Observable
{
    public sealed record Robot(string Id, string Address);

    public enum State
    {
        Checking,
        Connected,
        Unavailable,
    }

    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(3);
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(2) };

    public State Status { get; private set; } = State.Checking;
    public IReadOnlyList<Robot> Robots { get; private set; } = [];
    /// <summary>Why the list is unavailable.</summary>
    public string? Reason { get; private set; }

    private DispatcherTimer? timer;

    public void Start()
    {
        if (timer != null) return;
        _ = Poll();
        timer = Ui.Every(PollInterval, () => _ = Poll());
    }

    public void Stop()
    {
        timer?.Stop();
        timer = null;
    }

    private void Report(State status, IReadOnlyList<Robot> robots, string? reason)
    {
        if (Status == status && Reason == reason && Robots.SequenceEqual(robots)) return;
        Status = status;
        Robots = robots;
        Reason = reason;
        Changed(nameof(Status));
    }

    private async Task Poll()
    {
        BridgeEndpoint endpoint = preferences.Endpoint;
        if (!endpoint.IsComplete)
        {
            Report(State.Unavailable, [], "Set up the bridge first.");
            return;
        }
        try
        {
            using var request = new HttpRequestMessage(
                HttpMethod.Get, new UriBuilder("http", endpoint.Host, endpoint.Port, "/api/clients").Uri);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", endpoint.Token);
            using HttpResponseMessage response = await Http.SendAsync(request);
            if (response.StatusCode == HttpStatusCode.NotFound)
            {
                Report(State.Unavailable, [], "This bridge is too old to list robots.");
            }
            else if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                Report(State.Unavailable, [], "The bridge rejected the token.");
            }
            else if (response.StatusCode == HttpStatusCode.OK)
            {
                using JsonDocument list = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                var robots = new List<Robot>();
                foreach (JsonElement client in list.RootElement.GetProperty("clients").EnumerateArray())
                {
                    if (client.GetProperty("user_agent").GetString()?.Contains("arduino-WebSocket") == true)
                    {
                        robots.Add(new Robot(
                            client.GetProperty("client_id").GetString() ?? "", client.GetProperty("address").GetString() ?? ""));
                    }
                }
                Report(State.Connected, robots, null);
            }
            else
            {
                Report(State.Unavailable, [], "Can't reach the bridge.");
            }
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException
            or KeyNotFoundException or InvalidOperationException)
        {
            Report(State.Unavailable, [], "Can't reach the bridge.");
        }
    }
}

internal static class LocalNetwork
{
    /// <summary>
    /// This PC's IPv4 address on its local network (Wi-Fi or Ethernet), the
    /// bridge host a robot's setup portal asks for. An adapter with a gateway
    /// comes first, so virtual switches and VPN tunnels don't win.
    /// </summary>
    public static string? Ipv4Address()
    {
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces()
                .Where(adapter => adapter.OperationalStatus == OperationalStatus.Up
                    && adapter.NetworkInterfaceType is NetworkInterfaceType.Ethernet or NetworkInterfaceType.Wireless80211
                        or NetworkInterfaceType.GigabitEthernet)
                .Select(adapter => (adapter, properties: adapter.GetIPProperties()))
                .OrderByDescending(found => found.properties.GatewayAddresses.Any(
                    gateway => gateway.Address.AddressFamily == AddressFamily.InterNetwork
                        && !gateway.Address.Equals(IPAddress.Any)))
                .SelectMany(found => found.properties.UnicastAddresses)
                .Select(unicast => unicast.Address)
                .Where(address => address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(address))
                .Select(address => address.ToString())
                .FirstOrDefault(text => !text.StartsWith("169.254.", StringComparison.Ordinal));  // self-assigned: no network
        }
        catch (NetworkInformationException)
        {
            return null;
        }
    }
}
