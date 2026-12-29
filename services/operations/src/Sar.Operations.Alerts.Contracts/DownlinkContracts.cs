using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Operations.Alerts.Contracts;

/// <summary>Codes of the <c>field-notification</c> downlink message (ICD-004 section 1.20; an open catalog).</summary>
public static class FieldNotificationCodes
{
    public const string TeamInvitation = "team-invitation";
    public const string TeamInvitationDeclined = "team-invitation-declined";
    public const string TeamChanged = "team-changed";
    public const string ParticipationReleased = "participation-released";
    public const string AssignmentOffered = "assignment-offered";
    public const string AssignmentEnded = "assignment-ended";
    public const string TaskPartAssigned = "task-part-assigned";
    public const string TaskPartRemoved = "task-part-removed";
    public const string TaskClosed = "task-closed";
    public const string TaskSuspended = "task-suspended";
    public const string TeamWithoutLeader = "team-without-leader";
}

/// <summary>Downlink message types produced by <c>operations</c> (ICD-001 section 4.2).</summary>
public static class DownlinkMessageTypes
{
    public const string CriticalBroadcast = "critical-broadcast";
    public const string Alert = "alert";
    public const string PriorityEventResolved = "priority-event-resolved";
    public const string FieldNotification = "field-notification";
    public const string IncidentDisconnect = "incident-disconnect";
    public const string ParticipationRemoved = "participation-removed";
}

/// <summary>One notification for one participation: a code and the ids it refers to, never text (ADR-0017).</summary>
public sealed record FieldNotification(
    Guid IncidentId,
    Guid ParticipationId,
    string Code,
    Guid? TeamId = null,
    Guid? TaskId = null,
    Guid? AssignmentId = null,
    Guid? InvitationId = null,
    JsonElement? Data = null);

/// <summary>
/// The public interface other modules use to queue messages for the field, inside their own transaction (ADR-0025 rule 12, ADR-0002 rule 3).
/// <paramref name="unitOfWork"/> has an open transaction: the queue row, its contiguous <c>recipientSeq</c>, and the <c>downlink-enqueued</c> event commit with the caller's change.
/// </summary>
public interface IDownlink
{
    /// <summary>Queues a <c>field-notification</c> for a participation (FR-310, FR-313, FR-314, FR-318, FR-412).</summary>
    Task NotifyAsync(DbContext unitOfWork, FieldNotification notification, DateTimeOffset now, CancellationToken cancellationToken);

    Task CheckOutConfirmedAsync(DbContext unitOfWork, Guid incidentId, Guid participationId, Guid eventId, DateTimeOffset now, CancellationToken cancellationToken);

    /// <summary>Tells the device of a removed participation to purge its incident data (FR-319 AC 1, FR-1009). No payload.</summary>
    Task ParticipationRemovedAsync(DbContext unitOfWork, Guid incidentId, Guid participationId, DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>Outcome of a broadcast use case: the broadcast, or a rejection with status and reason code (ICD-004 section 1.19).</summary>
public sealed record BroadcastResult(Broadcast? Broadcast, int Status, string? ReasonCode)
{
    public static BroadcastResult Ok(Broadcast broadcast, int status) => new(broadcast, status, null);

    public static BroadcastResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);
}

/// <summary>Use cases of critical broadcasts that the API exposes (FR-811, ICD-004 section 1.19).</summary>
public interface IBroadcastService
{
    /// <summary>Sends a broadcast; a repeated <c>requestId</c> returns the original.</summary>
    Task<BroadcastResult> SendAsync(Guid incidentId, SendBroadcastRequest request, string actor, CancellationToken cancellationToken);

    Task<BroadcastList> ListAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Broadcasts for the snapshot (ICD-002 section 4, ADR-0025 rule 17).</summary>
public interface IBroadcastSnapshotSource
{
    Task<IReadOnlyList<Broadcast>> GetBroadcastsAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Reason codes of critical broadcasts (ICD-004 section 1.19).</summary>
public static class BroadcastReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string NoRecipients = "broadcast.no-recipients";
    public const string TeamNotFound = "team.not-found";
    public const string IncidentNotOpen = "incident.not-open";
}

/// <summary>Broadcast scopes and templates (ICD-004 section 1.19).</summary>
public static class BroadcastScopes
{
    public const string All = "all";
    public const string Team = "team";
    public const string SearchEndedReturn = "search-ended-return";
}

/// <summary>The <c>broadcastTemplates</c> catalog (ICD-004 section 1.19, FR-811 AC 1).</summary>
public static class BroadcastTemplateCodes
{
    public static readonly IReadOnlyList<string> All = [BroadcastScopes.SearchEndedReturn, "stop-and-hold-position", "return-to-assembly-point"];
}
