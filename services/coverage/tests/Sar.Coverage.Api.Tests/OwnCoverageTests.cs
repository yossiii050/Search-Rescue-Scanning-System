using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Testing;
using static Sar.Coverage.Api.Tests.TestEvents;

namespace Sar.Coverage.Api.Tests;

/// <summary>S15-02 (#448): a searcher reads their own coverage, and nothing else (ICD-002 section 4.3, FR-613, FR-1002, FR-1008, FR-1009).</summary>
[Collection("infrastructure")]
public sealed class OwnCoverageTests(InfrastructureFixture infra)
{
    private static readonly Guid Owner = Guid.Parse("15000000-0000-4000-8000-000000000001");
    private static readonly Guid Other = Guid.Parse("15000000-0000-4000-8000-000000000002");

    private sealed record Scene(CoverageFactory Factory, NatsEventBus Bus, Guid Incident, Guid Own, Guid Others) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            await Bus.DisposeAsync();
            await Factory.DisposeAsync();
        }
    }

    private static Uri CoverageOf(Guid participation) => new($"/v1/field/participations/{participation:D}/coverage", UriKind.Relative);

    /// <summary>Two searchers walk 200 m apart; both have coverage.</summary>
    private async Task<Scene> SeedAsync()
    {
        var factory = await CoverageFactory.CreateAsync(infra, extra: new()
        {
            [$"Sar:Authorization:Development:Principals:{Owner:D}:0"] = "casual",
            [$"Sar:Authorization:Development:Principals:{Other:D}:0"] = "casual",
        });
        var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        _ = factory.Server;
        var scene = new Scene(factory, bus, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        await bus.PublishAsync(Incident(scene.Incident));
        await bus.PublishAsync(Participation(scene.Incident, scene.Own, 1, [Window(T0.AddHours(-1))], userId: Owner));
        await bus.PublishAsync(Participation(scene.Incident, scene.Others, 1, [Window(T0.AddHours(-1))], userId: Other));
        await bus.PublishAsync(Reports(scene.Incident, scene.Own, "own", Walk(0)));
        await bus.PublishAsync(Reports(scene.Incident, scene.Others, "others", Walk(200)));
        await EventuallyAsync(
            async () => await CountAsync(factory.ConnectionString, "SELECT count(DISTINCT participation_id) FROM items WHERE incident_id = @i", ("i", scene.Incident)) == 2,
            "coverage of both searchers");
        return scene;
    }

    private static AcceptedReport[] Walk(double eastM) => [.. Enumerable.Range(0, 20).Select(i => Report(i + 1, 10 + (i * 4), eastM + (i * 5)))];

    private static async Task<(HttpStatusCode Status, JsonElement Body)> GetAsync(Scene scene, Guid participation, Guid? principal)
    {
        using var client = scene.Factory.CreateClient();
        if (principal is { } name)
        {
            client.DefaultRequestHeaders.Add("X-Dev-Principal", name.ToString("D"));
        }

        using var response = await client.GetAsync(CoverageOf(participation));
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private static async Task<bool> RefusedAsync(Scene scene, HttpStatusCode status, string reasonCode)
    {
        var (actual, body) = await GetAsync(scene, scene.Own, Owner);
        return actual == status && body.GetProperty("reasonCode").GetString() == reasonCode && !body.TryGetProperty("items", out _);
    }

    [Fact]
    public async Task The_owner_reads_only_their_own_coverage_as_an_estimate()
    {
        await using var scene = await SeedAsync();

        var (status, body) = await GetAsync(scene, scene.Own, Owner);

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True(body.GetProperty("isEstimate").GetBoolean());
        var items = body.GetProperty("items").EnumerateArray().ToList();
        Assert.NotEmpty(items);
        Assert.All(items, item => Assert.Equal(scene.Own, item.GetProperty("participationId").GetGuid()));
        var validation = ContractSchemas.Validate("c2", "OwnCoverage", body.GetRawText());
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
    }

    [Fact]
    public async Task Nobody_else_reads_it_and_existence_is_not_revealed()
    {
        await using var scene = await SeedAsync();

        var (other, otherBody) = await GetAsync(scene, scene.Own, Other);
        var (unknown, unknownBody) = await GetAsync(scene, Guid.NewGuid(), Owner);
        var (anonymous, _) = await GetAsync(scene, scene.Own, null);

        Assert.Equal(HttpStatusCode.NotFound, other);
        Assert.Equal("participation.not-found", otherBody.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.NotFound, unknown);
        Assert.Equal("participation.not-found", unknownBody.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous);
    }

    [Fact]
    public async Task After_an_incident_wide_disconnect_no_coverage_is_served()
    {
        await using var scene = await SeedAsync();

        await scene.Bus.PublishAsync(Incident(scene.Incident, version: 2, disconnectedAt: T0.AddMinutes(5)));

        await EventuallyAsync(() => RefusedAsync(scene, HttpStatusCode.UnprocessableEntity, "incident.disconnected"), "the refusal after the disconnect");
    }

    [Theory]
    [InlineData("checked-out")]
    [InlineData("removed")]
    [InlineData("rejected")]
    public async Task An_ended_participation_gets_no_coverage(string state)
    {
        await using var scene = await SeedAsync();

        await scene.Bus.PublishAsync(Participation(scene.Incident, scene.Own, 2, [Window(T0.AddHours(-1), T0.AddMinutes(5))], userId: Owner, state: state));

        await EventuallyAsync(() => RefusedAsync(scene, HttpStatusCode.UnprocessableEntity, "participation.terminal"), "the refusal after the end");
    }
}
