namespace Sar.Messaging;

/// <summary>A JetStream stream (ICD-003 section 2, ICD-004 section 2.1, ICD-005 section 2.1): limits-based retention, a maximum age (zero: no age limit).</summary>
public sealed record StreamDefinition(string Name, string Subjects, TimeSpan MaxAge)
{
    /// <summary>Window in which a second publish with the same <c>Nats-Msg-Id</c> is dropped.</summary>
    public TimeSpan DuplicateWindow { get; init; } = TimeSpan.FromMinutes(2);

    /// <summary>Maximum messages kept per subject; 0 means no limit. 1 keeps only the latest message of a subject (the <c>IDENTITY</c> stream).</summary>
    public long MaxMessagesPerSubject { get; init; }

    public static StreamDefinition Telemetry { get; } = new("TELEMETRY", "sar.telemetry.>", TimeSpan.FromDays(7));

    public static StreamDefinition Coverage { get; } = new("COVERAGE", "sar.coverage.>", TimeSpan.FromHours(24));

    public static StreamDefinition Operations { get; } = new("OPERATIONS", "sar.operations.>", TimeSpan.FromDays(30));

    /// <summary>
    /// Identity events (ICD-005 section 2.1): no max age and one message per subject (<c>sar.identity.user.&lt;userId&gt;</c> keeps the latest
    /// state), so a consumer rebuilds its identity read model by replaying the stream from the beginning.
    /// </summary>
    public static StreamDefinition Identity { get; } = new("IDENTITY", "sar.identity.>", TimeSpan.Zero) { MaxMessagesPerSubject = 1 };

    /// <summary>
    /// Contact details of users (ICD-005 section 2.4): a stream of its own, so that only the service that needs them receives them; no max
    /// age and one message per subject, as <see cref="Identity"/>.
    /// </summary>
    public static StreamDefinition IdentityContact { get; } = new("IDENTITY_CONTACT", "sar.identity-contact.>", TimeSpan.Zero) { MaxMessagesPerSubject = 1 };

    /// <summary>Events of <c>subject-vault</c> (ICD-006 section 2.1): field names only, never sensitive values.</summary>
    public static StreamDefinition SubjectVault { get; } = new("SUBJECT_VAULT", "sar.subject-vault.>", TimeSpan.FromDays(30));

    /// <summary>The streams of the contracts (ICD-003, ICD-004, ICD-005, ICD-006).</summary>
    public static IReadOnlyList<StreamDefinition> Known { get; } = [Telemetry, Coverage, Operations, Identity, SubjectVault, IdentityContact];
}
