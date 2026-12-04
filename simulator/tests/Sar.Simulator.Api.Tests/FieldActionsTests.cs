using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api.Tests;

/// <summary>S7-10 (#321): the simulated field raises priority events, drains a battery, goes silent, and consumes and acknowledges its downlink (ICD-001 sections 3 and 4, FR-508, FR-509, FR-511).</summary>
public sealed class FieldActionsTests : IClassFixture<SimulatorFactory>
{
    private readonly SimulatorFactory _factory;

    public FieldActionsTests(SimulatorFactory factory) => _factory = factory;

    private Guid NewIncident()
    {
        var id = Guid.NewGuid();
        _factory.Backend.AddIncident(id, "exercise");
        return id;
    }

    private static StartRunRequest Request(Guid incident, FieldBehaviourRequest field, params PersonaRequest[] personas) => new()
    {
        IncidentId = incident,
        Seed = 21,
        Area = new RunArea { Lat = 31.77, Lon = 35.21, RadiusM = 500 },
        SamplingIntervalSec = 0.05,
        UploadIntervalSec = 0.1,
        Personas = personas.Length == 0 ? [new PersonaRequest { Name = "p", Count = 2 }] : personas,
        Field = field,
    };

    private async Task<RunStatus> StartAsync(StartRunRequest request)
    {
        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", request, ContractJson.Options);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<RunStatus>(ContractJson.Options))!;
    }

