using System.Text.Json.Nodes;
using Json.Schema;

namespace Sar.Simulator.Core.Tests;

/// <summary>
/// Validates JSON payloads directly against the repository's JSON Schema 2020-12 contract files
/// (contracts/schemas/location.schema.json, referenced by contracts/openapi/telemetry.v1.yaml)
/// using JsonSchema.Net 7.4.0 (MIT).
/// </summary>
public sealed class LocationBatchSchemaValidator
{
    private static readonly Uri LocationBatchRef = new("https://sar.local/contracts/schemas/location.schema.json#/$defs/LocationBatch");
    private static readonly Uri BatchResultRef = new("https://sar.local/contracts/schemas/location.schema.json#/$defs/BatchResult");

    private readonly JsonSchema _locationBatchSchema;
    private readonly JsonSchema _batchResultSchema;
    private readonly EvaluationOptions _options;

    public LocationBatchSchemaValidator()
    {
        var schemasDir = FindContractsDirectory("schemas");

        _options = new EvaluationOptions
        {
            EvaluateAs = SpecVersion.Draft202012,
            OutputFormat = OutputFormat.List,
            RequireFormatValidation = true,
        };

        foreach (var file in Directory.GetFiles(schemasDir, "*.schema.json").Order(StringComparer.Ordinal))
        {
            var schema = JsonSchema.FromFile(file);
            _options.SchemaRegistry.Register(schema);
        }

        _locationBatchSchema = new JsonSchemaBuilder().Ref(LocationBatchRef).Build();
        _batchResultSchema = new JsonSchemaBuilder().Ref(BatchResultRef).Build();
    }

    public ValidationOutcome ValidateLocationBatch(string json) => Validate(_locationBatchSchema, json);

    public ValidationOutcome ValidateBatchResult(string json) => Validate(_batchResultSchema, json);

    public static string FindContractsDirectory(string subDirectory)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "contracts", subDirectory)))
        {
            dir = dir.Parent;
        }

        return dir is null
            ? throw new DirectoryNotFoundException($"Could not locate contracts/{subDirectory} from {AppContext.BaseDirectory}.")
            : Path.Combine(dir.FullName, "contracts", subDirectory);
    }

    private ValidationOutcome Validate(JsonSchema schema, string json)
    {
        var node = JsonNode.Parse(json);
        var results = schema.Evaluate(node, _options);
        if (results.IsValid)
        {
            return new ValidationOutcome(true, []);
        }

        var errors = CollectErrors(results);
        return new ValidationOutcome(false, errors);
    }

    private static List<string> CollectErrors(EvaluationResults root)
    {
        var errors = new List<string>();
        if (root.Errors is not null)
        {
            foreach (var (keyword, message) in root.Errors)
            {
                errors.Add($"{root.InstanceLocation} [{keyword}]: {message}");
            }
        }

        foreach (var detail in root.Details)
        {
            if (detail.Errors is null)
            {
                continue;
            }

            foreach (var (keyword, message) in detail.Errors)
            {
                errors.Add($"{detail.InstanceLocation} [{keyword}]: {message}");
            }
        }

        if (errors.Count == 0)
        {
            errors.Add("Schema validation failed without detailed keyword messages.");
        }

        return errors;
    }

    public sealed record ValidationOutcome(bool IsValid, IReadOnlyList<string> Errors);
}
