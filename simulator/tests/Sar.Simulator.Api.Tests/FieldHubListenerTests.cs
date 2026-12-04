using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api.Tests;

/// <summary>S7-10 (#321): a downlink message pushed over /hubs/field lands in the inbox of its searcher, once, the same as when it arrives by pull.</summary>
public sealed class FieldHubListenerTests
{
    private static (FieldHubListener Listener, SearcherWorker Worker) Harness()
    {
        var participation = Guid.NewGuid();
        var area = new CircularSearchArea(new GeoPoint(31.77, 35.21), 300);
        var random = new SeededRandomSource(3);
        var injections = new ScenarioInjectionMovementModel(new TaskSweepMovementModel(new RandomWalkMovementModel(area, random), new SeededRandomSource(4), 20));
        var source = new SimulatedLocationSource(
            new SimulatedSourceOptions { ParticipationId = participation, SourceId = "sim-1" },
            injections,
            new TelemetryClient(new HttpClient { BaseAddress = new Uri("http://telemetry.test/") }),
            new SeededRandomSource(5),
            TimeProvider.System);
        var worker = new SearcherWorker(source, injections, "sim-001", TimeProvider.System, new SeededRandomSource(6), NullLogger.Instance, TimeSpan.Zero, index: 1);
        var run = new SimulationRun(Guid.NewGuid(), new StartRunRequest { IncidentId = Guid.NewGuid(), Count = 1, Area = new RunArea { Lat = 31.77, Lon = 35.21, RadiusM = 300 } }, DateTimeOffset.UtcNow);
        run.Add(worker);
        var tokens = new ClientCredentialsTokenProvider(new NoHttpFactory(), Options.Create(new SimulatorOptions()), TimeProvider.System);
        return (new FieldHubListener(new Uri("http://gateway.test/hubs/field"), tokens, run, NullLogger.Instance), worker);
    }

    private sealed class NoHttpFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private static JsonElement Notification(long seq, Guid id) => JsonSerializer.SerializeToElement<DownlinkMessage>(
        new DownlinkFieldNotification { RecipientSeq = seq, MessageId = id, CreatedAt = DateTimeOffset.UtcNow, RequiresAck = true, Payload = new FieldNotificationPayload { Code = "task.assigned", Refs = new FieldNotificationRefs() } },
        ContractJson.Options);

    [Fact]
    public void A_pushed_message_reaches_the_inbox_of_its_searcher_once()
    {
        var (listener, worker) = Harness();
        var id = Guid.NewGuid();

        listener.HandlePush(worker.ParticipationId, Notification(1, id));
        listener.HandlePush(worker.ParticipationId, Notification(1, id)); // pushed again, or also pulled

        var taken = worker.Source.Inbox.Drain();
        Assert.Equal(id, Assert.Single(taken).Info.MessageId);
        Assert.True(taken[0].Info.RequiresAck);
        Assert.Equal(1, worker.Source.Inbox.ThroughSeq);
    }

    [Fact]
    public void A_push_for_another_participation_or_an_unreadable_message_is_dropped_without_an_error()
    {
        var (listener, worker) = Harness();

        listener.HandlePush(Guid.NewGuid(), Notification(1, Guid.NewGuid()));
        listener.HandlePush(worker.ParticipationId, JsonSerializer.SerializeToElement(new { type = "no-such-message" }));
        listener.HandlePush(worker.ParticipationId, JsonSerializer.SerializeToElement("not an object"));

        Assert.Empty(worker.Source.Inbox.Drain());
        Assert.Equal(0, worker.Source.Inbox.ThroughSeq);
    }
}
