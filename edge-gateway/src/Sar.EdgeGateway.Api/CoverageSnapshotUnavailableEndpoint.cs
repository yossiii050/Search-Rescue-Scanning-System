namespace Sar.EdgeGateway.Api;

/// <summary>
/// Returns HTTP 503 Problem Details with <c>reasonCode</c> <c>stream.unavailable</c> for the
/// coverage snapshot until Sprint 3 implements the <c>coverage</c> service (ICD-002 section 1.1 rule 4).
/// </summary>
internal static class CoverageSnapshotUnavailableEndpoint
{
    public const string StreamUnavailableReasonCode = "stream.unavailable";

    public static IEndpointRouteBuilder MapCoverageSnapshotUnavailable(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/v1/c2/incidents/{incidentId}/coverage-snapshot", () =>
            Results.Problem(
                statusCode: StatusCodes.Status503ServiceUnavailable,
                extensions: new Dictionary<string, object?>
                {
                    ["reasonCode"] = StreamUnavailableReasonCode,
                }))
            .RequireCors(EdgeGatewayCorsExtensions.PolicyName);

        return endpoints;
    }
}
