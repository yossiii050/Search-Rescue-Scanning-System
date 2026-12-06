using Npgsql;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-03 (#175, ADR-0023): the migration grants the runtime role of <c>operations</c> data access on every module schema and nothing more.</summary>
[Collection("infrastructure")]
public sealed class RuntimeRoleTests(InfrastructureFixture infra)
{
    private static async Task<string?> ExecuteAsync(string connectionString, string sql)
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

    [Fact]
    public async Task Runtime_role_works_on_the_module_schemas_but_cannot_change_the_schema()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var role = "ops_app_" + suffix;
        await using (var admin = new NpgsqlConnection(infra.AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE ROLE \"{role}\" LOGIN PASSWORD 'rt-{suffix}'", admin);
            await create.ExecuteNonQueryAsync();
        }

        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Database:RuntimeRole"] = role });
        _ = factory.Server; // starts the host: the migration and the grants run at startup
        var runtime = new NpgsqlConnectionStringBuilder(factory.ConnectionString) { Username = role, Password = $"rt-{suffix}", Pooling = false }.ConnectionString;

        foreach (var table in new[] { "incident.incidents", "incident.outbox", "participation.participations", "participation.outbox", "alerts.alerts", "alerts.downlink_messages", "public.identity_users" })
        {
            Assert.Null(await ExecuteAsync(runtime, $"SELECT count(*) FROM {table}"));
            Assert.Null(await ExecuteAsync(runtime, $"DELETE FROM {table} WHERE false"));
        }

        Assert.Equal("42501", await ExecuteAsync(runtime, "CREATE TABLE public.should_not_exist (i int)"));
        Assert.Equal("42501", await ExecuteAsync(runtime, "CREATE TABLE incident.should_not_exist (i int)"));
        Assert.Equal("42501", await ExecuteAsync(runtime, "DROP TABLE incident.incidents"));
    }
}
