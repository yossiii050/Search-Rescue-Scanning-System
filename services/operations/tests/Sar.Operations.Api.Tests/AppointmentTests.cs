using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S7-06 (#317): the Incident Commander appointment and <c>openedAt</c> (ADR-0025 rule 19; ICD-004 sections 1.3, 1.5, 2.2; OQ-042, OQ-044).</summary>
[Collection("infrastructure")]
public sealed class AppointmentTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private static Task<HttpResponseMessage> CreateAsync(HttpClient client, Guid incident, string appointments, string name = "Commander") =>
        client.PostAsync(Url($"/v1/incidents/{incident}/simulated-participations"), Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","appointments":{{appointments}}}"""));

    private static async Task<string?> ReasonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    [Fact]
    public async Task One_incident_commander_per_incident_and_the_appointment_is_published_and_in_the_snapshot()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var ic = factory.ClientFor("ic");
        var sim = factory.ClientFor("controller");
        using var opened = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Cmd","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await opened.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        Assert.NotNull(incident.OpenedAt); // OQ-044

        using var first = await CreateAsync(sim, incident.IncidentId, """["incident-commander"]""");
        var text = await first.Content.ReadAsStringAsync();
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var commander = JsonSerializer.Deserialize<Sar.Contracts.Participation>(text, Json)!;
        Assert.Equal(["incident-commander"], commander.Appointments);
        var contract = ContractSchemas.Validate("operations", "Participation", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));

        using var second = await CreateAsync(sim, incident.IncidentId, """["incident-commander"]""", "Second");
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode); // AC 1
        Assert.Equal("participation.appointment-taken", await ReasonAsync(second));

        using var plain = await CreateAsync(sim, incident.IncidentId, "[]", "Searcher");
        Assert.Equal(HttpStatusCode.Created, plain.StatusCode);

        using var unknown = await CreateAsync(sim, incident.IncidentId, """["chief"]""", "Chief");
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);

        var snapshot = (await ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{incident.IncidentId}/operations-snapshot"), Json))!;
        Assert.Equal(incident.OpenedAt, snapshot.Incident.OpenedAt);
        Assert.Equal(["incident-commander"], snapshot.Participants.Single(p => p.ParticipationId == commander.ParticipationId).Appointments);
        var validation = ContractSchemas.Validate("c2", "OperationsSnapshot", JsonSerializer.Serialize(snapshot, Json));
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
    }

    [Fact]
    public async Task The_appointment_is_free_again_when_its_holder_has_left_and_is_rejected_outside_an_exercise()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new Dictionary<string, string?>
        {
            ["Sar:Authorization:Bundles:sim-admin:0:Capability"] = "simulation.manage",
            ["Sar:Authorization:Development:Principals:simadmin:0"] = "sim-admin",
            ["Sar:Operations:Incident:AllowedModes:0"] = "exercise",
            ["Sar:Operations:Incident:AllowedModes:1"] = "real",
        });
        var ic = factory.ClientFor("ic");
        var sim = factory.ClientFor("controller");
        using var opened = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Cmd","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await opened.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        using var first = await CreateAsync(sim, incident.IncidentId, """["incident-commander"]""");
        var holder = (await first.Content.ReadFromJsonAsync<Sar.Contracts.Participation>(Json))!;
        using var out1 = await sim.PostAsync(Url($"/v1/participations/{holder.ParticipationId}/state"), Body($$"""{"targetState":"checked-out","expectedVersion":{{holder.Version}}}"""));
        Assert.True(out1.IsSuccessStatusCode, await out1.Content.ReadAsStringAsync());
        using var again = await CreateAsync(sim, incident.IncidentId, """["incident-commander"]""", "Next");
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);

        using var realOpened = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Real","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"real"}"""));
        var real = (await realOpened.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        using var rejected = await CreateAsync(factory.ClientFor("simadmin"), real.IncidentId, """["incident-commander"]""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode); // AC 2: simulation-only field
        Assert.Equal("incident.not-exercise", await ReasonAsync(rejected));
    }
}
