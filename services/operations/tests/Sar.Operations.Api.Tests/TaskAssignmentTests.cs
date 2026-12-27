using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.Tasking;
using Sar.Testing;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S6-05 (#220): assignments, lifecycle, queue, end-search hook (FR-403, FR-404, FR-407, FR-408, FR-409, FR-411, FR-211 AC 1; ADR-0024 rules 10-16).</summary>
[Collection("infrastructure")]
public sealed class TaskAssignmentTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;
    private const string Inside = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.951,31.009],[34.951,31.011],[34.949,31.011],[34.949,31.009]]]}""";

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private sealed class Env(OperationsFactory factory, Guid incident, long incidentVersion) : IAsyncDisposable
    {
        public OperationsFactory Factory { get; } = factory;

        public Guid Incident { get; } = incident;

        public long IncidentVersion { get; } = incidentVersion;

        public HttpClient Ic { get; } = factory.ClientFor("ic");

        public HttpClient Sim { get; } = factory.ClientFor("controller");

        public async ValueTask DisposeAsync()
        {
            Ic.Dispose();
            Sim.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Env> StartAsync()
    {
        var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Assignments","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        return new Env(factory, incident.IncidentId, incident.Version);
    }

    private static async Task<T> OkAsync<T>(HttpResponseMessage response, string? schema = null)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        if (schema is not null)
        {
            var contract = ContractSchemas.Validate("operations", schema, text);
            Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        }

        return JsonSerializer.Deserialize<T>(text, Json)!;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<IncidentTask> NewTaskAsync(Env env, string name = "Task")
    {
        using var response = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"), Body($$"""{"name":"{{name}}","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}"""));
        return await OkAsync<IncidentTask>(response, "IncidentTask");
    }

    private static async Task<ParticipationModel> JoinAsync(Env env, string trust = "trained", string name = "Searcher")
    {
        using var response = await env.Sim.PostAsync(Url($"/v1/incidents/{env.Incident}/simulated-participations"), Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","trustLevel":"{{trust}}"}"""));
        return await OkAsync<ParticipationModel>(response);
    }

    private static async Task<IncidentTask> AssignAsync(Env env, IncidentTask task, string kind, Guid id)
    {
        using var response = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"{{kind}}","id":"{{id}}"},"expectedVersion":{{task.Version}}}"""));
        return await OkAsync<IncidentTask>(response, "IncidentTask");
    }

    private static async Task<IncidentTask> AnswerAsync(Env env, IncidentTask task, bool accept, string? reason = null)
    {
        var assignment = task.Assignments[^1];
        using var response = await env.Sim.PostAsync(Url($"/v1/assignments/{assignment.AssignmentId}/response"),
            Body($$"""{"accept":{{(accept ? "true" : "false")}}{{(reason is null ? string.Empty : $",\"reason\":\"{reason}\"")}},"expectedVersion":{{task.Version}}}"""));
        return await OkAsync<IncidentTask>(response, "IncidentTask");
    }

    private static async Task<IncidentTask> ReportAsync(Env env, IncidentTask task, string outcome, string? reason = null)
    {
        var assignment = task.Assignments.Single(a => a.State == "accepted");
        using var response = await env.Sim.PostAsync(Url($"/v1/assignments/{assignment.AssignmentId}/outcome"),
            Body($$"""{"outcome":"{{outcome}}"{{(reason is null ? string.Empty : $",\"reason\":\"{reason}\"")}},"expectedVersion":{{task.Version}}}"""));
        return await OkAsync<IncidentTask>(response, "IncidentTask");
    }

    private static async Task<OperationsSnapshot> SnapshotAsync(Env env) =>
        (await env.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"), Json))!;

    private static async Task<IncidentTask> CurrentAsync(Env env, Guid taskId) => (await SnapshotAsync(env)).Tasks!.Single(t => t.TaskId == taskId);

    private static async Task<ParticipantSummary> PersonAsync(Env env, Guid id) => (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == id);

    private static async Task SetStateAsync(Env env, Guid participation, string target)
    {
        var current = await PersonAsync(env, participation);
        using var response = await env.Sim.PostAsync(Url($"/v1/participations/{participation}/state"), Body($$"""{"targetState":"{{target}}","expectedVersion":{{current.Version}}}"""));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static async Task<Team> NewTeamAsync(Env env, string name)
    {
        using var response = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/teams"), Body($$"""{"name":"{{name}}","requestId":"{{Guid.NewGuid()}}"}"""));
        return await OkAsync<Team>(response);
    }

    private static async Task MoveAsync(Env env, Guid participation, Guid? team)
    {
        var current = await PersonAsync(env, participation);
        using var response = await env.Ic.PutAsync(Url($"/v1/participations/{participation}/team"), Body($$"""{"teamId":{{(team is null ? "null" : $"\"{team}\"")}},"expectedVersion":{{current.Version}}}"""));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static async Task<LogPage> LogAsync(Env env) => (await env.Ic.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{env.Incident}/log?limit=200"), Json))!;

    // ---- FR-407 and ADR-0024 rules 11 and 13: derivation table ----

    [Fact]
    public void The_derived_task_state_and_queue_follow_the_table_for_every_combination_of_assignment_states()
    {
        var states = new[] { "waiting", "offered", "accepted", "rejected", "reported", "ended" };
        var engine = new AssignmentEngine(null!, null!, null!, null!, null!, null!, TimeProvider.System);
        var now = DateTimeOffset.UtcNow;
        var checkedCases = 0;
        foreach (var count in new[] { 0, 1, 2, 3 })
        {
            foreach (var combination in Combinations(states, count))
            {
                foreach (var inProgress in new[] { false, true })
                {
                    var assignments = combination.Select((state, i) => new AssignmentRecord
                    {
                        Id = Guid.NewGuid(),
                        State = state,
                        AssignedAt = now.AddSeconds(i),
                        EndedAt = state is "rejected" or "reported" or "ended" ? now.AddSeconds(i) : null,
                        EndReason = state == "ended" ? "cancelled" : null,
                        OutcomeCode = state == "reported" ? "completed" : null,
                    }).ToList();
                    var task = new TaskRecord { State = "created", InProgress = inProgress };

                    engine.Derive(task, assignments, now);

                    var accepted = combination.Contains("accepted");
                    var pending = combination.Any(s => s is "waiting" or "offered");
                    var reported = combination.Contains("reported");
                    var expected = reported && !pending && !accepted ? "reported" : accepted ? (inProgress ? "in-progress" : "accepted") : pending ? "assigned" : "created";
                    Assert.Equal(expected, task.State);
                    var lastEnded = combination.Select((s, i) => (s, i)).LastOrDefault(x => x.s is "rejected" or "reported" or "ended").s;
                    var expectedQueue = expected == "reported" ? "reported" : expected == "created" ? (lastEnded == "rejected" ? "rejected" : "unassigned") : null;
                    Assert.Equal(expectedQueue, task.QueueReason); // ADR-0024 rule 13
                    Assert.Equal(accepted && inProgress, task.InProgress); // sticky only while an assignment is accepted
                    checkedCases++;
                }
            }
        }

        Assert.True(checkedCases > 400);
    }

    private static IEnumerable<string[]> Combinations(string[] states, int count)
    {
        if (count == 0)
        {
            yield return [];
            yield break;
        }

        foreach (var head in states)
        {
            foreach (var tail in Combinations(states, count - 1))
            {
                yield return [head, .. tail];
            }
        }
    }

    [Fact]
    public void Closed_and_suspended_tasks_are_never_derived_again()
    {
        var engine = new AssignmentEngine(null!, null!, null!, null!, null!, null!, TimeProvider.System);
        foreach (var state in new[] { "closed", "suspended" })
        {
            var task = new TaskRecord { State = state };
            engine.Derive(task, [new AssignmentRecord { State = "offered" }], DateTimeOffset.UtcNow);
            Assert.Equal(state, task.State);
        }
    }

    // ---- API flows ----

    [Fact]
    public async Task An_assignment_is_offered_accepted_in_progress_reported_and_closed_with_the_queue_following_it()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await NewTaskAsync(env);
        Assert.Equal("unassigned", task.Queue!.Reason);

        task = await AssignAsync(env, task, "participation", searcher.ParticipationId);
        Assert.Equal(("assigned", "offered"), (task.State, task.Assignments.Single().State)); // FR-403 AC 4
        Assert.Null(task.Queue); // FR-409 AC 2: it leaves the queue when assigned

        task = await AnswerAsync(env, task, accept: true);
        Assert.Equal("accepted", task.State);
        Assert.Equal(task.TaskId, (await PersonAsync(env, searcher.ParticipationId)).TaskId); // ADR-0024 rule 12

        await SetStateAsync(env, searcher.ParticipationId, "scanning"); // FR-407 AC 1
        task = await CurrentAsync(env, task.TaskId);
        Assert.Equal("in-progress", task.State);
        await SetStateAsync(env, searcher.ParticipationId, "paused");
        Assert.Equal("in-progress", (await CurrentAsync(env, task.TaskId)).State); // sticky

        task = await ReportAsync(env, task, "partially-completed", "Cliff face");
        Assert.Equal("reported", task.State);
        Assert.Equal("partial-outcome", task.Queue!.Reason); // FR-409 AC 1
        Assert.Equal("Cliff face", task.Assignments.Single().Outcome!.Reason);
        Assert.Null((await PersonAsync(env, searcher.ParticipationId)).TaskId); // cleared when the assignment ends

        using var close = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/close"), Body($$"""{"expectedVersion":{{task.Version}}}"""));
        var closed = await OkAsync<IncidentTask>(close);
        Assert.Equal("closed", closed.State);
        Assert.Null(closed.Queue);
        var types = (await LogAsync(env)).Items.Select(e => e.Type).ToList();
        Assert.Contains("task-assigned", types);
        Assert.Contains("assignment-answered", types);
        Assert.Contains("assignment-outcome-reported", types); // FR-410 AC 3
    }

    [Fact]
    public async Task A_rejected_assignment_returns_the_task_to_the_queue_as_rejected_and_a_completed_outcome_as_reported()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await AssignAsync(env, await NewTaskAsync(env), "participation", searcher.ParticipationId);

        task = await AnswerAsync(env, task, accept: false, "No equipment");

        Assert.Equal("created", task.State);
        Assert.Equal("rejected", task.Queue!.Reason); // FR-404 AC 2
        Assert.Equal(("rejected", "No equipment"), (task.Assignments.Single().State, task.Assignments.Single().RejectReason));
        Assert.Null((await PersonAsync(env, searcher.ParticipationId)).TaskId);

        task = await AssignAsync(env, task, "participation", searcher.ParticipationId); // assigning again after a rejection is allowed
        task = await AnswerAsync(env, task, accept: true);
        task = await ReportAsync(env, task, "completed");
        Assert.Equal(("reported", "reported"), (task.State, task.Queue!.Reason));
    }

    [Fact]
    public async Task Assignment_rules_reject_casual_invalid_duplicate_and_stale_assignees_and_closed_tasks()
    {
        await using var env = await StartAsync();
        var casual = await JoinAsync(env, "casual");
        var trained = await JoinAsync(env);
        var task = await NewTaskAsync(env);

        using var casualResponse = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{casual.ParticipationId}}"},"expectedVersion":{{task.Version}}}"""));
        Assert.Equal("assignment.assignee-casual", await ReasonOf(casualResponse)); // FR-403 AC 1
        using var unknown = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"team","id":"{{Guid.NewGuid()}}"},"expectedVersion":{{task.Version}}}"""));
        Assert.Equal("assignment.assignee-invalid", await ReasonOf(unknown));

        var assigned = await AssignAsync(env, task, "participation", trained.ParticipationId);
        using var duplicate = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{trained.ParticipationId}}"},"expectedVersion":{{assigned.Version}}}"""));
        Assert.Equal("assignment.duplicate", await ReasonOf(duplicate));
        using var stale = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{trained.ParticipationId}}"},"expectedVersion":{{task.Version}}}"""));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode); // FR-403 AC 3, FR-709
        Assert.Equal("concurrency.version-conflict", await ReasonOf(stale));

        using var suspend = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/suspend"), Body($$"""{"expectedVersion":{{assigned.Version}}}"""));
        var suspended = await OkAsync<IncidentTask>(suspend);
        Assert.Equal("task-suspended", suspended.Assignments.Single().EndReason); // suspend ends the active assignments
        using var afterSuspend = await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{trained.ParticipationId}}"},"expectedVersion":{{suspended.Version}}}"""));
        Assert.Equal("task.not-active", await ReasonOf(afterSuspend)); // FR-412 AC 1
    }

    [Fact]
    public async Task A_busy_assignee_gets_a_waiting_assignment_that_is_offered_when_the_current_one_ends()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var first = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env, "First"), "participation", searcher.ParticipationId), accept: true);
        var second = await AssignAsync(env, await NewTaskAsync(env, "Second"), "participation", searcher.ParticipationId);

        Assert.Equal("waiting", second.Assignments.Single().State); // FR-403 AC 2
        Assert.Equal("assigned", second.State);
        using var cannotAnswer = await env.Sim.PostAsync(Url($"/v1/assignments/{second.Assignments.Single().AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{second.Version}}}"""));
        Assert.Equal("assignment.not-offered", await ReasonOf(cannotAnswer));

        await ReportAsync(env, first, "completed");

        var promoted = await CurrentAsync(env, second.TaskId);
        Assert.Equal("offered", promoted.Assignments.Single().State); // promoted in the same transaction (ADR-0024 rule 10)
    }

    [Fact]
    public async Task An_assignee_answers_one_assignment_at_a_time_and_the_next_is_offered_when_the_offer_is_rejected_or_cancelled()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var first = await AssignAsync(env, await NewTaskAsync(env, "First"), "participation", searcher.ParticipationId);
        var second = await AssignAsync(env, await NewTaskAsync(env, "Second"), "participation", searcher.ParticipationId);
        var third = await AssignAsync(env, await NewTaskAsync(env, "Third"), "participation", searcher.ParticipationId);
        Assert.Equal(("offered", "waiting", "waiting"), (first.Assignments.Single().State, second.Assignments.Single().State, third.Assignments.Single().State)); // never two to answer

        await AnswerAsync(env, first, accept: false, "Not now");
        Assert.Equal("offered", (await CurrentAsync(env, second.TaskId)).Assignments.Single().State); // oldest waiting first
        Assert.Equal("waiting", (await CurrentAsync(env, third.TaskId)).Assignments.Single().State);

        var currentSecond = await CurrentAsync(env, second.TaskId);
        using var cancel = await env.Ic.PostAsync(Url($"/v1/assignments/{currentSecond.Assignments.Single().AssignmentId}/cancel"), Body($$"""{"expectedVersion":{{currentSecond.Version}}}"""));
        Assert.Equal(HttpStatusCode.OK, cancel.StatusCode);
        Assert.Equal("offered", (await CurrentAsync(env, third.TaskId)).Assignments.Single().State);
    }

    [Fact]
    public async Task A_team_assignment_is_worked_by_every_member_including_those_who_join_later_and_cancelling_releases_them()
    {
        await using var env = await StartAsync();
        var team = await NewTeamAsync(env, "Alpha");
        var a = await JoinAsync(env, "trained", "A");
        var b = await JoinAsync(env, "trained", "B");
        await MoveAsync(env, a.ParticipationId, team.TeamId);
        await MoveAsync(env, b.ParticipationId, team.TeamId);
        var task = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env), "team", team.TeamId), accept: true);

        Assert.Equal(task.TaskId, (await PersonAsync(env, a.ParticipationId)).TaskId); // ADR-0024 rule 12 (D3)
        Assert.Equal(task.TaskId, (await PersonAsync(env, b.ParticipationId)).TaskId);
        var late = await JoinAsync(env, "trained", "Late");
        await MoveAsync(env, late.ParticipationId, team.TeamId);
        Assert.Equal(task.TaskId, (await PersonAsync(env, late.ParticipationId)).TaskId);
        await MoveAsync(env, late.ParticipationId, null);
        Assert.Null((await PersonAsync(env, late.ParticipationId)).TaskId);

        task = await CurrentAsync(env, task.TaskId);
        using var cancel = await env.Ic.PostAsync(Url($"/v1/assignments/{task.Assignments.Single().AssignmentId}/cancel"), Body($$"""{"expectedVersion":{{task.Version}}}"""));
        var cancelled = await OkAsync<IncidentTask>(cancel);
        Assert.Equal(("created", "unassigned"), (cancelled.State, cancelled.Queue!.Reason)); // FR-410 reassignment
        Assert.Null((await PersonAsync(env, a.ParticipationId)).TaskId);
        Assert.Null((await PersonAsync(env, b.ParticipationId)).TaskId);
    }

    [Fact]
    public async Task When_the_last_working_participation_ends_without_an_outcome_the_task_returns_as_assignee_left()
    {
        await using var env = await StartAsync();
        var team = await NewTeamAsync(env, "Alpha");
        var a = await JoinAsync(env, "trained", "A");
        var b = await JoinAsync(env, "trained", "B");
        await MoveAsync(env, a.ParticipationId, team.TeamId);
        await MoveAsync(env, b.ParticipationId, team.TeamId);
        var task = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env), "team", team.TeamId), accept: true);

        await SetStateAsync(env, a.ParticipationId, "checked-out");
        Assert.Equal("accepted", (await CurrentAsync(env, task.TaskId)).State); // one member still works on it

        var current = await PersonAsync(env, b.ParticipationId);
        using var removed = await env.Ic.PostAsync(Url($"/v1/participations/{b.ParticipationId}/remove"), Body($$"""{"expectedVersion":{{current.Version}}}"""));
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);

        var returned = await CurrentAsync(env, task.TaskId);
        Assert.Equal(("created", "assignee-left"), (returned.State, returned.Queue!.Reason)); // FR-411 AC 1, FR-409
        Assert.Equal("assignee-left", returned.Assignments.Single().EndReason);
        Assert.Null((await PersonAsync(env, a.ParticipationId)).TaskId); // ADR-0024 rule 12: ended participations stop working on the task
        Assert.Null((await PersonAsync(env, b.ParticipationId)).TaskId);
        Assert.Contains((await LogAsync(env)).Items, e => e.Type == "assignment-assignee-left");
    }

    [Theory]
    [InlineData("release")]
    [InlineData("check-out")]
    [InlineData("remove")]
    public async Task An_unanswered_assignment_of_an_assignee_who_left_ends_and_nothing_more_is_offered_to_them(string how)
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var offered = await AssignAsync(env, await NewTaskAsync(env, "First"), "participation", searcher.ParticipationId);
        var waiting = await AssignAsync(env, await NewTaskAsync(env, "Second"), "participation", searcher.ParticipationId);
        Assert.Equal("waiting", waiting.Assignments.Single().State);

        await LeaveAsync(env, searcher.ParticipationId, how);

        foreach (var taskId in new[] { offered.TaskId, waiting.TaskId })
        {
            var task = await CurrentAsync(env, taskId);
            Assert.Equal(("created", "assignee-left"), (task.State, task.Queue!.Reason)); // FR-411 AC 1
            Assert.Equal(("ended", "assignee-left"), (task.Assignments.Single().State, task.Assignments.Single().EndReason));
        }

        Assert.Equal(2, (await LogAsync(env)).Items.Count(e => e.Type == "assignment-assignee-left"));
    }

    [Fact]
    public async Task The_waiting_assignment_of_an_assignee_who_left_in_the_middle_of_another_is_not_offered()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var current = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env, "First"), "participation", searcher.ParticipationId), accept: true);
        var waiting = await AssignAsync(env, await NewTaskAsync(env, "Second"), "participation", searcher.ParticipationId);

        await LeaveAsync(env, searcher.ParticipationId, "release");

        foreach (var taskId in new[] { current.TaskId, waiting.TaskId })
        {
            var task = await CurrentAsync(env, taskId);
            Assert.Equal(("created", "assignee-left"), (task.State, task.Queue!.Reason));
            Assert.Equal(("ended", "assignee-left"), (task.Assignments.Single().State, task.Assignments.Single().EndReason));
        }
    }

    private static async Task LeaveAsync(Env env, Guid participation, string how)
    {
        if (how == "check-out")
        {
            await SetStateAsync(env, participation, "checked-out");
            return;
        }

        var current = await PersonAsync(env, participation);
        var reason = how == "remove" ? ",\"reason\":\"Left the area\"" : string.Empty;
        using var left = await env.Ic.PostAsync(Url($"/v1/participations/{participation}/{how}"), Body($$"""{"expectedVersion":{{current.Version}}{{reason}}}"""));
        Assert.Equal(HttpStatusCode.OK, left.StatusCode);
    }

    [Fact]
    public async Task The_outcome_needs_a_reason_unless_completed_and_carries_the_coverage_from_the_read_model()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env), "participation", searcher.ParticipationId), accept: true);
        var assignment = task.Assignments.Single();

        using var noReason = await env.Sim.PostAsync(Url($"/v1/assignments/{assignment.AssignmentId}/outcome"), Body($$"""{"outcome":"not-completed","expectedVersion":{{task.Version}}}"""));
        Assert.Equal("assignment.outcome-reason-required", await ReasonOf(noReason)); // FR-408 AC 1
        using var bad = await env.Sim.PostAsync(Url($"/v1/assignments/{assignment.AssignmentId}/outcome"), Body($$"""{"outcome":"done","expectedVersion":{{task.Version}}}"""));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

        // The coverage read model (ICD-004 section 2.10) is filled by the bus consumer; here directly.
        await using (var connection = new NpgsqlConnection(env.Factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var insert = new NpgsqlCommand("INSERT INTO tasking.task_coverage (task_id, incident_id, covered_pct, seq) VALUES (@t, @i, 42.5, 7)", connection);
            insert.Parameters.AddWithValue("t", task.TaskId);
            insert.Parameters.AddWithValue("i", env.Incident);
            await insert.ExecuteNonQueryAsync();
        }

        var reported = await ReportAsync(env, task, "completed");
        Assert.Equal(42.5, reported.Assignments.Single().Outcome!.CoveredPct); // FR-408 AC 2, FR-411 AC 1
    }

    [Fact]
    public async Task An_outcome_without_known_coverage_has_no_coverage_value()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env), "participation", searcher.ParticipationId), accept: true);

        var reported = await ReportAsync(env, task, "completed");

        Assert.Null(reported.Assignments.Single().Outcome!.CoveredPct); // ADR-0024 rule 14: absent when unknown
    }

    [Fact]
    public async Task Ending_the_search_closes_reported_tasks_and_suspends_the_others_in_one_transaction()
    {
        await using var env = await StartAsync();
        var a = await JoinAsync(env, "trained", "A");
        var b = await JoinAsync(env, "trained", "B");
        var reported = await ReportAsync(env, await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env, "Reported"), "participation", a.ParticipationId), accept: true), "completed");
        var active = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env, "Active"), "participation", b.ParticipationId), accept: true);
        var unassigned = await NewTaskAsync(env, "Unassigned");

        using var end = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/end-search"), Body($$"""{"expectedVersion":{{env.IncidentVersion}}}"""));
        Assert.Equal(HttpStatusCode.OK, end.StatusCode);

        Assert.Equal("closed", (await CurrentAsync(env, reported.TaskId)).State); // FR-211 AC 1
        var suspended = await CurrentAsync(env, active.TaskId);
        Assert.Equal("suspended", suspended.State);
        Assert.Equal("search-ended", suspended.Assignments.Single().EndReason);
        Assert.Equal("suspended", (await CurrentAsync(env, unassigned.TaskId)).State);
        Assert.Null((await PersonAsync(env, b.ParticipationId)).TaskId);
        Assert.Contains((await LogAsync(env)).Items, e => e.Type == "task-suspended" && e.Data.GetProperty("cause").GetString() == "search-ended");
    }

    [Theory]
    [InlineData("ic", HttpStatusCode.Forbidden)]
    [InlineData("controller", HttpStatusCode.OK)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Answering_an_assignment_of_a_simulated_searcher_needs_the_simulation_capability(string? principal, HttpStatusCode expected)
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await AssignAsync(env, await NewTaskAsync(env), "participation", searcher.ParticipationId);
        using var client = env.Factory.ClientFor(principal);

        using var response = await client.PostAsync(Url($"/v1/assignments/{task.Assignments.Single().AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{task.Version}}}"""));

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_assignments_are_not_found_and_only_active_ones_can_be_cancelled()
    {
        await using var env = await StartAsync();
        var searcher = await JoinAsync(env);
        var task = await AnswerAsync(env, await AssignAsync(env, await NewTaskAsync(env), "participation", searcher.ParticipationId), accept: false);
        using var unknown = await env.Ic.PostAsync(Url($"/v1/assignments/{Guid.NewGuid()}/cancel"), Body("""{"expectedVersion":1}"""));
        Assert.Equal("assignment.not-found", await ReasonOf(unknown));

        using var ended = await env.Ic.PostAsync(Url($"/v1/assignments/{task.Assignments.Single().AssignmentId}/cancel"), Body($$"""{"expectedVersion":{{task.Version}}}"""));
        Assert.Equal("assignment.not-active", await ReasonOf(ended));
    }

    [Fact]
    public async Task The_coverage_consumer_keeps_the_latest_task_statistics_by_stream_sequence_and_ignores_older_events()
    {
        await using var env = await StartAsync();
        _ = env.Factory.Server;
        var bus = env.Factory.Services.GetRequiredService<Sar.Messaging.IEventBus>();
        await bus.EnsureStreamsAsync([Sar.Messaging.StreamDefinition.Coverage]);
        var taskId = Guid.NewGuid();

        async Task PublishAsync(long seq, double pct) => await bus.PublishAsync(new Sar.Messaging.EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = "sar.coverage.updated.v1",
            Source = "coverage",
            Time = DateTimeOffset.UtcNow,
            IncidentId = env.Incident,
            StreamSeq = seq,
            Data = JsonSerializer.SerializeToElement(
                new CoverageUpdatedData
                {
                    Upserted = [],
                    RemovedItemIds = [],
                    Stats = new CoverageStats
                    {
                        SearchArea = new CoveragePart { CoveredPct = 1, LowAccuracySharePct = 0 },
                        Tasks = [JsonSerializer.SerializeToElement(new { taskId, coveredPct = pct, lowAccuracySharePct = 0 })],
                        IsEstimate = true,
                    },
                },
                Json),
        });

        async Task<double?> StoredAsync()
        {
            await using var connection = new NpgsqlConnection(env.Factory.ConnectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("SELECT covered_pct FROM tasking.task_coverage WHERE task_id = @t", connection);
            command.Parameters.AddWithValue("t", taskId);
            return await command.ExecuteScalarAsync() as double?;
        }

        async Task WaitForAsync(double expected)
        {
            var deadline = DateTime.UtcNow.AddSeconds(30);
            while (DateTime.UtcNow < deadline && await StoredAsync() != expected)
            {
                await Task.Delay(100);
            }

            Assert.Equal(expected, await StoredAsync());
        }

        await PublishAsync(5, 20);
        await WaitForAsync(20);
        await PublishAsync(9, 60);
        await WaitForAsync(60);
        await PublishAsync(7, 33); // an older event never overwrites a newer one
        await PublishAsync(10, 61);
        await WaitForAsync(61);
    }

    [Theory]
    [InlineData("sim", HttpStatusCode.OK)] // S6-09, OQ-040: the simulated field reads the snapshot of an Exercise incident
    [InlineData("viewer", HttpStatusCode.OK)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task The_operations_snapshot_needs_c2_view_in_the_scope_of_the_incident_mode(string? principal, HttpStatusCode expected)
    {
        await using var env = await StartAsync();
        using var client = env.Factory.ClientFor(principal);

        using var response = await client.GetAsync(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"));

        Assert.Equal(expected, response.StatusCode);
        using var unknown = await client.GetAsync(Url($"/v1/c2/incidents/{Guid.NewGuid()}/operations-snapshot"));
        Assert.Equal(principal is null ? HttpStatusCode.Unauthorized : expected == HttpStatusCode.OK ? HttpStatusCode.NotFound : HttpStatusCode.Forbidden, unknown.StatusCode);
    }
}
