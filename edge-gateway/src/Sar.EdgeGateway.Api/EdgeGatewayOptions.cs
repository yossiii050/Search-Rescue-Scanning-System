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

    /// <summary>
    /// Default address of the <c>coverage</c> service: its Compose service name and container port,
    /// the same pattern as the other upstreams. Used when <see cref="CoverageBaseUrl"/> is not configured.
    /// </summary>
    public const string DefaultCoverageBaseUrl = "http://coverage:8080";

    /// <summary>
    /// Base URL of the <c>coverage</c> service (coverage snapshot and raw tracks, ICD-002 sections 4 and 4.2).
    /// Optional: defaults to <see cref="DefaultCoverageBaseUrl"/>; when set it must be an absolute http(s) URL.
    /// </summary>
    [Required]
    public string CoverageBaseUrl { get; set; } = DefaultCoverageBaseUrl;

    /// <summary>Default address of <c>identity</c> (Compose service name and container port).</summary>
    public const string DefaultIdentityBaseUrl = "http://identity:8080";

    /// <summary>Default address of <c>subject-vault</c> (Compose service name and container port).</summary>
    public const string DefaultSubjectVaultBaseUrl = "http://subject-vault:8080";

    /// <summary>Base URL of <c>subject-vault</c> (sensitive subject fields and their access record; ICD-006, S5-13).</summary>
    [Required]
    public string SubjectVaultBaseUrl { get; set; } = DefaultSubjectVaultBaseUrl;

    /// <summary>Largest request body of the subject photo upload route, in bytes (ADR-0022 rule 11: 5 MB photo plus overhead).</summary>
    [Range(1, 100_000_000)]
    public long PhotoUploadMaxBytes { get; set; } = 6 * 1024 * 1024;

    /// <summary>Default address of Keycloak (Compose service name and container port).</summary>
    public const string DefaultKeycloakBaseUrl = "http://keycloak:8080";

    /// <summary>Base URL of <c>identity</c> (<c>/v1/me</c>, users, qualifications, audit, security events; ICD-005, S4-11).</summary>
    [Required]
    public string IdentityBaseUrl { get; set; } = DefaultIdentityBaseUrl;

    /// <summary>
    /// Base URL of Keycloak, proxied under <c>/auth</c> so the C2 has one origin (S4-11). Keycloak runs with
    /// <c>KC_HTTP_RELATIVE_PATH=/auth</c>, so the path is forwarded unchanged.
    /// </summary>
    [Required]
    public string KeycloakBaseUrl { get; set; } = DefaultKeycloakBaseUrl;

    /// <summary>
    /// Login attempts per minute from one source address before the gateway answers <c>429</c> (NFR-604 "from a source").
    /// Counts the login form submit and the token endpoint.
    /// </summary>
    [Range(1, 100_000)]
    public int LoginRateLimitPerMinute { get; set; } = 30;

    /// <summary>
    /// When true, <c>X-Forwarded-Proto</c> and <c>X-Forwarded-Host</c> of the incoming request replace the scheme and host the gateway
    /// forwards to upstreams (Keycloak builds its public URLs, and so the token issuer, from them). Enable only when a trusted TLS proxy
    /// such as Tailscale Serve is the sole client of the gateway (development, deploy/compose/README.md). Off by default.
    /// </summary>
    public bool TrustForwardedHeaders { get; set; }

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
            (nameof(CoverageBaseUrl), CoverageBaseUrl),
            (nameof(IdentityBaseUrl), IdentityBaseUrl),
            (nameof(KeycloakBaseUrl), KeycloakBaseUrl),
            (nameof(SubjectVaultBaseUrl), SubjectVaultBaseUrl),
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
