using System.Text.RegularExpressions;

namespace Sar.Messaging;

/// <summary>
/// Subject naming of ICD-003 section 2: <c>sar.&lt;domain&gt;.&lt;event-name&gt;.&lt;incidentId&gt;</c>. The <c>identity</c> domain has no incident
/// (ICD-005 section 2.1): user events go to <c>sar.identity.user.&lt;userId&gt;</c> whatever their type, so the stream keeps the latest state of each
/// user; the qualification catalog event goes to <c>sar.identity.catalog</c>. A user's contact details go to
/// <c>sar.identity-contact.&lt;userId&gt;</c>, outside the <c>IDENTITY</c> subjects, so that only the service that needs them consumes them
/// (ICD-005 section 2.4).
/// </summary>
public static partial class EventSubjects
{
    [GeneratedRegex(@"^sar\.(?<domain>[a-z][a-z0-9-]*)\.(?<name>[a-z][a-z0-9-]*)\.v(?<major>[0-9]+)$", RegexOptions.CultureInvariant)]
    private static partial Regex TypePattern();

    private const string IdentityDomain = "identity";
    private const string CatalogEventName = "qualification-catalog-changed";
    private const string IdentityContactDomain = "identity-contact";

    /// <summary>True for the events that have no incident (the <c>identity</c> and <c>identity-contact</c> domains).</summary>
    public static bool IsIncidentless(string type) =>
        type.StartsWith("sar.identity.", StringComparison.Ordinal) || type.StartsWith("sar.identity-contact.", StringComparison.Ordinal);

    /// <summary>Subject of an event: the type without its major version, then the incident id (identity events: see the type summary).</summary>
    public static string For(EventEnvelope envelope)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        var match = TypePattern().Match(envelope.Type);
        if (!match.Success)
        {
            throw new ArgumentException($"Event type '{envelope.Type}' does not match sar.<domain>.<event-name>.v<major>.", nameof(envelope));
        }

        var domain = match.Groups["domain"].Value;
        if (domain == IdentityDomain)
        {
            return match.Groups["name"].Value == CatalogEventName ? "sar.identity.catalog" : $"sar.identity.user.{UserOf(envelope):D}";
        }

        if (domain == IdentityContactDomain)
        {
            return $"sar.identity-contact.{UserOf(envelope):D}";
        }

        if (envelope.IncidentId == Guid.Empty)
        {
            throw new ArgumentException($"Event '{envelope.Type}' needs an incident id.", nameof(envelope));
        }

        return $"sar.{domain}.{match.Groups["name"].Value}.{envelope.IncidentId:D}";
    }

    private static Guid UserOf(EventEnvelope envelope) =>
        envelope.Data.ValueKind == System.Text.Json.JsonValueKind.Object
        && envelope.Data.TryGetProperty("userId", out var user)
        && Guid.TryParse(user.GetString(), out var userId)
            ? userId
            : throw new ArgumentException("An identity user event carries the userId of its user.", nameof(envelope));
}
