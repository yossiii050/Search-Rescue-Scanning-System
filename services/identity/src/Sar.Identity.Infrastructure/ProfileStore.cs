using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Identity.Application;
using Sar.Identity.Domain;
using Sar.Messaging.Outbox;

namespace Sar.Identity.Infrastructure;

/// <summary>EF Core implementation of <see cref="IProfileStore"/>. Every event is written to the outbox in the transaction of its change (ADR-0003).</summary>
internal sealed class ProfileStore(IdentityDbContext db, TimeProvider time) : IProfileStore
{
    private const string ReconciliationCheckpoint = "reconciled-until";
    private const long SeedLockKey = 0x5A2_1D01;
    private const long ContactsLockKey = 0x5A2_1D02;
    private const string ContactsCheckpoint = "contacts-published";
    private const string UniqueViolation = "23505";

    public async Task<UserProfile?> FindAsync(Guid userId, CancellationToken cancellationToken)
    {
        var row = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        return row is null ? null : ToProfile(row);
    }

    public async Task<IReadOnlySet<Guid>> ExistingAsync(IReadOnlyCollection<Guid> userIds, CancellationToken cancellationToken)
    {
        var ids = userIds.ToArray();
        return (await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).Select(u => u.UserId).ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet();
    }

    public async Task<ProvisionResult> ProvisionAsync(UserProfile profile, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(profile);
        db.Users.Add(ToRow(profile));
        db.AddToOutbox(IdentityEvents.UserProvisioned(profile, time.GetUtcNow()), time, profile.UserId.ToString("D"));
        db.AddToOutbox(IdentityEvents.UserContactChanged(profile, time.GetUtcNow()), time, profile.UserId.ToString("D"));
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            return new ProvisionResult(profile, Created: true);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: UniqueViolation })
        {
            // A concurrent first call created the profile: nothing of this attempt (neither row nor event) was committed.
            db.ChangeTracker.Clear();
            var existing = await FindAsync(profile.UserId, cancellationToken).ConfigureAwait(false)
                ?? throw new InvalidOperationException("The profile vanished after a unique violation.");
            return new ProvisionResult(existing, Created: false);
        }
    }

    public Task<bool> AnyOtherActiveWithRolesAsync(Guid exceptUserId, IReadOnlyCollection<string> roles, CancellationToken cancellationToken)
    {
        var codes = roles.ToArray();
        return db.Users.AsNoTracking().AnyAsync(u => u.UserId != exceptUserId && u.Status == UserStatuses.Active && u.RoleCodes.Any(r => codes.Contains(r)), cancellationToken);
    }

    public Task<bool> AnyWithRoleAsync(string role, CancellationToken cancellationToken) =>
        db.Users.AsNoTracking().AnyAsync(u => u.RoleCodes.Contains(role), cancellationToken);

    public async Task<bool> SeedAdministratorAsync(Guid userId, string displayName, string phone, string role, CancellationToken cancellationToken)
    {
        try
        {
            return await SeedOnceAsync(userId, displayName, phone, role, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: UniqueViolation })
        {
            // The user's first /v1/me created the profile between our read and our insert (the advisory lock only orders seeders):
            // nothing of the first attempt was committed, so a second attempt finds the profile and adds the role.
            db.ChangeTracker.Clear();
            return await SeedOnceAsync(userId, displayName, phone, role, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task<bool> SeedOnceAsync(Guid userId, string displayName, string phone, string role, CancellationToken cancellationToken)
    {
        // The advisory lock serializes instances that start at the same time: the second one sees the administrator of the first.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({SeedLockKey})", cancellationToken).ConfigureAwait(false);
        if (await AnyWithRoleAsync(role, cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        var now = time.GetUtcNow();
        var row = await db.Users.SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        UserProfile seeded;
        if (row is null)
        {
            seeded = UserProfile.Provision(userId, displayName, phone, now, [role]);
            db.Users.Add(ToRow(seeded));
            db.AddToOutbox(IdentityEvents.UserProvisioned(seeded, now), time, userId.ToString("D"));
            db.AddToOutbox(IdentityEvents.UserContactChanged(seeded, now), time, userId.ToString("D"));
        }
        else
        {
            seeded = ToProfile(row).WithRoleAdded(role, now);
            Apply(row, seeded);
            db.AddToOutbox(IdentityEvents.UserRolesChanged(seeded, now), time, userId.ToString("D"));
        }

        db.AuditEntries.Add(new AuditRow
        {
            EntryId = Guid.NewGuid(),
            Time = now,
            Actor = "system",
            Action = "admin.seeded",
            TargetUserId = userId,
            NewValue = JsonSerializer.Serialize(new { roles = seeded.RoleCodes }),
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return true;
    }

    public async Task<int> PublishContactsOnceAsync(CancellationToken cancellationToken)
    {
        // Profiles that existed before contact events: published once, marked in the same transaction (ICD-005 section 2.4).
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({ContactsLockKey})", cancellationToken).ConfigureAwait(false);
        if (await db.Checkpoints.AnyAsync(c => c.Name == ContactsCheckpoint, cancellationToken).ConfigureAwait(false))
        {
            return 0;
        }

        var now = time.GetUtcNow();
        var rows = await db.Users.AsNoTracking().OrderBy(u => u.UserId).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var row in rows)
        {
            db.AddToOutbox(IdentityEvents.UserContactChanged(ToProfile(row), now), time, row.UserId.ToString("D"));
        }

        db.Checkpoints.Add(new CheckpointRow { Name = ContactsCheckpoint, Value = now });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return rows.Count;
    }

    public async Task<DateTimeOffset?> GetReconciledUntilAsync(CancellationToken cancellationToken) =>
        (await db.Checkpoints.AsNoTracking().SingleOrDefaultAsync(c => c.Name == ReconciliationCheckpoint, cancellationToken).ConfigureAwait(false))?.Value;

    public async Task SetReconciledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken)
    {
        var row = await db.Checkpoints.SingleOrDefaultAsync(c => c.Name == ReconciliationCheckpoint, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            db.Checkpoints.Add(new CheckpointRow { Name = ReconciliationCheckpoint, Value = value });
        }
        else
        {
            row.Value = value;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    internal static UserProfile ToProfile(UserRow row) => new()
    {
        UserId = row.UserId,
        DisplayName = row.DisplayName,
        Phone = row.Phone,
        Status = row.Status,
        RoleCodes = row.RoleCodes,
        QualificationCodes = row.QualificationCodes,
        Version = row.Version,
        CreatedAt = row.CreatedAt,
        UpdatedAt = row.UpdatedAt,
        ChangedBy = row.ChangedBy,
    };

    private static UserRow ToRow(UserProfile profile)
    {
        var row = new UserRow { UserId = profile.UserId, CreatedAt = profile.CreatedAt };
        Apply(row, profile);
        return row;
    }

    internal static void Apply(UserRow row, UserProfile profile)
    {
        row.DisplayName = profile.DisplayName;
        row.Phone = profile.Phone;
        row.Status = profile.Status;
        row.RoleCodes = [.. profile.RoleCodes];
        row.QualificationCodes = [.. profile.QualificationCodes];
        row.Version = profile.Version;
        row.UpdatedAt = profile.UpdatedAt;
        row.ChangedBy = profile.ChangedBy;
    }
}
