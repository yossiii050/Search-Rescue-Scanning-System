using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>A page of results and the cursor of the next page (absent on the last).</summary>
public sealed record Page<T>(IReadOnlyList<T> Items, string? NextCursor);

/// <summary>One administrative audit entry (FR-115). Values are JSON text of what changed; never a credential.</summary>
public sealed record AuditRecord(Guid EntryId, DateTimeOffset Time, string Actor, string Action, Guid? TargetUserId, string? OldValue, string? NewValue);

public sealed record AuditFilter(string? ActorId, Guid? TargetId, DateTimeOffset? From, DateTimeOffset? To);

/// <summary>The cursor of a page request is not one this service issued (answered as <c>request.schema-invalid</c>).</summary>
public sealed class InvalidCursorException : Exception
{
    public InvalidCursorException()
        : base("The cursor is not valid.")
    {
    }

    public InvalidCursorException(string message)
        : base(message)
    {
    }

    public InvalidCursorException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}

/// <summary>One record of the security event log (NFR-605, ADR-0019 rule 9). Never holds a credential, a token, or free text.</summary>
public sealed record SecurityEventRecord(Guid EventId, DateTimeOffset Time, string Kind, Guid? UserId, string? ClientId, string? SourceAddress, string? ReasonCode, string? ExternalId = null);

public sealed record SecurityEventFilter(Guid? UserId, string? Kind, DateTimeOffset? From, DateTimeOffset? To);

/// <summary>Read side of the administration view (FR-114) and the audit trail (FR-115). Read-only projections.</summary>
public interface IAdministrationQueries
{
    /// <summary>Users whose display name or phone contains <paramref name="query"/> (substring, case-insensitive), optionally of one status, oldest registration first.</summary>
    Task<Page<UserProfile>> SearchUsersAsync(string? query, string? status, string? cursor, int limit, CancellationToken cancellationToken);

    /// <summary>Security events, newest first (NFR-605).</summary>
    Task<Page<SecurityEventRecord>> ListSecurityEventsAsync(SecurityEventFilter filter, string? cursor, int limit, CancellationToken cancellationToken);

    /// <summary>Audit entries, newest first.</summary>
    Task<Page<AuditRecord>> ListAuditAsync(AuditFilter filter, string? cursor, int limit, CancellationToken cancellationToken);
}
