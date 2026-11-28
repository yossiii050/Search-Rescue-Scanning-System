using System.Security.Cryptography;
using System.Text;

namespace Sar.Coverage.Engine;

/// <summary>Deterministic item identifiers (ADR-0018 rule 7): UUIDv5 of (participationId, bucketStart, quality), plus team and task when the segments were attributed to them (ADR-0024 rule 17).</summary>
public static class ItemIds
{
    /// <summary>Fixed namespace of coverage item ids. Never change it: ids must stay stable across versions.</summary>
    public static readonly Guid Namespace = new("6f8e1d52-3c0a-5b7e-9a41-2d6c8b0f4e13");

    public static Guid ForItem(Guid participationId, DateTimeOffset bucketStart, string quality, Guid? teamId = null, Guid? taskId = null)
    {
        var name = string.Create(
            System.Globalization.CultureInfo.InvariantCulture,
            $"{participationId:D}|{bucketStart.ToUnixTimeSeconds()}|{quality}");
        if (teamId is not null || taskId is not null)
        {
            // ADR-0024 rule 17: items are split by the attribution at the segment start; without any the id is unchanged (ADR-0018 rule 7).
            name = string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{name}|{teamId:D}|{taskId:D}");
        }

        return V5(Namespace, name);
    }

    /// <summary>UUID version 5 (RFC 9562 section 5.5): SHA-1 of the namespace bytes followed by the UTF-8 name.</summary>
    public static Guid V5(Guid ns, string name)
    {
        var nsBytes = ToNetworkOrder(ns);
        var nameBytes = Encoding.UTF8.GetBytes(name);
        var input = new byte[nsBytes.Length + nameBytes.Length];
        nsBytes.CopyTo(input, 0);
        nameBytes.CopyTo(input, nsBytes.Length);

#pragma warning disable CA5350 // SHA-1 is mandated by UUIDv5; it is used for naming, not for security.
        var hash = SHA1.HashData(input);
#pragma warning restore CA5350

        var bytes = hash.AsSpan(0, 16).ToArray();
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x50);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return FromNetworkOrder(bytes);
    }

    private static byte[] ToNetworkOrder(Guid guid)
    {
        var b = guid.ToByteArray();
        Swap(b, 0, 3);
        Swap(b, 1, 2);
        Swap(b, 4, 5);
        Swap(b, 6, 7);
        return b;
    }

    private static Guid FromNetworkOrder(byte[] b)
    {
        var c = (byte[])b.Clone();
        Swap(c, 0, 3);
        Swap(c, 1, 2);
        Swap(c, 4, 5);
        Swap(c, 6, 7);
        return new Guid(c);
    }

    private static void Swap(byte[] b, int i, int j) => (b[i], b[j]) = (b[j], b[i]);
}
