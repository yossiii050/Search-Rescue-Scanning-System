using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Identity.Application;
using Sar.Identity.Domain;
using Sar.Messaging.Outbox;

namespace Sar.Identity.Infrastructure;

/// <summary>EF Core implementation of <see cref="IAdministrationStore"/>: change, audit entry, and outbox event in one transaction (FR-115 AC 1).</summary>
internal sealed class AdministrationStore(IdentityDbContext db, TimeProvider time) : IAdministrationStore
{
    /// <summary>Also taken by block and unblock (S4-07): a blocked administrator stops counting as active, so both must be serialized with role changes.</summary>
    internal const long RoleLockKey = 0x5A2_1D02;
    private const long CatalogLockKey = 0x5A2_1D03;
    private const string UniqueViolation = "23505";

    public async Task<ChangeResult> ReplaceRolesAsync(
        Guid userId,
        IReadOnlyList<string> roles,
        long expectedVersion,
        string actor,
        IReadOnlyCollection<string> administratorRoles,
        CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        // One role change at a time: the last-administrator check and the update are then one atomic step.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({RoleLockKey})", cancellationToken).ConfigureAwait(false);
        var row = await db.Users.SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return ChangeResult.Of(ChangeStatus.NotFound);
        }

        var profile = ProfileStore.ToProfile(row);
        if (profile.Version != expectedVersion)
        {
            return Conflict(profile);
        }

        var now = time.GetUtcNow();
        var changed = profile.WithRoles(roles, actor, now);
        if (ReferenceEquals(changed, profile))
        {
            return new ChangeResult(ChangeStatus.Ok, profile);
        }

        var heldAdministratorRole = !profile.IsBlocked && profile.RoleCodes.Any(administratorRoles.Contains);
        if (heldAdministratorRole && !changed.RoleCodes.Any(administratorRoles.Contains) && !await OtherActiveAdministratorAsync(userId, administratorRoles, cancellationToken).ConfigureAwait(false))
        {
            return ChangeResult.Of(ChangeStatus.LastAdministrator);
        }

