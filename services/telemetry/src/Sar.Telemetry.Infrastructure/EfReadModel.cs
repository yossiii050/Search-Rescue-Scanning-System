using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Infrastructure;

internal sealed class EfReadModel(TelemetryDbContext db, IOptions<TelemetryDefaultsOptions> defaults) : ITelemetryReadModel
{
    public async Task<ParticipationReadModel?> FindParticipationAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var row = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        return row is null
            ? null
            : new ParticipationReadModel(row.Id, row.IncidentId, row.IsSimulated, row.UserId, row.State, row.CollectionWindows, row.EndedAt, row.Version);
    }

    public async Task<IncidentReadModel?> FindIncidentAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var row = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return row is null ? null : new IncidentReadModel(row.Id, row.Mode, row.State, row.Settings, row.ClosedAt, row.Version);
    }

    public async Task<IncidentTelemetrySettings> GetSettingsAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var incident = await FindIncidentAsync(incidentId, cancellationToken).ConfigureAwait(false);
        return incident?.Settings ?? defaults.Value.ToSettings();
    }
}
