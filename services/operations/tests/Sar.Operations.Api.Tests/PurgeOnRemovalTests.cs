using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Operations.Alerts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S13-04 (#432): a removed participant's device is told to purge, and nothing of the incident follows (FR-319 AC 1, FR-1009).</summary>
[Collection("infrastructure")]
public sealed class PurgeOnRemovalTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task Removal_queues_the_purge_message_and_later_incident_messages_skip_the_removed_participant()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var removed = await env.JoinAsync(leader);
        var other = await env.JoinAsync(member);
        await env.TeamAsync(removed, other);

        await env.EndAsync(removed, "remove");

        var atRemoval = await QueueAsync(env, removed);
        var purge = Assert.Single(atRemoval, m => m.Type == "participation-removed");
        Assert.Equal("{}", purge.Payload);
        Assert.DoesNotContain(await QueueAsync(env, other), m => m.Type == "participation-removed");

        // The end of the search (its broadcast) and a disconnect reach the others only.
        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/end-search", await IncidentVersionAsync(ic, env.Incident));
        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/disconnect", await IncidentVersionAsync(ic, env.Incident));

        Assert.Equal(atRemoval.Count, (await QueueAsync(env, removed)).Count);
        Assert.Contains(await QueueAsync(env, other), m => m.Type == "incident-disconnect");
    }

    private sealed record Queued(string Type, string Payload);

    private static async Task<List<Queued>> QueueAsync(FieldAssignmentTests.Env env, Guid participation)
    {
        await using var scope = env.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
        var rows = await db.DownlinkMessages.AsNoTracking().Where(m => m.ParticipationId == participation).OrderBy(m => m.RecipientSeq).ToListAsync();
        return [.. rows.Select(r => new Queued(r.Type, JsonDocument.Parse(r.MessageJson).RootElement.GetProperty("payload").GetRawText()))];
    }

    private static async Task PostAsync(HttpClient client, string path, long version)
    {
        using var response = await client.PostAsync(path, new StringContent($$"""{"expectedVersion":{{version}}}""", Encoding.UTF8, "application/json"));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static async Task<long> IncidentVersionAsync(HttpClient client, Guid incident)
    {
        using var response = await client.GetAsync($"/v1/incidents/{incident:D}");
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("incident").GetProperty("version").GetInt64();
    }
}
