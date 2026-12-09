using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Api;

internal static class TelemetryEndpoints
{
    private const int MaxBodyBytes = 2_000_000;

    public static IEndpointRouteBuilder MapTelemetryEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // POST /v1/telemetry/batches (ICD-001 section 2). Who may upload depends on the participation (owner with scan.operate, or the
        // simulator for a simulated participation of an Exercise incident), so the handler checks after it has read the batch.
        endpoints.MapPost("/v1/telemetry/batches", UploadBatchAsync)
            .DeclareCapability(Capabilities.ScanOperate)
            .DeclareCapability(Capabilities.SimulationManage);

        // Priority channel and downlink (ICD-001 sections 3 and 4): the same callers as the routine upload, checked against the participation.
        endpoints.MapPost("/v1/telemetry/priority-events", UploadPriorityEventAsync)
            .DeclareCapability(Capabilities.ScanOperate)
            .DeclareCapability(Capabilities.SimulationManage);
        endpoints.MapGet("/v1/telemetry/downlink", PullDownlinkAsync)
            .DeclareCapability(Capabilities.ScanOperate)
            .DeclareCapability(Capabilities.SimulationManage);
        endpoints.MapPost("/v1/telemetry/downlink/ack", AcknowledgeDownlinkAsync)
            .DeclareCapability(Capabilities.ScanOperate)
            .DeclareCapability(Capabilities.SimulationManage);

