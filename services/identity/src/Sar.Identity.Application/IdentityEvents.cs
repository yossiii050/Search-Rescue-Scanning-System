using System.Text.Json;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Identity.Domain;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using UserAuthState = Sar.Contracts.UserAuthState;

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

    public static EventEnvelope UserProvisioned(UserProfile profile, DateTimeOffset now) => Envelope(UserProvisionedType, profile, now);

    public static EventEnvelope UserRolesChanged(UserProfile profile, DateTimeOffset now) => Envelope(UserRolesChangedType, profile, now);

    private static EventEnvelope Envelope(string type, UserProfile profile, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = Source,
        Time = now,
        Data = JsonSerializer.SerializeToElement(AuthState(profile), ContractJson.Options),
    };
}