        ProfileStore.Apply(row, changed);
        db.AddToOutbox(IdentityEvents.UserRolesChanged(changed, now), time, userId.ToString("D"));
        Audit(now, actor, "roles.changed", userId, new { roles = profile.RoleCodes }, new { roles = changed.RoleCodes });
        return await CommitAsync(transaction, changed, userId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ChangeResult> ReplaceQualificationsAsync(
        Guid userId,
        IReadOnlyList<string> codes,
        long expectedVersion,
        string actor,
        bool tlQualifiedRevokedWhileAppointed,
        CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Users.SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return ChangeResult.Of(ChangeStatus.NotFound);
        }

        var profile = ProfileStore.ToProfile(row);
        if (profile.Version != expectedVersion)
        {
            return Conflict(profile);
        }

        var known = (await db.Tags.AsNoTracking().Select(t => t.Code).ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet(StringComparer.Ordinal);
        var unknown = codes.FirstOrDefault(c => !known.Contains(c));
        if (unknown is not null)
        {
            return new ChangeResult(ChangeStatus.UnknownQualification, Value: unknown);
        }

        var now = time.GetUtcNow();
        var changed = profile.WithQualifications(codes, actor, now);
        if (ReferenceEquals(changed, profile))
        {
            return new ChangeResult(ChangeStatus.Ok, profile);
        }

        ProfileStore.Apply(row, changed);
        db.AddToOutbox(IdentityEvents.UserQualificationsChanged(changed, now, tlQualifiedRevokedWhileAppointed), time, userId.ToString("D"));
        Audit(now, actor, "qualifications.changed", userId, new { codes = profile.QualificationCodes }, new { codes = changed.QualificationCodes });
        return await CommitAsync(transaction, changed, userId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ChangeResult> SetBlockedAsync(Guid userId, bool blocked, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        // The same lock as role changes: a blocked administrator no longer counts as active, so both must be decided one at a time.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({RoleLockKey})", cancellationToken).ConfigureAwait(false);
        var row = await db.Users.SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return ChangeResult.Of(ChangeStatus.NotFound);
        }

        var profile = ProfileStore.ToProfile(row);
        if (profile.Version != expectedVersion)
        {
            return Conflict(profile);
        }

        var now = time.GetUtcNow();
        var changed = profile.WithStatus(blocked ? UserStatuses.Blocked : UserStatuses.Active, actor, now);
        if (ReferenceEquals(changed, profile))
        {
            return new ChangeResult(ChangeStatus.Ok, profile);
        }

        if (blocked && profile.RoleCodes.Any(administratorRoles.Contains) && !await OtherActiveAdministratorAsync(userId, administratorRoles, cancellationToken).ConfigureAwait(false))
        {
            return ChangeResult.Of(ChangeStatus.LastAdministrator);
        }

        ProfileStore.Apply(row, changed);
        db.AddToOutbox(blocked ? IdentityEvents.UserBlocked(changed, now) : IdentityEvents.UserUnblocked(changed, now), time, userId.ToString("D"));
        Audit(now, actor, blocked ? "user.blocked" : "user.unblocked", userId, new { status = profile.Status }, new { status = changed.Status });
        if (blocked)
        {
            SessionRevoked(now, userId, "user.blocked");
        }

        return await CommitAsync(transaction, changed, userId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ChangeResult> RecordCredentialResetAsync(Guid userId, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return ChangeResult.Of(ChangeStatus.NotFound);
        }

        var profile = ProfileStore.ToProfile(row);
        if (profile.Version != expectedVersion)
        {
            return Conflict(profile);
        }

        var now = time.GetUtcNow();
        Audit(now, actor, "credentials.reset", userId, null, null);
        SessionRevoked(now, userId, "credentials.reset");
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return new ChangeResult(ChangeStatus.Ok, profile);
    }

    public async Task<QualificationCatalog> GetCatalogAsync(CancellationToken cancellationToken)
    {
        var version = (await db.CatalogState.AsNoTracking().SingleAsync(cancellationToken).ConfigureAwait(false)).Version;
        var tags = await db.Tags.AsNoTracking().OrderBy(t => t.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
        return new QualificationCatalog(version, [.. tags.Select(t => new QualificationTag(t.Code, t.Sensitive))]);
    }

    public async Task<CatalogChangeResult> AddTagAsync(QualificationTag tag, string actor, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        // One catalog change at a time: the version row is a concurrency token, so two parallel additions would otherwise fail one of them.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({CatalogLockKey})", cancellationToken).ConfigureAwait(false);
        if (await db.Tags.AnyAsync(t => t.Code == tag.Code, cancellationToken).ConfigureAwait(false))
        {
            return new CatalogChangeResult(ChangeStatus.CodeExists, Value: tag.Code);
        }

        var now = time.GetUtcNow();
        db.Tags.Add(new TagRow { Code = tag.Code, Sensitive = tag.Sensitive });
        (await db.CatalogState.SingleAsync(cancellationToken).ConfigureAwait(false)).Version++;
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: UniqueViolation })
        {
            db.ChangeTracker.Clear();
            return new CatalogChangeResult(ChangeStatus.CodeExists, Value: tag.Code);
        }

        var catalog = await GetCatalogAsync(cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(IdentityEvents.CatalogChanged(catalog, now), time, "catalog");
        Audit(now, actor, "catalog.tag-added", null, null, new { code = tag.Code, sensitive = tag.Sensitive });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return new CatalogChangeResult(ChangeStatus.Ok, catalog);
    }

    private Task<bool> OtherActiveAdministratorAsync(Guid exceptUserId, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken)
    {
        var roles = administratorRoles.ToArray();
        return db.Users.AsNoTracking().AnyAsync(u => u.UserId != exceptUserId && u.Status == UserStatuses.Active && u.RoleCodes.Any(r => roles.Contains(r)), cancellationToken);
    }

    private async Task<ChangeResult> CommitAsync(Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction, UserProfile changed, Guid userId, CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return new ChangeResult(ChangeStatus.Ok, changed);
        }
        catch (DbUpdateConcurrencyException)
        {
            // A concurrent writer changed the profile after we read it: report the conflict with what is stored now.
            db.ChangeTracker.Clear();
            var current = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
            return current is null ? ChangeResult.Of(ChangeStatus.NotFound) : Conflict(ProfileStore.ToProfile(current));
        }
    }

    private static ChangeResult Conflict(UserProfile current) =>
        new(ChangeStatus.VersionConflict, current, new VersionConflict(current.Version, current.UpdatedAt, current.ChangedBy ?? "system"));

    private void SessionRevoked(DateTimeOffset now, Guid userId, string reasonCode) =>
        db.SecurityEvents.Add(new SecurityEventRow { EventId = Guid.NewGuid(), Time = now, Kind = "session-revoked", UserId = userId, ReasonCode = reasonCode });

    private void Audit(DateTimeOffset now, string actor, string action, Guid? target, object? oldValue, object? newValue) =>
        db.AuditEntries.Add(new AuditRow
        {
            EntryId = Guid.NewGuid(),
            Time = now,
            Actor = actor,
            Action = action,
            TargetUserId = target,
            OldValue = oldValue is null ? null : JsonSerializer.Serialize(oldValue),
            NewValue = newValue is null ? null : JsonSerializer.Serialize(newValue),
        });
}

/// <summary>No appointments exist until Sprint 6 (incident-scoped Team Leader, FR-112), so revoking TL-qualified never warns yet.</summary>
internal sealed class NoAppointments : ITeamLeaderAppointments
{
    public Task<bool> IsAppointedAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(false);
}
