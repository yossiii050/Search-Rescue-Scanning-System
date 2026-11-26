using System.ComponentModel.DataAnnotations;

namespace Sar.Identity.Infrastructure;

/// <summary>Configuration section <c>Sar:Identity:Keycloak</c>: the Keycloak admin API and the service account <c>identity-admin</c> (ADR-0007 rule 7, D6).</summary>
public sealed class KeycloakOptions
{
    public const string Section = "Sar:Identity:Keycloak";

    /// <summary>Base URL of Keycloak including its relative path, for example <c>http://keycloak:8080/auth</c>.</summary>
    [Required]
    public string? BaseUrl { get; set; }

    public string Realm { get; set; } = "sar";

    public string ClientId { get; set; } = "identity-admin";

    /// <summary>Secret of the confidential client. From the environment or a secret store, never from a committed file.</summary>
    [Required]
    public string? ClientSecret { get; set; }

    /// <summary>Time limit of one call to Keycloak. A slower answer counts as unavailable.</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(10);
}
