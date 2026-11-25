using System.Net;
using System.Net.Sockets;

namespace Sar.Telemetry.Api.Tests;

/// <summary>A minimal TCP forwarder: stands in for a NATS server that becomes reachable at an address after a service has been started against it.</summary>
internal sealed class TcpForwarder : IAsyncDisposable
{
    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _accepting;

    private TcpForwarder(int port, string host, int targetPort)
    {
        _listener = new TcpListener(IPAddress.Loopback, port);
        _listener.Start();
        _accepting = Task.Run(() => AcceptAsync(host, targetPort));
    }

    public static TcpForwarder Start(int port, string host, int targetPort) => new(port, host, targetPort);

    private async Task AcceptAsync(string host, int targetPort)
    {
        try
        {
            while (!_cts.IsCancellationRequested)
            {
                var client = await _listener.AcceptTcpClientAsync(_cts.Token);
                _ = Task.Run(() => PumpAsync(client, host, targetPort));
            }
        }
        catch (OperationCanceledException)
        {
            // stopped
        }
    }

    private async Task PumpAsync(TcpClient client, string host, int targetPort)
    {
        using (client)
        using (var upstream = new TcpClient())
        {
            await upstream.ConnectAsync(host, targetPort, _cts.Token);
            var a = client.GetStream();
            var b = upstream.GetStream();
            await Task.WhenAny(a.CopyToAsync(b, _cts.Token), b.CopyToAsync(a, _cts.Token));
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _cts.CancelAsync();
        _listener.Stop();
        try
        {
            await _accepting;
        }
        catch (Exception error) when (error is OperationCanceledException or ObjectDisposedException or SocketException)
        {
            // stopped
        }

        _cts.Dispose();
    }
}
