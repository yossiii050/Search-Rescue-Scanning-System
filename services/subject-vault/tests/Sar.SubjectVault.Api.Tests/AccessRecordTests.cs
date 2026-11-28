using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.SubjectVault.Api.Tests;

/// <summary>S5-11 (#183): the sensitive access record (FR-1007, ADR-0022 rule 8).</summary>
[Collection("infrastructure")]
public sealed class AccessRecordTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static string Url(string suffix = "sensitive", Guid? subject = null) => $"/v1/subjects/{subject ?? VaultFactory.Subject}/{suffix}";

    private static async Task<VaultFactory> ReadyAsync(InfrastructureFixture infra, Dictionary<string, string?>? extra = null)
    {
        var factory = await VaultFactory.CreateAsync(infra, extra);
        await factory.IncidentAsync();
        await factory.SubjectAsync();
        return factory;
    }

    private static async Task<long> CountAsync(VaultFactory factory, string sql = "SELECT count(*) FROM sensitive_access")
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    private static async Task<string?> RunAsync(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        try
        {
            await command.ExecuteNonQueryAsync();
            return null;
        }
        catch (PostgresException e)
        {
            return e.SqlState;
        }
    }

    // AC 1: FR-1007 AC 1.
    [Fact]
    public async Task Every_successful_read_writes_one_record_with_user_subject_and_time()
    {
        await using var factory = await ReadyAsync(infra);
        using var operatorClient = factory.ClientFor("operator");
        using var commander = factory.ClientFor("commander");
        var before = DateTimeOffset.UtcNow.AddSeconds(-2);

        (await operatorClient.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();
        (await operatorClient.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();
        (await commander.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();

        Assert.Equal(3, await CountAsync(factory));
        var page = (await commander.GetFromJsonAsync<SensitiveAccessPage>(new Uri(Url("sensitive-access"), UriKind.Relative), Json))!;
        Assert.Equal(3, page.Items.Count);
        Assert.All(page.Items, r =>
        {
            Assert.Equal((VaultFactory.Subject, VaultFactory.Incident), (r.SubjectId, r.IncidentId));
            Assert.True(r.Time > before);
        });
        Assert.Equal(["dev:commander", "dev:operator", "dev:operator"], page.Items.Select(r => r.Actor).Order());
        Assert.Equal(page.Items.Count, page.Items.Select(r => r.RecordId).Distinct().Count());
    }

    [Fact]
    public async Task A_write_a_rejected_read_and_an_unknown_subject_write_no_record()
    {
        await using var factory = await ReadyAsync(infra);
        using var operatorClient = factory.ClientFor("operator");
        using var limited = factory.ClientFor("limited");
        using var anonymous = factory.ClientFor(null);

        (await operatorClient.PutAsync(new Uri(Url(), UriKind.Relative), new StringContent("""{"sensitiveBackground":"x","contacts":[],"expectedVersion":0}""", System.Text.Encoding.UTF8, "application/json"))).EnsureSuccessStatusCode();
        using var denied = await limited.GetAsync(new Uri(Url(), UriKind.Relative));
        using var unauthenticated = await anonymous.GetAsync(new Uri(Url(), UriKind.Relative));
        using var unknown = await operatorClient.GetAsync(new Uri(Url(subject: Guid.NewGuid()), UriKind.Relative));

        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal(0, await CountAsync(factory)); // a write never serves as a read: no record
    }

    // AC 3: the list needs subjects.sensitive.audit.
    [Theory]
    [InlineData("operator", HttpStatusCode.Forbidden)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData("commander", HttpStatusCode.OK)]
    [InlineData("limited", HttpStatusCode.OK)] // holds subjects.sensitive.audit (and everything but .view): the two capabilities are independent
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Listing_the_access_record_needs_the_audit_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor(principal);

        using var response = await client.GetAsync(new Uri(Url("sensitive-access"), UriKind.Relative));

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task The_record_pages_newest_first_and_validates_its_parameters()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("commander");
        for (var i = 0; i < 5; i++)
        {
            (await client.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();
        }

        var seen = new List<Guid>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var page = (await client.GetFromJsonAsync<SensitiveAccessPage>(new Uri($"{Url("sensitive-access")}?limit=2{(cursor is null ? string.Empty : $"&cursor={cursor}")}", UriKind.Relative), Json))!;
            seen.AddRange(page.Items.Select(r => r.RecordId));
            cursor = page.NextCursor;
            pages++;
        }
        while (cursor is not null);

        Assert.Equal((5, 3), (seen.Distinct().Count(), pages)); // 2 + 2 + 1, no record twice
        foreach (var bad in new[] { "?limit=0", "?limit=201", "?cursor=abc" })
        {
            using var response = await client.GetAsync(new Uri(Url("sensitive-access") + bad, UriKind.Relative));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        using var unknown = await client.GetAsync(new Uri(Url("sensitive-access", Guid.NewGuid()), UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Fact]
    public async Task Another_subject_has_its_own_record_and_a_closed_incident_stays_readable_and_recorded()
    {
        await using var factory = await ReadyAsync(infra);
        var other = Guid.NewGuid();
        await factory.SubjectAsync(subject: other);
        using var client = factory.ClientFor("commander");
        (await client.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();
        await factory.IncidentAsync(version: 2, state: "closed", closedAt: DateTimeOffset.UtcNow);
        (await client.GetAsync(new Uri(Url(subject: other), UriKind.Relative))).EnsureSuccessStatusCode(); // FR-1011

        Assert.Single((await client.GetFromJsonAsync<SensitiveAccessPage>(new Uri(Url("sensitive-access"), UriKind.Relative), Json))!.Items);
        Assert.Single((await client.GetFromJsonAsync<SensitiveAccessPage>(new Uri(Url("sensitive-access", other), UriKind.Relative), Json))!.Items);
    }

    // AC 2: FR-1007 AC 2.
    [Fact]
    public async Task The_record_cannot_be_updated_or_deleted_by_the_owner_or_by_the_runtime_role()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var role = "vault_audit_" + suffix;
        await using (var admin = new NpgsqlConnection(infra.AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE ROLE \"{role}\" LOGIN PASSWORD 'rt-{suffix}'", admin);
            await create.ExecuteNonQueryAsync();
        }

        await using var factory = await ReadyAsync(infra, new() { ["Sar:SubjectVault:Database:RuntimeRole"] = role });
        using var client = factory.ClientFor("commander");
        (await client.GetAsync(new Uri(Url(), UriKind.Relative))).EnsureSuccessStatusCode();
        var runtime = new NpgsqlConnectionStringBuilder(factory.ConnectionString) { Username = role, Password = $"rt-{suffix}", Pooling = false }.ConnectionString;

        foreach (var sql in new[] { "UPDATE sensitive_access SET actor = 'x'", "DELETE FROM sensitive_access", "TRUNCATE sensitive_access" })
        {
            Assert.Equal("42501", await RunAsync(factory.ConnectionString, sql)); // the trigger, for the owner
            Assert.Equal("42501", await RunAsync(runtime, sql)); // the privileges, for the runtime role
        }

        Assert.Null(await RunAsync(runtime, "SELECT count(*) FROM sensitive_access"));
        Assert.Equal(1, await CountAsync(factory));
    }
}
