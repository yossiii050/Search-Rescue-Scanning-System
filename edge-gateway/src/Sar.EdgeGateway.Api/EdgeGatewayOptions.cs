using System.ComponentModel.DataAnnotations;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Configuration for the edge gateway (YARP upstream destinations and browser CORS origins).
/// Validated on startup via <c>AddValidatedOptions</c> (docs/conventions/dotnet.md section 4).
/// </summary>
public sealed class EdgeGatewayOptions : IValidatableObject
{
    public const string Section = "Sar:EdgeGateway";

    [Required]
    public string TelemetryBaseUrl { get; set; } = string.Empty;

    [Required]
    public string OperationsBaseUrl { get; set; } = string.Empty;

    [Required]
    public string RealtimeGatewayBaseUrl { get; set; } = string.Empty;

    [Required]
    public string SimulatorBaseUrl { get; set; } = string.Empty;

    [Required]
    [MinLength(1)]
    public string[] AllowedOrigins { get; set; } = [];

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        foreach (var (name, value) in new[]
        {
            (nameof(TelemetryBaseUrl), TelemetryBaseUrl),
            (nameof(OperationsBaseUrl), OperationsBaseUrl),
            (nameof(RealtimeGatewayBaseUrl), RealtimeGatewayBaseUrl),
            (nameof(SimulatorBaseUrl), SimulatorBaseUrl),
        })
        {
            if (!IsHttpUri(value))
            {
                yield return new ValidationResult(
                    "Must be an absolute http or https URL.",
                    [name]);
            }
        }

        for (var i = 0; i < AllowedOrigins.Length; i++)
        {
            var origin = AllowedOrigins[i];
            if (string.Equals(origin, "*", StringComparison.Ordinal) || !IsHttpOrigin(origin))
            {
                yield return new ValidationResult(
                    $"Origin at index {i} must be an explicit http or https origin (no wildcard, path, query, or fragment).",
                    [nameof(AllowedOrigins)]);
            }
        }
    }

    private static bool IsHttpUri(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);

    private static bool IsHttpOrigin(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        && string.Equals(uri.AbsolutePath, "/", StringComparison.Ordinal)
        && string.IsNullOrEmpty(uri.Query)
        && string.IsNullOrEmpty(uri.Fragment)
        && !value.EndsWith('/');
}
