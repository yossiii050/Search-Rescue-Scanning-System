using Microsoft.Extensions.Options;
using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>Configuration section <c>Sar:Identity:InitialAdministrator</c> (FR-104, ADR-0019 rule 6). Empty <see cref="Username"/>: no seeding.</summary>
public sealed class InitialAdministratorOptions
{
    public const string Section = "Sar:Identity:InitialAdministrator";

    /// <summary>Login name of the account to seed. Required for a deployment that has no System Administrator yet.</summary>
    public string Username { get; set; } = string.Empty;

    /// <summary>Display name; the username when empty.</summary>
    public string DisplayName { get; set; } = string.Empty;

    /// <summary>Mobile phone, E.164 (the realm requires it).</summary>
    public string Phone { get; set; } = string.Empty;

    /// <summary>
    /// Code of the role to give the seeded account (the System Administrator, FR-104). Role codes are data, never code (ADR-0013): the
    /// default comes from <c>appsettings.json</c> of the service.
    /// </summary>
    public string Role { get; set; } = string.Empty;

    /// <summary>Temporary password from a secret; Keycloak forces a change at the first login. Never logged.</summary>
    public string TemporaryPassword { get; set; } = string.Empty;

    public bool IsConfigured => !string.IsNullOrWhiteSpace(Username);
}

/// <summary>Fails startup, naming the key, when a configured initial administrator cannot be created.</summary>
public sealed class InitialAdministratorOptionsValidator : IValidateOptions<InitialAdministratorOptions>
{
    public ValidateOptionsResult Validate(string? name, InitialAdministratorOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        if (!options.IsConfigured)
        {
            return ValidateOptionsResult.Success;
        }

        var failures = new List<string>();
        if (!ProfileRules.IsValidPhone(options.Phone))
        {
            failures.Add($"Configuration '{InitialAdministratorOptions.Section}:Phone' is invalid: an E.164 phone number is required.");
        }

        if (string.IsNullOrWhiteSpace(options.Role))
        {
            failures.Add($"Configuration '{InitialAdministratorOptions.Section}:Role' is invalid: the code of the administrator role is required.");
        }

        if (options.TemporaryPassword.Length < 8)
        {
            failures.Add($"Configuration '{InitialAdministratorOptions.Section}:TemporaryPassword' is invalid: at least 8 characters are required.");
        }

        if (!string.IsNullOrEmpty(options.DisplayName) && !ProfileRules.IsValidDisplayName(options.DisplayName))
        {
            failures.Add($"Configuration '{InitialAdministratorOptions.Section}:DisplayName' is invalid: at most {ProfileRules.DisplayNameMaxLength} characters.");
        }

        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }
}

/// <summary>Configuration section <c>Sar:Identity:Reconciliation</c> (ADR-0019 rule 3).</summary>
public sealed class ReconciliationOptions
{
    public const string Section = "Sar:Identity:Reconciliation";

    /// <summary>Runs the background job. Switched off in tests and tools that drive <c>ReconciliationService</c> themselves.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Time between runs. Initial value 5 minutes.</summary>
    public TimeSpan Interval { get; set; } = TimeSpan.FromMinutes(5);

    /// <summary>Accounts created up to this long before the last complete run are looked at again. Initial value 10 minutes.</summary>
    public TimeSpan Overlap { get; set; } = TimeSpan.FromMinutes(10);
}
