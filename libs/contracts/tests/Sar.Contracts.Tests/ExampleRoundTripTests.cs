using System.Text.Json;
using System.Text.RegularExpressions;

namespace Sar.Contracts.Tests;

/// <summary>S2-04 AC 2: every valid example in contracts/examples deserializes and serializes back to an equivalent document.</summary>
public sealed partial class ExampleRoundTripTests
{
    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TimeLike();

    private static string ExamplesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "contracts", "examples")))
        {
            dir = dir.Parent;
        }

        return dir is null ? throw new DirectoryNotFoundException("contracts/examples not found") : Path.Combine(dir.FullName, "contracts", "examples");
    }

    public static IEnumerable<object[]> ValidExamples() =>
        Directory.GetFiles(ExamplesDir(), "*.json")
            .Where(f => !f.EndsWith(".invalid.json", StringComparison.Ordinal))
            // An explicit null ("clear this field") cannot be told from an absent field by a generated record; PATCH handlers read the raw body.
            .Where(f => !f.Contains(".null-clears.", StringComparison.Ordinal))
            .Select(f => Path.GetFileName(f))
            .Order(StringComparer.Ordinal)
            .Select(f => new object[] { f });

    [Theory]
    [MemberData(nameof(ValidExamples))]
    public void Example_round_trips(string file)
    {
        var definition = file.Split('.')[1];
        var type = typeof(ContractJson).Assembly.GetType($"Sar.Contracts.{definition}");
        if (type is null)
        {
            // Aliases and pass-through definitions (GeoJSON, Position, ...) have no generated type.
            return;
        }

        var text = File.ReadAllText(Path.Combine(ExamplesDir(), file));
        var model = JsonSerializer.Deserialize(text, type, ContractJson.Options);
        Assert.NotNull(model);
        var written = JsonSerializer.Serialize(model, type, ContractJson.Options);

        var expected = Normalize(JsonDocument.Parse(text).RootElement);
        var actual = JsonDocument.Parse(written).RootElement;
        Assert.True(JsonEquals(expected, actual), $"{file}\nexpected: {expected}\nactual:   {actual}");
    }

    [Fact]
    public void Every_definition_with_an_example_has_a_generated_type_unless_it_is_an_alias()
    {
        var aliasLike = new[] { "Uuid", "Time", "TimeInput", "Code", "ReasonCode" };
        var missing = ValidExamples()
            .Select(a => ((string)a[0]).Split('.')[1])
            .Distinct()
            .Where(d => typeof(ContractJson).Assembly.GetType($"Sar.Contracts.{d}") is null && !aliasLike.Contains(d, StringComparer.Ordinal) && !d.StartsWith("GeoJson", StringComparison.Ordinal))
            .ToList();

        Assert.Empty(missing);
    }

    /// <summary>Times in the expected document are normalized the way the contract says (UTC, milliseconds).</summary>
    private static JsonElement Normalize(JsonElement element) =>
        JsonDocument.Parse(NormalizeNode(element)).RootElement;

    private static string NormalizeNode(JsonElement e)
    {
        switch (e.ValueKind)
        {
            case JsonValueKind.Object:
                return "{" + string.Join(",", e.EnumerateObject().Select(p => $"{JsonSerializer.Serialize(p.Name)}:{NormalizeNode(p.Value)}")) + "}";
            case JsonValueKind.Array:
                return "[" + string.Join(",", e.EnumerateArray().Select(NormalizeNode)) + "]";
            case JsonValueKind.String:
                var s = e.GetString()!;
                return TimeLike().IsMatch(s) && ContractTimeConverter.TryNormalize(s, out var t)
                    ? JsonSerializer.Serialize(ContractTimeConverter.Format(t))
                    : JsonSerializer.Serialize(s);
            default:
                return e.GetRawText();
        }
    }

    private static bool JsonEquals(JsonElement a, JsonElement b)
    {
        if (a.ValueKind != b.ValueKind)
        {
            return false;
        }

        switch (a.ValueKind)
        {
            case JsonValueKind.Object:
                var left = a.EnumerateObject().ToDictionary(p => p.Name, p => p.Value, StringComparer.Ordinal);
                var right = b.EnumerateObject().ToDictionary(p => p.Name, p => p.Value, StringComparer.Ordinal);
                return left.Count == right.Count && left.All(kv => right.TryGetValue(kv.Key, out var o) && JsonEquals(kv.Value, o));
            case JsonValueKind.Array:
                var la = a.EnumerateArray().ToList();
                var lb = b.EnumerateArray().ToList();
                return la.Count == lb.Count && la.Zip(lb).All(p => JsonEquals(p.First, p.Second));
            case JsonValueKind.Number:
                return a.GetDouble() == b.GetDouble();
            case JsonValueKind.String:
                return string.Equals(a.GetString(), b.GetString(), StringComparison.Ordinal);
            default:
                return true; // true, false, null
        }
    }
}
