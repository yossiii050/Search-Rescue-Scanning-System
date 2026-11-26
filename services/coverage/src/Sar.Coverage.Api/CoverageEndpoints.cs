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

        // GET raw tracks (ICD-002 section 4.2, FR-611, coverage.v1.yaml).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/tracks", GetTracksAsync).RequireCapability(Capabilities.C2View);
        return endpoints;
    }

    private static async Task<IResult> GetTracksAsync(Guid incidentId, HttpContext http, TracksService tracks, CancellationToken cancellationToken)
    {
        // participationId is repeatable; fromTime is any RFC 3339 time (the server reads it leniently, ICD README "Time").
        var participationIds = new List<Guid>();
        foreach (var value in http.Request.Query["participationId"])
        {
            if (!Guid.TryParse(value, out var id))
            {
                return Problem(400, "request.schema-invalid");
            }

            participationIds.Add(id);
        }

        DateTimeOffset? fromTime = null;
        if (http.Request.Query.TryGetValue("fromTime", out var raw) && raw.Count > 0)
        {
            if (!DateTimeOffset.TryParse(raw[0], System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed) || !raw[0]!.Contains('T', StringComparison.Ordinal))
            {
                return Problem(400, "request.schema-invalid");
            }

            fromTime = new DateTimeOffset(parsed.UtcTicks - (parsed.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
        }

        var result = await tracks.GetAsync(incidentId, participationIds, fromTime, cancellationToken).ConfigureAwait(false);
        return result is null ? Problem(404, "incident.not-found") : Results.Json(result, ContractJson.Options);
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
