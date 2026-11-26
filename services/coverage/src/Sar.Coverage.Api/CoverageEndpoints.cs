using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Coverage.Infrastructure;

namespace Sar.Coverage.Api;

internal static class CoverageEndpoints
{
    public static IEndpointRouteBuilder MapCoverageEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // GET coverage snapshot (ICD-002 section 4, coverage.v1.yaml).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/coverage-snapshot", GetSnapshotAsync).RequireCapability(Capabilities.C2View);
        return endpoints;
    }

    private static async Task<IResult> GetSnapshotAsync(Guid incidentId, CoverageSnapshotService snapshots, CancellationToken cancellationToken)
    {
        var snapshot = await snapshots.GetAsync(incidentId, cancellationToken).ConfigureAwait(false);
        return snapshot is null ? Problem(404, "incident.not-found") : Results.Json(snapshot, ContractJson.Options);
    }

    private static IResult Problem(int status, string reasonCode)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        return Results.Problem(problem);
    }
}
