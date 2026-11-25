namespace Sar.Hosting;

/// <summary>
/// Reason codes the hosting defaults produce on their own (RFC 9457 Problem Details, ADR-0004 rule 7).
/// Codes of a service's own endpoints are defined by that service and listed in its ICD.
/// </summary>
public static class ReasonCodes
{
    /// <summary>An unhandled exception. Details go to the log, never to the response.</summary>
    public const string InternalUnexpected = "internal.unexpected";

    /// <summary>Reason code for a framework-generated status without a service-specific code, for example an unknown route.</summary>
    public static string ForStatus(int status) => $"http.status-{status}";
}
