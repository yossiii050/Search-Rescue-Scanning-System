using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Sar.Contracts;

/// <summary>
/// Time rule of the contracts (OQ-007, docs/icd/README.md "Time"): lenient on input, strict on output.
/// Any RFC 3339 date-time (any fractional precision, any offset) is accepted and normalized to UTC,
/// truncated to milliseconds. Output is always UTC with exactly three fractional digits and <c>Z</c>.
/// Out-of-range values are rejected, never rolled over.
/// </summary>
public sealed partial class ContractTimeConverter : JsonConverter<DateTimeOffset>
{
    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Rfc3339();

    public override DateTimeOffset Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var text = reader.GetString();
        if (text is null || !TryNormalize(text, out var value))
        {
            throw new JsonException("Not an RFC 3339 date-time with an offset.");
        }

        return value;
    }

    public override void Write(Utf8JsonWriter writer, DateTimeOffset value, JsonSerializerOptions options) =>
        writer.WriteStringValue(Format(value));

    /// <summary>Strict form: UTC, exactly three fractional digits, <c>Z</c>.</summary>
    public static string Format(DateTimeOffset value) =>
        value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    /// <summary>Normalizes lenient input to the strict value; false when the text is not a valid RFC 3339 date-time.</summary>
    public static bool TryNormalize(string text, out DateTimeOffset value)
    {
        value = default;
        if (!Rfc3339().IsMatch(text))
        {
            return false;
        }

        // Second 60 (leap second) is mapped like POSIX time, to the next minute (tools/contract-checks time.js).
        var leap = text.AsSpan(17, 2).SequenceEqual("60");
        var candidate = leap ? string.Concat(text.AsSpan(0, 17), "59", text.AsSpan(19)) : text;
        if (!DateTimeOffset.TryParse(candidate, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
        {
            return false;
        }

        if (leap)
        {
            parsed = parsed.AddSeconds(1);
        }

        var utc = parsed.ToUniversalTime();
        value = new DateTimeOffset(utc.Ticks - (utc.Ticks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
        return true;
    }
}
