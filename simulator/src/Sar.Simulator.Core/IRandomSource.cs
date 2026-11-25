namespace Sar.Simulator.Core;

/// <summary>
/// Injectable, seedable source of deterministic randomness (docs/conventions/dotnet.md section 7, NFR-1105).
/// </summary>
public interface IRandomSource
{
    /// <summary>Returns a uniformly distributed value in [0.0, 1.0).</summary>
    double NextDouble();

    /// <summary>Returns a uniformly distributed value in [minInclusive, maxExclusive).</summary>
    double NextDouble(double minInclusive, double maxExclusive);

    /// <summary>Fills the provided buffer with deterministic pseudo-random bytes.</summary>
    void NextBytes(Span<byte> buffer);

    /// <summary>Generates a deterministic RFC 4122 / RFC 9562 version 4 UUID.</summary>
    Guid NextGuid();

    /// <summary>Derives an independent deterministic child stream from this source.</summary>
    IRandomSource Fork();
}
