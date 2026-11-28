using NetTopologySuite.Geometries;
using NetTopologySuite.Geometries.Utilities;
using NetTopologySuite.Operation.Union;

namespace Sar.Coverage.Engine;

/// <summary>
/// Per-incident aggregates (ADR-0018 rules 10 to 12): the union of all items (<c>U_all</c>) and of the items of
/// quality <c>normal</c> (<c>U_normal</c>), kept incrementally. After a change, with <c>R</c> the envelope of the old
/// and new geometries of the changed items expanded by 1 m, <c>U' = (U - R) + union(items inside R)</c>: the work is
/// bounded by the changed region, and removals and shrinking items follow the same rule.
/// </summary>
public sealed class CoverageAggregate
{
    private const double RegionMarginM = 1.0;
    private static readonly GeometryFactory Factory = new();

    private readonly Dictionary<Guid, EngineItem> _items = [];
    private Geometry _all;
    private Geometry _normal;

    public CoverageAggregate(SearchArea searchArea)
    {
        ArgumentNullException.ThrowIfNull(searchArea);
        SearchArea = searchArea;
        _all = Empty();
        _normal = Empty();
    }

    public SearchArea SearchArea { get; }

    public IReadOnlyCollection<EngineItem> Items => _items.Values;

    /// <summary>Union of all items (<c>U_all</c>).</summary>
    public Geometry All => _all;

    /// <summary>Union of the items of quality <c>normal</c> (<c>U_normal</c>).</summary>
    public Geometry Normal => _normal;

    /// <summary>
    /// Applies one processing cycle: upserted items replace the stored items with the same id; removed ids are
    /// dropped. An id in both lists is removed (the removal is the later fact in a cycle that emptied it).
    /// </summary>
    public void Apply(IEnumerable<EngineItem> upserted, IEnumerable<Guid> removedItemIds)
    {
        ArgumentNullException.ThrowIfNull(upserted);
        ArgumentNullException.ThrowIfNull(removedItemIds);

        var region = new Envelope();
        var changed = false;

        foreach (var item in upserted)
        {
            if (_items.TryGetValue(item.ItemId, out var old))
            {
                region.ExpandToInclude(old.Geometry.EnvelopeInternal);
            }

            region.ExpandToInclude(item.Geometry.EnvelopeInternal);
            _items[item.ItemId] = item;
            changed = true;
        }

        foreach (var id in removedItemIds)
        {
            if (_items.Remove(id, out var old))
            {
                region.ExpandToInclude(old.Geometry.EnvelopeInternal);
                changed = true;
            }
        }

        if (!changed || region.IsNull)
        {
            return;
        }

        region.ExpandBy(RegionMarginM);
        var regionPolygon = Factory.ToGeometry(region);
        _all = Update(_all, regionPolygon, _items.Values);
        _normal = Update(_normal, regionPolygon, _items.Values.Where(i => i.Quality == CoverageQuality.Normal));
    }

    /// <summary>Search-area coverage % and low-accuracy share (ADR-0018 rule 11), computed on unsimplified geometry.</summary>
    public CoverageStatistics Statistics()
    {
        var coveredInside = AreaOf(_all.Intersection(SearchArea.Polygon));
        if (coveredInside <= 0)
        {
            return new CoverageStatistics(0, 0);
        }

        var lowInside = AreaOf(_all.Difference(_normal).Intersection(SearchArea.Polygon));
        return new CoverageStatistics(
            Math.Clamp(coveredInside / SearchArea.ExactAreaM2 * 100.0, 0, 100),
            Math.Clamp(lowInside / coveredInside * 100.0, 0, 100));
    }

    /// <summary>
    /// Coverage % and low-accuracy share of a task area (ADR-0024 rule 17, FR-608): the same computation as for the search area, on the union of all
    /// items regardless of who swept them, so overlap counts once. <paramref name="area"/> is a polygon in the local plane.
    /// </summary>
    public CoverageStatistics StatisticsWithin(Geometry area)
    {
        ArgumentNullException.ThrowIfNull(area);
        var exact = area.Area;
        if (exact <= 0)
        {
            return new CoverageStatistics(0, 0);
        }

        var coveredInside = AreaOf(_all.Intersection(area));
        if (coveredInside <= 0)
        {
            return new CoverageStatistics(0, 0);
        }

        var lowInside = AreaOf(_all.Difference(_normal).Intersection(area));
        return new CoverageStatistics(
            Math.Clamp(coveredInside / exact * 100.0, 0, 100),
            Math.Clamp(lowInside / coveredInside * 100.0, 0, 100));
    }

    /// <summary>The uncovered part of the search area: <c>S - U_all</c> (ADR-0018 rule 12, FR-614). With a positive tolerance the result is simplified; empty when the whole search area is covered.</summary>
    public Geometry Gaps(double simplifyToleranceM = TransportGeometry.GapsToleranceM)
    {
        var gaps = AreaOnly(SearchArea.Polygon.Difference(_all));
        return simplifyToleranceM > 0 ? TransportGeometry.Simplify(gaps, simplifyToleranceM) : gaps;
    }

    /// <summary>Recomputes both unions from scratch (used by tests and to rebuild after a restart).</summary>
    public static (Geometry All, Geometry Normal) Recompute(IEnumerable<EngineItem> items)
    {
        ArgumentNullException.ThrowIfNull(items);
        var list = items.ToList();
        return (
            Union(list.Select(i => i.Geometry)),
            Union(list.Where(i => i.Quality == CoverageQuality.Normal).Select(i => i.Geometry)));
    }

    private static Geometry Update(Geometry union, Geometry region, IEnumerable<EngineItem> items)
    {
        var keep = AreaOnly(union.Difference(region));
        var inside = items
            .Where(i => i.Geometry.EnvelopeInternal.Intersects(region.EnvelopeInternal))
            .Select(i => AreaOnly(i.Geometry.Intersection(region)));
        return Union(inside.Append(keep));
    }

    private static Geometry Union(IEnumerable<Geometry> geometries)
    {
        var parts = geometries.Where(g => !g.IsEmpty).ToList();
        return parts.Count == 0 ? Empty() : AreaOnly(UnaryUnionOp.Union(parts));
    }

    /// <summary>Keeps only the polygonal parts: overlay results may contain lines or points where shapes only touch.</summary>
    private static Geometry AreaOnly(Geometry geometry)
    {
        if (geometry.IsEmpty)
        {
            return Empty();
        }

        if (geometry is Polygon or MultiPolygon)
        {
            return geometry;
        }

        var polygons = PolygonExtracter.GetPolygons(geometry).Cast<Polygon>().ToList();
        return polygons.Count switch
        {
            0 => Empty(),
            1 => polygons[0],
            _ => Factory.BuildGeometry(polygons),
        };
    }

    private static double AreaOf(Geometry geometry) => AreaOnly(geometry).Area;

    private static Polygon Empty() => Factory.CreatePolygon();
}
