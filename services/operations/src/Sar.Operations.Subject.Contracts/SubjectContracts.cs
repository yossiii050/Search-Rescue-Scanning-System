using System.Text.Json;
using Sar.Contracts;
using SubjectModel = Sar.Contracts.Subject;

namespace Sar.Operations.Subject.Contracts;

/// <summary>
/// The caller's visibility of subject fields (FR-1001, ADR-0022 rule 10): <see cref="Extended"/> holds <c>subjects.view.extended</c> (otherwise the basic tier),
/// <see cref="C2"/> holds <c>c2.view</c> and so sees the resolution and <c>allSubjectsResolved</c> (A-SRS-18).
/// </summary>
public sealed record SubjectViewer(bool Extended, bool C2)
{
    /// <summary>The tier of bus events: they go to services and to C2 connections only (ADR-0022 rule 10).</summary>
    public static SubjectViewer Service { get; } = new(true, true);
}

/// <summary>Outcome of a subject command: the subject at the caller's tier, or a rejection (ICD-004 sections 1.10, 1.13).</summary>
public sealed record SubjectResult(
    SubjectModel? Subject,
    int Status,
    string? ReasonCode,
    VersionConflictData? Conflict = null,
    CatalogUnknownCodeData? UnknownCode = null)
{
    public static SubjectResult Ok(SubjectModel subject, int status = 200) => new(subject, status, null);

    public static SubjectResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);

    public static SubjectResult VersionConflict(VersionConflictData conflict) => new(null, 409, SubjectReasonCodes.VersionConflict, conflict);

    public static SubjectResult CodeUnknown(string field, string value) =>
        new(null, 422, SubjectReasonCodes.CatalogUnknownCode, null, new CatalogUnknownCodeData { Field = field, Value = value });
}

/// <summary>A stored photo (JPEG) with its version, the <c>ETag</c> of the download.</summary>
public sealed record SubjectPhoto(byte[] Data, long Version);

/// <summary>Use cases of the Subject module that the API exposes (ICD-004 section 1.10).</summary>
public interface ISubjectService
{
    /// <summary>The incident of a subject (for the capability scope of a command on it), or null.</summary>
    Task<Guid?> FindIncidentAsync(Guid subjectId, CancellationToken cancellationToken);

    /// <summary>The subjects of an incident at the viewer's tier, and whether all of them are resolved (only for <see cref="SubjectViewer.C2"/>).</summary>
    Task<(IReadOnlyList<SubjectModel> Items, bool? AllResolved)> ListAsync(Guid incidentId, SubjectViewer viewer, CancellationToken cancellationToken);

    Task<SubjectResult> AddAsync(Guid incidentId, CreateSubjectRequest request, string actor, SubjectViewer viewer, CancellationToken cancellationToken);

    /// <summary>Edits non-sensitive fields; <paramref name="body"/> is the raw request, where <c>null</c> clears an optional field.</summary>
    Task<SubjectResult> EditAsync(Guid subjectId, JsonElement body, string actor, SubjectViewer viewer, CancellationToken cancellationToken);

    Task<SubjectResult> ResolveAsync(Guid subjectId, ResolveSubjectRequest request, string actor, SubjectViewer viewer, CancellationToken cancellationToken);

    /// <summary>Stores the photo after validating and re-encoding it (ADR-0022 rules 11-12).</summary>
    Task<SubjectResult> PutPhotoAsync(Guid subjectId, byte[] image, string contentType, string actor, SubjectViewer viewer, CancellationToken cancellationToken);

    Task<SubjectResult> DeletePhotoAsync(Guid subjectId, string actor, SubjectViewer viewer, CancellationToken cancellationToken);

    Task<SubjectPhoto?> GetPhotoAsync(Guid subjectId, CancellationToken cancellationToken);
}

/// <summary>Limits the API enforces before the service sees the body.</summary>
public static class SubjectLimits
{
    /// <summary>Largest accepted photo (ADR-0022 rule 12).</summary>
    public const int MaxPhotoBytes = 5 * 1024 * 1024;
}

/// <summary>Reason codes of the Subject module (ICD-004 sections 1.10, 1.13).</summary>
public static class SubjectReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string IncidentNotFound = "incident.not-found";
    public const string IncidentNotOpen = "incident.not-open";
    public const string SubjectNotFound = "subject.not-found";
    public const string PhotoNotFound = "photo.not-found";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string CatalogUnknownCode = "catalog.unknown-code";
    public const string LimitReached = "subjects.limit-reached";
    public const string AlreadyResolved = "subject.already-resolved";
    public const string OutcomeTextRequired = "subject.outcome-text-required";
    public const string PhotoTooLarge = "photo.too-large";
    public const string PhotoUnsupportedType = "photo.unsupported-type";
    public const string PhotoUndecodable = "photo.undecodable";
}
