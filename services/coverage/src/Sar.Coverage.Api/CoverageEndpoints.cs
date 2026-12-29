using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Coverage.Infrastructure;

namespace Sar.Coverage.Api;

internal static class CoverageEndpoints
{
    // A date-time needs the offset (Z or +hh:mm): the framework would accept a time without one.
    private static readonly System.Text.RegularExpressions.Regex Rfc3339 = new(
        @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$",
        System.Text.RegularExpressions.RegexOptions.CultureInvariant | System.Text.RegularExpressions.RegexOptions.ExplicitCapture,
        TimeSpan.FromSeconds(1));

    public static IEndpointRouteBuilder MapCoverageEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // GET coverage snapshot (ICD-002 section 4, coverage.v1.yaml).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/coverage-snapshot", GetSnapshotAsync).RequireCapability(Capabilities.C2View);

        // GET raw tracks (ICD-002 section 4.2, FR-611, coverage.v1.yaml).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/tracks", GetTracksAsync).RequireCapability(Capabilities.C2View);

        // GET own coverage of a field device (ICD-002 section 4.3, FR-613, coverage.v1.yaml); ownership is checked by the service.
        endpoints.MapGet("/v1/field/participations/{participationId:guid}/coverage", GetOwnAsync).RequireCapability(Capabilities.IncidentsJoin);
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
        if (http.Request.Query.TryGetValue("fromTime", out var raw))
        {
            // One RFC 3339 date-time in any precision and offset (the TimeInput rule of the ICD README); a repeated, empty, or other form is invalid.
            if (raw.Count != 1 || !Rfc3339.IsMatch(raw[0]!) || !DateTimeOffset.TryParse(raw[0], System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed))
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

    private static async Task<IResult> GetOwnAsync(Guid participationId, HttpContext http, OwnCoverageService own, CancellationToken cancellationToken)
    {
        var result = await own.GetAsync(participationId, http.User.Identity?.Name, cancellationToken).ConfigureAwait(false);
        return result.Coverage is { } coverage ? Results.Json(coverage, ContractJson.Options) : Problem(result.Status, result.ReasonCode!);
    }

    private static IResult Problem(int status, string reasonCode)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        return Results.Problem(problem);
    }
}
