using System.Text.Json;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Identity.Domain;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using QualificationCatalog = Sar.Identity.Domain.QualificationCatalog;
using UserAuthState = Sar.Contracts.UserAuthState;
using UserContact = Sar.Contracts.UserContact;

namespace Sar.Identity.Application;

/// <summary>
/// The <c>sar.identity.*</c> events (ICD-005 section 2). Every user event carries the full current authorization state of the user, so a
/// consumer that keeps the highest version is correct after any replay (ADR-0019, D8).
/// </summary>
public static class IdentityEvents
{
    public const string Source = "identity";
    public const string UserProvisionedType = "sar.identity.user-provisioned.v1";
    public const string UserRolesChangedType = "sar.identity.user-roles-changed.v1";

    public static UserAuthState AuthState(UserProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        return new UserAuthState
        {
            UserId = profile.UserId,
            Version = profile.Version,
            Status = profile.Status,
            GlobalRoles = profile.RoleCodes,
            QualificationCodes = profile.QualificationCodes,
            TrustLevel = TrustLevels.Derive(profile.QualificationCodes),
            DisplayName = profile.DisplayName,
        };
    }

    public const string UserContactChangedType = "sar.identity-contact.user-contact-changed.v1";

    /// <summary>The user's contact details, on a stream that only <c>operations</c> consumes (ICD-005 section 2.4).</summary>
    public static EventEnvelope UserContactChanged(UserProfile profile, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(profile);
        return new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = UserContactChangedType,
            Source = Source,
            Time = now,
            Data = JsonSerializer.SerializeToElement(new UserContact { UserId = profile.UserId, Version = profile.Version, Phone = profile.Phone }, ContractJson.Options),
        };
    }

    public static EventEnvelope UserProvisioned(UserProfile profile, DateTimeOffset now) => Envelope(UserProvisionedType, profile, now);

    public static EventEnvelope UserRolesChanged(UserProfile profile, DateTimeOffset now) => Envelope(UserRolesChangedType, profile, now);

    public const string UserQualificationsChangedType = "sar.identity.user-qualifications-changed.v1";
    public const string CatalogChangedType = "sar.identity.qualification-catalog-changed.v1";

    /// <summary>The state plus <c>tlQualifiedRevokedWhileAppointed</c> (FR-110 AC 2).</summary>
    public static EventEnvelope UserQualificationsChanged(UserProfile profile, DateTimeOffset now, bool tlQualifiedRevokedWhileAppointed)
    {
        var data = JsonSerializer.SerializeToNode(AuthState(profile), ContractJson.Options)!.AsObject();
        data["tlQualifiedRevokedWhileAppointed"] = tlQualifiedRevokedWhileAppointed;
        return new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = UserQualificationsChangedType,
            Source = Source,
            Time = now,
            Data = JsonSerializer.SerializeToElement(data),
        };
    }

    public static EventEnvelope UserBlocked(UserProfile profile, DateTimeOffset now) => Envelope("sar.identity.user-blocked.v1", profile, now);

    public static EventEnvelope UserUnblocked(UserProfile profile, DateTimeOffset now) => Envelope("sar.identity.user-unblocked.v1", profile, now);

    /// <summary>The whole catalog with its version (ICD-005 section 2.3).</summary>
    public static EventEnvelope CatalogChanged(QualificationCatalog catalog, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = CatalogChangedType,
        Source = Source,
        Time = now,
        Data = JsonSerializer.SerializeToElement(ToContract(catalog), ContractJson.Options),
    };

    public static Sar.Contracts.QualificationCatalog ToContract(QualificationCatalog catalog) => new()
    {
        Version = catalog.Version,
        Tags = [.. catalog.Tags.Select(t => new Sar.Contracts.QualificationTag { Code = t.Code, Sensitive = t.Sensitive })],
    };

    private static EventEnvelope Envelope(string type, UserProfile profile, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = Source,
        Time = now,
        Data = JsonSerializer.SerializeToElement(AuthState(profile), ContractJson.Options),
    };
}
