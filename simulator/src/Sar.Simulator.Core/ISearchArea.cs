namespace Sar.Simulator.Core;

/// <summary>
/// A bounded geographic search area that constrains simulated movement.
/// </summary>
public interface ISearchArea
{
    /// <summary>A guaranteed interior reference point inside the area.</summary>
    GeoPoint InteriorPoint { get; }

    /// <summary>Returns true if the coordinate lies inside or on the boundary of the area.</summary>
    bool Contains(GeoPoint point);

    /// <summary>Samples a deterministic point guaranteed to lie inside the area.</summary>
    GeoPoint SamplePoint(IRandomSource random);
}
