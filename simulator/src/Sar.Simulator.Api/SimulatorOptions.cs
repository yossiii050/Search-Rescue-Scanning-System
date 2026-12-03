using System.ComponentModel.DataAnnotations;

namespace Sar.Simulator.Api;

/// <summary>Configuration section <c>Sar:Simulator</c>.</summary>
public sealed class SimulatorOptions
{
    public const string Section = "Sar:Simulator";

    /// <summary>Base URL of the <c>operations</c> API (participations).</summary>
    [Required]
    [Url]
    public string? OperationsBaseUrl { get; set; }

    /// <summary>Base URL of the <c>telemetry</c> API (uploads).</summary>
    [Required]
    [Url]
    public string? TelemetryBaseUrl { get; set; }

    /// <summary>
    /// Optional URL of the field hub (<c>.../hubs/field</c>, ICD-001 section 4.4). When set, the downlink of every simulated participation is also pushed;
    /// without it the downlink arrives with the batch responses and by pull (S7-10).
    /// </summary>
    [Url]
    public string? FieldHubUrl { get; set; }

    /// <summary>OAuth2 token endpoint of the Keycloak realm (<c>.../protocol/openid-connect/token</c>).</summary>
    [Required(ErrorMessage = "Sar:Simulator:TokenEndpoint is required for OAuth2 client-credentials authentication.")]
    [Url]
    public string? TokenEndpoint { get; set; }

    /// <summary>Confidential OAuth2 client identifier (default <c>simulator</c>).</summary>
    [Required(ErrorMessage = "Sar:Simulator:ClientId is required for OAuth2 client-credentials authentication.")]
    public string? ClientId { get; set; } = "simulator";

    /// <summary>Client secret for the confidential OAuth2 client. Startup fails when empty (S4-12 AC 2).</summary>
    [Required(ErrorMessage = "Sar:Simulator:ClientSecret is required; refusing to start simulator without client credentials.")]
    public string? ClientSecret { get; set; }

    /// <summary>
    /// Optional public origin (for example <c>http://localhost:5000</c>) forwarded as <c>X-Forwarded-Proto</c> and
    /// <c>X-Forwarded-Host</c> when talking directly to Keycloak inside Compose so the issued token carries the public issuer.
    /// </summary>
    [Url]
    public string? TokenPublicOrigin { get; set; }

    /// <summary>Seconds before token expiry to proactively refresh the access token (S4-12 AC 1).</summary>
    [Range(5, 300)]
    public int TokenRefreshAheadSec { get; set; } = 30;

    [Range(1, 1000)]
    public int MaxSearchersPerRun { get; set; } = 200;

    [Range(1, 100)]
    public int MaxRuns { get; set; } = 10;

    /// <summary>
    /// Seconds after a searcher started in which a downlink <c>stop</c> before its first accepted batch is read as "telemetry does not know
    /// that the participation is scanning yet" (eventual consistency, OQ-019), not as the end of the collection. Later a <c>stop</c> ends it.
    /// </summary>
    [Range(0, 600)]
    public int CollectionStartGraceSec { get; set; } = 30;
}
