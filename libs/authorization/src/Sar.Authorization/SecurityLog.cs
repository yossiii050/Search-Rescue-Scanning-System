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

    [LoggerMessage(EventId = 5001, Level = LogLevel.Warning, Message = "Authorization denied: subject {Subject} lacks {Capability} ({Reason})")]
    public static partial void Denied(ILogger logger, string subject, string capability, string reason);
}
