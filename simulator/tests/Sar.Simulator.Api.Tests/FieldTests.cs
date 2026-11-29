using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api.Tests;

/// <summary>S6-09 (#224): the simulated field answers invitations and assignments, sweeps the task area, reports outcomes, and checks out (ADR-0024 rule 15, ICD-004).</summary>
public sealed class FieldTests : IClassFixture<SimulatorFactory>
{
    private static readonly DateTimeOffset T0 = DateTimeOffset.UtcNow.AddMinutes(-5);
    private static readonly JsonElement TaskPolygon = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { Pos(35.2105, 31.7705), Pos(35.2125, 31.7705), Pos(35.2125, 31.7725), Pos(35.2105, 31.7725), Pos(35.2105, 31.7705) } } });
    private readonly SimulatorFactory _factory;

    public FieldTests(SimulatorFactory factory) => _factory = factory;

    private static double[] Pos(double lon, double lat) => [lon, lat];

    private Guid NewIncident()
    {
        var id = Guid.NewGuid();
        _factory.Backend.AddIncident(id, "exercise");
        return id;
    }

    private static StartRunRequest Request(Guid incident, FieldBehaviourRequest? field, params PersonaRequest[] personas) => new()
    {
        IncidentId = incident,
        Seed = 11,
        Area = new RunArea { Lat = 31.77, Lon = 35.21, RadiusM = 500 },
        SamplingIntervalSec = 0.05,
        UploadIntervalSec = 0.1,
        Personas = personas,
        Field = field,
    };

    private async Task<RunStatus> StartAsync(StartRunRequest request)
    {
        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", request, ContractJson.Options);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<RunStatus>(ContractJson.Options))!;
    }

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

    private static Team TeamWith(Guid incident, params Guid[] invited) => new()
    {
        TeamId = Guid.NewGuid(),
        IncidentId = incident,
        Name = "Alpha",
        SupervisionMode = "team-leader",
        Invitations = [.. invited.Select(p => new TeamInvitation { InvitationId = Guid.NewGuid(), ParticipationId = p, InvitedBy = "dev:ic", InvitedAt = T0 })],
        CreatedAt = T0,
        Version = 3,
    };

    private static IncidentTask TaskFor(Guid incident, string assigneeKind, Guid assignee, string state, DateTimeOffset? respondedAt = null) => new()
    {
        TaskId = Guid.NewGuid(),
        IncidentId = incident,
        Name = "North ridge",
        Type = "area-scan",
        Geometry = TaskPolygon,
        SweepWidthM = 20,
        State = state == "offered" ? "assigned" : "accepted",
        ExtendsBeyondSearchArea = false,
        Assignments =
        [
            new Assignment
            {
                AssignmentId = Guid.NewGuid(),
                Assignee = new AssignmentAssignee { Kind = assigneeKind, Id = assignee },
                State = state,
                AssignedAt = T0,
                AssignedBy = "dev:ic",
                RespondedAt = respondedAt,
            },
        ],
        CreatedAt = T0,
        CreatedBy = "dev:ic",
        Version = 4,
    };

    [Fact]
    public async Task Personas_create_searchers_with_their_trust_level_and_qualifications_and_a_casual_one_waits()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, null,
            new PersonaRequest { Name = "casual", TrustLevel = "casual", Count = 2, Qualifications = ["medical"] },
            new PersonaRequest { Name = "tl", TrustLevel = "tl-qualified", Count = 1 }));

        var participations = _factory.Backend.Participations().Where(p => p.IncidentId == incident).ToList();
        Assert.Equal(3, participations.Count);
        Assert.Equal(2, participations.Count(p => p.TrustLevel == "casual" && p.State == "pending-approval" && p.Qualifications!.Contains("medical")));
        Assert.Equal("scanning", participations.Single(p => p.TrustLevel == "tl-qualified").State);
        Assert.Equal(3, run.Searchers.Count);
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    [Fact]
    public async Task Invitations_and_assignments_are_answered_through_the_icd_004_endpoints_with_the_seeded_decisions()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { AnswerDelaySec = 0, ReportAfterSec = 0, OutcomePartialWeight = 1, OutcomeCompletedWeight = 0 },
            new PersonaRequest { Name = "p", TrustLevel = "trained", Count = 2 }));
        var ids = run.Searchers.Select(s => s.ParticipationId).ToList();
        var team = TeamWith(incident, ids[0]);
        var offered = TaskFor(incident, "participation", ids[1], "offered");
        var accepted = TaskFor(incident, "participation", ids[0], "accepted", T0);
        _factory.Backend.SetWorld([team], [offered, accepted]);

        await WaitAsync(() => _factory.Backend.Answers().Contains($"outcome:{accepted.Assignments[0].AssignmentId}:partially-completed") && _factory.Backend.Answers().Contains($"assignment:{offered.Assignments[0].AssignmentId}:accept"), "the answers");

        var answers = _factory.Backend.Answers();
        Assert.Contains($"invitation:{team.Invitations[0].InvitationId}:accept", answers);
        Assert.Contains($"assignment:{offered.Assignments[0].AssignmentId}:accept", answers);
        Assert.Contains($"outcome:{accepted.Assignments[0].AssignmentId}:partially-completed", answers);
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    [Fact]
    public async Task A_rejection_probability_of_one_rejects_every_assignment()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { AnswerDelaySec = 0, AcceptAssignmentProbability = 0, AcceptInvitationProbability = 0 },
            new PersonaRequest { Name = "p", Count = 1 }));
        var id = run.Searchers.Single().ParticipationId;
        var offered = TaskFor(incident, "participation", id, "offered");
        var team = TeamWith(incident, id);
        _factory.Backend.SetWorld([team], [offered]);

        await WaitAsync(() => _factory.Backend.Answers().Contains($"assignment:{offered.Assignments[0].AssignmentId}:reject") && _factory.Backend.Answers().Contains($"invitation:{team.Invitations[0].InvitationId}:decline"), "both answers");

        Assert.Contains($"assignment:{offered.Assignments[0].AssignmentId}:reject", _factory.Backend.Answers());
        Assert.Contains($"invitation:{team.Invitations[0].InvitationId}:decline", _factory.Backend.Answers());
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    [Fact]
    public async Task A_searcher_on_a_task_scans_inside_the_task_polygon_through_the_scanner_interface()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest(), new PersonaRequest { Name = "p", Count = 1 }));
        var id = run.Searchers.Single().ParticipationId;
        var task = TaskFor(incident, "participation", id, "accepted", T0);
        _factory.Backend.SetWorld([], [task]);
        var before = _factory.Backend.ReportCount();
        _factory.Backend.SetTask(id, task.TaskId);

        bool Inside(IReadOnlyList<(double Lat, double Lon)> positions) => positions.Count >= 10 && positions.Skip(positions.Count - 10).All(p => p.Lat is > 31.7704 and < 31.7726 && p.Lon is > 35.2104 and < 35.2126);
        await WaitAsync(() => Inside(_factory.Backend.Positions(id)), "the last reports inside the task polygon");

        Assert.True(_factory.Backend.ReportCount() > before);
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    [Fact]
    public async Task A_joined_participation_starts_scanning_and_a_scheduled_check_out_happens_only_while_on_a_task()
    {
        var incident = NewIncident();
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { CheckOuts = [new CheckOutRequest { Searcher = 1, AfterSec = 0 }] },
            new PersonaRequest { Name = "p", Count = 1 }));
        var id = run.Searchers.Single().ParticipationId;
        _factory.Backend.SetState(id, "joined"); // an approved Casual searcher that has just joined a team

        await WaitAsync(() => _factory.Backend.Participations().Single(p => p.ParticipationId == id).State == "scanning", "scanning after joined");
        await Task.Delay(2500);
        Assert.NotEqual("checked-out", _factory.Backend.Participations().Single(p => p.ParticipationId == id).State); // not on a task: no check-out

        var task = TaskFor(incident, "participation", id, "accepted", T0);
        _factory.Backend.SetWorld([], [task]);
        _factory.Backend.SetTask(id, task.TaskId);

        await WaitAsync(() => _factory.Backend.Participations().Single(p => p.ParticipationId == id).State == "checked-out", "the check-out during the task"); // FR-411 scenario
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }

    [Fact]
    public void Decisions_are_deterministic_for_a_fixed_seed_and_follow_the_probability()
    {
        var ids = Enumerable.Range(0, 400).Select(i => new Guid(i, 0, 0, [1, 2, 3, 4, 5, 6, 7, 8])).ToList();

        var first = ids.Select(id => FieldDecisions.Accepts(42, "assignment", id, 0.7)).ToList();
        var second = ids.Select(id => FieldDecisions.Accepts(42, "assignment", id, 0.7)).ToList();
        var otherSeed = ids.Select(id => FieldDecisions.Accepts(43, "assignment", id, 0.7)).ToList();

        Assert.Equal(first, second); // NFR-1105
        Assert.NotEqual(first, otherSeed);
        Assert.InRange(first.Count(x => x), 240, 320);
        Assert.All(ids, id => Assert.True(FieldDecisions.Accepts(1, "x", id, 1)));
        Assert.All(ids, id => Assert.False(FieldDecisions.Accepts(1, "x", id, 0)));
        Assert.Equal("partially-completed", FieldDecisions.Outcome(5, ids[0], 0, 1, 0));
        Assert.Equal(FieldDecisions.Outcome(5, ids[1], 1, 1, 1), FieldDecisions.Outcome(5, ids[1], 1, 1, 1));
    }

    [Fact]
    public void The_task_sweep_model_stays_inside_the_polygon_and_returns_to_the_base_model()
    {
        var area = new CircularSearchArea(new GeoPoint(31.77, 35.21), 500);
        var baseModel = new LaneSweepMovementModel(area, new SeededRandomSource(1), new LaneSweepOptions());
        var model = new TaskSweepMovementModel(baseModel, new SeededRandomSource(2));
        var polygon = new[] { new GeoPoint(31.7705, 35.2105), new GeoPoint(31.7705, 35.2125), new GeoPoint(31.7725, 35.2125), new GeoPoint(31.7725, 35.2105) };
        var polygonArea = new PolygonSearchArea(polygon);

        model.SetTaskArea(polygon);
        for (var i = 0; i < 300; i++)
        {
            Assert.True(polygonArea.Contains(model.Advance(TimeSpan.FromSeconds(2)).Position));
        }

        Assert.True(model.HasTaskArea);
        model.SetTaskArea(null);
        Assert.False(model.HasTaskArea);
        Assert.True(area.Contains(model.Advance(TimeSpan.FromSeconds(2)).Position));
    }

    // S6-09 AC 4 (ADR-0011, NFR-1101): locations reach the system only through the scanner interface; the field responder answers through ICD-004 and nothing else.
    [Fact]
    public void The_field_responder_uses_only_the_operations_client_and_no_location_type()
    {
        var root = AppContext.BaseDirectory;
        while (root is not null && !File.Exists(Path.Combine(root, "simulator", "src", "Sar.Simulator.Api", "FieldResponder.cs")))
        {
            root = Path.GetDirectoryName(root);
        }

        var source = File.ReadAllText(Path.Combine(root!, "simulator", "src", "Sar.Simulator.Api", "FieldResponder.cs"));
        foreach (var forbidden in new[] { "TelemetryClient", "LocationBatch", "LocationReport", "new HttpClient", "SimulatedLocationSource", ".Sample(" })
        {
            Assert.DoesNotContain(forbidden, source, StringComparison.Ordinal);
        }

        Assert.Contains("OperationsClient", source, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_scheduled_check_out_names_the_searcher_by_its_index_in_the_run_not_by_its_name()
    {
        var incident = NewIncident();
        // Names sort differently from indexes: tl-001 is index 1, casual-002 and casual-003 follow.
        var run = await StartAsync(Request(incident, new FieldBehaviourRequest { CheckOuts = [new CheckOutRequest { Searcher = 1, AfterSec = 0, OnlyWhileOnTask = false }] },
            new PersonaRequest { Name = "tl", TrustLevel = "tl-qualified", Count = 1 },
            new PersonaRequest { Name = "casual", TrustLevel = "casual", Count = 2 }));
        var byName = run.Searchers.ToDictionary(s => s.DisplayName, s => s.ParticipationId);
        var first = byName.Single(s => s.Key.StartsWith("tl-", StringComparison.Ordinal)).Value;

        await WaitAsync(() => _factory.Backend.Participations().Single(p => p.ParticipationId == first).State == "checked-out", "the check-out of searcher 1");

        Assert.All(byName.Where(s => s.Value != first), s => Assert.NotEqual("checked-out", _factory.Backend.Participations().Single(p => p.ParticipationId == s.Value).State));
        using var stop = await _factory.Controller().PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop", null);
        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
    }
}
