using System.Collections.Concurrent;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.IO;
using Sar.Coverage.Engine;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// The per-incident aggregates (<c>U_all</c>, <c>U_normal</c>) kept in memory (ADR-0018 rule 10). They are rebuilt from the stored items when the service
/// starts, when the search area changes, or after a failed cycle, so the database is the only durable state.
/// </summary>
internal sealed class AggregateRegistry
{
    private readonly ConcurrentDictionary<Guid, (string Key, CoverageAggregate Aggregate)> _entries = new();

    /// <summary>Identifies the search area an aggregate is computed for; <see langword="null"/> when the shape is not a circle (the MVP shape, FR-207).</summary>
    public static string? SearchAreaKey(IncidentRow incident)
    {
        ArgumentNullException.ThrowIfNull(incident);
        return incident.SearchAreaShapeType == "circle" && incident.SearchRadiusM is { } radius
            ? string.Create(CultureInfo.InvariantCulture, $"circle|{incident.ReferenceLat:R}|{incident.ReferenceLon:R}|{radius:R}|{incident.OriginLat:R}|{incident.OriginLon:R}")
            : null;
    }

    public async Task<CoverageAggregate?> GetAsync(CoverageDbContext db, IncidentRow incident, CancellationToken cancellationToken)
    {
        var key = SearchAreaKey(incident);
        if (key is null)
        {
            return null;
        }

        if (_entries.TryGetValue(incident.Id, out var entry) && entry.Key == key)
        {
            return entry.Aggregate;
        }

        var projection = EngineMapping.Projection(incident);
        var aggregate = new CoverageAggregate(SearchArea.Circle(projection, incident.ReferenceLat, incident.ReferenceLon, incident.SearchRadiusM!.Value));
        var reader = new WKBReader();
        var rows = await db.Items.AsNoTracking().Where(i => i.IncidentId == incident.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        aggregate.Apply(rows.Select(r => ToEngine(r, reader)), []);
        _entries[incident.Id] = (key, aggregate);
        return aggregate;
    }

    /// <summary>Forgets the aggregates of an incident (after a failed cycle): the next cycle rebuilds them from the database.</summary>
    public void Drop(Guid incidentId) => _entries.TryRemove(incidentId, out _);

    private static EngineItem ToEngine(ItemRow r, WKBReader reader) => new(
        r.ItemId,
        r.ParticipationId,
        r.BucketStart,
        r.Quality,
        CoverageItemKinds.Area,
        CoverageItemKinds.Thorough,
        reader.Read(r.GeometryPlane),
        r.FromTime,
        r.ToTime,
        r.SweepWidthM);
}
