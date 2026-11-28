using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S6-04 (#219): tasks (FR-401, FR-402, FR-410 AC 3, FR-211 AC 3, FR-412 AC 1; ICD-004 section 1.16).</summary>
[Collection("infrastructure")]
public sealed class TaskTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private const string Inside = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.951,31.009],[34.951,31.011],[34.949,31.011],[34.949,31.009]]]}""";
    private const string Outside = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.96,31.009],[34.96,31.011],[34.949,31.011],[34.949,31.009]]]}""";
    private const string Bowtie = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.951,31.011],[34.951,31.009],[34.949,31.011],[34.949,31.009]]]}""";
    private const string Flat = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.950,31.009],[34.951,31.009],[34.949,31.009]]]}""";

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private sealed record Env(OperationsFactory Factory, HttpClient Ic, Guid Incident, long IncidentVersion);

    private async Task<Env> StartAsync()
    {
        var factory = await OperationsFactory.CreateAsync(infra);
        var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Tasks","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        return new Env(factory, ic, incident.IncidentId, incident.Version);
    }

    private static Task<HttpResponseMessage> CreateAsync(Env env, string name = "North ridge", string type = "area-scan", string? geometry = Inside, string extra = "") =>
        env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"),
            Body($$"""{"name":"{{name}}","type":"{{type}}"{{(geometry is null ? string.Empty : $",\"geometry\":{geometry}")}}{{extra}},"requestId":"{{Guid.NewGuid()}}"}"""));

    private static async Task<IncidentTask> OkAsync(HttpResponseMessage response, string? schema = "IncidentTask")
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        if (schema is not null)
        {
            var contract = ContractSchemas.Validate("operations", schema, text);
            Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        }

        return JsonSerializer.Deserialize<IncidentTask>(text, Json)!;
    }

    private static async Task<JsonElement> ProblemAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static async Task<LogPage> LogAsync(Env env) => (await env.Ic.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{env.Incident}/log?limit=200"), Json))!;

    [Fact]
    public async Task A_task_is_created_unassigned_with_the_default_sweep_width_logged_published_and_in_the_snapshot()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var task = await OkAsync(await CreateAsync(e));

        Assert.Equal("created", task.State);
        Assert.Equal(20, task.SweepWidthM); // FR-401 AC 2: the incident's current sweep width
        Assert.Equal("unassigned", task.Queue!.Reason); // FR-401 AC 4
        Assert.False(task.ExtendsBeyondSearchArea);
        Assert.Empty(task.Assignments);
        Assert.Contains((await LogAsync(e)).Items, x => x.Type == "task-created" && x.Refs.Any(r => r.Id == task.TaskId)); // FR-410 AC 3
        var snapshot = (await e.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{e.Incident}/operations-snapshot"), Json))!;
        Assert.Equal(task.TaskId, Assert.Single(snapshot.Tasks!).TaskId);
        var validation = ContractSchemas.Validate("c2", "OperationsSnapshot", JsonSerializer.Serialize(snapshot, Json));
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
    }

    [Fact]
    public async Task A_task_area_beyond_the_search_area_is_accepted_and_flagged()
    {
        var e = await StartAsync();
        await using var f = e.Factory;

        var task = await OkAsync(await CreateAsync(e, geometry: Outside));

        Assert.True(task.ExtendsBeyondSearchArea); // FR-401 AC 3
    }

    [Theory]
    [InlineData("bowtie", "self-intersection")]
    [InlineData("flat", "zero-area")]
    [InlineData("point", "wrong-type")]
    [InlineData("line", "wrong-type")]
    [InlineData("none", "wrong-type")]
    [InlineData("multi", "wrong-type")]
    public async Task An_area_scan_task_needs_a_valid_polygon(string kind, string detail)
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var geometry = kind switch
        {
            "bowtie" => Bowtie,
            "flat" => Flat,
            "point" => """{"type":"Point","coordinates":[34.95,31.01]}""",
            "line" => """{"type":"LineString","coordinates":[[34.95,31.01],[34.951,31.011]]}""",
            "multi" => """{"type":"MultiPolygon","coordinates":[[[[34.949,31.009],[34.951,31.009],[34.951,31.011],[34.949,31.009]]]]}""",
            _ => null,
        };

        using var response = await CreateAsync(e, geometry: geometry);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await ProblemAsync(response);
        Assert.Equal("task.geometry-invalid", problem.GetProperty("reasonCode").GetString()); // FR-401 AC 1, FR-402 AC 2
        Assert.Equal(detail, problem.GetProperty("data").GetProperty("detail").GetString());
        Assert.Empty((await e.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{e.Incident}/operations-snapshot"), Json))!.Tasks!);
    }

    [Theory]
    [InlineData(1.9, false)]
    [InlineData(2, true)]
    [InlineData(200, true)]
    [InlineData(200.5, false)]
    public async Task The_sweep_width_must_lie_in_the_catalog_range(double width, bool accepted)
    {
        var e = await StartAsync();
        await using var f = e.Factory;

        using var response = await CreateAsync(e, extra: $",\"sweepWidthM\":{width.ToString(System.Globalization.CultureInfo.InvariantCulture)}");

        Assert.Equal(accepted ? HttpStatusCode.Created : HttpStatusCode.UnprocessableEntity, response.StatusCode); // FR-401 AC 2
        if (!accepted)
        {
            Assert.Equal("task.sweep-width-out-of-range", (await ProblemAsync(response)).GetProperty("reasonCode").GetString());
        }
    }

    [Fact]
    public async Task The_default_sweep_width_follows_the_incident_setting_and_the_catalogs_list_the_task_codes()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        using var change = await e.Ic.PutAsync(Url($"/v1/incidents/{e.Incident}/coverage-settings"), Body($$"""{"settings":{"sweepWidthM":35},"expectedVersion":{{e.IncidentVersion}}}"""));
        Assert.Equal(HttpStatusCode.OK, change.StatusCode);

        var task = await OkAsync(await CreateAsync(e));

        Assert.Equal(35, task.SweepWidthM);
        var catalogs = (await e.Ic.GetFromJsonAsync<Catalogs>(Url("/v1/catalogs"), Json))!;
        Assert.Equal(["area-scan"], catalogs.TaskTypes);
        Assert.Equal((2, 200), (catalogs.TaskSweepWidthM!.MinM, catalogs.TaskSweepWidthM.MaxM));
    }

    [Fact]
    public async Task An_unknown_type_and_a_bad_request_are_rejected()
    {
        var e = await StartAsync();
        await using var f = e.Factory;

        using var unknown = await CreateAsync(e, type: "patrol");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, unknown.StatusCode);
        var problem = await ProblemAsync(unknown);
        Assert.Equal("catalog.unknown-code", problem.GetProperty("reasonCode").GetString());
        Assert.Equal("type", problem.GetProperty("field").GetString());
        using var noName = await CreateAsync(e, name: " ");
        Assert.Equal(HttpStatusCode.BadRequest, noName.StatusCode);
        using var malformed = await e.Ic.PostAsync(Url($"/v1/incidents/{e.Incident}/tasks"), Body("{"));
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
    }

    [Fact]
    public async Task A_repeated_request_id_returns_the_original_task()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var requestId = Guid.NewGuid();
        var body = $$"""{"name":"A","type":"area-scan","geometry":{{Inside}},"requestId":"{{requestId}}"}""";

        using var first = await e.Ic.PostAsync(Url($"/v1/incidents/{e.Incident}/tasks"), Body(body));
        using var second = await e.Ic.PostAsync(Url($"/v1/incidents/{e.Incident}/tasks"), Body(body.Replace("\"A\"", "\"B\"", StringComparison.Ordinal)));

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal((await OkAsync(first)).TaskId, (await OkAsync(second)).TaskId);
    }

    [Fact]
    public async Task Re_tasking_changes_the_task_logs_each_change_and_a_stale_version_conflicts()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var task = await OkAsync(await CreateAsync(e));

        var edited = await OkAsync(await e.Ic.PatchAsync(Url($"/v1/tasks/{task.TaskId}"),
            Body($$"""{"name":"South ridge","sweepWidthM":30,"instructions":"Slowly","geometry":{{Outside}},"expectedVersion":{{task.Version}}}""")));

        Assert.Equal(("South ridge", 30.0, "Slowly", 2L), (edited.Name, edited.SweepWidthM, edited.Instructions, edited.Version));
        Assert.True(edited.ExtendsBeyondSearchArea);
        var entry = (await LogAsync(e)).Items.Single(x => x.Type == "task-changed"); // FR-410 AC 3
        Assert.True(entry.Data.GetProperty("geometryChanged").GetBoolean());
        Assert.Contains(entry.Data.GetProperty("changes").EnumerateArray(), c => c.GetProperty("field").GetString() == "sweepWidthM");

        using var stale = await e.Ic.PatchAsync(Url($"/v1/tasks/{task.TaskId}"), Body($$"""{"name":"X","expectedVersion":{{task.Version}}}"""));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode); // FR-709
        using var invalidArea = await e.Ic.PatchAsync(Url($"/v1/tasks/{task.TaskId}"), Body($$"""{"geometry":{{Bowtie}},"expectedVersion":2}"""));
        Assert.Equal("task.geometry-invalid", (await ProblemAsync(invalidArea)).GetProperty("reasonCode").GetString());
        using var empty = await e.Ic.PatchAsync(Url($"/v1/tasks/{task.TaskId}"), Body("""{"expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
    }

    [Fact]
    public async Task Close_needs_a_reported_task_and_suspend_ends_any_task_and_both_leave_the_queue()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var task = await OkAsync(await CreateAsync(e));

        using var notReported = await e.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/close"), Body($$"""{"expectedVersion":{{task.Version}}}"""));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, notReported.StatusCode);
        Assert.Equal("task.not-reported", (await ProblemAsync(notReported)).GetProperty("reasonCode").GetString()); // FR-412 AC 1

        var suspended = await OkAsync(await e.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/suspend"), Body($$"""{"reason":"Weather","expectedVersion":{{task.Version}}}""")));
        Assert.Equal("suspended", suspended.State);
        Assert.Null(suspended.Queue); // FR-409 AC 2
        Assert.Equal("Weather", suspended.SuspendReason);
        Assert.Equal("Weather", (await LogAsync(e)).Items.Single(x => x.Type == "task-suspended").Text);

        foreach (var request in new[]
        {
            e.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/suspend"), Body($$"""{"expectedVersion":{{suspended.Version}}}""")),
            e.Ic.PatchAsync(Url($"/v1/tasks/{task.TaskId}"), Body($$"""{"name":"X","expectedVersion":{{suspended.Version}}}""")),
        })
        {
            using var response = await request;
            Assert.Equal("task.not-active", (await ProblemAsync(response)).GetProperty("reasonCode").GetString());
        }
    }

    [Fact]
    public async Task Tasks_are_rejected_while_demobilizing_and_after_the_incident_closed()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        using var end = await e.Ic.PostAsync(Url($"/v1/incidents/{e.Incident}/end-search"), Body($$"""{"expectedVersion":{{e.IncidentVersion}}}"""));
        Assert.Equal(HttpStatusCode.OK, end.StatusCode);

        using var demobilizing = await CreateAsync(e);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, demobilizing.StatusCode);
        Assert.Equal("incident.not-accepting-tasks", (await ProblemAsync(demobilizing)).GetProperty("reasonCode").GetString()); // FR-211 AC 3
        using var unknown = await e.Ic.PostAsync(Url($"/v1/incidents/{Guid.NewGuid()}/tasks"), Body($$"""{"name":"A","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Theory]
    [InlineData("ic", HttpStatusCode.Created)]
    [InlineData("controller", HttpStatusCode.Created)]
    [InlineData("viewer", HttpStatusCode.Created)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Creating_a_task_needs_the_capability(string? principal, HttpStatusCode expected)
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        using var client = e.Factory.ClientFor(principal);

        using var response = await client.PostAsync(Url($"/v1/incidents/{e.Incident}/tasks"), Body($$"""{"name":"A","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}"""));

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_tasks_are_not_found()
    {
        var e = await StartAsync();
        await using var f = e.Factory;

        using var response = await e.Ic.PatchAsync(Url($"/v1/tasks/{Guid.NewGuid()}"), Body("""{"name":"X","expectedVersion":1}"""));

        Assert.Equal("task.not-found", (await ProblemAsync(response)).GetProperty("reasonCode").GetString());
    }
}