        // GET telemetry snapshot (ICD-002 section 4).
        endpoints.MapGet("/v1/c2/incidents/{incidentId:guid}/telemetry-snapshot", GetSnapshotAsync).RequireCapability(Capabilities.C2View);
        return endpoints;
    }

    private static async Task<IResult> GetSnapshotAsync(Guid incidentId, ITelemetrySnapshot snapshots, CancellationToken cancellationToken)
    {
        var snapshot = await snapshots.GetAsync(incidentId, cancellationToken).ConfigureAwait(false);
        return snapshot is null ? Problem(404, "incident.not-found") : Results.Json(snapshot, ContractJson.Options);
    }

    private static async Task<IResult> UploadBatchAsync(
        HttpContext http,
        ITelemetryReadModel readModel,
        IBatchIngestion ingestion,
        ICapabilityEvaluator evaluator,
        IOptions<IngestionOptions> options,
        CancellationToken cancellationToken)
    {
        // 401, then 403 when the caller can upload for nobody (no scan.operate and no simulation.manage in any scope), before the body is read.
        if (!HoldsAnyUploadCapability(http, evaluator))
        {
            return CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.None) ?? Problem(403, DenyReasons.CapabilityMissing);
        }

        var body = await ReadBodyAsync(http, cancellationToken).ConfigureAwait(false);
        if (body.Error is { } readError)
        {
            return readError;
        }

        // ICD-001 section 2.1: at most 500 reports per batch; section 2.6: 413 batch.too-large.
        if (body.Json!["reports"] is JsonArray reports && reports.Count > options.Value.MaxReportsPerBatch)
        {
            return Problem(413, TelemetryReasonCodes.BatchTooLarge);
        }

        // A schema violation rejects the whole batch (ICD-001 section 2.3 rule 2).
        if (!ContractValidator.IsValidLocationBatch(body.Json))
        {
            return Problem(400, TelemetryReasonCodes.BatchSchemaInvalid);
        }

        var batch = body.Json.Deserialize<LocationBatch>(ContractJson.Options);
        if (batch is null)
        {
            return Problem(400, TelemetryReasonCodes.BatchSchemaInvalid);
        }

        var participation = await readModel.FindParticipationAsync(batch.ParticipationId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            // Eventually consistent read model (ICD-001 section 2.3 rule 3 without a call to operations): retry shortly (OQ-019).
            return Problem(404, TelemetryReasonCodes.ParticipationNotFound);
        }

        var incident = await readModel.FindIncidentAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false);
        if (Authorize(http, participation, incident) is { } denied)
        {
            return denied;
        }

        var settings = await readModel.GetSettingsAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false);
        try
        {
            var result = await ingestion.IngestAsync(batch, participation, incident, settings, cancellationToken).ConfigureAwait(false);
            return Results.Json(result, ContractJson.Options);
        }
        catch (BatchIdConflictException)
        {
            return Problem(409, TelemetryReasonCodes.BatchIdConflict);
        }
    }

    private static async Task<IResult> UploadPriorityEventAsync(
        HttpContext http,
        ITelemetryReadModel readModel,
        IPriorityIngestion ingestion,
        ICapabilityEvaluator evaluator,
        CancellationToken cancellationToken)
    {
        if (!HoldsAnyUploadCapability(http, evaluator))
        {
            return CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.None) ?? Problem(403, DenyReasons.CapabilityMissing);
        }

        var body = await ReadBodyAsync(http, cancellationToken, TelemetryReasonCodes.EventSchemaInvalid).ConfigureAwait(false);
        if (body.Error is { } readError)
        {
            return readError;
        }

        if (!ContractValidator.IsValidPriorityEvent(body.Json!) || ReadPriorityEvent(body.Json!) is not { } input)
        {
            return Problem(400, TelemetryReasonCodes.EventSchemaInvalid);
        }

        var resolved = await ResolveAsync(http, readModel, input.ParticipationId, cancellationToken).ConfigureAwait(false);
        if (resolved.Denied is { } denied)
        {
            return denied;
        }

        var settings = await readModel.GetSettingsAsync(resolved.Participation!.IncidentId, cancellationToken).ConfigureAwait(false);
        try
        {
            var result = await ingestion.IngestAsync(input, resolved.Participation, settings, cancellationToken).ConfigureAwait(false);
            return Results.Json(result, ContractJson.Options, statusCode: StatusCodes.Status202Accepted);
        }
        catch (EventIdConflictException)
        {
            return Problem(409, TelemetryReasonCodes.EventIdConflict);
        }
    }

    private static async Task<IResult> PullDownlinkAsync(
        HttpContext http,
        Guid? participationId,
        long? afterSeq,
        ITelemetryReadModel readModel,
        IDownlinkStore store,
        ICapabilityEvaluator evaluator,
        IOptions<TelemetryDefaultsOptions> defaults,
        CancellationToken cancellationToken)
    {
        if (!HoldsAnyUploadCapability(http, evaluator))
        {
            return CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.None) ?? Problem(403, DenyReasons.CapabilityMissing);
        }

        // Bound as optional so that the capability check above (401, 403) comes before a missing parameter (400).
        if (participationId is not { } id || afterSeq is < 0)
        {
            return Problem(400, TelemetryReasonCodes.DownlinkAckInvalid);
        }

        var resolved = await ResolveAsync(http, readModel, id, cancellationToken).ConfigureAwait(false);
        if (resolved.Denied is { } denied)
        {
            return denied;
        }

        var messages = await store.PendingAsync(id, afterSeq, cancellationToken).ConfigureAwait(false);
        return Results.Json(DownlinkResponse.Create(resolved.Participation!, resolved.Incident, defaults.Value.ToSettings(), messages), ContractJson.Options);
    }

    private static async Task<IResult> AcknowledgeDownlinkAsync(
        HttpContext http,
        ITelemetryReadModel readModel,
        IDownlinkStore store,
        ICapabilityEvaluator evaluator,
        CancellationToken cancellationToken)
    {
        if (!HoldsAnyUploadCapability(http, evaluator))
        {
            return CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.None) ?? Problem(403, DenyReasons.CapabilityMissing);
        }

        var body = await ReadBodyAsync(http, cancellationToken, TelemetryReasonCodes.DownlinkAckInvalid).ConfigureAwait(false);
        if (body.Error is { } readError)
        {
            return readError;
        }

        var ack = ContractValidator.IsValidDownlinkAck(body.Json!) ? body.Json!.Deserialize<DownlinkAck>(ContractJson.Options) : null;
        if (ack is null)
        {
            return Problem(400, TelemetryReasonCodes.DownlinkAckInvalid);
        }

        var resolved = await ResolveAsync(http, readModel, ack.ParticipationId, cancellationToken).ConfigureAwait(false);
        if (resolved.Denied is { } denied)
        {
            return denied;
        }

        try
        {
            await store.AcknowledgeAsync(ack, resolved.Participation!.IncidentId, cancellationToken).ConfigureAwait(false);
            return Results.NoContent();
        }
        catch (DownlinkAckException)
        {
            return Problem(400, TelemetryReasonCodes.DownlinkAckInvalid);
        }
    }

    /// <summary>The participation of the request, authorized like a routine upload (ICD-001 section 2.3 rules 1 and 3).</summary>
    private static async Task<(ParticipationReadModel? Participation, IncidentReadModel? Incident, IResult? Denied)> ResolveAsync(
        HttpContext http,
        ITelemetryReadModel readModel,
        Guid participationId,
        CancellationToken cancellationToken)
    {
        var participation = await readModel.FindParticipationAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            return (null, null, Problem(404, TelemetryReasonCodes.ParticipationNotFound));
        }

        var incident = await readModel.FindIncidentAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false);
        return (participation, incident, Authorize(http, participation, incident));
    }

    /// <summary>Reads a schema-valid priority event; the type-specific payload is kept as sent.</summary>
    private static PriorityEventInput? ReadPriorityEvent(JsonNode body)
    {
        try
        {
            return new PriorityEventInput(
                body["eventId"]!.GetValue<Guid>(),
                body["participationId"]!.GetValue<Guid>(),
                body["sourceId"]!.GetValue<string>(),
                body["sourceType"]!.GetValue<string>(),
                body["deviceTime"].Deserialize<DateTimeOffset>(ContractJson.Options),
                body["position"] is { } position ? position.Deserialize<PriorityPosition>(ContractJson.Options) : null,
                body["batteryPct"]?.GetValue<double>(),
                body["type"]!.GetValue<string>(),
                body["payload"] is { } payload ? payload.Deserialize<JsonElement>() : null);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or FormatException or NullReferenceException)
        {
            return null;
        }
    }

    private static bool HoldsAnyUploadCapability(HttpContext http, ICapabilityEvaluator evaluator)
    {
        foreach (var capability in new[] { Capabilities.ScanOperate, Capabilities.SimulationManage })
        {
            if (evaluator.Evaluate(http.User, capability, IncidentScope.None).Granted || evaluator.Evaluate(http.User, capability, IncidentScope.Of("exercise")).Granted)
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// ICD-001 section 2.3 rule 1: a simulated participation is uploaded for by the simulator (simulation.manage, Exercise incidents only, scope E);
    /// any other participation by its owner with scan.operate.
    /// </summary>
    private static IResult? Authorize(HttpContext http, ParticipationReadModel participation, IncidentReadModel? incident)
    {
        if (participation.IsSimulated)
        {
            return CapabilityGuard.Check(http, Capabilities.SimulationManage, IncidentScope.Of(incident?.Mode));
        }

        if (CapabilityGuard.Check(http, Capabilities.ScanOperate, IncidentScope.None) is { } missing)
        {
            return missing;
        }

        // The owner is the authenticated subject (the development handler uses the user id as the principal name until Keycloak, Sprint 4).
        return participation.UserId is { } owner && string.Equals(http.User.Identity?.Name, owner.ToString("D"), StringComparison.OrdinalIgnoreCase)
            ? null
            : Problem(403, TelemetryReasonCodes.ParticipationNotOwned);
    }

    private static async Task<(JsonNode? Json, IResult? Error)> ReadBodyAsync(HttpContext http, CancellationToken cancellationToken, string invalidReason = TelemetryReasonCodes.BatchSchemaInvalid)
    {
        if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = MaxBodyBytes;
        }

        try
        {
            // The limit applies to the bytes the service actually reads, so a gzip body that expands (decompression happens before this
            // read) cannot exceed it either.
            using var buffer = new MemoryStream();
            var chunk = new byte[16 * 1024];
            int read;
            while ((read = await http.Request.Body.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > MaxBodyBytes)
                {
                    return (null, Problem(413, TelemetryReasonCodes.BatchTooLarge));
                }

                buffer.Write(chunk, 0, read);
            }

            buffer.Position = 0;
            var node = await JsonNode.ParseAsync(buffer, cancellationToken: cancellationToken).ConfigureAwait(false);
            return node is JsonObject ? (node, null) : (null, Problem(400, invalidReason));
        }
        catch (BadHttpRequestException error) when (error.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return (null, Problem(413, TelemetryReasonCodes.BatchTooLarge));
        }
        catch (Exception error) when (error is JsonException or InvalidDataException or BadHttpRequestException)
        {
            return (null, Problem(400, invalidReason));
        }
    }

    private static IResult Problem(int status, string reasonCode)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        return Results.Problem(problem);
    }
}
