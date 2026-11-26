using Microsoft.EntityFrameworkCore;
using Sar.Identity.Application;
using Sar.Testing;

namespace Sar.Identity.Infrastructure.Tests;

/// <summary>Cursor paging of the audit trail and the security event log must neither skip nor repeat rows that share a timestamp.</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class PagingTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task Rows_with_the_same_time_are_each_returned_once_across_pages()
    {
        var connection = await infra.CreateDatabaseAsync();
        await using var db = new IdentityDbContext(new DbContextOptionsBuilder<IdentityDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();
        var now = new DateTimeOffset(2026, 11, 26, 12, 0, 0, TimeSpan.Zero);
        for (var i = 0; i < 7; i++)
        {
            db.AuditEntries.Add(new AuditRow { EntryId = Guid.NewGuid(), Time = now, Actor = "a", Action = "x" });
            db.SecurityEvents.Add(new SecurityEventRow { EventId = Guid.NewGuid(), Time = now, Kind = "login-failed" });
        }

        await db.SaveChangesAsync();
        var queries = new AdministrationQueries(db);

        var audit = new List<Guid>();
        string? cursor = null;
        do
        {
            var page = await queries.ListAuditAsync(new AuditFilter(null, null, null, null), cursor, 3, CancellationToken.None);
            audit.AddRange(page.Items.Select(i => i.EntryId));
            cursor = page.NextCursor;
        }
        while (cursor is not null);

        var events = new List<Guid>();
        do
        {
            var page = await queries.ListSecurityEventsAsync(new SecurityEventFilter(null, null, null, null), cursor, 3, CancellationToken.None);
            events.AddRange(page.Items.Select(i => i.EventId));
            cursor = page.NextCursor;
        }
        while (cursor is not null);

        Assert.Equal(7, audit.Distinct().Count());
        Assert.Equal(7, audit.Count);
        Assert.Equal(7, events.Distinct().Count());
        Assert.Equal(7, events.Count);
    }
}
