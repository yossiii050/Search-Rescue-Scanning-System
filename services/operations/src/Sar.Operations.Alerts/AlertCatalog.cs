using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;
using Sar.Operations.Alerts.Contracts;

namespace Sar.Operations.Alerts;

/// <summary>Configuration section <c>Sar:Operations:Alerts</c>: catalog entries that add to or replace the MVP defaults (FR-805 AC 3).</summary>
public sealed class AlertsOptions
{
    public const string Section = "Sar:Operations:Alerts";

    public List<AlertCatalogEntryOptions> Catalog { get; set; } = [];

    /// <summary>
    /// The bundle a Team Leader participation holds, to decide whether a leader may receive a <c>subject-found</c> copy (ADR-0025 rule 13): a participation has
    /// no user principal in Exercise incidents, so its capabilities come from this bundle (OQ-055). The bundle name is configuration data
    /// (<c>appsettings.json</c> of the API, ADR-0013 rule 2), never a literal in code; the host does not start without it.
    /// </summary>
    public string TeamLeaderBundle { get; set; } = string.Empty;
}

/// <summary>One configured catalog entry.</summary>
public sealed class AlertCatalogEntryOptions
{
    [Required]
    public string Type { get; set; } = string.Empty;

    [Required]
    public string Level { get; set; } = string.Empty;

    public string TeamLeaderDelivery { get; set; } = Contracts.TeamLeaderDelivery.None;

    public bool AutoClear { get; set; }
}

/// <summary>The catalog: the MVP entries of ICD-004 section 1.18, then the configured entries by type (a configured type replaces a default).</summary>
internal sealed class AlertCatalog : IAlertCatalog
{
    private static readonly string[] Levels = [AlertLevels.Critical, AlertLevels.Warning, AlertLevels.Info];
    private static readonly string[] Deliveries = [TeamLeaderDelivery.None, TeamLeaderDelivery.OwnTeamMember, TeamLeaderDelivery.SenderTeam];
    private readonly Dictionary<string, AlertCatalogEntry> _byType;

    public AlertCatalog(IOptions<AlertsOptions> options)
    {
        ArgumentNullException.ThrowIfNull(options);
        _byType = Defaults.ToDictionary(e => e.Type, StringComparer.Ordinal);
        foreach (var entry in options.Value.Catalog)
        {
            if (string.IsNullOrWhiteSpace(entry.Type))
            {
                throw new InvalidOperationException("A configured alert type needs a code.");
            }

            if (!Levels.Contains(entry.Level, StringComparer.Ordinal))
            {
                throw new InvalidOperationException($"Alert type '{entry.Type}' has level '{entry.Level}'; a type has exactly one of critical, warning, info.");
            }

            if (!Deliveries.Contains(entry.TeamLeaderDelivery, StringComparer.Ordinal))
            {
                throw new InvalidOperationException($"Alert type '{entry.Type}' has an unknown Team Leader delivery '{entry.TeamLeaderDelivery}'.");
            }

            _byType[entry.Type] = new AlertCatalogEntry(entry.Type, entry.Level, entry.TeamLeaderDelivery, entry.AutoClear);
        }

        Entries = [.. _byType.Values];
    }

    public static IReadOnlyList<AlertCatalogEntry> Defaults { get; } =
    [
        new(AlertTypes.Sos, AlertLevels.Critical, TeamLeaderDelivery.OwnTeamMember, false),
        new(AlertTypes.SubjectFound, AlertLevels.Critical, TeamLeaderDelivery.SenderTeam, false),
        new(AlertTypes.CriticalFinding, AlertLevels.Critical, TeamLeaderDelivery.SenderTeam, false),
        new(AlertTypes.LostContact, AlertLevels.Warning, TeamLeaderDelivery.OwnTeamMember, true),
        new(AlertTypes.BatteryCritical, AlertLevels.Warning, TeamLeaderDelivery.OwnTeamMember, false),
        new(AlertTypes.ProbablyBatteryDepleted, AlertLevels.Warning, TeamLeaderDelivery.None, true),
        new(AlertTypes.TeamWithoutLeader, AlertLevels.Warning, TeamLeaderDelivery.None, true),
        new(AlertTypes.LowBatteryAtJoin, AlertLevels.Warning, TeamLeaderDelivery.None, false),
        new(AlertTypes.TlQualificationRevoked, AlertLevels.Warning, TeamLeaderDelivery.None, false),
        new(AlertTypes.ParticipantJoined, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.JoinRequestPending, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.AssignmentAccepted, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.AssignmentRejected, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.TaskOutcomeReported, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.TeamInvitationDeclined, AlertLevels.Info, TeamLeaderDelivery.None, false),
        new(AlertTypes.ParticipantCheckedOut, AlertLevels.Info, TeamLeaderDelivery.None, false),
    ];

    public IReadOnlyList<AlertCatalogEntry> Entries { get; }

    public AlertCatalogEntry? Find(string type) => _byType.GetValueOrDefault(type);
}
