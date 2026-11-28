using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// The C2 coverage snapshot (ICD-002 section 4). The sequence and the state are read in one repeatable-read transaction, so the snapshot is exactly
/// the state as of <c>asOfSeq</c>: the highest sequence committed before the read started (ICD-002 section 1, ICD-003 section 3.8).
/// Only the rows of the requested incident are read: the coverage of two incidents never mixes (FR-215 AC 1).
/// </summary>
internal sealed class CoverageSnapshotService(CoverageDbContext db)
{
    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    /// <summary>The snapshot, or <see langword="null"/> when the incident is unknown.</summary>
    public async Task<CoverageSnapshot?> GetAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken).ConfigureAwait(false);

        var known = await db.Incidents.AsNoTracking().AnyAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        var asOfSeq = (await db.Sequences.AsNoTracking().Where(s => s.IncidentId == incidentId).Select(s => (long?)s.LastSeq).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false)) ?? 0;
        var rows = await db.Items.AsNoTracking().Where(i => i.IncidentId == incidentId).OrderBy(i => i.ParticipationId).ThenBy(i => i.BucketStart).ThenBy(i => i.Quality)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var aggregate = await db.Aggregates.AsNoTracking().SingleOrDefaultAsync(a => a.IncidentId == incidentId, cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        if (!known && rows.Count == 0 && asOfSeq == 0)
        {
            return null;
        }

        return new CoverageSnapshot
        {
            AsOfSeq = asOfSeq,
            Items = [.. rows.Select(r => CoverageCycle.ToDto(r, Parse(r.GeometryJson)))],
            Stats = CoverageEvents.Stats(aggregate?.CoveredPct ?? 0, aggregate?.LowAccuracySharePct ?? 0, aggregate?.TaskStatsJson ?? "[]"),
            Gaps = aggregate?.GapsComputedAt is { } computedAt
                ? new CoverageGaps
                {
                    Uncovered = aggregate.GapsJson is null ? null : Parse(aggregate.GapsJson),
                    ComputedAt = computedAt,
                    IsEstimate = true,
                }
                : null,
        };
    }
}
