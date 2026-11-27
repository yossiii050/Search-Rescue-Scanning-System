using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Identity.Infrastructure;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary>S5-03 (#175, ADR-0023, FR-115 AC 2): the runtime role of <c>identity</c> cannot change or remove audit and security-event rows.</summary>
public sealed class RuntimeRoleTests(InfrastructureFixture infra) : IClassFixture<InfrastructureFixture>
{
    private const string InsertAudit =
        "INSERT INTO audit_entries (entry_id, time, actor, action, target_user_id, old_value, new_value) VALUES (gen_random_uuid(), now(), 'actor', 'test', NULL, NULL, NULL)";

    private async Task<(string Database, string RuntimeConnection)> MigrateAsync(bool withRuntimeRole)
    {
        var database = await infra.CreateDatabaseAsync();
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var role = "idt_app_" + suffix;
        await using (var admin = new NpgsqlConnection(infra.AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE ROLE \"{role}\" LOGIN PASSWORD 'rt-{suffix}'", admin);
            await create.ExecuteNonQueryAsync();
            var name = new NpgsqlConnectionStringBuilder(database).Database;
            await using var connect = new NpgsqlCommand($"GRANT CONNECT ON DATABASE \"{name}\" TO \"{role}\"", admin);
            await connect.ExecuteNonQueryAsync();
        }

        var options = new IdentityDatabaseOptions { ConnectionString = database, RuntimeRole = withRuntimeRole ? role : null };
        var services = new ServiceCollection();
        services.AddDbContext<IdentityDbContext>(o => o.UseNpgsql(database));
        services.AddSingleton<IOptions<IdentityDatabaseOptions>>(Options.Create(options));
        services.AddSingleton<DatabaseMigrator>();
        await using var provider = services.BuildServiceProvider();
        await provider.GetRequiredService<DatabaseMigrator>().RunAsync(CancellationToken.None);

        var runtime = new NpgsqlConnectionStringBuilder(database) { Username = role, Password = $"rt-{suffix}" }.ConnectionString;
        return (database, runtime);
    }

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

    [Theory]
    [InlineData("audit_entries")]
    [InlineData("security_events")]
    public async Task Runtime_role_cannot_update_delete_or_truncate_append_only_tables(string table)
    {
        var (_, runtime) = await MigrateAsync(withRuntimeRole: true);

        Assert.Equal("42501", await ExecuteAsync(runtime, $"UPDATE {table} SET time = now()"));
        Assert.Equal("42501", await ExecuteAsync(runtime, $"DELETE FROM {table}"));
        Assert.Equal("42501", await ExecuteAsync(runtime, $"TRUNCATE {table}"));
    }

    [Fact]
    public async Task Runtime_role_can_read_and_append_audit_entries_and_change_ordinary_tables()
    {
        var (_, runtime) = await MigrateAsync(withRuntimeRole: true);

        Assert.Null(await ExecuteAsync(runtime, InsertAudit));
        Assert.Null(await ExecuteAsync(runtime, "SELECT count(*) FROM audit_entries"));
        Assert.Null(await ExecuteAsync(runtime, "UPDATE users SET version = version WHERE false"));
        Assert.Null(await ExecuteAsync(runtime, "DELETE FROM outbox WHERE false"));
    }

    [Fact]
    public async Task Runtime_role_cannot_change_the_schema()
    {
        var (_, runtime) = await MigrateAsync(withRuntimeRole: true);

        Assert.Equal("42501", await ExecuteAsync(runtime, "CREATE TABLE should_not_exist (i int)"));
        Assert.Equal("42501", await ExecuteAsync(runtime, "DROP TABLE audit_entries"));
    }

    [Fact]
    public async Task Without_a_configured_runtime_role_nothing_is_granted()
    {
        var (_, runtime) = await MigrateAsync(withRuntimeRole: false);

        Assert.Equal("42501", await ExecuteAsync(runtime, "SELECT count(*) FROM audit_entries"));
    }
}
