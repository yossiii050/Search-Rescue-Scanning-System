using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;
using Sar.Operations.Alerts;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Api.Tests;

/// <summary>S13-02 (#430): the incident-wide disconnect (FR-1008, FR-301 AC 2; ICD-004 section 1.23).</summary>
[Collection("infrastructure")]
public sealed class DisconnectTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task The_commander_disconnects_once_and_only_with_the_capability()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var viewer = env.Factory.ClientFor("viewer");

        using (var denied = await DisconnectAsync(viewer, env.Incident, await VersionAsync(ic, env.Incident)))
        {
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }

        using (var stale = await DisconnectAsync(ic, env.Incident, 99))
        {
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        }

        using (var done = await DisconnectAsync(ic, env.Incident, await VersionAsync(ic, env.Incident)))
        {
            var summary = await ReadAsync(done);
            Assert.True(summary.TryGetProperty("disconnectedAt", out _));
            Assert.Equal("open", summary.GetProperty("state").GetString());
        }

        using (var again = await DisconnectAsync(ic, env.Incident, await VersionAsync(ic, env.Incident)))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, again.StatusCode);
            Assert.Equal("incident.already-disconnected", await ReasonOfAsync(again));
        }

        using var log = await ic.GetAsync($"/v1/incidents/{env.Incident:D}/log?limit=50");
        Assert.Contains((await ReadAsync(log)).GetProperty("items").EnumerateArray(), entry => entry.GetProperty("type").GetString() == "incident-disconnected");

        // C2 reads keep working.
        using var snapshot = await ic.GetAsync($"/v1/c2/incidents/{env.Incident:D}/operations-snapshot");
        Assert.True((await ReadAsync(snapshot)).GetProperty("incident").TryGetProperty("disconnectedAt", out _));
    }

    [Fact]
    public async Task Field_users_lose_the_incident_data_are_told_and_nobody_new_joins()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var ic = env.Factory.ClientFor("ic");
        using var controller = env.Factory.ClientFor("controller");
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var late = await env.UserAsync(["trained"]);
        using var casual = await env.UserAsync([]);
        var pending = await env.JoinAsync(casual); // waits for approval: its device still has to purge
        var leaderParticipation = await env.JoinAsync(leader);
        var participation = await env.JoinAsync(member);
        await env.TeamAsync(leaderParticipation, participation);
        using (var added = await ic.PostAsync($"/v1/incidents/{env.Incident:D}/subjects", Body($$"""{"displayLabel":"Missing hiker","requestId":"{{Guid.NewGuid()}}"}""")))
        {
            await ReadAsync(added);
        }

        using (var before = await member.GetAsync($"/v1/field/participations/{participation:D}"))
        {
            var view = await ReadAsync(before);
            Assert.True(view.GetProperty("fieldDataAvailable").GetBoolean());
            Assert.True(view.TryGetProperty("team", out _));
        }

        using (var subjects = await member.GetAsync($"/v1/incidents/{env.Incident:D}/subjects"))
        {
            Assert.Single((await ReadAsync(subjects)).GetProperty("items").EnumerateArray());
        }

        using (var roster = await leader.GetAsync($"/v1/field/participations/{leaderParticipation:D}/roster"))
        {
            Assert.Equal(HttpStatusCode.OK, roster.StatusCode);
        }

        using (var done = await DisconnectAsync(ic, env.Incident, await VersionAsync(ic, env.Incident)))
        {
            await ReadAsync(done);
        }

        using (var after = await member.GetAsync($"/v1/field/participations/{participation:D}"))
        {
            var view = await ReadAsync(after);
            Assert.False(view.GetProperty("fieldDataAvailable").GetBoolean());
            Assert.False(view.TryGetProperty("team", out _));
            Assert.False(view.TryGetProperty("assignment", out _));
            Assert.False(view.GetProperty("incident").TryGetProperty("searchArea", out _));
            Assert.Equal("joined", view.GetProperty("participation").GetProperty("state").GetString()); // own state stays (AC 3)
        }

        using (var subjects = await member.GetAsync($"/v1/incidents/{env.Incident:D}/subjects"))
        {
            Assert.Empty((await ReadAsync(subjects)).GetProperty("items").EnumerateArray()); // no subject data (FR-1002, FR-1008)
        }

        using (var roster = await leader.GetAsync($"/v1/field/participations/{leaderParticipation:D}/roster"))
        {
            Assert.Equal("incident.disconnected", await ReasonOfAsync(roster));
        }

        using (var requests = await leader.GetAsync($"/v1/field/participations/{leaderParticipation:D}/join-requests"))
        {
            Assert.Equal("incident.disconnected", await ReasonOfAsync(requests));
        }

        using (var scanning = await member.PostAsync($"/v1/participations/{participation:D}/state", Body("""{"targetState":"scanning","expectedVersion":99}""")))
        {
            Assert.Equal("incident.disconnected", await ReasonOfAsync(scanning));
        }

        using (var list = await late.GetAsync("/v1/field/incidents"))
        {
            var item = (await ReadAsync(list)).GetProperty("items").EnumerateArray().Single(i => i.GetProperty("incidentId").GetGuid() == env.Incident);
            Assert.False(item.GetProperty("acceptingJoins").GetBoolean());
        }

        using (var join = await late.PostAsync($"/v1/incidents/{env.Incident:D}/participations",
            Body($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}""")))
        {
            Assert.Equal("incident.not-accepting-joins", await ReasonOfAsync(join));
        }

        using (var simulated = await controller.PostAsync($"/v1/incidents/{env.Incident:D}/simulated-participations",
            Body($$"""{"displayName":"Late","requestId":"{{Guid.NewGuid()}}"}""")))
        {
            Assert.Equal("incident.not-accepting-joins", await ReasonOfAsync(simulated));
        }

        // An SOS after the disconnect still reaches C2, and the leader gets no copy of it (FR-1008 AC 3).
        await using (var scope = env.Factory.Services.CreateAsyncScope())
        {
            var data = new PriorityEventReceivedData
            {
                EventId = Guid.NewGuid(),
                ParticipationId = participation,
                SourceId = "s",
                SourceType = "simulator",
                DeviceTime = DateTimeOffset.UtcNow,
                Position = new PriorityPosition { Lat = 31.01, Lon = 34.95, HorizontalAccuracyM = 5 },
                Type = "sos",
                ReceivedAt = DateTimeOffset.UtcNow,
            };
            await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().PriorityEventAsync(
                new EventEnvelope { Id = Guid.NewGuid(), Type = TelemetryAlertsConsumer.PriorityEvent, Source = "telemetry", Time = DateTimeOffset.UtcNow, IncidentId = env.Incident, Data = JsonSerializer.SerializeToElement(data, ContractJson.Options) }, default);
            var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
            Assert.False(await db.DownlinkMessages.AnyAsync(m => m.ParticipationId == leaderParticipation && m.Type == "alert"));
        }

        using (var alerts = await ic.GetAsync($"/v1/incidents/{env.Incident:D}/alerts?state=all&limit=50"))
        {
            Assert.Contains((await ReadAsync(alerts)).GetProperty("items").EnumerateArray(), a => a.GetProperty("type").GetString() == "sos");
        }

        foreach (var recipient in new[] { leaderParticipation, participation, pending })
        {
            await using var scope = env.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
            var message = await db.DownlinkMessages.AsNoTracking().SingleAsync(m => m.ParticipationId == recipient && m.Type == "incident-disconnect");
            Assert.True(message.RequiresAck);
            Assert.Equal("{}", JsonDocument.Parse(message.MessageJson).RootElement.GetProperty("payload").GetRawText()); // no incident details (AC 3)
        }
    }

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Task<HttpResponseMessage> DisconnectAsync(HttpClient client, Guid incident, long version) =>
        client.PostAsync($"/v1/incidents/{incident:D}/disconnect", Body($$"""{"expectedVersion":{{version}}}"""));

    private static async Task<long> VersionAsync(HttpClient client, Guid incident)
    {
        using var response = await client.GetAsync($"/v1/incidents/{incident:D}");
        return (await ReadAsync(response)).GetProperty("incident").GetProperty("version").GetInt64();
    }

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    private static async Task<string?> ReasonOfAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();
}
