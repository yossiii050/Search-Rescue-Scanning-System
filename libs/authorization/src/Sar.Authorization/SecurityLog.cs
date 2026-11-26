using Microsoft.Extensions.Logging;

namespace Sar.Authorization;

/// <summary>
/// Security events (NFR-605, basic form): authorization denials go to the logger category <c>Sar.Security</c>, so they
/// can be routed separately from incident logs. No tokens or personal data: only the subject id and the capability.
/// </summary>
public static partial class SecurityLog
{
    public const string Category = "Sar.Security";

    public static ILogger Create(ILoggerFactory factory)
    {
        ArgumentNullException.ThrowIfNull(factory);
        return factory.CreateLogger(Category);
    }

    /// <summary>One record per rejection (NFR-605, ADR-0019 rule 11): the log time, the subject, the source (client address), the capability, and the reason code.</summary>
    [LoggerMessage(EventId = 5001, Level = LogLevel.Warning, Message = "Authorization denied: subject {Subject} from {Source} lacks {Capability} ({Reason})")]
    public static partial void Denied(ILogger logger, string subject, string source, string capability, string reason);
}
