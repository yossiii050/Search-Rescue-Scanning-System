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

    /// <summary>Interval of the processing cycle: at most one cycle per incident per interval (ADR-0018 rule 13; default 1 s).</summary>
    [Range(0.02, 3600)]
    public double CycleIntervalSec { get; set; } = 1;

    /// <summary>Minimum time between two <c>gaps-updated</c> events of an incident (ADR-0018 rule 14; default 5 s).</summary>
    [Range(0, 600)]
    public double GapsIntervalSec { get; set; } = 5;

    /// <summary>Upper bound of participations whose dirty buckets are recomputed in parallel within one cycle (also capped by the processor count; S5-00).</summary>
    [Range(1, 64)]
    public int MaxCycleParallelism { get; set; } = 8;

    /// <summary>Items per <c>coverage.updated</c> event; a larger change is split (ADR-0018 rule 14).</summary>
    [Range(1, 5000)]
    public int MaxItemsPerEvent { get; set; } = 500;
}
