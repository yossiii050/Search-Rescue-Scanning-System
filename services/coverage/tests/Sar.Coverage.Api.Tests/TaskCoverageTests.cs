using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Testing;
using static Sar.Coverage.Api.Tests.TestEvents;

namespace Sar.Coverage.Api.Tests;

/// <summary>S6-06 (#221): task attribution, task sweep width, and per-task statistics through the bus, the cycle, and the snapshot (ADR-0024 rule 17).</summary>
[Collection("infrastructure")]
public sealed class TaskCoverageTests(InfrastructureFixture infra)
{
    private static async Task<JsonElement> SnapshotAsync(CoverageFactory factory, Guid incident)
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", "viewer");
        using var response = await client.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/coverage-snapshot", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    private async Task<(NatsEventBus Bus, Guid Incident, Guid Participation, Guid Task)> SeedAsync(CoverageFactory factory, bool withArea = true)
    {
        var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        _ = factory.Server;
        var (incident, participation, task) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        await bus.PublishAsync(Incident(incident));
        await bus.PublishAsync(TaskUpserted(incident, task, 1, sweepWidthM: 40, withArea: withArea));
        // The participation works on the task from the event time (T0 + 1 s); its windows are open since before.
        await bus.PublishAsync(Participation(incident, participation, 1, [Window(T0.AddHours(-1))], taskId: task, teamId: Guid.NewGuid()));
        await EventuallyAsync(
            async () => await CountAsync(factory.ConnectionString, "SELECT (SELECT count(*) FROM tasks WHERE id = @t) + (SELECT count(*) FROM participations WHERE id = @p)", ("t", task), ("p", participation)) == 2,
            "the task and participation read models");
        return (bus, incident, participation, task);
    }

    private static AcceptedReport[] Walk(int count) => [.. Enumerable.Range(0, count).Select(i => Report(1 + i, 10 + (i * 4), 10 + (i * 5)))];

    [Fact]
    public async Task Items_carry_the_task_and_team_and_use_the_task_sweep_width_and_the_task_has_statistics()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, participation, task) = await SeedAsync(factory);
        await using var _bus = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(17)));
        JsonElement snapshot = default;
        await EventuallyAsync(async () =>
        {
            snapshot = await SnapshotAsync(factory, incident);
            return snapshot.GetProperty("items").GetArrayLength() > 0 && snapshot.GetProperty("stats").GetProperty("tasks").GetArrayLength() > 0;
        }, "items and task statistics");

        var item = snapshot.GetProperty("items")[0];
        Assert.Equal(task, item.GetProperty("taskId").GetGuid());
        Assert.True(item.TryGetProperty("teamId", out _));
        Assert.Equal(40, item.GetProperty("sweepWidthM").GetDouble()); // FR-601 AC 1: the task width, not the incident's 20
        var stat = snapshot.GetProperty("stats").GetProperty("tasks")[0];
        Assert.Equal(task, stat.GetProperty("taskId").GetGuid());
        Assert.InRange(stat.GetProperty("coveredPct").GetDouble(), 1, 100);
        var contract = ContractSchemas.Validate("c2", "CoverageSnapshot", snapshot.GetRawText());
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors)); // ICD-002 section 5.3
    }

    [Fact]
    public async Task A_task_without_area_geometry_has_no_statistics_entry()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, participation, _) = await SeedAsync(factory, withArea: false);
        await using var _b = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(17)));
        JsonElement snapshot = default;
        await EventuallyAsync(async () =>
        {
            snapshot = await SnapshotAsync(factory, incident);
            return snapshot.GetProperty("items").GetArrayLength() > 0;
        }, "items");

        Assert.Equal(0, snapshot.GetProperty("stats").GetProperty("tasks").GetArrayLength());
    }

    [Fact]
    public async Task Re_tasking_the_area_changes_the_statistics_but_not_the_recorded_items()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, participation, task) = await SeedAsync(factory);
        await using var _bus = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(17)));
        JsonElement before = default;
        await EventuallyAsync(async () =>
        {
            before = await SnapshotAsync(factory, incident);
            return before.GetProperty("stats").GetProperty("tasks").GetArrayLength() > 0;
        }, "task statistics");
        var pctBefore = before.GetProperty("stats").GetProperty("tasks")[0].GetProperty("coveredPct").GetDouble();

        // The commander enlarges the east side of the task area: a new version of the task.
        await bus.PublishAsync(TaskUpserted(incident, task, 2, sweepWidthM: 40, eastLon: 34.957)); // same sweep width: only the area changes
        JsonElement after = default;
        await EventuallyAsync(async () =>
        {
            after = await SnapshotAsync(factory, incident);
            return after.GetProperty("stats").GetProperty("tasks")[0].GetProperty("coveredPct").GetDouble() < pctBefore;
        }, "the statistics against the new area");

        // FR-410 AC 2: the recorded items are as they were (same geometry, same sweep width).
        Assert.Equal(before.GetProperty("items").GetRawText(), after.GetProperty("items").GetRawText());
    }

    [Fact]
    public async Task A_sweep_width_change_applies_to_points_that_arrived_before_it_and_start_after_it()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, participation, task) = await SeedAsync(factory);
        await using var _bus = bus;
        // Points from t = 10 s on arrive first and are computed with the task width 40.
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(17)));
        JsonElement before = default;
        await EventuallyAsync(async () =>
        {
            before = await SnapshotAsync(factory, incident);
            return before.GetProperty("items").GetArrayLength() > 0;
        }, "the first items");

        // The width becomes 10 from an event time before the last of those points (T0 + 40 s): segments that start after it are recomputed (FR-607).
        await bus.PublishAsync(TaskUpserted(incident, task, 2, sweepWidthM: 10, at: T0.AddSeconds(40)));
        await EventuallyAsync(async () =>
        {
            var items = (await SnapshotAsync(factory, incident)).GetProperty("items");
            return items.GetArrayLength() > 0 && items.GetRawText() != before.GetProperty("items").GetRawText();
        }, "items recomputed with the new sweep width");
    }
}
