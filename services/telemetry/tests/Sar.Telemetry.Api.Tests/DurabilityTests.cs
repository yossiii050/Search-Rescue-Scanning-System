using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Api.Tests;

/// <summary>NFR-802 AC 1: killing the server immediately after an acknowledgement loses no acknowledged data (S2-11 AC 3).</summary>
[Collection("infrastructure")]
public sealed class DurabilityTests(InfrastructureFixture infra)
{
    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    /// <summary>The service as its own operating-system process, so that it can be killed like a crashing server.</summary>
    private sealed class ServiceProcess : IAsyncDisposable
    {
        private readonly Process _process;

        private ServiceProcess(Process process, int port)
        {
            _process = process;
            Port = port;
        }

        public int Port { get; }

        public static async Task<ServiceProcess> StartAsync(string connectionString, string natsUrl)
        {
            var dll = Path.Combine(AppContext.BaseDirectory, "Sar.Telemetry.Api.dll");
            Assert.True(File.Exists(dll), $"service not found at {dll}");
            var port = FreePort();
            var info = new ProcessStartInfo("dotnet") { RedirectStandardOutput = true, RedirectStandardError = true };
            info.ArgumentList.Add(dll);
            info.Environment["ASPNETCORE_URLS"] = $"http://127.0.0.1:{port}";
            info.Environment["ASPNETCORE_ENVIRONMENT"] = "Development";
            info.Environment["Sar__Telemetry__Database__ConnectionString"] = connectionString;
            info.Environment["Sar__Telemetry__Database__MigrateOnStartup"] = "true";
            info.Environment["Sar__Messaging__Url"] = natsUrl;
            info.Environment["Sar__Authorization__Development__Enabled"] = "true";
            info.Environment["Sar__Authorization__Development__Principals__simulator__0"] = "exercise-controller";
            var process = Process.Start(info)!;
            _ = process.StandardOutput.ReadToEndAsync();
            _ = process.StandardError.ReadToEndAsync();
            var service = new ServiceProcess(process, port);

            using var http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
            while (true)
            {
                try
                {
                    using var ready = await http.GetAsync(new Uri("/health/ready", UriKind.Relative), timeout.Token);
                    if (ready.IsSuccessStatusCode)
                    {
                        return service;
                    }
                }
                catch (HttpRequestException)
                {
                    // not listening yet
                }

                Assert.False(process.HasExited, "the service exited while starting");
                await Task.Delay(200, timeout.Token);
            }
        }

        public void Kill() => _process.Kill(entireProcessTree: true);

        public async ValueTask DisposeAsync()
        {
            if (!_process.HasExited)
            {
                _process.Kill(entireProcessTree: true);
            }

            await _process.WaitForExitAsync();
            _process.Dispose();
        }
    }

