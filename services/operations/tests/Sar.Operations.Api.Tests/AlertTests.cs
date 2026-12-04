using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;
using Sar.Operations.Alerts;
using Sar.Operations.Alerts.Contracts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S7-03 (#314): the Alerts module core (FR-801, FR-802, FR-803, FR-805, FR-808, FR-809, FR-810; ICD-004 section 1.18; ADR-0025).</summary>
[Collection("infrastructure")]
public sealed class AlertTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private sealed record Env(OperationsFactory Factory, HttpClient Ic, HttpClient Ack, HttpClient Sim, Guid Incident, long IncidentVersion);

    private async Task<Env> StartAsync(Dictionary<string, string?>? extra = null)
    {
        var settings = new Dictionary<string, string?>
        {
            // A caller who may act on alerts but does not hold alerts.subjectfound.receive (FR-809 AC 1).
            ["Sar:Authorization:Bundles:alerts-no-subject-found:0:Capability"] = "alerts.acknowledge",
            ["Sar:Authorization:Bundles:alerts-no-subject-found:1:Capability"] = "sos.resolve",
            ["Sar:Authorization:Bundles:alerts-no-subject-found:2:Capability"] = "reports.verify",
            ["Sar:Authorization:Bundles:alerts-no-subject-found:3:Capability"] = "c2.view",
            ["Sar:Authorization:Development:Principals:ack:0"] = "alerts-no-subject-found",
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        var factory = await OperationsFactory.CreateAsync(infra, extra: settings);
        var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Alerts","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        return new Env(factory, ic, factory.ClientFor("ack"), factory.ClientFor("sim"), incident.IncidentId, incident.Version);
    }

    /// <summary>Raises an alert the way another module does: through <see cref="IAlerts"/> inside its transaction.</summary>
    private static async Task<Alert> RaiseAsync(Env env, string type, Guid? participationId = null, Guid? teamId = null, Guid? sourceEventId = null, string? text = null, string? reportText = null)
    {
        await using var scope = env.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
        var alerts = scope.ServiceProvider.GetRequiredService<IAlerts>();
        await using var transaction = await db.Database.BeginTransactionAsync();
        var result = await alerts.RaiseAsync(db, new RaiseAlert(env.Incident, type, "system", DateTimeOffset.UtcNow, participationId, teamId, SourceEventId: sourceEventId, Text: text, ReportText: reportText), default);
        await transaction.CommitAsync();
        return result.Alert;
    }

    private static Task<HttpResponseMessage> PostAsync(HttpClient client, Guid alertId, string action, string json) =>
        client.PostAsync(Url($"/v1/alerts/{alertId}/{action}"), Body(json));

    private static async Task<Alert> OkAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        var contract = ContractSchemas.Validate("operations", "Alert", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        return JsonSerializer.Deserialize<Alert>(text, Json)!;
    }

    private static async Task<string?> ReasonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<AlertList> ListAsync(HttpClient client, Guid incident, string state = "all") =>
        (await client.GetFromJsonAsync<AlertList>(Url($"/v1/incidents/{incident}/alerts?state={state}"), Json))!;

    private static async Task<LogPage> LogAsync(Env env) => (await env.Ic.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{env.Incident}/log?limit=200"), Json))!;

    [Fact]
    public async Task Every_catalog_type_has_one_level_and_a_configured_type_works_without_a_code_change()
    {
        var e = await StartAsync(new Dictionary<string, string?>
        {
            ["Sar:Operations:Alerts:Catalog:0:Type"] = "pump-failure",
            ["Sar:Operations:Alerts:Catalog:0:Level"] = "warning",
        });
        await using var f = e.Factory;
        var catalogs = (await e.Ic.GetFromJsonAsync<Catalogs>(Url("/v1/catalogs"), Json))!;
        var types = catalogs.AlertTypes!;
        Assert.Equal(types.Count, types.Select(t => t.Code).Distinct().Count()); // exactly one level per type
        Assert.Equal("critical", types.Single(t => t.Code == "sos").Level);
        Assert.Equal("warning", types.Single(t => t.Code == "lost-contact").Level);
        Assert.Equal("info", types.Single(t => t.Code == "participant-joined").Level);
        Assert.Equal("warning", types.Single(t => t.Code == "pump-failure").Level);

        var custom = await RaiseAsync(e, "pump-failure", participationId: Guid.NewGuid());
        Assert.Equal("warning", custom.Level);
        var handled = await OkAsync(await PostAsync(e.Ic, custom.AlertId, "handle", $$"""{"expectedVersion":{{custom.Version}}}"""));
        Assert.Equal("handled", handled.Resolution!.Cause);
        await Assert.ThrowsAsync<ArgumentException>(() => RaiseAsync(e, "no-such-type"));
    }

    [Fact]
    public async Task A_critical_alert_is_acknowledged_once_without_being_resolved_and_a_stale_version_conflicts()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var sos = await RaiseAsync(e, "sos", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid(), text: "help");
        Assert.Equal("open", sos.State);
        Assert.Null(sos.Acknowledgement);

        var acknowledged = await OkAsync(await PostAsync(e.Ic, sos.AlertId, "acknowledge", $$"""{"expectedVersion":{{sos.Version}}}"""));
        Assert.Equal("open", acknowledged.State); // FR-802 AC 3: acknowledging does not resolve
        Assert.NotNull(acknowledged.Acknowledgement);
        Assert.Equal(sos.Version + 1, acknowledged.Version);

        using var again = await PostAsync(e.Ack, sos.AlertId, "acknowledge", $$"""{"expectedVersion":{{sos.Version}}}""");
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal("alert.already-acknowledged", await ReasonAsync(again));

        var warning = await RaiseAsync(e, "lost-contact", participationId: Guid.NewGuid());
        using var notCritical = await PostAsync(e.Ic, warning.AlertId, "acknowledge", $$"""{"expectedVersion":{{warning.Version}}}""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, notCritical.StatusCode);
        Assert.Equal("alert.not-critical", await ReasonAsync(notCritical));

        using var stale = await PostAsync(e.Ic, warning.AlertId, "handle", """{"expectedVersion":99}""");
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var problem = JsonDocument.Parse(await stale.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("concurrency.version-conflict", problem.GetProperty("reasonCode").GetString());
        Assert.Equal(warning.Version, problem.GetProperty("data").GetProperty("currentVersion").GetInt64());

        using var onResolved = await PostAsync(e.Ic, (await OkAsync(await PostAsync(e.Ic, warning.AlertId, "handle", $$"""{"expectedVersion":{{warning.Version}}}"""))).AlertId, "acknowledge", """{"expectedVersion":2}""");
        Assert.Equal("alert.not-open", await ReasonAsync(onResolved)); // every command on a resolved alert
    }

    [Fact]
    public async Task Resolving_an_sos_needs_a_note_and_a_rejection_needs_a_reason()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var sos = await RaiseAsync(e, "sos", participationId: Guid.NewGuid());
        using var noNote = await PostAsync(e.Ic, sos.AlertId, "resolve-sos", $$"""{"note":"  ","expectedVersion":{{sos.Version}}}""");
        Assert.Equal(HttpStatusCode.BadRequest, noNote.StatusCode); // FR-808 AC 2
        var resolved = await OkAsync(await PostAsync(e.Ic, sos.AlertId, "resolve-sos", $$"""{"note":"Reached by phone","expectedVersion":{{sos.Version}}}"""));
        Assert.Equal("resolved", resolved.State);
        Assert.Equal("resolved", resolved.Resolution!.Cause);
        Assert.Equal("Reached by phone", resolved.Resolution.Note);

        var finding = await RaiseAsync(e, "critical-finding", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid());
        using var notSos = await PostAsync(e.Ic, finding.AlertId, "resolve-sos", $$"""{"note":"x","expectedVersion":{{finding.Version}}}""");
        Assert.Equal("alert.not-sos", await ReasonAsync(notSos));
        var handled = await OkAsync(await PostAsync(e.Ic, finding.AlertId, "handle", $$"""{"note":"Photographed","expectedVersion":{{finding.Version}}}"""));
        Assert.Equal("handled", handled.Resolution!.Cause); // FR-810: a critical finding is handled, not acknowledged-only

        var other = await RaiseAsync(e, "sos", participationId: Guid.NewGuid());
        using var notHandleable = await PostAsync(e.Ic, other.AlertId, "handle", $$"""{"expectedVersion":{{other.Version}}}""");
        Assert.Equal("alert.not-handleable", await ReasonAsync(notHandleable));

        var found = await RaiseAsync(e, "subject-found", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid());
        using var notFound = await PostAsync(e.Ic, sos.AlertId, "verification", """{"decision":"verified","expectedVersion":1}""");
        Assert.Equal("alert.not-open", await ReasonAsync(notFound));
        using var wrongType = await PostAsync(e.Ic, other.AlertId, "verification", $$"""{"decision":"verified","expectedVersion":{{other.Version}}}""");
        Assert.Equal("alert.not-subject-found", await ReasonAsync(wrongType));
        using var noReason = await PostAsync(e.Ic, found.AlertId, "verification", $$"""{"decision":"rejected","expectedVersion":{{found.Version}}}""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, noReason.StatusCode);
        Assert.Equal("alert.reason-required", await ReasonAsync(noReason)); // FR-809 AC 3
        var rejected = await OkAsync(await PostAsync(e.Ic, found.AlertId, "verification", $$"""{"decision":"rejected","reason":"Not the subject","expectedVersion":{{found.Version}}}"""));
        Assert.Equal("rejected", rejected.Resolution!.Cause);
        var verified = await RaiseAsync(e, "subject-found", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid());
        Assert.Equal("verified", (await OkAsync(await PostAsync(e.Ic, verified.AlertId, "verification", $$"""{"decision":"verified","expectedVersion":{{verified.Version}}}"""))).Resolution!.Cause);
    }

    [Fact]
    public async Task A_subject_found_alert_does_not_exist_for_a_caller_without_the_capability()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var found = await RaiseAsync(e, "subject-found", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid(), reportText: "Subject is conscious near the stream");
        await RaiseAsync(e, "sos", participationId: Guid.NewGuid());

        using var verify = await PostAsync(e.Ack, found.AlertId, "verification", $$"""{"decision":"verified","expectedVersion":{{found.Version}}}""");
        Assert.Equal(HttpStatusCode.NotFound, verify.StatusCode);
        Assert.Equal("alert.not-found", await ReasonAsync(verify));

        Assert.Contains((await ListAsync(e.Ic, e.Incident)).Items, a => a.Type == "subject-found");
        Assert.DoesNotContain((await ListAsync(e.Ack, e.Incident)).Items, a => a.Type == "subject-found");
        Assert.Single((await ListAsync(e.Ack, e.Incident)).Items);

        var icSnapshot = (await e.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{e.Incident}/operations-snapshot"), Json))!;
        var ackSnapshot = (await e.Ack.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{e.Incident}/operations-snapshot"), Json))!;
        Assert.Contains(icSnapshot.Alerts!, a => a.Type == "subject-found");
        Assert.DoesNotContain(ackSnapshot.Alerts!, a => a.Type == "subject-found");
        var validation = ContractSchemas.Validate("c2", "OperationsSnapshot", JsonSerializer.Serialize(icSnapshot, Json));
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));

        var icSummary = (await e.Ic.GetFromJsonAsync<AlertsSummary>(Url("/v1/c2/alerts/summary"), Json))!;
        var ackSummary = (await e.Ack.GetFromJsonAsync<AlertsSummary>(Url("/v1/c2/alerts/summary"), Json))!;
        Assert.Equal(2, Assert.Single(icSummary.Items).UnacknowledgedCritical);
        Assert.Equal(1, Assert.Single(ackSummary.Items).UnacknowledgedCritical);

        using var report = await e.Ack.GetAsync(Url($"/v1/alerts/{found.AlertId}/report-text"));
        Assert.Equal(HttpStatusCode.Forbidden, report.StatusCode);
    }

    [Fact]
    public async Task The_report_text_is_stored_apart_served_only_by_report_text_and_logged_without_sensitive_data()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var found = await RaiseAsync(e, "subject-found", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid(), text: "must be ignored", reportText: "Subject is conscious near the stream");
        Assert.True(found.HasReportText);
        Assert.Null(found.Text);
        Assert.DoesNotContain("conscious", JsonSerializer.Serialize(found, Json), StringComparison.Ordinal);

        using var response = await e.Ic.GetAsync(Url($"/v1/alerts/{found.AlertId}/report-text"));
        var read = (await response.Content.ReadFromJsonAsync<AlertReportText>(Json))!;
        Assert.Equal("Subject is conscious near the stream", read.Text);
        var contract = ContractSchemas.Validate("operations", "AlertReportText", JsonSerializer.Serialize(read, Json));
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));

        await using (var scope = f.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
            var reads = db.ReportReads.Where(r => r.AlertId == found.AlertId).ToList();
            Assert.Single(reads); // ADR-0022: the read left an access record
            Assert.False(string.IsNullOrWhiteSpace(reads[0].Reader));
        }

        var withoutText = await RaiseAsync(e, "subject-found", participationId: Guid.NewGuid(), sourceEventId: Guid.NewGuid());
        using var none = await e.Ic.GetAsync(Url($"/v1/alerts/{withoutText.AlertId}/report-text"));
        Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);

        var log = await LogAsync(e);
        var raised = log.Items.Single(x => x.Type == "alert-raised" && x.Refs.Any(r => r.Id == found.AlertId));
        var raw = JsonSerializer.Serialize(log, Json);
        Assert.DoesNotContain("conscious", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("subject-found", JsonSerializer.Serialize(raised.Data, Json), StringComparison.Ordinal); // only id and level
        Assert.Equal("critical", raised.Data.GetProperty("level").GetString());
    }

    [Fact]
    public async Task Alert_changes_are_logged_with_their_level_and_published_with_a_stream_sequence()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var sos = await RaiseAsync(e, "sos", participationId: Guid.NewGuid(), text: "help");
        await OkAsync(await PostAsync(e.Ic, sos.AlertId, "acknowledge", $$"""{"expectedVersion":{{sos.Version}}}"""));
        await OkAsync(await PostAsync(e.Ic, sos.AlertId, "resolve-sos", """{"note":"done","expectedVersion":2}"""));
        var info = await RaiseAsync(e, "participant-joined", participationId: Guid.NewGuid());
        Assert.Equal("resolved", info.State); // ADR-0025 rule 3
        Assert.Equal("info", info.Resolution!.Cause);

        var log = (await LogAsync(e)).Items.Where(x => x.Refs.Any(r => r.Kind == "alert")).ToList();
        Assert.Contains(log, x => x.Type == "alert-raised" && x.Data.GetProperty("level").GetString() == "critical");
        Assert.Contains(log, x => x.Type == "alert-acknowledged" && x.Data.GetProperty("level").GetString() == "critical");
        Assert.Contains(log, x => x.Type == "alert-resolved" && x.Data.GetProperty("cause").GetString() == "resolved");
        Assert.Contains(log, x => x.Type == "alert-raised" && x.Data.GetProperty("level").GetString() == "info");
        Assert.DoesNotContain("help", JsonSerializer.Serialize(log, Json), StringComparison.Ordinal); // Pers text never enters the log

        await using var scope = f.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
        var published = db.Set<Sar.Messaging.Outbox.OutboxMessage>().Where(m => m.Payload.Contains("sar.operations.alert-upserted.v1")).ToList();
        Assert.Equal(4, published.Count); // raised, acknowledged, resolved, info
        Assert.All(published, m => Assert.Contains("\"streamseq\"", m.Payload, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Raising_is_idempotent_per_cause_and_closing_the_incident_resolves_open_alerts()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        var participation = Guid.NewGuid();
        var source = Guid.NewGuid();
        var first = await RaiseAsync(e, "sos", participationId: participation, sourceEventId: source);
        var repeated = await RaiseAsync(e, "sos", participationId: participation, sourceEventId: source);
        Assert.Equal(first.AlertId, repeated.AlertId); // critical: unique per sourceEventId
        var lost = await RaiseAsync(e, "lost-contact", participationId: participation);
        Assert.Equal(lost.AlertId, (await RaiseAsync(e, "lost-contact", participationId: participation)).AlertId); // warning: unique per (type, participation)
        var team = Guid.NewGuid();
        var noLeader = await RaiseAsync(e, "team-without-leader", teamId: team);
        Assert.Equal(noLeader.AlertId, (await RaiseAsync(e, "team-without-leader", teamId: team)).AlertId); // per (type, team)
        Assert.Equal(3, (await ListAsync(e.Ic, e.Incident, "open")).Items.Count);

        using var incident = await e.Ic.GetAsync(Url($"/v1/incidents/{e.Incident}"));
        var version = (await incident.Content.ReadFromJsonAsync<IncidentListItem>(Json))!.Incident.Version;
        using var closed = await e.Ic.PostAsync(Url($"/v1/incidents/{e.Incident}/close"), Body($$$"""{"outcome":"exercise","expectedVersion":{{{version}}},"override":{"reason":"test"}}"""));
        Assert.True(closed.IsSuccessStatusCode, await closed.Content.ReadAsStringAsync());
        var all = await ListAsync(e.Ic, e.Incident);
        Assert.Empty((await ListAsync(e.Ic, e.Incident, "open")).Items);
        Assert.All(all.Items, a => Assert.Equal("incident-closed", a.Resolution!.Cause));
        Assert.Equal(3, all.Items.Count);
    }

    [Fact]
    public async Task Unknown_alerts_and_bad_requests_are_rejected()
    {
        var e = await StartAsync();
        await using var f = e.Factory;
        using var unknown = await PostAsync(e.Ic, Guid.NewGuid(), "acknowledge", """{"expectedVersion":1}""");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        var sos = await RaiseAsync(e, "sos", participationId: Guid.NewGuid());
        using var bad = await PostAsync(e.Ic, sos.AlertId, "acknowledge", "{}");
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        using var forbidden = await PostAsync(e.Sim, sos.AlertId, "acknowledge", $$"""{"expectedVersion":{{sos.Version}}}""");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var badState = await e.Ic.GetAsync(Url($"/v1/incidents/{e.Incident}/alerts?state=bogus"));
        Assert.Equal(HttpStatusCode.BadRequest, badState.StatusCode);
        using var badLimit = await e.Ic.GetAsync(Url($"/v1/incidents/{e.Incident}/alerts?limit=500"));
        Assert.Equal(HttpStatusCode.BadRequest, badLimit.StatusCode);
    }
}
