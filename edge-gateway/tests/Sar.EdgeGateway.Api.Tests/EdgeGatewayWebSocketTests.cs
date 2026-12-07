using System.Net.WebSockets;
using System.Text;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayWebSocketTests
{
    [Fact]
    public async Task Websocket_upgrade_for_c2_hub_works_through_gateway()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Origin", EdgeGatewayTestHarness.AllowedOrigin);

        var wsUri = new UriBuilder(harness.GatewayAddress)
        {
            Scheme = "ws",
            Path = "/hubs/c2",
        }.Uri;

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await socket.ConnectAsync(wsUri, cts.Token);
        Assert.Equal(WebSocketState.Open, socket.State);

        var payload = Encoding.UTF8.GetBytes("ping-c2");
        await socket.SendAsync(payload, WebSocketMessageType.Text, endOfMessage: true, cts.Token);

        var buffer = new byte[256];
        var received = await socket.ReceiveAsync(buffer, cts.Token);
        var reply = Encoding.UTF8.GetString(buffer, 0, received.Count);

        Assert.Equal("realtime-gateway:/hubs/c2:ping-c2", reply);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", cts.Token);
    }

    [Fact]
    public async Task Websocket_upgrade_from_non_configured_origin_is_rejected()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Origin", EdgeGatewayTestHarness.DisallowedOrigin);

        var wsUri = new UriBuilder(harness.GatewayAddress)
        {
            Scheme = "ws",
            Path = "/hubs/c2",
        }.Uri;

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await Assert.ThrowsAsync<WebSocketException>(() => socket.ConnectAsync(wsUri, cts.Token));
    }

    /// <summary>S7-09 AC 2: the field hub (ICD-001 section 4.4) upgrades to a WebSocket through the gateway and reaches the realtime-gateway.</summary>
    [Fact]
    public async Task Websocket_upgrade_for_field_hub_works_through_gateway()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Origin", EdgeGatewayTestHarness.AllowedOrigin);
        socket.Options.SetRequestHeader("Authorization", "Bearer user-token");

        var wsUri = new UriBuilder(harness.GatewayAddress)
        {
            Scheme = "ws",
            Path = "/hubs/field",
        }.Uri;

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await socket.ConnectAsync(wsUri, cts.Token);
        Assert.Equal(WebSocketState.Open, socket.State);

        await socket.SendAsync(Encoding.UTF8.GetBytes("ping-field"), WebSocketMessageType.Text, endOfMessage: true, cts.Token);
        var buffer = new byte[256];
        var received = await socket.ReceiveAsync(buffer, cts.Token);

        Assert.Equal("realtime-gateway:/hubs/field:ping-field", Encoding.UTF8.GetString(buffer, 0, received.Count));
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", cts.Token);
    }

    [Fact]
    public async Task Websocket_upgrade_for_field_hub_from_non_configured_origin_is_rejected()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("Origin", EdgeGatewayTestHarness.DisallowedOrigin);

        var wsUri = new UriBuilder(harness.GatewayAddress) { Scheme = "ws", Path = "/hubs/field" }.Uri;

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await Assert.ThrowsAsync<WebSocketException>(() => socket.ConnectAsync(wsUri, cts.Token));
    }
}
