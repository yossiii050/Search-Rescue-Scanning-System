using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Coverage.Infrastructure;

/// <summary>The answer to a device that asks for its own coverage: the coverage, or the reason it gets none.</summary>
internal sealed record OwnCoverageResult(OwnCoverage? Coverage, int Status = 200, string? ReasonCode = null)
{
    public static OwnCoverageResult Refused(int status, string reasonCode) => new(null, status, reasonCode);
}

/// <summary>
/// The coverage of one participation for the user who owns it (ICD-002 section 4.3, FR-613). Only the rows of that participation are read, so no
/// other searcher's position is reachable through it (FR-1002).
/// </summary>
internal sealed class OwnCoverageService(CoverageDbContext db)
{
    public async Task<OwnCoverageResult> GetAsync(Guid participationId, string? subject, CancellationToken cancellationToken)
    {
        var participation = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        if (participation?.UserId is not { } owner || !string.Equals(subject, owner.ToString("D"), StringComparison.OrdinalIgnoreCase))
        {
            return OwnCoverageResult.Refused(404, "participation.not-found"); // as for an unknown id: existence is not revealed
        }

        var disconnected = await db.Incidents.AsNoTracking().AnyAsync(i => i.Id == participation.IncidentId && i.DisconnectedAt != null, cancellationToken).ConfigureAwait(false);
        if (disconnected)
        {
            return OwnCoverageResult.Refused(422, "incident.disconnected");
        }

        if (participation.State is "checked-out" or "removed" or "rejected")
        {
            return OwnCoverageResult.Refused(422, "participation.terminal");
        }

        var rows = await db.Items.AsNoTracking()
            .Where(i => i.IncidentId == participation.IncidentId && i.ParticipationId == participationId)
            .OrderBy(i => i.BucketStart).ThenBy(i => i.Quality)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return new OwnCoverageResult(new OwnCoverage { Items = [.. rows.Select(r => CoverageCycle.ToDto(r, Parse(r.GeometryJson)))], IsEstimate = true });
    }

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
