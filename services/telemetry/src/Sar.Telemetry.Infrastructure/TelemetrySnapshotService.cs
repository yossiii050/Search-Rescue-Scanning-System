using System.Data;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// The C2 telemetry snapshot (ICD-002 section 4). The sequence and the state are read in one repeatable-read transaction, so the snapshot is exactly
/// the state as of <c>asOfSeq</c>: the highest sequence committed before the read started (ICD-002 section 1).
/// </summary>
internal sealed class TelemetrySnapshotService(TelemetryDbContext db) : ITelemetrySnapshot
{
    public async Task<TelemetrySnapshot?> GetAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken).ConfigureAwait(false);

        var asOfSeq = (await db.Sequences.AsNoTracking().Where(s => s.IncidentId == incidentId).Select(s => (long?)s.LastSeq).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false)) ?? 0;
        var known = await db.Incidents.AsNoTracking().AnyAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        var rows = await (
            from p in db.Participations.AsNoTracking()
            where p.IncidentId == incidentId
            join s in db.ParticipantStates.AsNoTracking() on p.Id equals s.ParticipationId into states
            from s in states.DefaultIfEmpty()
            orderby p.Id
            select new { p.Id, State = s })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        if (!known && rows.Count == 0)
        {
            return null;
        }

        return new TelemetrySnapshot { AsOfSeq = asOfSeq, Participants = [.. rows.Select(r => ToItem(r.Id, r.State))] };
    }

    private static TelemetrySnapshotItem ToItem(Guid participationId, ParticipantStateRow? s) => new()
    {
        ParticipationId = participationId,
        CommStatus = s?.CommStatus ?? CommStatus.Ok, // no data yet: nothing to classify
        LastDataReceivedAt = s?.LastDataReceivedAt,
        SourceFlags = s is { ClockSkewActive: true } ? ["clock-skew"] : null,
        Position = s is { PositionLat: not null } ? ToPosition(participationId, s) : null,
    };

    private static ParticipantPosition ToPosition(Guid participationId, ParticipantStateRow s) => new()
    {
        ParticipationId = participationId,
        Lat = s.PositionLat!.Value,
        Lon = s.PositionLon!.Value,
        HorizontalAccuracyM = s.PositionAccuracyM!.Value,
        AltitudeM = s.PositionAltitudeM,
        AltitudeReference = s.PositionAltitudeReference,
        DeviceTime = s.PositionDeviceTime!.Value,
        ReceivedAt = s.PositionReceivedAt!.Value,
        SpeedMps = s.PositionSpeedMps,
        HeadingDeg = s.PositionHeadingDeg,
        BatteryPct = s.PositionBatteryPct,
        LowAccuracy = s.PositionLowAccuracy,
        SourceType = s.PositionSourceType!,
    };
}
