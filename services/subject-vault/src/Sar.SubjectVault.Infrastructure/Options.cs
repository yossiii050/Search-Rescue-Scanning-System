using System.ComponentModel.DataAnnotations;

namespace Sar.SubjectVault.Infrastructure;

/// <summary>Configuration section <c>Sar:SubjectVault:Database</c> (own database and runtime role, ADR-0002 rule 1, ADR-0023).</summary>
public sealed class VaultDatabaseOptions
{
    public const string Section = "Sar:SubjectVault:Database";

    /// <summary>Connection string of the <c>subject_vault</c> database; the service runs with the runtime role.</summary>
    [Required]
    public string? ConnectionString { get; set; }

    /// <summary>Owner connection used only by <c>--migrate</c> (ADR-0023). When absent, <see cref="ConnectionString"/> is used for the migration too.</summary>
    public string? MigrationConnectionString { get; set; }

    /// <summary>Runtime role that receives its grants after the migrations; absent or not existing means no grants.</summary>
    public string? RuntimeRole { get; set; }

    /// <summary>Apply migrations when the service starts (development and tests). Deployments run <c>--migrate</c> instead.</summary>
    public bool MigrateOnStartup { get; set; }
}

/// <summary>Configuration section <c>Sar:SubjectVault</c>.</summary>
public sealed class VaultOptions
{
    public const string Section = "Sar:SubjectVault";

    /// <summary>How long a request for a subject the read model does not know yet waits for it (ADR-0022 rule 5: 2 s), in milliseconds.</summary>
    [Range(0, 30000)]
    public int CatchUpWaitMs { get; set; } = 2000;

    /// <summary>Delay before an event that cannot be applied yet is redelivered, in seconds.</summary>
    [Range(0.2, 300)]
    public double ConsumerRetryDelaySec { get; set; } = 3;
}
