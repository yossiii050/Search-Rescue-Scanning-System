using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api;

internal static class OperationsEndpoints
{
    public static IEndpointRouteBuilder MapOperationsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // POST /v1/incidents (ICD-004 section 1.2). The capability scope is the requested mode, which is in the body,
        // so the handler checks the capability itself after parsing (the endpoint only declares it).
        endpoints.MapPost("/v1/incidents", OpenIncidentAsync).DeclareCapability(Capabilities.IncidentsCreate);

        // ICD-004 sections 1.3 and 1.4: simulated participations and their state (capability simulation.manage, scope E).
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/simulated-participations", CreateSimulatedParticipationAsync).DeclareCapability(Capabilities.SimulationManage);
        endpoints.MapPost("/v1/participations/{participationId:guid}/state", ChangeParticipationStateAsync).DeclareCapability(Capabilities.SimulationManage);

        // PUT coverage settings (ICD-004 section 1.6): the capability scope is the incident's mode, known after the lookup.
        endpoints.MapPut("/v1/incidents/{incidentId:guid}/coverage-settings", ChangeCoverageSettingsAsync).DeclareCapability(Capabilities.IncidentsSettingsEdit);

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
            ? result.OutOfRange is null ? Problem(result.Status, result.ReasonCode!) : Problem(result.Status, result.ReasonCode!, ("data", result.OutOfRange))
            : Results.Created($"/v1/incidents/{result.Incident.IncidentId:D}", result.Incident);
    }

    private static async Task<IResult> ChangeCoverageSettingsAsync(
        Guid incidentId,
        HttpContext http,
        IIncidentService incidents,
        Sar.Operations.Incident.Contracts.IIncidentDirectory directory,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsSettingsEdit) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ChangeCoverageSettingsRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsSettingsEdit, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var changedBy = ActorIdentity.Of(http.User) ?? "unknown"; // the token sub, or client:<clientId> for a service client (D11)
        var result = await incidents.ChangeCoverageSettingsAsync(incidentId, request, changedBy, cancellationToken).ConfigureAwait(false);
        if (result.Incident is not null)
        {
            return Results.Json(result.Incident, ContractJson.Options);
        }

        if (result.Conflict is not null)
        {
            return Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
        }

        return result.OutOfRange is not null
            ? Problem(result.Status, result.ReasonCode!, ("data", result.OutOfRange))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> CreateSimulatedParticipationAsync(
        Guid incidentId,
        HttpContext http,
        IParticipationService participations,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CreateSimulatedParticipationRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        // The Exercise Controller holds simulation.manage only for Exercise incidents (scope E, FR-513 AC 1).
        if (CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await participations.CreateSimulatedAsync(incidentId, request, cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> ChangeParticipationStateAsync(
        Guid participationId,
        HttpContext http,
        IParticipationService participations,
        Sar.Operations.Incident.Contracts.IIncidentDirectory incidents,
        CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ChangeParticipationStateRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var info = await participations.FindAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (info is null)
        {
            return Problem(404, ParticipationReasonCodes.NotFound);
        }

        var incident = await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (!info.IsSimulated || incident is null)
        {
            // Participations of real users change state through their own commands (planned, mobile sprint); not in Sprint 2.
            return Problem(403, DenyReasons.CapabilityMissing);
        }

        if (CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var changedBy = ActorIdentity.Of(http.User) ?? "unknown"; // the token sub, or client:<clientId> for a service client (D11)
        return ToResult(await participations.ChangeStateAsync(participationId, request, changedBy, cancellationToken).ConfigureAwait(false));
    }

    private static async Task<T?> ReadAsync<T>(HttpContext http, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            return await http.Request.ReadFromJsonAsync<T>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return null;
        }
    }

    private static IResult ToResult(ParticipationResult result)
    {
        if (result.Participation is not null)
        {
            return result.Status == 201
                ? Results.Created($"/v1/participations/{result.Participation.ParticipationId:D}", result.Participation)
                : Results.Json(result.Participation, ContractJson.Options);
        }

        return result.Conflict is null
            ? Problem(result.Status, result.ReasonCode!)
            : Problem(result.Status, result.ReasonCode!, ("data", result.Conflict));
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

    private static IResult Problem(int status, string reasonCode, params (string Key, object Value)[] extensions)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        foreach (var (key, value) in extensions)
        {
            problem.Extensions[key] = value;
        }

        return Results.Problem(problem);
    }
}
