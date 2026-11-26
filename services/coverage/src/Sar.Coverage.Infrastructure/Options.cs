using System.ComponentModel.DataAnnotations;

namespace Sar.Coverage.Infrastructure;

/// <summary>Configuration section <c>Sar:Coverage:Database</c>.</summary>
public sealed class CoverageDatabaseOptions
{
    public const string Section = "Sar:Coverage:Database";

    /// <summary>PostgreSQL connection string of the <c>coverage</c> database (own database, ADR-0002 rule 1).</summary>
    [Required]
    public string? ConnectionString { get; set; }

    /// <summary>Apply migrations when the service starts (development and tests). Deployments run <c>--migrate</c> instead.</summary>
    public bool MigrateOnStartup { get; set; }
}

/// <summary>Configuration section <c>Sar:Coverage</c>: service configuration of the coverage computation (ADR-0018 rule 6).</summary>
public sealed class CoverageOptions
{
    public const string Section = "Sar:Coverage";

    /// <summary>Length of a coverage time bucket in seconds (default 300).</summary>
    [Range(10, 86_400)]
    public int BucketSeconds { get; set; } = 300;

    /// <summary>Delay before an event that cannot be applied yet (its read model is not ready, or the database is unavailable) is redelivered.</summary>
    [Range(0.2, 300)]
    public double ConsumerRetryDelaySec { get; set; } = 3;
}
