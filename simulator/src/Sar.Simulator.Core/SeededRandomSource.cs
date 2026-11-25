using System.Numerics;

namespace Sar.Simulator.Core;

/// <summary>
/// Cross-platform deterministic PRNG (xoshiro256** seeded via SplitMix64) so identical seeds produce
/// identical sequences across operating systems and .NET versions (NFR-1105).
/// </summary>
public sealed class SeededRandomSource : IRandomSource
{
    private const double DoubleUnit = 1.0 / (1UL << 53);

    private ulong _s0;
    private ulong _s1;
    private ulong _s2;
    private ulong _s3;

    public SeededRandomSource(long seed)
    {
        var state = unchecked((ulong)seed);
        _s0 = SplitMix64(ref state);
        _s1 = SplitMix64(ref state);
        _s2 = SplitMix64(ref state);
        _s3 = SplitMix64(ref state);
    }

    public double NextDouble() => (NextUInt64() >> 11) * DoubleUnit;

    public double NextDouble(double minInclusive, double maxExclusive)
    {
        if (!double.IsFinite(minInclusive))
        {
            throw new ArgumentOutOfRangeException(nameof(minInclusive), minInclusive, "Minimum must be finite.");
        }

        if (!double.IsFinite(maxExclusive) || maxExclusive < minInclusive)
        {
            throw new ArgumentOutOfRangeException(
                nameof(maxExclusive),
                maxExclusive,
                "Maximum must be finite and greater than or equal to minimum.");
        }

        if (minInclusive == maxExclusive)
        {
            return minInclusive;
        }

        return minInclusive + (NextDouble() * (maxExclusive - minInclusive));
    }

    public void NextBytes(Span<byte> buffer)
    {
        var offset = 0;
        while (offset < buffer.Length)
        {
            var value = NextUInt64();
            for (var i = 0; i < 8 && offset < buffer.Length; i++)
            {
                buffer[offset++] = (byte)(value & 0xFF);
                value >>= 8;
            }
        }
    }

    public Guid NextGuid()
    {
        Span<byte> bytes = stackalloc byte[16];
        NextBytes(bytes);

        // RFC 4122 / RFC 9562 version 4 and variant 1 (10xxxxxx) in big-endian byte layout.
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x40);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);

        return new Guid(bytes, bigEndian: true);
    }

    public IRandomSource Fork() => new SeededRandomSource(unchecked((long)NextUInt64()));

    private ulong NextUInt64()
    {
        var result = BitOperations.RotateLeft(_s1 * 5UL, 7) * 9UL;
        var t = _s1 << 17;

        _s2 ^= _s0;
        _s3 ^= _s1;
        _s1 ^= _s2;
        _s0 ^= _s3;

        _s2 ^= t;
        _s3 = BitOperations.RotateLeft(_s3, 45);

        return result;
    }

    private static ulong SplitMix64(ref ulong state)
    {
        state += 0x9E3779B97F4A7C15UL;
        var z = state;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
        return z ^ (z >> 31);
    }
}
