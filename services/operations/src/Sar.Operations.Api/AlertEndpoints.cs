using Sar.Authorization;
using Sar.Contracts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.Incident.Contracts;

namespace Sar.Operations.Api;

/// <summary>Alert routes (ICD-004 section 1.18, v0.6): commands, reads, report text, and the cross-incident summary.</summary>
internal static partial class OperationsEndpoints
{
    private static void MapAlertEndpoints(IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/v1/alerts/{alertId:guid}/acknowledge", (Guid alertId, HttpContext http, IAlertService s, IIncidentDirectory d, CancellationToken ct) =>
            AlertCommandAsync<AcknowledgeAlertRequest>(alertId, http, s, d, Capabilities.AlertsAcknowledge, (r, a) => s.AcknowledgeAsync(alertId, r, a, ct), ct)).DeclareCapability(Capabilities.AlertsAcknowledge);
        endpoints.MapPost("/v1/alerts/{alertId:guid}/handle", (Guid alertId, HttpContext http, IAlertService s, IIncidentDirectory d, CancellationToken ct) =>
            AlertCommandAsync<HandleAlertRequest>(alertId, http, s, d, Capabilities.AlertsAcknowledge, (r, a) => s.HandleAsync(alertId, r, a, ct), ct)).DeclareCapability(Capabilities.AlertsAcknowledge);
        endpoints.MapPost("/v1/alerts/{alertId:guid}/resolve-sos", (Guid alertId, HttpContext http, IAlertService s, IIncidentDirectory d, CancellationToken ct) =>
            AlertCommandAsync<ResolveSosRequest>(alertId, http, s, d, Capabilities.SosResolve, (r, a) => s.ResolveSosAsync(alertId, r, a, ct), ct)).DeclareCapability(Capabilities.SosResolve);
        endpoints.MapPost("/v1/alerts/{alertId:guid}/verification", (Guid alertId, HttpContext http, IAlertService s, IIncidentDirectory d, CancellationToken ct) =>
            AlertCommandAsync<VerifySubjectFoundRequest>(alertId, http, s, d, Capabilities.ReportsVerify, (r, a) => s.VerifyAsync(alertId, r, a, ct), ct)).DeclareCapability(Capabilities.ReportsVerify);
        endpoints.MapGet("/v1/alerts/{alertId:guid}/report-text", GetAlertReportTextAsync).DeclareCapability(Capabilities.AlertsSubjectfoundReceive);
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/alerts", ListAlertsAsync).DeclareCapability(Capabilities.C2View);
        endpoints.MapGet("/v1/c2/alerts/summary", GetAlertsSummaryAsync).RequireCapability(Capabilities.C2View);
        endpoints.MapGet("/v1/incidents/{incidentId:guid}/broadcasts", ListBroadcastsAsync).DeclareCapability(Capabilities.C2View);
        endpoints.MapPost("/v1/incidents/{incidentId:guid}/broadcasts", SendBroadcastAsync).DeclareCapability(Capabilities.BroadcastCriticalSend);
    }

    private static async Task<IResult> ListBroadcastsAsync(Guid incidentId, HttpContext http, IBroadcastService broadcasts, IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.C2View) is { } early)
        {
            return early;
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        return CapabilityGuard.Check(http, Capabilities.C2View, IncidentScope.Of(incident.Mode)) is { } denied
            ? denied
            : Results.Json(await broadcasts.ListAsync(incidentId, cancellationToken).ConfigureAwait(false), ContractJson.Options);
    }

    private static async Task<IResult> SendBroadcastAsync(Guid incidentId, HttpContext http, IBroadcastService broadcasts, IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.BroadcastCriticalSend) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<SendBroadcastRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, BroadcastReasonCodes.SchemaInvalid);
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.BroadcastCriticalSend, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var result = await broadcasts.SendAsync(incidentId, request, ActorOf(http), cancellationToken).ConfigureAwait(false);
        return result.Broadcast is not null
            ? Results.Json(result.Broadcast, ContractJson.Options, statusCode: result.Status)
            : Problem(result.Status, result.ReasonCode!);
    }

    /// <summary>The caller's alert visibility in an incident's mode scope: <c>subject-found</c> needs <c>alerts.subjectfound.receive</c> (FR-809 AC 1).</summary>
    private static AlertViewer AlertViewerOf(HttpContext http, string mode) =>
        new(http.RequestServices.GetRequiredService<ICapabilityEvaluator>().Evaluate(http.User, Capabilities.AlertsSubjectfoundReceive, IncidentScope.Of(mode)).Granted);

    /// <summary>A command on an alert: 404 for an unknown alert or a subject-found alert the caller may not see, then the capability in the incident's mode scope.</summary>
    private static async Task<IResult> AlertCommandAsync<TRequest>(
        Guid alertId, HttpContext http, IAlertService alerts, IIncidentDirectory incidents, string capability, Func<TRequest, string, Task<AlertResult<Alert>>> command, CancellationToken cancellationToken)
        where TRequest : class
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, capability) is { } early)
        {
            return early;
        }

        var request = await ReadAsync<TRequest>(http, cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return Problem(400, AlertReasonCodes.SchemaInvalid);
        }

        var (info, failure) = await AlertScopeAsync(alertId, http, alerts, incidents, capability, cancellationToken).ConfigureAwait(false);
        if (failure is not null)
        {
            return failure;
        }

        try
        {
            return ToResult(await command(request, ActorOf(http)).ConfigureAwait(false));
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateConcurrencyException)
        {
            return Problem(409, AlertReasonCodes.VersionConflict);
        }
    }

    private static async Task<(AlertInfo? Info, IResult? Failure)> AlertScopeAsync(
        Guid alertId, HttpContext http, IAlertService alerts, IIncidentDirectory incidents, string capability, CancellationToken cancellationToken)
    {
        // The viewer is computed per incident mode, so the alert is looked up with the widest view first and re-checked in its own mode scope.
        var wide = new AlertViewer(CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.AlertsSubjectfoundReceive) is null);
        var info = await alerts.FindAsync(alertId, wide, cancellationToken).ConfigureAwait(false);
        var incident = info is null ? null : await incidents.FindAsync(info.IncidentId, cancellationToken).ConfigureAwait(false);
        if (info is null || incident is null)
        {
            return (null, Problem(404, AlertReasonCodes.NotFound));
        }

        if (string.Equals(info.Type, AlertTypes.SubjectFound, StringComparison.Ordinal) && !AlertViewerOf(http, incident.Mode).MaySeeSubjectFound)
        {
            return (null, Problem(404, AlertReasonCodes.NotFound)); // FR-809 AC 1: the alert does not exist for this caller
        }

        return CapabilityGuard.Check(http, capability, IncidentScope.Of(incident.Mode)) is { } denied ? (null, denied) : (info, null);
    }

    private static IResult ToResult(AlertResult<Alert> result)
    {
        if (result.Value is not null)
        {
            return Results.Json(result.Value, ContractJson.Options);
        }

        return result.Conflict is not null
            ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
            : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> GetAlertReportTextAsync(Guid alertId, HttpContext http, IAlertService alerts, IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.AlertsSubjectfoundReceive) is { } early)
        {
            return early;
        }

        var (info, failure) = await AlertScopeAsync(alertId, http, alerts, incidents, Capabilities.AlertsSubjectfoundReceive, cancellationToken).ConfigureAwait(false);
        if (failure is not null)
        {
            return failure;
        }

        var result = await alerts.GetReportTextAsync(info!.AlertId, ActorOf(http), cancellationToken).ConfigureAwait(false);
        return result.Value is not null ? Results.Json(result.Value, ContractJson.Options) : Problem(result.Status, result.ReasonCode!);
    }

    private static async Task<IResult> ListAlertsAsync(Guid incidentId, HttpContext http, IAlertService alerts, IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.C2View) is { } early)
        {
            return early;
        }

        var q = http.Request.Query;
        var state = q["state"].FirstOrDefault();
        var limit = 100;
        DateTimeOffset? before = null;
        var limitText = q["limit"].FirstOrDefault();
        var beforeText = q["beforeRaisedAt"].FirstOrDefault();
        DateTimeOffset parsedBefore = default;
        var beforeValid = beforeText is null || DateTimeOffset.TryParse(beforeText, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out parsedBefore);
        if (beforeValid && beforeText is not null)
        {
            before = parsedBefore;
        }

        if ((state is not null and not "open" and not "all")
            || (limitText is not null && (!int.TryParse(limitText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 200))
            || !beforeValid)
        {
            return Problem(400, AlertReasonCodes.SchemaInvalid);
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return Problem(404, IncidentReasonCodes.NotFound);
        }

        if (CapabilityGuard.Check(http, Capabilities.C2View, IncidentScope.Of(incident.Mode)) is { } denied)
        {
            return denied;
        }

        var list = await alerts.ListAsync(incidentId, string.Equals(state, "all", StringComparison.Ordinal), limit, before, AlertViewerOf(http, incident.Mode), cancellationToken).ConfigureAwait(false);
        return Results.Json(list, ContractJson.Options);
    }

    private static async Task<IResult> GetAlertsSummaryAsync(HttpContext http, IAlertService alerts, IIncidentDirectory incidents, CancellationToken cancellationToken)
    {
        // Every incident with an unacknowledged Critical alert the caller may see; the caller must hold c2.view in the incident's mode scope (FR-119, FR-710 AC 1).
        var withAlerts = await alerts.IncidentsWithUnacknowledgedCriticalAsync(new AlertViewer(true), cancellationToken).ConfigureAwait(false);
        var items = new List<AlertsSummaryItem>();
        foreach (var incidentId in withAlerts)
        {
            var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
            if (incident is not { State: "open" } || CapabilityGuard.Check(http, Capabilities.C2View, IncidentScope.Of(incident.Mode)) is not null)
            {
                continue;
            }

            var counts = await alerts.CountUnacknowledgedCriticalAsync([incidentId], AlertViewerOf(http, incident.Mode), cancellationToken).ConfigureAwait(false);
            if (counts.GetValueOrDefault(incidentId) is > 0 and var count)
            {
                items.Add(new AlertsSummaryItem { IncidentId = incidentId, UnacknowledgedCritical = count });
            }
        }

        return Results.Json(new AlertsSummary { Items = items }, ContractJson.Options);
    }
}
