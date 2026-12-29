using System.Security.Claims;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Participation.Contracts;

namespace Sar.Operations.Alerts;

/// <summary>
/// Sends the field copies of an alert change in the transaction of that change (ADR-0025 rule 13): the <c>alert</c> copy to the Team Leader when the alert
/// is raised, acknowledged, and resolved, and <c>priority-event-resolved</c> to the sender of an own <c>sos</c>, <c>subject-found</c>, or <c>critical-finding</c>.
/// </summary>
internal sealed class AlertDelivery(DownlinkWriter writer, Func<ITeamDirectory> teams, Func<IIncidentDirectory> incidents, IAlertCatalog catalog, ICapabilityEvaluator evaluator, IOptions<AlertsOptions> options)
{
    private static readonly string[] ResolvedToSender = [AlertTypes.Sos, AlertTypes.SubjectFound, AlertTypes.CriticalFinding];

    public async Task OnChangedAsync(AlertRecord record, string logType, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        var resolved = string.Equals(logType, LogEntryTypes.AlertResolved, StringComparison.Ordinal);
        if (resolved && !string.Equals(record.ResolutionCause, AlertCauses.IncidentClosed, StringComparison.Ordinal))
        {
            await SendResolvedToSenderAsync(record, now, cancellationToken).ConfigureAwait(false);
        }

        if (string.Equals(record.Level, AlertLevels.Info, StringComparison.Ordinal) || string.Equals(record.ResolutionCause, AlertCauses.IncidentClosed, StringComparison.Ordinal))
        {
            return;
        }

        var entry = catalog.Find(record.Type);
        if (entry is null || string.Equals(entry.TeamLeaderDelivery, TeamLeaderDelivery.None, StringComparison.Ordinal) || record.TeamId is not { } teamId)
        {
            return;
        }

        // FR-1008 AC 3: after a disconnect the field gets no alert copy (they carry ids and positions).
        if (await incidents().FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false) is { Disconnected: true })
        {
            return;
        }

        var team = await teams().GetAsync(teamId, cancellationToken).ConfigureAwait(false);
        if (team?.LeaderParticipationId is not { } leader || leader == record.ParticipationId)
        {
            return; // no leader, no copy; the sender never gets a copy of their own alert (rule 13)
        }

        if (string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal) && !await LeaderMayReceiveSubjectFoundAsync(record.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var payload = new JsonObject
        {
            ["alertId"] = record.Id,
            ["type"] = record.Type,
            ["level"] = record.Level,
            ["state"] = record.State,
            ["isAcknowledged"] = record.AcknowledgedBy is not null,
            ["raisedAt"] = record.RaisedAt.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture),
        };
        if (record.ParticipationId is { } concerns)
        {
            payload["concernsParticipationId"] = concerns;
        }

        if (record.PositionLat is { } lat && record.PositionLon is { } lon)
        {
            var position = new JsonObject { ["lat"] = lat, ["lon"] = lon };
            if (record.PositionAccuracyM is { } accuracy)
            {
                position["horizontalAccuracyM"] = accuracy;
            }

            payload["position"] = position;
        }

        await writer.EnqueueAsync(record.IncidentId, leader, DownlinkMessageTypes.Alert, false, payload, null, now, cancellationToken).ConfigureAwait(false);
    }

    private async Task SendResolvedToSenderAsync(AlertRecord record, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (record.ParticipationId is not { } sender || record.SourceEventId is not { } eventId || !ResolvedToSender.Contains(record.Type, StringComparer.Ordinal))
        {
            return;
        }

        var payload = new JsonObject { ["eventId"] = eventId, ["eventType"] = record.Type, ["cause"] = record.ResolutionCause };
        await writer.EnqueueAsync(record.IncidentId, sender, DownlinkMessageTypes.PriorityEventResolved, false, payload, null, now, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>A participation has no user principal in Exercise incidents, so its capability comes from the configured Team Leader bundle (OQ-055).</summary>
    private async Task<bool> LeaderMayReceiveSubjectFoundAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var incident = await incidents().FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(SarClaimTypes.Bundle, options.Value.TeamLeaderBundle)], "participation"));
        return evaluator.Evaluate(principal, Capabilities.AlertsSubjectfoundReceive, IncidentScope.Of(incident?.Mode)).Granted;
    }
}

/// <summary>Creates alert engines on a context, with the field delivery of this module wired in. The team and incident directories are resolved when needed: the Participation and Incident modules reach this factory through <c>IAlerts</c> and the end-search hooks, so constructor dependencies would be cycles.</summary>
internal sealed class AlertEngineFactory(
    IAlertCatalog catalog, IEventLog log, TimeProvider time, IServiceProvider services, ICapabilityEvaluator evaluator, IOptions<AlertsOptions> options)
{
    public AlertEngine Create(AlertsDbContext db)
    {
        ArgumentNullException.ThrowIfNull(db);
        return new AlertEngine(db, catalog, log, time, new AlertDelivery(new DownlinkWriter(db, time), () => services.GetRequiredService<ITeamDirectory>(), () => services.GetRequiredService<IIncidentDirectory>(), catalog, evaluator, options));
    }
}
