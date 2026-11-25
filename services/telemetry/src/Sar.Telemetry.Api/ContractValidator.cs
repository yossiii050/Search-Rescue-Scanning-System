using System.Reflection;
using System.Text.Json.Nodes;
using Json.Schema;

namespace Sar.Telemetry.Api;

/// <summary>
/// Validates request bodies against the JSON Schemas of <c>contracts/schemas</c> (embedded in this assembly), so the service enforces the
/// contract itself and not a copy of it (ADR-0004 rule 1).
/// </summary>
internal static class ContractValidator
{
    private static readonly Lazy<EvaluationOptions> Options = new(Load);
    private static readonly JsonSchema LocationBatchSchema = new JsonSchemaBuilder().Ref(new Uri("https://sar.local/contracts/schemas/location.schema.json#/$defs/LocationBatch")).Build();

    /// <summary>True when the body is a valid <c>LocationBatch</c>.</summary>
    public static bool IsValidLocationBatch(JsonNode body) => LocationBatchSchema.Evaluate(body, Options.Value).IsValid;

    private static EvaluationOptions Load()
    {
        var options = new EvaluationOptions { EvaluateAs = SpecVersion.Draft202012, OutputFormat = OutputFormat.List, RequireFormatValidation = true };
        var assembly = Assembly.GetExecutingAssembly();
        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.StartsWith("contracts/", StringComparison.Ordinal)).Order(StringComparer.Ordinal))
        {
            using var stream = assembly.GetManifestResourceStream(name)!;
            using var reader = new StreamReader(stream);
            options.SchemaRegistry.Register(JsonSchema.FromText(reader.ReadToEnd()));
        }

        return options;
    }
}