    private async Task StopAsync(RunStatus run)
    {
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    private async Task<RunStatus> StatusAsync(RunStatus run) =>
        (await _factory.Controller().GetFromJsonAsync<RunStatus>($"/v1/simulator/runs/{run.RunId:D}", ContractJson.Options))!;

    private static async Task WaitAsync(Func<bool> condition, string what)
    {
        for (var i = 0; i < 600; i++)
        {
            if (condition())
            {
                return;
            }

            await Task.Delay(25);
        }

        throw new TimeoutException($"Timed out waiting for {what}.");
    }

    private IEnumerable<JsonElement> EventsOf(Guid participation, string type) =>
        _factory.Backend.PriorityEvents().Where(e => e.GetProperty("participationId").GetGuid() == participation && e.GetProperty("type").GetString() == type);

    [Fact]
    public async Task A_persona_carries_its_appointments_and_battery_at_join_to_operations()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest(),
            new PersonaRequest { Name = "Cmdr Dana", TrustLevel = "tl-qualified", Count = 1, BatteryPctAtJoin = 64, Appointments = ["incident-commander"] }));

        var create = _factory.Backend.CreateRequestOf(run.Searchers.Single().ParticipationId)!;
        Assert.Equal(64, create.BatteryPctAtJoin);
        Assert.Equal(["incident-commander"], create.Appointments);
        await StopAsync(run);
    }

    [Fact]
    public async Task Scripted_steps_send_the_priority_events_through_telemetry_and_a_cancel_names_the_event_it_cancels()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest
        {
            Steps =
            [
                new FieldStepRequest { Searcher = 1, AfterSec = 0, Action = FieldActions.Sos, Text = "help" },
                new FieldStepRequest { Searcher = 1, AfterSec = 0.2, Action = FieldActions.FalseAlarmCancel, CancelsStep = 1 },
                new FieldStepRequest { Searcher = 2, AfterSec = 0, Action = FieldActions.SubjectFound, Text = "found" },
                new FieldStepRequest { Searcher = 2, AfterSec = 0.1, Action = FieldActions.CriticalFinding },
            ],
        }));
        var first = run.Searchers.Single(s => s.DisplayName.EndsWith("001", StringComparison.Ordinal)).ParticipationId;
        var second = run.Searchers.Single(s => s.DisplayName.EndsWith("002", StringComparison.Ordinal)).ParticipationId;

        await WaitAsync(() => _factory.Backend.PriorityEvents().Count(e => e.GetProperty("participationId").GetGuid() == first || e.GetProperty("participationId").GetGuid() == second) == 4, "four events");

        var sos = EventsOf(first, "sos").Single();
        Assert.Equal("help", sos.GetProperty("payload").GetProperty("text").GetString());
        Assert.Equal(first, sos.GetProperty("participationId").GetGuid());
        Assert.True(sos.TryGetProperty("position", out var position) && position.TryGetProperty("lat", out _));
        var cancel = EventsOf(first, "false-alarm-cancel").Single();
        Assert.Equal(sos.GetProperty("eventId").GetGuid(), cancel.GetProperty("payload").GetProperty("cancelsEventId").GetGuid());
        Assert.Single(EventsOf(second, "subject-found"));
        Assert.Single(EventsOf(second, "critical-finding"));
        Assert.Equal(FieldDecisions.StepEventId(21, first, 1), sos.GetProperty("eventId").GetGuid()); // deterministic ids (NFR-1105)
        await StopAsync(run);
    }

    [Fact]
    public async Task A_priority_event_that_fails_is_sent_again_with_the_same_event_id_and_stored_once()
    {
        var incident = NewIncident();
        _factory.Backend.FailNextPriorityEvents(2);
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { Steps = [new FieldStepRequest { Searcher = 1, AfterSec = 0, Action = FieldActions.Sos }] }));
        var participation = run.Searchers.Single(s => s.DisplayName.EndsWith("001", StringComparison.Ordinal)).ParticipationId;

        await WaitAsync(() => EventsOf(participation, "sos").Any(), "the event after the failures");

        await Task.Delay(1500); // later polls must not send it again
        Assert.Single(EventsOf(participation, "sos"));
        await StopAsync(run);
    }

    [Fact]
    public async Task A_battery_drain_lowers_the_reported_level_sends_battery_critical_once_and_ends_in_silence()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest
        {
            Steps = [new FieldStepRequest { Searcher = 1, AfterSec = 0, Action = FieldActions.BatteryDrain, FromPct = 40, ToPct = 5, DurationSec = 3, CriticalPct = 10, GoSilentWhenDone = true }],
        }, new PersonaRequest { Name = "p", Count = 1, BatteryPctAtJoin = 40 }));
        var participation = run.Searchers.Single().ParticipationId;

        await WaitAsync(() => EventsOf(participation, "battery-critical").Any(), "battery-critical");
        await WaitAsync(() => StatusAsync(run).GetAwaiter().GetResult().Searchers.Single().State == SearcherStates.Paused, "the silence");

        var critical = EventsOf(participation, "battery-critical").Single();
        Assert.True(critical.GetProperty("batteryPct").GetDouble() <= 10);
        var levels = _factory.Backend.Reports(participation).Select(r => r.BatteryPct).ToList();
        Assert.Contains(levels, l => l is < 35); // the level is applied at each 1 s poll of the field
        var before = _factory.Backend.Seqs(participation).Count;
        await Task.Delay(700);
        Assert.Equal(before, _factory.Backend.Seqs(participation).Count); // silent: nothing more uploaded
        Assert.Single(EventsOf(participation, "battery-critical"));
        await StopAsync(run);
    }

    [Fact]
    public async Task A_leader_that_goes_silent_stops_uploading_and_resumes_after_the_silence()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest
        {
            Steps = [new FieldStepRequest { Searcher = 1, AfterSec = 0.2, Action = FieldActions.GoSilent, DurationSec = 1.5 }],
        }, new PersonaRequest { Name = "p", Count = 1 }));
        var participation = run.Searchers.Single().ParticipationId;

        await WaitAsync(() => StatusAsync(run).GetAwaiter().GetResult().Searchers.Single().State == SearcherStates.Paused, "silence");
        var during = _factory.Backend.Seqs(participation).Count;
        await Task.Delay(500);
        Assert.Equal(during, _factory.Backend.Seqs(participation).Count);
        await WaitAsync(() => StatusAsync(run).GetAwaiter().GetResult().Searchers.Single().State == SearcherStates.Running, "the end of the silence");
        await WaitAsync(() => _factory.Backend.Seqs(participation).Count > during, "uploads after the silence");
        await StopAsync(run);
    }

    [Fact]
    public async Task The_downlink_is_processed_once_by_recipient_seq_and_acknowledged_as_delivered_and_as_read()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { AckDelaySec = 0.1, DownlinkPullIntervalSec = 0.2 }, new PersonaRequest { Name = "p", Count = 1 }));
        var participation = run.Searchers.Single().ParticipationId;
        var needsAck = Guid.NewGuid();
        var plain = Guid.NewGuid();
        _factory.Backend.EnqueueDownlink(participation, 1, plain, requiresAck: false);
        _factory.Backend.EnqueueDownlink(participation, 2, needsAck, requiresAck: true);

        await WaitAsync(() => _factory.Backend.Acks().Any(a => a.ParticipationId == participation && a.ThroughSeq == 2), "the delivery acknowledgement");

        var acks = _factory.Backend.Acks().Where(a => a.ParticipationId == participation).ToList();
        Assert.Contains(acks, a => a.UserAcknowledgedMessageIds?.Contains(needsAck) == true);
        Assert.DoesNotContain(acks, a => a.UserAcknowledgedMessageIds?.Contains(plain) == true);
        await Task.Delay(800); // piggyback on the batch responses and pulls deliver the same messages again until acknowledged: each is processed once
        var status = (await StatusAsync(run)).Searchers.Single();
        Assert.Equal(2, status.Downlink!["field-notification"]);
        await StopAsync(run);
    }

    [Fact]
    public async Task A_probability_of_one_that_the_user_never_acknowledges_leaves_the_read_acknowledgement_out_but_still_confirms_delivery()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { AckDelaySec = 0.1, NoAckProbability = 1, DownlinkPullIntervalSec = 0.2 }, new PersonaRequest { Name = "p", Count = 1 }));
        var participation = run.Searchers.Single().ParticipationId;
        var needsAck = Guid.NewGuid();
        _factory.Backend.EnqueueDownlink(participation, 1, needsAck, requiresAck: true);

        await WaitAsync(() => _factory.Backend.Acks().Any(a => a.ParticipationId == participation && a.ThroughSeq == 1), "the delivery acknowledgement");

        Assert.DoesNotContain(_factory.Backend.Acks().Where(a => a.ParticipationId == participation), a => a.UserAcknowledgedMessageIds?.Contains(needsAck) == true);
        await StopAsync(run);
    }

    [Fact]
    public async Task A_silent_searcher_neither_pulls_nor_acknowledges_its_downlink()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest
        {
            AckDelaySec = 0,
            DownlinkPullIntervalSec = 0.1,
            Steps = [new FieldStepRequest { Searcher = 1, AfterSec = 0, Action = FieldActions.GoSilent }],
        }, new PersonaRequest { Name = "p", Count = 1 }));
        var participation = run.Searchers.Single().ParticipationId;
        await WaitAsync(() => StatusAsync(run).GetAwaiter().GetResult().Searchers.Single().State == SearcherStates.Paused, "silence");

        _factory.Backend.EnqueueDownlink(participation, 1, Guid.NewGuid(), requiresAck: true);
        await Task.Delay(1500);

        Assert.DoesNotContain(_factory.Backend.Acks(), a => a.ParticipationId == participation);
        await StopAsync(run);
    }

    // S7-11: the demo scenario file is a valid run request (the same file the demo script posts).
    [Fact]
    public async Task The_sprint_7_demo_scenario_is_a_valid_run_request()
    {
        var root = AppContext.BaseDirectory;
        while (root is not null && !File.Exists(Path.Combine(root, "tools", "demo", "scenarios", "sprint-07.json")))
        {
            root = Path.GetDirectoryName(root);
        }

        var text = await File.ReadAllTextAsync(Path.Combine(root!, "tools", "demo", "scenarios", "sprint-07.json"));
        var scenario = JsonSerializer.Deserialize<StartRunRequest>(text.Replace("{\n  \"seed\"", $"{{\n  \"incidentId\": \"{NewIncident()}\",\n  \"seed\"", StringComparison.Ordinal), ContractJson.Options)!;

        var run = await StartAsync(scenario);

        Assert.Equal(12, run.Searchers.Count);
        var dana = _factory.Backend.CreateRequestOf(run.Searchers.Single(s => s.DisplayName.StartsWith("Cmdr Dana", StringComparison.Ordinal)).ParticipationId)!;
        Assert.Equal(["incident-commander"], dana.Appointments);
        Assert.Equal(88, dana.BatteryPctAtJoin);
        await StopAsync(run);
    }

    [Theory]
    [InlineData("unknown-action", 1, 0)]
    [InlineData(FieldActions.Sos, 9, 0)]
    [InlineData(FieldActions.Sos, 1, -1)]
    [InlineData(FieldActions.FalseAlarmCancel, 1, 0)] // a cancel needs the step it cancels
    [InlineData(FieldActions.BatteryDrain, 1, 0)] // a drain needs levels and a duration
    public async Task A_malformed_step_is_refused_before_anything_is_created(string action, int searcher, double afterSec)
    {
        var incident = NewIncident();
        var before = _factory.Backend.Participations().Count;
        var request = Request(incident, new FieldBehaviourRequest { Steps = [new FieldStepRequest { Searcher = searcher, AfterSec = afterSec, Action = action }] });

        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", request, ContractJson.Options);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(before, _factory.Backend.Participations().Count);
    }
}
