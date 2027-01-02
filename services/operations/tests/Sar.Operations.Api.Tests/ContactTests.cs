using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Operations.Alerts;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S16-01 (#454): phone numbers reach command through the contact events of <c>identity</c> (FR-212 AC 3, FR-511 AC 2, NFR-702).</summary>
[Collection("infrastructure")]
public sealed class ContactTests(InfrastructureFixture infra)
{
    private const string Phone = "+972541112233";
    private static readonly JsonSerializerOptions Options = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    [Fact]
    public async Task The_phone_reaches_the_accountability_list_and_the_lost_contact_alert_and_nothing_written()
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "contact-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        factory.CreateClient().Dispose(); // starts the host, which creates the identity read model and the consumers
        using var ic = factory.ClientFor("ic");
        using var controller = factory.ClientFor("controller");

        using var opened = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Contacts","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var summary = (await opened.Content.ReadFromJsonAsync<IncidentSummary>(Options))!;
        var incident = summary.IncidentId;

        var user = Guid.NewGuid();
        await SeedUserAsync(factory, user);
        using var field = factory.CreateClient();
        field.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(user));
        using var joined = await field.PostAsync(Url($"/v1/incidents/{incident:D}/participations"),
            Body($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.Created, joined.StatusCode);
        var person = JsonDocument.Parse(await joined.Content.ReadAsStringAsync()).RootElement.GetProperty("participationId").GetGuid();
        using var simulated = await controller.PostAsync(Url($"/v1/incidents/{incident}/simulated-participations"),
            Body($$"""{"displayName":"Sim","requestId":"{{Guid.NewGuid()}}","trustLevel":"trained"}"""));
        var sim = (await simulated.Content.ReadFromJsonAsync<ParticipationModel>(Options))!.ParticipationId;

        var bus = factory.Services.GetRequiredService<IEventBus>();
        await bus.EnsureStreamsAsync([StreamDefinition.IdentityContact]);
        await bus.PublishAsync(Contact(user, 2, Phone));

        var listed = await UntilPhoneAsync(ic, incident, person);
        Assert.Equal(Phone, listed.Items.Single(i => i.ParticipationId == person).Phone);
        Assert.Null(listed.Items.Single(i => i.ParticipationId == sim).Phone);

        // An older version changes nothing.
        await bus.PublishAsync(Contact(user, 1, "+972500000000"));
        await Task.Delay(TimeSpan.FromSeconds(1));
        Assert.Equal(Phone, (await AccountabilityAsync(ic, incident)).Items.Single(i => i.ParticipationId == person).Phone);

        await LostContactAsync(factory, incident, person);
        await LostContactAsync(factory, incident, sim);
        var alerts = (await ic.GetFromJsonAsync<AlertList>(Url($"/v1/incidents/{incident}/alerts?state=all&limit=200"), Options))!.Items;
        Assert.True(alerts.Single(a => a.Type == "lost-contact" && a.ParticipationId == person).Data.GetProperty("hasPhone").GetBoolean());
        Assert.False(alerts.Single(a => a.Type == "lost-contact" && a.ParticipationId == sim).Data.GetProperty("hasPhone").GetBoolean());
        Assert.DoesNotContain(Phone[1..], JsonSerializer.Serialize(alerts, Options), StringComparison.Ordinal); // the number is not on the alert

        // The close refusal and the logged override name who is unaccounted, without the number.
        var version = summary.Version;
        using var refused = await ic.PostAsync(Url($"/v1/incidents/{incident}/close"), Body($$"""{"outcome":"exercise","expectedVersion":{{version}}}"""));
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.DoesNotContain(Phone[1..], await refused.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        using var closed = await ic.PostAsync(Url($"/v1/incidents/{incident}/close"),
            Body($$"""{"outcome":"exercise","override":{"reason":"test"},"expectedVersion":{{version}}}"""));
        Assert.Equal(HttpStatusCode.OK, closed.StatusCode);
        Assert.Equal(0, await CountAsync(factory, $"SELECT count(*) FROM eventlog.entries e WHERE e::text LIKE '%{Phone[1..]}%'"));
    }

    // FR-1004 AC 1: a member gets the Team Leader's number and no other; the leader gets the own team's numbers.
    [Fact]
    public async Task A_member_gets_the_leaders_number_only_and_the_leader_gets_the_teams()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var other = await env.UserAsync(["trained"]);
        var leaderId = await env.JoinAsync(leader);
        var memberId = await env.JoinAsync(member);
        var otherId = await env.JoinAsync(other);
        var team = await env.TeamAsync(leaderId, memberId);
        using (var ic = env.Factory.ClientFor("ic"))
        {
            var version = (await ic.GetFromJsonAsync<JsonElement>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"))).GetProperty("participants").EnumerateArray()
                .Single(p => p.GetProperty("participationId").GetGuid() == otherId).GetProperty("version").GetInt64();
            using var moved = await ic.PutAsync(Url($"/v1/participations/{otherId}/team"), Body($$"""{"teamId":"{{team}}","expectedVersion":{{version}}}"""));
            Assert.True(moved.IsSuccessStatusCode, await moved.Content.ReadAsStringAsync());
        }

        await PhoneOfAsync(env.Factory, leaderId, "+972540000001");
        await PhoneOfAsync(env.Factory, memberId, "+972540000002");
        await PhoneOfAsync(env.Factory, otherId, "+972540000003");

        var view = await member.GetStringAsync(Url($"/v1/field/participations/{memberId}"));
        var seen = JsonDocument.Parse(view).RootElement.GetProperty("team");
        Assert.Equal("+972540000001", seen.GetProperty("leaderPhone").GetString());
        Assert.Equal("Field user", seen.GetProperty("leaderName").GetString());
        Assert.DoesNotContain("972540000002", view, StringComparison.Ordinal);
        Assert.DoesNotContain("972540000003", view, StringComparison.Ordinal);
        using var noRoster = await member.GetAsync(Url($"/v1/field/participations/{memberId}/roster"));
        Assert.Equal(HttpStatusCode.NotFound, noRoster.StatusCode);

        var led = JsonDocument.Parse(await leader.GetStringAsync(Url($"/v1/field/participations/{leaderId}"))).RootElement.GetProperty("team");
        Assert.False(led.TryGetProperty("leaderPhone", out _)); // not the own number
        var roster = JsonDocument.Parse(await leader.GetStringAsync(Url($"/v1/field/participations/{leaderId}/roster"))).RootElement.GetProperty("items");
        Assert.Equal(["+972540000002", "+972540000003"], roster.EnumerateArray().Select(m => m.GetProperty("phone").GetString()).Order(StringComparer.Ordinal));
    }

    // FR-113 AC 4, FR-212 AC 2: blocked and not checked out, until marked for this block; an unblock brings them back.
    [Fact]
    public async Task A_blocked_participant_is_flagged_until_marked_and_returns_after_an_unblock()
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var searcher = await env.UserAsync(["trained"]);
        var participation = await env.JoinAsync(searcher);
        using var ic = env.Factory.ClientFor("ic");

        async Task<AccountabilityItem?> ListedAsync() =>
            (await ic.GetFromJsonAsync<AccountabilityList>(Url($"/v1/incidents/{env.Incident}/accountability"), Options))!.Items.SingleOrDefault(i => i.ParticipationId == participation);

        async Task<HttpResponseMessage> MarkAsync()
        {
            var version = (await ic.GetFromJsonAsync<JsonElement>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"))).GetProperty("participants").EnumerateArray()
                .Single(p => p.GetProperty("participationId").GetGuid() == participation).GetProperty("version").GetInt64();
            return await ic.PostAsync(Url($"/v1/participations/{participation}/accounted-for"), Body($$"""{"note":"Seen at the command post","expectedVersion":{{version}}}"""));
        }

        Assert.Null((await ListedAsync())!.Blocked);
        using (var early = await MarkAsync())
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, early.StatusCode); // neither removed nor blocked
        }

        await SetStatusAsync(env.Factory, participation, "blocked");
        Assert.True((await ListedAsync())!.Blocked);
        using (var marked = await MarkAsync())
        {
            Assert.True(marked.IsSuccessStatusCode, await marked.Content.ReadAsStringAsync());
        }

        Assert.Null(await ListedAsync());
        using (var twice = await MarkAsync())
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, twice.StatusCode);
        }

        await SetStatusAsync(env.Factory, participation, "active"); // back in the field until checked out
        Assert.Null((await ListedAsync())!.Blocked);

        await SetStatusAsync(env.Factory, participation, "blocked"); // a new block needs a new mark
        Assert.True((await ListedAsync())!.Blocked);
    }

    private static async Task SetStatusAsync(OperationsFactory factory, Guid participation, string status)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("UPDATE identity_users SET status = @status, version = version + 1 WHERE user_id = (SELECT user_id FROM participation.participations WHERE id = @id)", connection);
        command.Parameters.AddWithValue("status", status);
        command.Parameters.AddWithValue("id", participation);
        Assert.Equal(1, await command.ExecuteNonQueryAsync());
    }

    private static async Task PhoneOfAsync(OperationsFactory factory, Guid participation, string phone)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("INSERT INTO participation.user_contacts (user_id, version, phone) SELECT user_id, 1, @phone FROM participation.participations WHERE id = @id", connection);
        command.Parameters.AddWithValue("phone", phone);
        command.Parameters.AddWithValue("id", participation);
        Assert.Equal(1, await command.ExecuteNonQueryAsync());
    }

    private static EventEnvelope Contact(Guid user, long version, string phone) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.identity-contact.user-contact-changed.v1",
        Source = "identity",
        Time = DateTimeOffset.UtcNow,
        Data = JsonSerializer.SerializeToElement(new UserContact { UserId = user, Version = version, Phone = phone }, Options),
    };

    private static async Task<AccountabilityList> AccountabilityAsync(HttpClient client, Guid incident) =>
        (await client.GetFromJsonAsync<AccountabilityList>(Url($"/v1/incidents/{incident}/accountability"), Options))!;

    private static async Task<AccountabilityList> UntilPhoneAsync(HttpClient client, Guid incident, Guid participation)
    {
        var until = DateTimeOffset.UtcNow.AddSeconds(30);
        while (true)
        {
            var list = await AccountabilityAsync(client, incident);
            if (list.Items.Single(i => i.ParticipationId == participation).Phone is not null || DateTimeOffset.UtcNow > until)
            {
                return list;
            }

            await Task.Delay(200);
        }
    }

    private static async Task LostContactAsync(OperationsFactory factory, Guid incident, Guid participation)
    {
        var data = new CommStatusChangedData { ParticipationId = participation, CommStatus = "lost-contact", PreviousCommStatus = "ok", LastDataReceivedAt = DateTimeOffset.UtcNow.AddMinutes(-11) };
        await using var scope = factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().CommStatusAsync(new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = TelemetryAlertsConsumer.CommStatus,
            Source = "telemetry",
            Time = DateTimeOffset.UtcNow,
            IncidentId = incident,
            Data = JsonSerializer.SerializeToElement(data, Options),
        }, default);
    }

    private static async Task SeedUserAsync(OperationsFactory factory, Guid userId)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("INSERT INTO identity_users (user_id, version, status, global_roles, qualification_codes, display_name) VALUES (@id, 1, 'active', ARRAY[]::text[], ARRAY['trained'], 'Field user')", connection);
        command.Parameters.AddWithValue("id", userId);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<long> CountAsync(OperationsFactory factory, string sql)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }
}