    [Fact]
    public async Task Killing_the_service_right_after_the_200_loses_neither_the_reports_nor_the_event()
    {
        var connectionString = await infra.CreateDatabaseAsync();
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var now = TestEvents.Now();

        // 1. The first process: the read model gets the participation, a batch is uploaded and acknowledged, then the process is killed.
        //    NATS is unreachable for it, so the event cannot have been published: it can only survive in the outbox.
        await using (var first = await ServiceProcess.StartAsync(connectionString, "nats://127.0.0.1:1"))
        {
            await using (var seed = TelemetryFactory.Create(connectionString, "nats://127.0.0.1:1"))
            {
                await TestEvents.ProjectAsync(
                    seed,
                    TestEvents.Incident(incident),
                    TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = now.AddMinutes(-10) }]));
            }

            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{first.Port}") };
            client.DefaultRequestHeaders.Add("X-Dev-Principal", "simulator");
            static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);
            var body = JsonSerializer.Serialize(new
            {
                batchId = Guid.NewGuid(),
                participationId = participation,
                sourceId = "sim-kill",
                sourceType = "simulator",
                precisionClass = "simulated",
                sentAt = Iso(now),
                reports = new[]
                {
                    new { seq = 0, deviceTime = Iso(now.AddMinutes(-2)), lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0 },
                    new { seq = 1, deviceTime = Iso(now.AddMinutes(-1)), lat = 31.011, lon = 34.951, horizontalAccuracyM = 5.0 },
                },
            });

            using var response = await client.PostAsync(new Uri("/v1/telemetry/batches", UriKind.Relative), new StringContent(body, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(2, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("acceptedCount").GetInt32());

            first.Kill(); // right after the acknowledgement
        }

        // 2. Nothing acknowledged is lost: both reports and the event are in the database.
        await using (var connection = new NpgsqlConnection(connectionString))
        {
            await connection.OpenAsync();
            Assert.Equal(2L, await Scalar(connection, "SELECT count(*) FROM reports WHERE participation_id = @p", participation));
            Assert.Equal(1L, await Scalar(connection, "SELECT count(*) FROM outbox WHERE sent_at IS NULL", participation));
        }

        // 3. A new process on the same database, with NATS reachable, publishes the event that the killed one had committed.
        await using var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Telemetry]);
        var received = Channel.CreateUnbounded<EventEnvelope>();
        using var cts = new CancellationTokenSource();
        var consumer = Task.Run(() => bus.ConsumeAsync(
            new EventConsumerOptions("TELEMETRY", "kill-test-" + Guid.NewGuid().ToString("N")[..8], [$"sar.telemetry.reports-accepted.{incident:D}"]),
            (e, _) =>
            {
                received.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            },
            cts.Token));

        await using var second = await ServiceProcess.StartAsync(connectionString, infra.NatsUrl);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var published = await received.Reader.ReadAsync(timeout.Token);

        Assert.Equal("sar.telemetry.reports-accepted.v1", published.Type);
        Assert.Equal(2, published.Data.GetProperty("reports").GetArrayLength());
        Assert.True(ContractSchemas.Validate("events", "ReportsAcceptedData", published.Data.GetRawText()).IsValid);

        await cts.CancelAsync();
        try
        {
            await consumer;
        }
        catch (OperationCanceledException)
        {
            // stopped
        }
    }

    // S7-07 AC 2: a restart between persisting a priority event and publishing it loses nothing; the outbox relay publishes it later.
    [Fact]
    public async Task Killing_the_service_right_after_the_202_loses_no_priority_event()
    {
        var connectionString = await infra.CreateDatabaseAsync();
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var eventId = Guid.NewGuid();
        var now = TestEvents.Now();

        await using (var first = await ServiceProcess.StartAsync(connectionString, "nats://127.0.0.1:1"))
        {
            await using (var seed = TelemetryFactory.Create(connectionString, "nats://127.0.0.1:1"))
            {
                await TestEvents.ProjectAsync(
                    seed,
                    TestEvents.Incident(incident),
                    TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = now.AddMinutes(-10) }]));
            }

            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{first.Port}") };
            client.DefaultRequestHeaders.Add("X-Dev-Principal", "simulator");
            var body = JsonSerializer.Serialize(new
            {
                eventId,
                participationId = participation,
                sourceId = "sim-kill",
                sourceType = "simulator",
                type = "sos",
                deviceTime = now.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture),
            });
            using var response = await client.PostAsync(new Uri("/v1/telemetry/priority-events", UriKind.Relative), new StringContent(body, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
            first.Kill();
        }

        await using (var connection = new NpgsqlConnection(connectionString))
        {
            await connection.OpenAsync();
            Assert.Equal(1L, await Scalar(connection, "SELECT count(*) FROM priority_events WHERE participation_id = @p", participation));
            Assert.Equal(1L, await Scalar(connection, "SELECT count(*) FROM outbox WHERE sent_at IS NULL", participation));
        }

        await using var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Telemetry]);
        var received = Channel.CreateUnbounded<EventEnvelope>();
        using var cts = new CancellationTokenSource();
        var consumer = Task.Run(() => bus.ConsumeAsync(
            new EventConsumerOptions("TELEMETRY", "kill-priority-" + Guid.NewGuid().ToString("N")[..8], [$"sar.telemetry.priority-event-received.{incident:D}"]),
            (e, _) =>
            {
                received.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            },
            cts.Token));

        await using var second = await ServiceProcess.StartAsync(connectionString, infra.NatsUrl);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var published = await received.Reader.ReadAsync(timeout.Token);
        Assert.Equal("sar.telemetry.priority-event-received.v1", published.Type);
        Assert.Equal(eventId, published.Data.GetProperty("eventId").GetGuid());

        await cts.CancelAsync();
        try
        {
            await consumer;
        }
        catch (OperationCanceledException)
        {
            // stopped
        }
    }

    private static async Task<long> Scalar(NpgsqlConnection connection, string sql, Guid participation)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("p", participation);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }
}
