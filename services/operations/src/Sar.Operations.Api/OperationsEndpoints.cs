using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.Api;

internal static class OperationsEndpoints
{
    public static IEndpointRouteBuilder MapOperationsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // POST /v1/incidents (ICD-004 section 1.2). The capability scope is the requested mode, which is in the body,
        // so the handler checks the capability itself after parsing (the endpoint only declares it).
        endpoints.MapPost("/v1/incidents", OpenIncidentAsync).DeclareCapability(Capabilities.IncidentsCreate);

        // GET operations snapshot (ICD-002 section 4).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/operations-snapshot", GetSnapshotAsync).RequireCapability(Capabilities.C2View);
        return endpoints;
    }

    private static async Task<IResult> OpenIncidentAsync(HttpContext http, IIncidentService incidents, CancellationToken cancellationToken)
    {
        // 401 or 403 before the body is read; the scoped check follows once the requested mode is known.
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsCreate) is { } early)
        {
            return early;
        }

        OpenIncidentRequest? request;
        try
        {
            request = await http.Request.ReadFromJsonAsync<OpenIncidentRequest>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsCreate, IncidentScope.Of(request.Mode ?? incidents.DefaultMode)) is { } denied)
        {
            return denied;
        }

        var result = await incidents.OpenAsync(request, cancellationToken).ConfigureAwait(false);
        return result.Incident is null
            ? Problem(result.Status, result.ReasonCode!)
            : Results.Created($"/v1/incidents/{result.Incident.IncidentId:D}", result.Incident);
    }

    private static async Task<IResult> GetSnapshotAsync(
        Guid incidentId,
        IIncidentService incidents,
        IEnumerable<IParticipantSnapshotSource> participantSources,
        KernelDbContext kernel,
        CancellationToken cancellationToken)
    {
        // asOfSeq is read first: state read afterwards can only be newer, and live messages are applied idempotently by version.
        var asOfSeq = await OperationsSequence.CurrentAsync(kernel, incidentId, cancellationToken).ConfigureAwait(false);
        var incident = await incidents.GetSummaryAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        var participants = new List<ParticipantSummary>();
        foreach (var source in participantSources)
        {
            participants.AddRange(await source.GetAsync(incidentId, cancellationToken).ConfigureAwait(false));
        }

        return Results.Json(new OperationsSnapshot { AsOfSeq = asOfSeq, Incident = incident, Participants = participants }, ContractJson.Options);
    }

    private static IResult Problem(int status, string reasonCode)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        return Results.Problem(problem);
    }
}
