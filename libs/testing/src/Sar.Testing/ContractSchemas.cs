using System.Text.Json.Nodes;
using Json.Schema;

namespace Sar.Testing;

/// <summary>
/// Validates JSON against the shared JSON Schemas of <c>contracts/schemas</c> (the same schemas the contract checks and the
/// generated clients are written from). Used by service tests to prove that responses and events match the contracts.
/// </summary>
public static class ContractSchemas
{
    private static readonly Lazy<EvaluationOptions> Options = new(Load);

    /// <summary>Result of a validation: <see cref="IsValid"/> and the error list.</summary>
    public sealed record Result(bool IsValid, IReadOnlyList<string> Errors);

    /// <summary>Validates <paramref name="json"/> against <c>&lt;file&gt;.schema.json#/$defs/&lt;definition&gt;</c>, for example ("c2", "OperationsSnapshot").</summary>
    public static Result Validate(string file, string definition, string json)
    {
        var schema = new JsonSchemaBuilder().Ref(new Uri($"https://sar.local/contracts/schemas/{file}.schema.json#/$defs/{definition}")).Build();
        var results = schema.Evaluate(JsonNode.Parse(json), Options.Value);
        var errors = results.IsValid
            ? []
            : (results.Details ?? []).Where(d => d.Errors is not null).SelectMany(d => d.Errors!.Select(e => $"{d.InstanceLocation}: {e.Value}")).ToList();
        return new Result(results.IsValid, errors);
    }

    /// <summary>The repository root: the folder with <c>global.json</c>, found upward from the test assembly.</summary>
    public static string RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("repository root not found");
    }

    private static EvaluationOptions Load()
    {
        var options = new EvaluationOptions { EvaluateAs = SpecVersion.Draft202012, OutputFormat = OutputFormat.List, RequireFormatValidation = true };
        var directory = Path.Combine(RepositoryRoot(), "contracts", "schemas");
        foreach (var file in Directory.EnumerateFiles(directory, "*.schema.json").Order(StringComparer.Ordinal))
        {
            options.SchemaRegistry.Register(JsonSchema.FromFile(file));
        }

        return options;
    }
}
