namespace Sar.Identity.Api;

/// <summary>Reason codes of the <c>identity</c> API (ICD-005 section 1.9). Display text never appears in a response (ADR-0004 rule 7).</summary>
public static class IdentityReasonCodes
{
    public const string Unauthenticated = "auth.unauthenticated";
    public const string UserBlocked = "auth.user-blocked";
    public const string UserNotFound = "user.not-found";
    public const string RequestSchemaInvalid = "request.schema-invalid";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string LastAdministrator = "roles.last-admin";
    public const string UnknownRole = "roles.unknown-code";
    public const string UnknownQualification = "qualifications.unknown-code";
    public const string QualificationCodeExists = "qualifications.code-exists";
    public const string KeycloakUnavailable = "identity.keycloak-unavailable";
}
