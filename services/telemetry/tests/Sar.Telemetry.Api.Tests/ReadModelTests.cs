using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Telemetry.Core;
using Sar.Telemetry.Infrastructure;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Api.Tests;

[Collection("infrastructure")]
public sealed class ReadModelTests(InfrastructureFixture infra)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);
    private static readonly DateTimeOffset T0 = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);

    private static readonly JsonElement Polygon = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { new[] { 34.95, 31.01 }, new[] { 34.96, 31.01 }, new[] { 34.96, 31.02 }, new[] { 34.95, 31.01 } } } });

    private NatsEventBus NewBus() => new(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);

    private static IncidentTelemetrySettings Settings(double upload = 7) => new()
    {
        SamplingIntervalSec = 1,
        UploadIntervalSec = upload,
        NoCommsAfterSec = upload * 4,
        LostContactAfterSec = 900,
        LowAccuracyThresholdM = 12,
        LowBatteryPct = 25,
        CriticalBatteryPct = 5,
    };

    private static EventEnvelope IncidentEvent(Guid incident, long version, IncidentTelemetrySettings settings, long seq = 1, IReadOnlyList<CoverageSettingsEntry>? history = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.incident-updated.v1",
        Source = "operations",
        Time = T0.AddSeconds(version),
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new IncidentUpdatedData
            {
                Incident = new IncidentSummary
                {
                    IncidentId = incident,
                    Name = "Exercise",
                    Mode = "exercise",
                    State = "open",
                    PrimaryReferencePoint = new LatLon { Lat = 31.01, Lon = 34.95 },
                    SearchArea = Polygon,
                    SearchAreaShape = new SearchAreaShape { Type = "circle", RadiusM = 500 },
                    Version = version,
                },
                OpenedAt = T0,
                Settings = settings,
                CoverageSettingsHistory = history is null ? null : [.. history],
            },
            ContractJson.Options),
    };

    private static EventEnvelope ParticipationEvent(Guid incident, Guid participation, long version, string state, IReadOnlyList<CollectionWindow> windows, DateTimeOffset? endedAt = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.participation-upserted.v1",
        Source = "operations",
        Time = T0.AddSeconds(version),
        IncidentId = incident,
        StreamSeq = version + 1,
        Data = JsonSerializer.SerializeToElement(
            new ParticipationUpsertedData
            {
                ParticipationId = participation,
                DisplayName = "Searcher 01",
                State = state,
                StateChangedAt = T0.AddSeconds(version),
                TrustLevel = "trained",
                IsSimulated = true,
                CollectionWindows = [.. windows],
                EndedAt = endedAt,
                Version = version,
            },
            ContractJson.Options),
    };

    private static async Task<T> EventuallyAsync<T>(TelemetryFactory factory, Func<ITelemetryReadModel, Task<T?>> read, Func<T, bool> done)
        where T : class
    {
        using var timeout = new CancellationTokenSource(Timeout);
        while (true)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var value = await read(scope.ServiceProvider.GetRequiredService<ITelemetryReadModel>());
            if (value is not null && done(value))
            {
                return value;
            }

            await Task.Delay(100, timeout.Token);
        }
    }

    private static Task<ParticipationReadModel> ParticipationAtAsync(TelemetryFactory factory, Guid id, long version) =>
        EventuallyAsync(factory, m => m.FindParticipationAsync(id, CancellationToken.None), p => p.Version >= version);

    [Fact]
    public async Task Incident_event_gives_the_incident_its_settings_and_unknown_incidents_get_the_nfr_402_defaults()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server; // start the host (and its consumer)
        var incident = Guid.NewGuid();

        await bus.PublishAsync(IncidentEvent(incident, 1, Settings()));
        var model = await EventuallyAsync(factory, m => m.FindIncidentAsync(incident, CancellationToken.None), i => i.Version >= 1);

        Assert.Equal("exercise", model.Mode);
        Assert.Equal(7, model.Settings.UploadIntervalSec);
        Assert.Equal(28, model.Settings.NoCommsAfterSec);
        Assert.Equal(900, model.Settings.LostContactAfterSec);
        Assert.Equal(12, model.Settings.LowAccuracyThresholdM);
        await using var scope = factory.Services.CreateAsyncScope();
        var readModel = scope.ServiceProvider.GetRequiredService<ITelemetryReadModel>();
        var defaults = await readModel.GetSettingsAsync(Guid.NewGuid(), CancellationToken.None);
        Assert.Equal(15, defaults.NoCommsAfterSec); // NFR-402: 3 x the default upload interval
        Assert.Equal(600, defaults.LostContactAfterSec);
        Assert.Equal(20, defaults.LowAccuracyThresholdM);
        Assert.Equal(900, (await readModel.GetSettingsAsync(incident, CancellationToken.None)).LostContactAfterSec);
    }

    [Fact]
    public async Task Incident_event_with_a_coverage_settings_history_is_still_applied_and_the_coverage_thresholds_are_ignored_by_telemetry()
    {
        // ICD-004 v0.2 section 2.2: `coverageSettingsHistory` is for `coverage`; `telemetry` keeps reading its own settings (S3-02 AC 4).
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var history = new[]
        {
            new CoverageSettingsEntry { EffectiveFrom = T0, SweepWidthM = 20, RejectionAccuracyM = 50, OnFootSpeedThresholdKmh = 10, MaxPlausibleSpeedKmh = 150, GapTimeSec = 120, GapDistanceM = 100 },
            new CoverageSettingsEntry { EffectiveFrom = T0.AddMinutes(5), SweepWidthM = 40, RejectionAccuracyM = 50, OnFootSpeedThresholdKmh = 10, MaxPlausibleSpeedKmh = 150, GapTimeSec = 120, GapDistanceM = 100 },
        };

        await bus.PublishAsync(IncidentEvent(incident, 2, Settings(upload: 9), history: history));
        var model = await EventuallyAsync(factory, m => m.FindIncidentAsync(incident, CancellationToken.None), i => i.Version >= 2);

        Assert.Equal(2, model.Version);
        Assert.Equal(9, model.Settings.UploadIntervalSec);
        Assert.Equal(12, model.Settings.LowAccuracyThresholdM);
    }

    [Fact]
    public async Task Participation_event_gives_the_participation_its_incident_state_windows_and_end()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var windows = new[] { new CollectionWindow { From = T0, To = T0.AddSeconds(60) }, new CollectionWindow { From = T0.AddSeconds(100) } };

        await bus.PublishAsync(ParticipationEvent(incident, participation, 3, "scanning", windows));
        var model = await ParticipationAtAsync(factory, participation, 3);

        Assert.Equal(incident, model.IncidentId);
        Assert.Equal("scanning", model.State);
        Assert.True(model.IsSimulated);
        Assert.Null(model.UserId);
        Assert.Equal(2, model.CollectionWindows.Count);
        Assert.True(CollectionWindowRule.IsAccepted(model.CollectionWindows, model.EndedAt, T0.AddSeconds(30)));
        Assert.False(CollectionWindowRule.IsAccepted(model.CollectionWindows, model.EndedAt, T0.AddSeconds(80)));
        Assert.True(CollectionWindowRule.IsAccepted(model.CollectionWindows, model.EndedAt, T0.AddSeconds(500)));
    }

    [Fact]
    public async Task Out_of_order_and_stale_events_do_not_corrupt_the_model_the_highest_version_wins()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();

        // Delivered out of order: version 3 (checked out), then 1 (joined), then 2 (scanning), then a different event with version 3 again.
        var closed = new[] { new CollectionWindow { From = T0, To = T0.AddSeconds(10) } };
        await bus.PublishAsync(ParticipationEvent(incident, participation, 3, "checked-out", closed, T0.AddSeconds(10)));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 1, "joined", []));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 2, "scanning", [new CollectionWindow { From = T0 }]));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 3, "paused", closed));
        var marker = Guid.NewGuid();
        await bus.PublishAsync(ParticipationEvent(incident, marker, 1, "joined", [])); // processed after the four above: they are done
        _ = await ParticipationAtAsync(factory, marker, 1);

        var model = await ParticipationAtAsync(factory, participation, 3);

        Assert.Equal(3, model.Version);
        Assert.Equal("checked-out", model.State); // the first version-3 event wins; a later event with the same version is ignored
        Assert.NotNull(model.EndedAt);
        Assert.Single(model.CollectionWindows);
    }

    [Fact]
    public async Task Duplicate_delivery_of_the_same_event_id_is_applied_once()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var first = ParticipationEvent(incident, participation, 1, "joined", []);
        var second = ParticipationEvent(incident, participation, 2, "scanning", [new CollectionWindow { From = T0 }]);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var projector = scope.ServiceProvider.GetRequiredService<OperationsProjector>();
            await projector.ProjectAsync(first, CancellationToken.None);
            await projector.ProjectAsync(second, CancellationToken.None);
            await projector.ProjectAsync(first, CancellationToken.None); // redelivery of an old event after a newer one
            await projector.ProjectAsync(second, CancellationToken.None); // and of the latest one
        }

        var model = await ParticipationAtAsync(factory, participation, 2);
        Assert.Equal("scanning", model.State);
        Assert.Single(model.CollectionWindows);
        await using var check = factory.Services.CreateAsyncScope();
        var db = check.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        Assert.Equal(2, db.ProcessedEvents.Count(e => e.EventId == first.Id || e.EventId == second.Id));
    }

    [Fact]
    public async Task Consumer_restart_resumes_and_applies_the_events_published_while_it_was_down()
    {
        var connectionString = await infra.CreateDatabaseAsync();
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();

        await using (var first = TelemetryFactory.Create(connectionString, infra.NatsUrl))
        {
            _ = first.Server;
            await bus.PublishAsync(ParticipationEvent(incident, participation, 1, "joined", []));
            _ = await ParticipationAtAsync(first, participation, 1);
        }

        // The service is down: more events arrive.
        await bus.PublishAsync(ParticipationEvent(incident, participation, 2, "scanning", [new CollectionWindow { From = T0 }]));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 3, "paused", [new CollectionWindow { From = T0, To = T0.AddSeconds(20) }]));

        await using var second = TelemetryFactory.Create(connectionString, infra.NatsUrl);
        _ = second.Server;
        var model = await ParticipationAtAsync(second, participation, 3);

        Assert.Equal("paused", model.State);
        Assert.Equal(T0.AddSeconds(20), model.CollectionWindows[0].To);
    }

    [Fact]
    public async Task New_database_rebuilds_the_whole_read_model_from_the_stream()
    {
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(IncidentEvent(incident, 1, Settings(upload: 9)));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 1, "joined", []));
        await bus.PublishAsync(ParticipationEvent(incident, participation, 2, "scanning", [new CollectionWindow { From = T0 }]));

        // A service with an empty database (a new instance) replays everything: its consumer name contains the database identity.
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        _ = factory.Server;
        var rebuilt = await ParticipationAtAsync(factory, participation, 2);
        var settings = await EventuallyAsync(factory, m => m.FindIncidentAsync(incident, CancellationToken.None), i => i.Version >= 1);

        Assert.Equal("scanning", rebuilt.State);
        Assert.Equal(9, settings.Settings.UploadIntervalSec);
    }

    [Fact]
    public async Task Event_with_unreadable_data_is_skipped_and_the_next_event_is_still_applied()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();

        await bus.PublishAsync(ParticipationEvent(incident, participation, 1, "joined", []) with { Data = JsonSerializer.SerializeToElement(new { nonsense = true }) });
        var good = Guid.NewGuid();
        await bus.PublishAsync(ParticipationEvent(incident, good, 1, "joined", []));

        var model = await ParticipationAtAsync(factory, good, 1);
        Assert.Equal("joined", model.State);
        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Null(await scope.ServiceProvider.GetRequiredService<ITelemetryReadModel>().FindParticipationAsync(participation, CancellationToken.None));
    }

    [Fact]
    public async Task Service_starts_and_serves_requests_while_nats_is_down()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, natsUrl: "nats://127.0.0.1:1");
        using var client = factory.CreateClient();

        using var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));
        await using var scope = factory.Services.CreateAsyncScope();
        var settings = await scope.ServiceProvider.GetRequiredService<ITelemetryReadModel>().GetSettingsAsync(Guid.NewGuid(), CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, live.StatusCode); // NFR-803
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode); // readiness is the database only
        Assert.Equal(15, settings.NoCommsAfterSec); // the read model answers from the database
    }

    [Fact]
    public async Task Concurrent_projection_of_two_events_of_one_aggregate_never_lets_the_older_overwrite_the_newer()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        _ = factory.Server;
        var incident = Guid.NewGuid();

        for (var round = 0; round < 15; round++)
        {
            var participation = Guid.NewGuid();
            await ProjectAsync(factory, ParticipationEvent(incident, participation, 1, "joined", []));
            var v2 = ParticipationEvent(incident, participation, 2, "scanning", [new CollectionWindow { From = T0 }]);
            var v3 = ParticipationEvent(incident, participation, 3, "paused", [new CollectionWindow { From = T0, To = T0.AddSeconds(5) }]);

            // Two consumers (two instances on one database, or a redelivery overlapping a running handler) project the events at the same time.
            await Task.WhenAll(ProjectWithRedeliveryAsync(factory, v3), ProjectWithRedeliveryAsync(factory, v2));

            var model = await ParticipationAtAsync(factory, participation, 3);
            Assert.Equal("paused", model.State);
            Assert.Equal(3, model.Version);
        }
    }

    private static async Task ProjectAsync(TelemetryFactory factory, EventEnvelope envelope)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, CancellationToken.None);
    }

    /// <summary>A failed projection (a lost concurrency race) is redelivered by the bus; the test redelivers it the same way.</summary>
    private static async Task ProjectWithRedeliveryAsync(TelemetryFactory factory, EventEnvelope envelope)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await ProjectAsync(factory, envelope);
                return;
            }
            catch (Microsoft.EntityFrameworkCore.DbUpdateException) when (attempt < 5)
            {
                // redelivery
            }
        }
    }

    [Fact]
    public async Task Event_of_an_unknown_type_is_ignored_without_failing()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        _ = factory.Server;
        var unknown = ParticipationEvent(Guid.NewGuid(), Guid.NewGuid(), 1, "joined", []) with { Type = "sar.operations.something-new.v1" };

        await ProjectAsync(factory, unknown); // does not throw

        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Equal(0, scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().ProcessedEvents.Count(e => e.EventId == unknown.Id));
    }

    [Fact]
    public async Task Consumer_starts_working_when_nats_becomes_reachable_after_the_service_started()
    {
        var port = FreePort();
        await using var factory = await TelemetryFactory.CreateAsync(infra, natsUrl: $"nats://127.0.0.1:{port}");
        _ = factory.Server; // NATS is unreachable: the service starts anyway (NFR-803)
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        var participation = Guid.NewGuid();
        await bus.PublishAsync(ParticipationEvent(Guid.NewGuid(), participation, 1, "joined", []));
        await Task.Delay(500);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            Assert.Null(await scope.ServiceProvider.GetRequiredService<ITelemetryReadModel>().FindParticipationAsync(participation, CancellationToken.None));
        }

        // NATS "returns": a forwarder starts listening on the address the service has been trying.
        var target = new Uri(infra.NatsUrl);
        await using var forwarder = TcpForwarder.Start(port, target.Host, target.Port);

        var model = await ParticipationAtAsync(factory, participation, 1);
        Assert.Equal("joined", model.State);
    }

    private static int FreePort()
    {
        var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    [Fact]
    public async Task Missing_database_configuration_fails_startup_naming_the_key()
    {
        await using var factory = TelemetryFactory.Create(string.Empty, infra.NatsUrl);

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Telemetry:Database:ConnectionString", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
