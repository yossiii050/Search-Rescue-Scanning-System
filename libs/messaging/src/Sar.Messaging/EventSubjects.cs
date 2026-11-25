using System.Text.RegularExpressions;

namespace Sar.Messaging;

/// <summary>Subject naming of ICD-003 section 2: <c>sar.&lt;domain&gt;.&lt;event-name&gt;.&lt;incidentId&gt;</c>.</summary>
public static partial class EventSubjects
{
    [GeneratedRegex(@"^sar\.(?<domain>[a-z][a-z0-9-]*)\.(?<name>[a-z][a-z0-9-]*)\.v(?<major>[0-9]+)$", RegexOptions.CultureInvariant)]
    private static partial Regex TypePattern();

    /// <summary>Subject of an event: the type without its major version, then the incident id.</summary>
    public static string For(EventEnvelope envelope)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        var match = TypePattern().Match(envelope.Type);
        if (!match.Success)
        {
            throw new ArgumentException($"Event type '{envelope.Type}' does not match sar.<domain>.<event-name>.v<major>.", nameof(envelope));
        }

        return $"sar.{match.Groups["domain"].Value}.{match.Groups["name"].Value}.{envelope.IncidentId:D}";
    }
}
