using System.IO;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;
using System.Windows.Threading;

namespace Sultana;

/// <summary>Where the bridge is and how to authenticate.</summary>
/// <param name="Token">The bridge's token, or on a hosted bridge this PC's device key.</param>
/// <param name="Secure">Over TLS (a hosted bridge), rather than plain on this PC or network.</param>
/// <param name="Bus">The bus to follow. A local bridge has one bus and needs none named.</param>
internal sealed record BridgeEndpoint(string Host, int Port, string Token, bool Secure = false, string? Bus = null)
{
    public bool IsComplete => Host.Length > 0 && Port is >= 1 and <= 65535 && Token.Length > 0 && Url != null;
    public string DisplayName => Secure && Port == 443 ? Host : $"{Host}:{Port}";

    public Uri? Url
    {
        get
        {
            try
            {
                var builder = new UriBuilder(Secure ? "wss" : "ws", Host, Port, "/ws");
                if (Bus != null) builder.Query = "bus=" + Uri.EscapeDataString(Bus);
                return builder.Uri;
            }
            catch (UriFormatException)
            {
                return null;
            }
        }
    }
}

/// <summary>
/// WebSocket client for the bridge, with the robot's connection policy
/// (robot/sultana-bot-v4/src/bridge/BridgeClient.cpp): a ping every 15 s, a 3 s
/// pong timeout, reconnect after 2 s (15 s after a rejected token). The robot
/// drops the socket on the second missed pong; .NET drops it on the first.
/// Everything is reported on the UI thread.
/// </summary>
internal sealed class BridgeSocket
{
    public enum State
    {
        Stopped,
        NotConfigured,
        Connecting,
        Connected,
        Unauthorized,
        WaitingToRetry,
    }

    public static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(15);
    public static readonly TimeSpan HeartbeatTimeout = TimeSpan.FromSeconds(3);
    public static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(5);
    public static readonly TimeSpan ReconnectDelay = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan UnauthorizedRetryDelay = TimeSpan.FromSeconds(15);
    private const int MaximumMessageBytes = 16 << 20;

    public event Action? StatusChanged;
    public event Action? Opened;
    public event Action? Closed;
    public event Action<string>? Received;

    public State Status { get; private set; } = State.Stopped;
    /// <summary>Why the socket is waiting to retry.</summary>
    public string? RetryReason { get; private set; }
    public BridgeEndpoint? Endpoint { get; private set; }
    public bool IsOpen => open != null;

    /// <summary>One attempt at a connection; a newer one supersedes it.</summary>
    private sealed class Connection
    {
        public readonly ClientWebSocket Socket = new();
        public readonly CancellationTokenSource Cancel = new();
        public readonly Channel<string> Outgoing = Channel.CreateUnbounded<string>();
    }

    private Connection? current;
    private Connection? open;
    private DispatcherTimer? reconnectTimer;

    private void SetStatus(State status, string? reason = null)
    {
        if (Status == status && RetryReason == reason) return;
        Status = status;
        RetryReason = reason;
        Log.Bridge($"status: {status}{(reason == null ? "" : $" ({reason})")}");
        StatusChanged?.Invoke();
    }

    public void Start(BridgeEndpoint endpoint)
    {
        Stop();
        Endpoint = endpoint;
        if (!endpoint.IsComplete)
        {
            SetStatus(State.NotConfigured);
            return;
        }
        Connect();
    }

    public void Stop()
    {
        reconnectTimer?.Stop();
        reconnectTimer = null;
        Connection? ending = current;
        current = null;
        FinishOpen();
        if (ending != null) Abandon(ending);
        SetStatus(State.Stopped);
    }

    /// <summary>Cuts short a wait to reconnect, for when the bridge has just come up.</summary>
    public void RetryNow()
    {
        if (reconnectTimer == null) return;
        reconnectTimer.Stop();
        reconnectTimer = null;
        Connect();
    }

    public void Send(string text) => open?.Outgoing.Writer.TryWrite(text);

    // ---- Connection lifecycle -------------------------------------------------

    private void Connect()
    {
        if (Endpoint?.Url is not Uri url) return;
        SetStatus(State.Connecting);
        var connection = new Connection();
        connection.Socket.Options.SetRequestHeader("Authorization", $"Bearer {Endpoint.Token}");
        connection.Socket.Options.KeepAliveInterval = HeartbeatInterval;
        connection.Socket.Options.KeepAliveTimeout = HeartbeatTimeout;
        connection.Socket.Options.CollectHttpResponseDetails = true;
        current = connection;
        _ = Run(connection, url);
    }

    /// <summary>
    /// The whole life of one connection. Awaits come back on the UI thread, so
    /// nothing here needs a lock.
    /// </summary>
    private async Task Run(Connection connection, Uri url)
    {
        string? reason = null;
        try
        {
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(connection.Cancel.Token))
            {
                timeout.CancelAfter(ConnectTimeout);
                await connection.Socket.ConnectAsync(url, timeout.Token);
            }
            if (connection != current) return;
            open = connection;
            SetStatus(State.Connected);
            _ = Pump(connection);
            Opened?.Invoke();

            var buffer = new byte[64 * 1024];
            using var message = new MemoryStream();
            while (connection == current)
            {
                WebSocketReceiveResult result = await connection.Socket.ReceiveAsync(buffer, connection.Cancel.Token);
                if (connection != current) return;
                if (result.MessageType == WebSocketMessageType.Close) break;
                message.Write(buffer, 0, result.Count);
                if (message.Length > MaximumMessageBytes) throw new WebSocketException("message too large");
                if (!result.EndOfMessage) continue;
                string text = Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length);
                message.SetLength(0);
                Received?.Invoke(text);
            }
        }
        catch (OperationCanceledException)
        {
            reason = "timed out";
        }
        catch (Exception error) when (error is WebSocketException or IOException or InvalidOperationException)
        {
            reason = (error.InnerException ?? error).Message;
        }

        if (connection != current) return;  // stopped, or replaced, on purpose
        current = null;
        FinishOpen();
        bool unauthorized = connection.Socket.HttpStatusCode == HttpStatusCode.Unauthorized;
        Abandon(connection);
        if (unauthorized)
        {
            SetStatus(State.Unauthorized);
            ScheduleReconnect(UnauthorizedRetryDelay);
        }
        else
        {
            SetStatus(State.WaitingToRetry, reason ?? "connection closed");
            ScheduleReconnect(ReconnectDelay);
        }
    }

    /// <summary>Sends queued text frames one at a time (a socket takes one send at once).</summary>
    private static async Task Pump(Connection connection)
    {
        try
        {
            await foreach (string text in connection.Outgoing.Reader.ReadAllAsync(connection.Cancel.Token))
            {
                await connection.Socket.SendAsync(
                    Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, endOfMessage: true, connection.Cancel.Token);
            }
        }
        catch (Exception error) when (error is OperationCanceledException or WebSocketException or IOException
            or InvalidOperationException)
        {
            if (error is not OperationCanceledException) Log.Bridge($"send failed: {error.Message}");
        }
    }

    private static void Abandon(Connection connection)
    {
        connection.Outgoing.Writer.TryComplete();
        connection.Cancel.Cancel();
        connection.Socket.Abort();
        connection.Socket.Dispose();
    }

    private void FinishOpen()
    {
        if (open == null) return;
        open = null;
        Closed?.Invoke();
    }

    private void ScheduleReconnect(TimeSpan delay)
    {
        reconnectTimer?.Stop();
        reconnectTimer = Ui.After(delay, () =>
        {
            reconnectTimer = null;
            Connect();
        });
    }
}
