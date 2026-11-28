using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>Bearer tokens and the identity read model on every endpoint of the service (S4-09, FR-105 AC 1 to 3, FR-108 AC 1 and 2, NFR-104).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class BearerTests(InfrastructureFixture infra)
{
    private async Task<(OperationsFactory Factory, TestTokenIssuer Tokens)> StartAsync()
    {
        var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "false"; // only bearer tokens count
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "test-" + Guid.NewGuid().ToString("N")[..12];
        var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        return (factory, tokens);
    }

    /// <summary>Spec operations of ICD-004 v0.5 that later Sprint 6 tasks serve (S6-03 to S6-05); each task removes its entries.</summary>
    private static readonly string[] NotYetServed =
    [
        "PUT /v1/participations/{participationId}/team",
        "POST /v1/incidents/{incidentId}/teams",
        "PATCH /v1/teams/{teamId}",
        "PUT /v1/teams/{teamId}/leader",
        "POST /v1/teams/{teamId}/invitations",
        "POST /v1/team-invitations/{invitationId}/response",
        "POST /v1/incidents/{incidentId}/tasks",
        "PATCH /v1/tasks/{taskId}",
        "POST /v1/tasks/{taskId}/close",
        "POST /v1/tasks/{taskId}/suspend",
        "POST /v1/tasks/{taskId}/assignments",
        "POST /v1/assignments/{assignmentId}/cancel",
        "POST /v1/assignments/{assignmentId}/response",
        "POST /v1/assignments/{assignmentId}/outcome",
    ];

    [Fact]
    public async Task Every_endpoint_of_the_spec_rejects_a_missing_malformed_expired_or_foreign_token_an_unknown_user_and_a_blocked_user_without_a_change()
    {
        var (factory, tokens) = await StartAsync();
        await using var _ = factory;
        using var stranger = new TestTokenIssuer();
        using var client = factory.CreateClient();

        var violations = await BearerMatrix.RunAsync(client, factory.Services, tokens, stranger, factory.ConnectionString, "operations", NotYetServed);

        Assert.Empty(violations);
    }

    [Fact]
    public async Task A_role_change_and_a_block_published_by_identity_decide_the_next_request_within_10_seconds()
    {
        var (factory, tokens) = await StartAsync();
        await using var _ = factory;
        using var client = factory.CreateClient();

        var violations = await BearerMatrix.EventFlowAsync(client, tokens, infra.NatsUrl, "/v1/c2/incidents/00000000-0000-0000-0000-0000000000a1/operations-snapshot", "c2-operator");

        Assert.Empty(violations);
    }

    [Fact]
    public async Task The_development_handler_is_ignored_when_it_is_not_enabled()
    {
        var (factory, _) = await StartAsync();
        await using var _ = factory;
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", "viewer");

        var response = await client.GetAsync("/v1/c2/incidents/00000000-0000-0000-0000-0000000000a1/operations-snapshot");

        Assert.Equal(System.Net.HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
