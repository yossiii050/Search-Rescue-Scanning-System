using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Time.Testing;
using Sar.Identity.Application;
using Sar.Identity.Domain;
using Sar.Messaging.Outbox;
using Sar.Testing;

namespace Sar.Identity.Infrastructure.Tests;

/// <summary>The profile store on a real PostgreSQL: transactions, the unique key, and the outbox (S4-05 AC 1, 3, 5).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class ProfileStoreTests(InfrastructureFixture infra)
{
    private static readonly DateTimeOffset Now = new(2026, 11, 26, 12, 0, 0, TimeSpan.Zero);

    private async Task<string> NewDatabaseAsync()
    {
        var connection = await infra.CreateDatabaseAsync();
        await using var db = Open(connection);
        await db.Database.MigrateAsync();
        return connection;
    }

    private static IdentityDbContext Open(string connection) =>
        new(new DbContextOptionsBuilder<IdentityDbContext>().UseNpgsql(connection).Options);

    private static ProfileStore Store(IdentityDbContext db) => new(db, new FakeTimeProvider(Now));

    private static UserProfile NewProfile(Guid? id = null) => UserProfile.Provision(id ?? Guid.NewGuid(), "Dana", "+972501234567", Now);

    [Fact]
    public async Task Provisioning_stores_the_profile_and_one_user_provisioned_event_in_the_outbox()
    {
        var connection = await NewDatabaseAsync();
        var profile = NewProfile();

        await using (var db = Open(connection))
        {
            var result = await Store(db).ProvisionAsync(profile, CancellationToken.None);
            Assert.True(result.Created);
        }

        await using var read = Open(connection);
        var stored = await Store(read).FindAsync(profile.UserId, CancellationToken.None);
        Assert.Equal((profile.UserId, profile.DisplayName, profile.Phone, profile.Status, profile.Version, profile.CreatedAt), (stored!.UserId, stored.DisplayName, stored.Phone, stored.Status, stored.Version, stored.CreatedAt));
        Assert.Empty(stored.RoleCodes);
        Assert.Empty(stored.QualificationCodes);
        var events = await read.Set<OutboxMessage>().OrderBy(m => m.Seq).ToListAsync();
        Assert.Equal(2, events.Count);
        var published = Assert.Single(events, e => e.Payload.Contains("sar.identity.user-provisioned.v1", StringComparison.Ordinal));
        Assert.Equal(profile.UserId.ToString("D"), published.AggregateKey);
        Assert.DoesNotContain("incidentid", published.Payload, StringComparison.Ordinal);
        Assert.DoesNotContain(profile.Phone[1..], published.Payload, StringComparison.Ordinal); // the phone is only on the contact event
        var contact = Assert.Single(events, e => e.Payload.Contains("sar.identity-contact.user-contact-changed.v1", StringComparison.Ordinal));
        Assert.Contains(profile.Phone[1..], contact.Payload, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Profiles_that_existed_before_are_published_once()
    {
        var connection = await NewDatabaseAsync();
        await using (var db = Open(connection))
        {
            await Store(db).ProvisionAsync(NewProfile(), CancellationToken.None);
            await Store(db).ProvisionAsync(NewProfile(), CancellationToken.None);
        }

        await using (var db = Open(connection))
        {
            await db.Set<OutboxMessage>().ExecuteDeleteAsync(); // as a database written before contact events
        }

        await using (var db = Open(connection))
        {
            Assert.Equal(2, await Store(db).PublishContactsOnceAsync(CancellationToken.None));
        }

        await using (var db = Open(connection))
        {
            Assert.Equal(0, await Store(db).PublishContactsOnceAsync(CancellationToken.None));
        }

        await using var read = Open(connection);
        var events = await read.Set<OutboxMessage>().ToListAsync();
        Assert.Equal(2, events.Count);
        Assert.All(events, e => Assert.Contains("sar.identity-contact.user-contact-changed.v1", e.Payload, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Concurrent_first_calls_create_one_profile_and_one_event()
    {
        var connection = await NewDatabaseAsync();
        var id = Guid.NewGuid();

        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ =>
        {
            await using var db = Open(connection);
            return await Store(db).ProvisionAsync(NewProfile(id), CancellationToken.None);
        }));

        Assert.Single(results, r => r.Created);
        Assert.All(results, r => Assert.Equal(id, r.Profile.UserId));
        await using var read = Open(connection);
        Assert.Equal(1, await read.Users.CountAsync());
        Assert.Equal(2, await read.Set<OutboxMessage>().CountAsync()); // provisioned and contact
    }

    [Fact]
    public async Task Seeding_gives_the_account_the_role_with_an_audit_entry_and_one_event()
    {
        var connection = await NewDatabaseAsync();
        var id = Guid.NewGuid();

        await using (var db = Open(connection))
        {
            Assert.True(await Store(db).SeedAdministratorAsync(id, "Admin", "+972500000001", "system-administrator", CancellationToken.None));
        }

        await using var read = Open(connection);
        var stored = await Store(read).FindAsync(id, CancellationToken.None);
        Assert.Equal(["system-administrator"], stored!.RoleCodes);
        var audit = Assert.Single(await read.AuditEntries.ToListAsync());
        Assert.Equal("admin.seeded", audit.Action);
        Assert.Equal("system", audit.Actor);
        Assert.Equal(id, audit.TargetUserId);
        Assert.Contains("\"roles\"", audit.NewValue, StringComparison.Ordinal);
        Assert.Equal(2, (await read.Set<OutboxMessage>().ToListAsync()).Count); // provisioned and contact
    }

    [Fact]
    public async Task Seeding_an_existing_profile_adds_the_role_and_publishes_a_roles_changed_event()
    {
        var connection = await NewDatabaseAsync();
        var profile = NewProfile();
        await using (var db = Open(connection))
        {
            await Store(db).ProvisionAsync(profile, CancellationToken.None);
        }

        await using (var db = Open(connection))
        {
            Assert.True(await Store(db).SeedAdministratorAsync(profile.UserId, "Dana", "+972501234567", "system-administrator", CancellationToken.None));
        }

        await using var read = Open(connection);
        var stored = await Store(read).FindAsync(profile.UserId, CancellationToken.None);
        Assert.Equal(2, stored!.Version);
        var payloads = (await read.Set<OutboxMessage>().OrderBy(m => m.Seq).ToListAsync()).Select(m => m.Payload).ToList();
        Assert.Equal(3, payloads.Count); // provisioned and contact, then the role
        Assert.Contains("user-roles-changed", payloads[2], StringComparison.Ordinal);
    }

    [Fact]
    public async Task Concurrent_seeding_creates_exactly_one_administrator()
    {
        var connection = await NewDatabaseAsync();

        var seeded = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            await using var db = Open(connection);
            return await Store(db).SeedAdministratorAsync(Guid.NewGuid(), $"Admin {i}", "+972500000001", "system-administrator", CancellationToken.None);
        }));

        Assert.Single(seeded, s => s);
        await using var read = Open(connection);
        Assert.Equal(1, await read.Users.CountAsync());
        Assert.Equal(1, await read.AuditEntries.CountAsync());
        Assert.True(await Store(read).AnyWithRoleAsync("system-administrator", CancellationToken.None));
    }

    [Fact]
    public async Task Seeding_survives_the_first_me_call_of_the_same_account_racing_it()
    {
        var connection = await NewDatabaseAsync();
        var id = Guid.NewGuid();

        var results = await Task.WhenAll(
            Task.Run(async () =>
            {
                await using var db = Open(connection);
                return (await Store(db).ProvisionAsync(NewProfile(id), CancellationToken.None)).Created;
            }),
            Task.Run(async () =>
            {
                await using var db = Open(connection);
                return await Store(db).SeedAdministratorAsync(id, "Dana", "+972501234567", "system-administrator", CancellationToken.None);
            }));

        Assert.True(results[1]);
        await using var read = Open(connection);
        Assert.Equal(1, await read.Users.CountAsync());
        Assert.True(await Store(read).AnyWithRoleAsync("system-administrator", CancellationToken.None));
    }

    [Fact]
    public async Task Seeding_does_nothing_when_an_administrator_exists()
    {
        var connection = await NewDatabaseAsync();
        await using (var db = Open(connection))
        {
            await Store(db).SeedAdministratorAsync(Guid.NewGuid(), "Admin", "+972500000001", "system-administrator", CancellationToken.None);
        }

        await using var again = Open(connection);
        Assert.False(await Store(again).SeedAdministratorAsync(Guid.NewGuid(), "Admin 2", "+972500000002", "system-administrator", CancellationToken.None));
    }

    [Fact]
    public async Task The_existing_filter_returns_only_known_users_and_the_checkpoint_round_trips()
    {
        var connection = await NewDatabaseAsync();
        var known = NewProfile();
        await using var db = Open(connection);
        var store = Store(db);
        await store.ProvisionAsync(known, CancellationToken.None);

        var existing = await store.ExistingAsync([known.UserId, Guid.NewGuid()], CancellationToken.None);

        Assert.Equal([known.UserId], existing);
        Assert.Null(await store.GetReconciledUntilAsync(CancellationToken.None));
        await store.SetReconciledUntilAsync(Now, CancellationToken.None);
        await store.SetReconciledUntilAsync(Now.AddMinutes(5), CancellationToken.None);
        Assert.Equal(Now.AddMinutes(5), await store.GetReconciledUntilAsync(CancellationToken.None));
    }

    [Fact]
    public async Task A_stale_writer_loses_on_the_version_token()
    {
        var connection = await NewDatabaseAsync();
        var profile = NewProfile();
        await using (var db = Open(connection))
        {
            await Store(db).ProvisionAsync(profile, CancellationToken.None);
        }

        await using var first = Open(connection);
        await using var second = Open(connection);
        var a = await first.Users.SingleAsync();
        var b = await second.Users.SingleAsync();
        a.Version = 2;
        await first.SaveChangesAsync();
        b.Version = 2;

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => second.SaveChangesAsync());
    }
}
