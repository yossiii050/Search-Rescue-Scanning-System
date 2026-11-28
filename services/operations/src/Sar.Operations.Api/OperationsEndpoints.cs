using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Operations.EventLog.Contracts;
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

        // Sprint 5 (ICD-004 v0.4 section 1.8): list, lookup, edit, search area, catalogs.
        endpoints.MapGet("/v1/incidents", ListIncidentsAsync).RequireCapability(Capabilities.IncidentsView);
        endpoints.MapGet("/v1/incidents/{incidentId:guid}", GetIncidentAsync).RequireCapability(Capabilities.IncidentsView);
        endpoints.MapPatch("/v1/incidents/{incidentId:guid}", EditIncidentAsync).DeclareCapability(Capabilities.IncidentsEdit);
        endpoints.MapPut("/v1/incidents/{incidentId:guid}/search-area", ChangeSearchAreaAsync).DeclareCapability(Capabilities.IncidentsSearchareaEdit);
        endpoints.MapGet("/v1/catalogs", GetCatalogs).RequireCapability(Capabilities.C2View);

        // Reference points (ICD-004 section 1.9): the capability scope is the incident's mode, known after the lookup.
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/reference-points", AddReferencePointAsync).DeclareCapability(Capabilities.IncidentsRefpointsManage);
        endpoints.MapPatch("/v1/reference-points/{referencePointId:guid}", EditReferencePointAsync).DeclareCapability(Capabilities.IncidentsRefpointsManage);

        // ICD-004 sections 1.3 and 1.4: simulated participations and their state (capability simulation.manage, scope E).
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/simulated-participations", CreateSimulatedParticipationAsync).DeclareCapability(Capabilities.SimulationManage);
        endpoints.MapPost("/v1/participations/{participationId:guid}/state", ChangeParticipationStateAsync).DeclareCapability(Capabilities.SimulationManage);

        // PUT coverage settings (ICD-004 section 1.6): the capability scope is the incident's mode, known after the lookup.
        endpoints.MapPut("/v1/incidents/{incidentId:guid}/coverage-settings", ChangeCoverageSettingsAsync).DeclareCapability(Capabilities.IncidentsSettingsEdit);

        // GET operations snapshot (ICD-002 section 4).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/operations-snapshot", GetSnapshotAsync).RequireCapability(Capabilities.C2View);

        // Event log (ICD-004 section 1.12, ADR-0021): read, manual entry, correction. Nothing edits or deletes an entry (FR-904 AC 1).
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/log", GetLogAsync).RequireCapability(Capabilities.LogView);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/log", AddLogEntryAsync).RequireCapability(Capabilities.LogWrite);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/log/{entryId:guid}/corrections", CorrectLogEntryAsync).RequireCapability(Capabilities.LogWrite);
        return endpoints;
    }

    private static async Task<IResult> GetLogAsync(Guid incidentId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        if (!TryParseTime(q["from"], out var from) || !TryParseTime(q["to"], out var to)
            || !TryParseLong(q["beforeSeq"], 1, long.MaxValue, out var before) || !TryParseLong(q["limit"], 1, 200, out var limit))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var query = new LogQuery([.. q["type"].Where(t => !string.IsNullOrWhiteSpace(t)).Select(t => t!)], q["actor"].FirstOrDefault(), from, to, before, (int)(limit ?? 100));
        return ToResult(await log.GetPageAsync(incidentId, query, cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> AddLogEntryAsync(Guid incidentId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var request = await ReadAsync<CreateLogEntryRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var actor = ActorIdentity.Of(http.User) ?? "unknown";
        return ToResult(await log.AddManualAsync(incidentId, request, actor, cancellationToken).ConfigureAwait(false), $"/v1/incidents/{incidentId:D}/log");
    }

    private static async Task<IResult> CorrectLogEntryAsync(Guid incidentId, Guid entryId, HttpContext http, IEventLogService log, CancellationToken cancellationToken)
    {
        var request = await ReadAsync<CorrectLogEntryRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var actor = ActorIdentity.Of(http.User) ?? "unknown";
        return ToResult(await log.CorrectAsync(incidentId, entryId, request, actor, cancellationToken).ConfigureAwait(false), $"/v1/incidents/{incidentId:D}/log");
    }

    private static IResult ToResult<T>(LogResult<T> result, string? createdAt = null) where T : class =>
        result.Value is null
            ? Problem(result.Status, result.ReasonCode!)
            : result.Status == 201 ? Results.Created(createdAt, result.Value) : Results.Json(result.Value, ContractJson.Options);

    private static bool TryParseTime(string? text, out DateTimeOffset? value)
    {
        value = null;
        if (string.IsNullOrEmpty(text))
        {
            return true;
        }

        if (!DateTimeOffset.TryParse(text, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed))
        {
            return false;
        }

        value = parsed;
        return true;
    }

    private static bool TryParseLong(string? text, long min, long max, out long? value)
    {
        value = null;
        if (string.IsNullOrEmpty(text))
        {
            return true;
        }

        if (!long.TryParse(text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var parsed) || parsed < min || parsed > max)
        {
            return false;
        }

        value = parsed;
        return true;
    }

    private static async Task<IResult> ListIncidentsAsync(
        HttpContext http, IIncidentService incidents, IParticipationCounts counts, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        var state = q["state"].FirstOrDefault();
        var limitText = q["limit"].FirstOrDefault();
        var limit = 50;
        if ((state is not null and not "open" and not "closed")
            || (limitText is not null && (!int.TryParse(limitText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 100)))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var page = await incidents.ListAsync(state, q["cursor"].FirstOrDefault(), limit, cancellationToken).ConfigureAwait(false);
        if (page is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var active = await counts.CountActiveAsync([.. page.Items.Select(i => i.Incident.IncidentId)], cancellationToken).ConfigureAwait(false);
        var items = page.Items.Select(i => i with { ActiveParticipantCount = active.GetValueOrDefault(i.Incident.IncidentId) }).ToList();
        return Results.Json(new IncidentListPage { Items = items, NextCursor = page.NextCursor }, ContractJson.Options);
    }

    private static async Task<IResult> GetIncidentAsync(Guid incidentId, IIncidentService incidents, IParticipationCounts counts, CancellationToken cancellationToken)
    {
        var item = await incidents.GetAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (item is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        var active = await counts.CountActiveAsync([incidentId], cancellationToken).ConfigureAwait(false);
        return Results.Json(item with { ActiveParticipantCount = active.GetValueOrDefault(incidentId) }, ContractJson.Options);
    }

    private static IResult GetCatalogs(IIncidentService incidents) =>
        Results.Json(incidents.GetCatalogs() with { LogEntryTypes = [.. LogEntryTypes.All] }, ContractJson.Options);

    private static async Task<IResult> AddReferencePointAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsRefpointsManage) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<CreateReferencePointRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsRefpointsManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await incidents.AddReferencePointAsync(incidentId, request, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false));
    }

    private static async Task<IResult> EditReferencePointAsync(
        Guid referencePointId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsRefpointsManage) is { } early)
        {
            return early;
        }

        JsonElement body;
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: cancellationToken).ConfigureAwait(false);
            body = document.RootElement.Clone();
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        var incident = await directory.FindByReferencePointAsync(referencePointId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, "reference-point.not-found");
        }

        if (CapabilityGuard.Check(http, Capabilities.IncidentsRefpointsManage, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        return ToResult(await incidents.EditReferencePointAsync(referencePointId, body, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false));
    }

    private static IResult ToResult(ReferencePointResult result)
    {
        if (result.Point is not null)
        {
            return result.Status == 201
                ? Results.Created($"/v1/reference-points/{result.Point.ReferencePointId:D}", result.Point)
                : Results.Json(result.Point, ContractJson.Options);
        }

        return result.Conflict is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> EditIncidentAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsEdit) is { } early)
        {
            return early;
        }

        // The mode is never editable (FR-202 AC 2) and unknown fields are refused: a body naming `mode` is a schema error.
        var request = await ReadStrictAsync<EditIncidentRequest>(http, ["name", "type", "sensitivity", "expectedVersion"], cancellationToken).ConfigureAwait(false);
        if (request is null || (request.Name is null && request.Type is null && request.Sensitivity is null))
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsEdit,
            actor => incidents.EditAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IResult> ChangeSearchAreaAsync(
        Guid incidentId, HttpContext http, IIncidentService incidents, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.IncidentsSearchareaEdit) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<ChangeSearchAreaRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request?.Shape is null)
        {
            return Problem(400, IncidentReasonCodes.SchemaInvalid);
        }

        return await ChangeIncidentAsync(incidentId, http, directory, Capabilities.IncidentsSearchareaEdit,
            actor => incidents.ChangeSearchAreaAsync(incidentId, request, actor, cancellationToken), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Common tail of the incident changes: 404, then the capability in the incident's mode scope, then the change and its answer.</summary>
    private static async Task<IResult> ChangeIncidentAsync(
        Guid incidentId, HttpContext http, Sar.Operations.Incident.Contracts.IIncidentDirectory directory, string capability,
        Func<string, Task<IncidentChangeResult>> change, CancellationToken cancellationToken)
    {
        var incident = await directory.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var result = await change(ActorIdentity.Of(http.User) ?? "unknown").ConfigureAwait(false);
        if (result.Incident is not null)
        {
            return Results.Json(result.Incident, ContractJson.Options);
        }

        return result.Conflict is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : Problem(result.Status, result.ReasonCode!);
    }

    /// <summary>Reads a JSON object body and rejects any property outside <paramref name="allowed"/> (null when malformed or when a property is not allowed).</summary>
    private static async Task<T?> ReadStrictAsync<T>(HttpContext http, string[] allowed, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            using var document = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: cancellationToken).ConfigureAwait(false);
            if (document.RootElement.ValueKind != JsonValueKind.Object || document.RootElement.EnumerateObject().Any(p => !allowed.Contains(p.Name, StringComparer.Ordinal)))
            {
                return null;
            }

            return document.RootElement.Deserialize<T>(ContractJson.Options);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return null;
        }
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

        var result = await incidents.OpenAsync(request, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false);
        return result.Incident is null
            ? result.UnknownCode is not null ? Problem(result.Status, result.ReasonCode!, ("data", result.UnknownCode))
            : result.OutOfRange is null ? Problem(result.Status, result.ReasonCode!) : Problem(result.Status, result.ReasonCode!, ("data", result.OutOfRange))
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

        var referencePoints = await incidents.GetReferencePointsAsync(incidentId, cancellationToken).ConfigureAwait(false);
        return Results.Json(new OperationsSnapshot { AsOfSeq = asOfSeq, Incident = incident, Participants = participants, ReferencePoints = referencePoints }, ContractJson.Options);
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
