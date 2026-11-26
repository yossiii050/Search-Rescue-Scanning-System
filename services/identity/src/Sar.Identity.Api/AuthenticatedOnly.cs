namespace Sar.Identity.Api;

/// <summary>
/// Endpoint metadata for the one kind of endpoint that needs a caller but no capability: <c>GET /v1/me</c> (ICD-005 section 1.1), which also
/// provisions the profile of a user who has none. The route-table test lists every other endpoint with a capability (ADR-0013).
/// </summary>
internal sealed record AuthenticatedOnly;
