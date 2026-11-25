namespace Sar.Messaging;

/// <summary>A JetStream stream (ICD-003 section 2, ICD-004 section 2.1): limits-based retention, a maximum age.</summary>
public sealed record StreamDefinition(string Name, string Subjects, TimeSpan MaxAge)
{
    /// <summary>Window in which a second publish with the same <c>Nats-Msg-Id</c> is dropped.</summary>
    public TimeSpan DuplicateWindow { get; init; } = TimeSpan.FromMinutes(2);

    public static StreamDefinition Telemetry { get; } = new("TELEMETRY", "sar.telemetry.>", TimeSpan.FromDays(7));

    public static StreamDefinition Coverage { get; } = new("COVERAGE", "sar.coverage.>", TimeSpan.FromHours(24));

    public static StreamDefinition Operations { get; } = new("OPERATIONS", "sar.operations.>", TimeSpan.FromDays(30));

    /// <summary>The streams of the contracts (ICD-003, ICD-004).</summary>
    public static IReadOnlyList<StreamDefinition> Known { get; } = [Telemetry, Coverage, Operations];
}
