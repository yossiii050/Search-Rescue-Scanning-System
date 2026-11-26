using NetTopologySuite.Geometries;
using NetTopologySuite.Simplify;

namespace Sar.Coverage.Engine;

/// <summary>Geometry preparation for transport (ADR-0018 rule 15): topology-preserving simplification, then WGS 84 with 7 decimals.</summary>
public static class TransportGeometry
{
    /// <summary>Simplification tolerance in the local plane (meters).</summary>
    public const double ItemToleranceM = 0.25;

    /// <summary>Tolerance for the gaps geometry (ADR-0018 rule 12).</summary>
    public const double GapsToleranceM = 1.0;

    /// <summary>Decimal places of transported coordinates (about 1 cm).</summary>
    public const int Decimals = 7;

    /// <summary>Topology-preserving simplification in the local plane; the result stays within the tolerance (Hausdorff distance) of the original.</summary>
    public static Geometry Simplify(Geometry planeGeometry, double toleranceM = ItemToleranceM)
    {
        ArgumentNullException.ThrowIfNull(planeGeometry);
        return planeGeometry.IsEmpty ? planeGeometry : TopologyPreservingSimplifier.Simplify(planeGeometry, toleranceM);
    }

    /// <summary>Simplified geometry in WGS 84 ([longitude, latitude], rounded to 7 decimals), as sent to the C2.</summary>
    public static Geometry ToTransport(Geometry planeGeometry, IProjection projection, double toleranceM = ItemToleranceM)
    {
        var geographic = CoverageItems.ToWgs84(Simplify(planeGeometry, toleranceM), projection);
        var rounded = geographic.Copy();
        rounded.Apply(new RoundFilter());
        rounded.GeometryChanged();
        return rounded;
    }

    private sealed class RoundFilter : ICoordinateSequenceFilter
    {
        public bool Done => false;

        public bool GeometryChanged => true;

        public void Filter(CoordinateSequence seq, int i)
        {
            seq.SetX(i, Math.Round(seq.GetX(i), Decimals));
            seq.SetY(i, Math.Round(seq.GetY(i), Decimals));
        }
    }
}
