using System.Text.Json;
using System.Text.Json.Serialization;

namespace Sar.Contracts;

/// <summary>JSON options shared by the generated models and clients (docs/conventions/dotnet.md section 9).</summary>
public static class ContractJson
{
    /// <summary>Camel-case names, no indentation, nulls omitted where the contract says optional.</summary>
    public static JsonSerializerOptions Options { get; } = Create();

    private static JsonSerializerOptions Create()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            // Polymorphic discriminators (`type`) may appear in any position in incoming JSON.
            AllowOutOfOrderMetadataProperties = true,
            DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        };
        options.MakeReadOnly(populateMissingResolver: true);
        return options;
    }
}
