using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S13-03 (#431): safety tracking (FR-515, FR-211 AC 4, FR-1008 AC 4; ICD-004 section 1.23).</summary>
[Collection("infrastructure")]
public sealed class SafetyTrackingTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task Ending_the_search_starts_safety_windows_that_a_pause_keeps_and_a_check_out_closes()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var scanner = await env.UserAsync(["trained"]);
        using var waiting = await env.UserAsync(["trained"]);
        using var casual = await env.UserAsync([]);
        var scanning = await env.JoinAsync(scanner);
        var joined = await env.JoinAsync(waiting);
        var pending = await env.JoinAsync(casual);
        await StateAsync(scanner, env.Factory, scanning, "scanning");

        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/end-search", $$"""{"expectedVersion":{{await IncidentVersionAsync(ic, env.Incident)}}}""");

        Assert.Equal(["scanning closed", "safety open"], await WindowsAsync(env.Factory, scanning));
        Assert.Equal(["safety open"], await WindowsAsync(env.Factory, joined)); // FR-515 AC 2
        Assert.Empty(await WindowsAsync(env.Factory, pending)); // not admitted yet (OQ-219)

        // Approved during safety tracking: collection starts.
        await env.ApproveAsync(pending);
        Assert.Equal(["safety open"], await WindowsAsync(env.Factory, pending));

        await StateAsync(scanner, env.Factory, scanning, "paused");
        Assert.Equal(["scanning closed", "safety open"], await WindowsAsync(env.Factory, scanning));

        await StateAsync(scanner, env.Factory, scanning, "checked-out");
        Assert.Equal(["scanning closed", "safety closed"], await WindowsAsync(env.Factory, scanning)); // FR-515 AC 3

        // A disconnect afterwards opens nothing new.
        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/disconnect", $$"""{"expectedVersion":{{await IncidentVersionAsync(ic, env.Incident)}}}""");
        Assert.Equal(["safety open"], await WindowsAsync(env.Factory, joined));
        Assert.Equal(["scanning closed", "safety closed"], await WindowsAsync(env.Factory, scanning));
    }

    [Fact]
    public async Task A_disconnect_starts_safety_windows_and_a_pause_before_it_is_no_window_without_it()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var scanner = await env.UserAsync(["trained"]);
        var participation = await env.JoinAsync(scanner);
        await StateAsync(scanner, env.Factory, participation, "scanning");
        await StateAsync(scanner, env.Factory, participation, "paused");
        Assert.Equal(["scanning closed"], await WindowsAsync(env.Factory, participation)); // FR-515 AC 1

        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/disconnect", $$"""{"expectedVersion":{{await IncidentVersionAsync(ic, env.Incident)}}}""");

        Assert.Equal(["scanning closed", "safety open"], await WindowsAsync(env.Factory, participation)); // FR-1008 AC 4
    }

    [Theory]
    [InlineData("remove")]
    [InlineData("release")]
    [InlineData("close")]
    public async Task A_safety_window_stays_a_safety_window_however_the_participation_ends(string how)
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var searcher = await env.UserAsync(["trained"]);
        var participation = await env.JoinAsync(searcher);
        await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/end-search", $$"""{"expectedVersion":{{await IncidentVersionAsync(ic, env.Incident)}}}""");

        if (how == "close")
        {
            await PostAsync(ic, $"/v1/incidents/{env.Incident:D}/close", $$"""{"outcome":"exercise","override":{"reason":"Test"},"expectedVersion":{{await IncidentVersionAsync(ic, env.Incident)}}}""");
        }
        else
        {
            await env.EndAsync(participation, how);
        }

        Assert.Equal(["safety closed"], await WindowsAsync(env.Factory, participation)); // a scanning window would be counted as coverage
    }

    private static async Task PostAsync(HttpClient client, string path, string body)
    {
        using var response = await client.PostAsync(path, new StringContent(body, Encoding.UTF8, "application/json"));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static async Task StateAsync(HttpClient user, OperationsFactory factory, Guid participation, string target)
    {
        var version = (await LatestAsync(factory, participation)).GetProperty("version").GetInt64();
        await PostAsync(user, $"/v1/participations/{participation:D}/state", $$"""{"targetState":"{{target}}","expectedVersion":{{version}}}""");
    }

    private static async Task<long> IncidentVersionAsync(HttpClient client, Guid incident)
    {
        using var response = await client.GetAsync($"/v1/incidents/{incident:D}");
        var text = await response.Content.ReadAsStringAsync();
        return JsonDocument.Parse(text).RootElement.GetProperty("incident").GetProperty("version").GetInt64();
    }

    /// <summary>The data of the newest <c>participation-upserted</c> event, which <c>telemetry</c> and <c>coverage</c> follow.</summary>
    private static async Task<JsonElement> LatestAsync(OperationsFactory factory, Guid participation)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT payload FROM participation.outbox ORDER BY seq DESC", connection);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            var envelope = JsonDocument.Parse(reader.GetString(0)).RootElement;
            if (envelope.GetProperty("data").TryGetProperty("participationId", out var id) && id.GetGuid() == participation
                && envelope.GetProperty("data").TryGetProperty("collectionWindows", out _))
            {
                return envelope.GetProperty("data").Clone();
            }
        }

        throw new InvalidOperationException($"No event of participation {participation}.");
    }

    private static async Task<string[]> WindowsAsync(OperationsFactory factory, Guid participation) =>
        [.. (await LatestAsync(factory, participation)).GetProperty("collectionWindows").EnumerateArray()
            .Select(w => $"{(w.TryGetProperty("kind", out var kind) ? kind.GetString() : "scanning")} {(w.TryGetProperty("to", out _) ? "closed" : "open")}")];
}
