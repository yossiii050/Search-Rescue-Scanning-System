using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Testing;

namespace Sar.Identity.Infrastructure.Tests;

/// <summary>FR-115 AC 2: the database itself refuses to change or delete audit entries and security events, even for the owner of the tables.</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class AppendOnlyTests(InfrastructureFixture infra)
{
    private async Task<string> SeededAsync()
    {
        var connection = await infra.CreateDatabaseAsync();
        await using var db = new IdentityDbContext(new DbContextOptionsBuilder<IdentityDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO audit_entries (entry_id, time, actor, action) VALUES (gen_random_uuid(), now(), 'system', 'admin.seeded');" +
            "INSERT INTO security_events (event_id, time, kind) VALUES (gen_random_uuid(), now(), 'session-revoked');");
        return connection;
    }

    [Theory]
    [InlineData("UPDATE audit_entries SET actor = 'x'")]
    [InlineData("DELETE FROM audit_entries")]
    [InlineData("TRUNCATE audit_entries")]
    [InlineData("UPDATE security_events SET kind = 'x'")]
    [InlineData("DELETE FROM security_events")]
    [InlineData("TRUNCATE security_events")]
    public async Task A_change_or_deletion_is_refused_by_the_database(string statement)
    {
        var connection = await SeededAsync();
        await using var npgsql = new NpgsqlConnection(connection);
        await npgsql.OpenAsync();
        await using var command = new NpgsqlCommand(statement, npgsql);

        var error = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());

        Assert.Equal("42501", error.SqlState);
        await using var count = new NpgsqlCommand("SELECT (SELECT count(*) FROM audit_entries) + (SELECT count(*) FROM security_events)", npgsql);
        Assert.Equal(2L, await count.ExecuteScalarAsync());
    }

    [Fact]
    public async Task Inserting_new_entries_still_works()
    {
        var connection = await SeededAsync();
        await using var db = new IdentityDbContext(new DbContextOptionsBuilder<IdentityDbContext>().UseNpgsql(connection).Options);

        await db.Database.ExecuteSqlRawAsync("INSERT INTO audit_entries (entry_id, time, actor, action) VALUES (gen_random_uuid(), now(), 'a', 'x')");

        Assert.Equal(2, await db.AuditEntries.CountAsync());
    }
}
