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

    private static readonly JsonSchema PriorityEventSchema = new JsonSchemaBuilder().Ref(new Uri("https://sar.local/contracts/schemas/location.schema.json#/$defs/PriorityEvent")).Build();
    private static readonly JsonSchema DownlinkAckSchema = new JsonSchemaBuilder().Ref(new Uri("https://sar.local/contracts/schemas/downlink.schema.json#/$defs/DownlinkAck")).Build();

    /// <summary>True when the body is a valid <c>PriorityEvent</c> (ICD-001 section 3).</summary>
    public static bool IsValidPriorityEvent(JsonNode body) => PriorityEventSchema.Evaluate(body, Options.Value).IsValid;

    /// <summary>True when the body is a valid <c>DownlinkAck</c> (ICD-001 section 4.3).</summary>
    public static bool IsValidDownlinkAck(JsonNode body) => DownlinkAckSchema.Evaluate(body, Options.Value).IsValid;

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
