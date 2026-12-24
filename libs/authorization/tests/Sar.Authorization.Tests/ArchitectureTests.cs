using System.Text.RegularExpressions;

namespace Sar.Authorization.Tests;

/// <summary>
/// S2-07 AC 2: code never checks role names (ADR-0013 rule 1). Role and bundle names are configuration data. <c>\bRoles =</c> is the ASP.NET
/// role argument of an attribute; a member that merely ends in the word, such as <c>GlobalRoles</c> of the identity contract models, is data
/// and not a role check (narrowed in S4-05 with the Product Owner's approval). Contract codes that contain a role word are listed one by one in
/// <see cref="NotRoleReferences"/> (S9-01, OQ-160); the pattern itself is unchanged.
/// </summary>
public sealed partial class ArchitectureTests
{
    [GeneratedRegex(@"incident-commander|c2-operator|exercise-controller|team-leader|system-administrator|IncidentCommander|ExerciseController|C2Operator|TeamLeader|SystemAdministrator|IsInRole\s*\(|\bRoles\s*=", RegexOptions.CultureInvariant)]
    private static partial Regex RoleReference();

    private static string RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("repository root not found");
    }

    private static bool IsProductionSource(string path)
    {
        var sep = Path.DirectorySeparatorChar;
        return !path.Contains($"{sep}tests{sep}", StringComparison.Ordinal)
            && !path.Contains($"{sep}bin{sep}", StringComparison.Ordinal)
            && !path.Contains($"{sep}obj{sep}", StringComparison.Ordinal)
            && !path.Contains($"{sep}node_modules{sep}", StringComparison.Ordinal)
            && !path.Contains($"{sep}spikes{sep}", StringComparison.Ordinal)
            && !path.Contains($"{sep}Generated{sep}", StringComparison.Ordinal);
    }

    /// <summary>
    /// Exact text that contains a role word but names no role and checks none (S9-01, OQ-160): codes of open catalogs fixed by an ICD or ADR, and the one
    /// appointment with a uniqueness rule. Each snippet is removed from the file text before the scan, only in the file it names (any file when null), so
    /// every other mention of a role name, including the same name in another form or place, still fails. A new entry needs the Product Owner's approval.
    /// </summary>
    private static readonly (string? File, string Snippet, string Reason)[] NotRoleReferences =
    [
        (null, "TeamLeaderDelivery", "ADR-0025 rule 13: the alert catalog column that says who gets a Team Leader copy"),
        (null, "TeamLeaderBundle", "the configuration key that names the bundle a leader participation holds (OQ-055); the bundle name is configuration"),
        (null, "\"team-leader-appointed\"", "ICD-004 event log entry type code"),
        (null, "TeamLeaderAppointed", "ICD-004 event log entry type constant"),
        (null, "\"team-leader-missing\"", "ICD-004 event log entry type code"),
        (null, "TeamLeaderMissing", "ICD-004 event log entry type constant"),
        (null, "TeamModes.TeamLeader", "FR-314 AC 3 supervision mode code of a team (ICD-004 Team.supervisionMode)"),
        ("services/operations/src/Sar.Operations.Participation/TeamRecord.cs", "public const string TeamLeader = \"team-leader\";", "FR-314 AC 3 supervision mode code, declared in TeamModes"),
        (null, "'incident-commander' = ANY(appointments)", "ADR-0025 rule 19: unique index filter of the appointment (model and EF migrations)"),
        ("services/operations/src/Sar.Operations.Participation/ParticipationService.cs", "private const string CommanderAppointment = \"incident-commander\";", "ADR-0025 rule 19: the appointment code that is unique per incident, a data rule and not an authorization check"),
    ];

    private static string WithoutNotRoleReferences(string relativePath, string text)
    {
        foreach (var (file, snippet, _) in NotRoleReferences)
        {
            if (file is null || string.Equals(file, relativePath, StringComparison.Ordinal))
            {
                text = text.Replace(snippet, string.Empty, StringComparison.Ordinal);
            }
        }

        return text;
    }

    private static string RelativePath(string path) => Path.GetRelativePath(RepositoryRoot(), path).Replace('\\', '/');

    [Fact]
    public void No_production_source_file_refers_to_a_role_name_or_checks_roles()
    {
        var offenders = Directory.EnumerateFiles(RepositoryRoot(), "*.cs", SearchOption.AllDirectories)
            .Where(IsProductionSource)
            .Select(RelativePath)
            .Where(f => RoleReference().IsMatch(WithoutNotRoleReferences(f, File.ReadAllText(Path.Combine(RepositoryRoot(), f)))))
            .ToList();

        Assert.Empty(offenders);
    }

    [Theory]
    [InlineData("if (bundle == \"team-leader\") { }")]
    [InlineData("var x = \"incident-commander\";")]
    [InlineData("if (user.IsInRole(\"x\")) { }")]
    [InlineData("[Authorize(Roles = \"x\")]")]
    [InlineData("var leader = TeamLeader;")]
    [InlineData("const string IncidentCommander = \"incident-commander\";")]
    [InlineData("public const string TeamLeader = \"team-leader\";")]
    public void A_role_reference_outside_the_listed_snippets_is_still_found(string code)
    {
        Assert.Matches(RoleReference(), WithoutNotRoleReferences("services/operations/src/Sar.Operations.Alerts/Example.cs", code));
    }

    [Fact]
    public void Every_listed_snippet_still_occurs_in_its_file()
    {
        var sources = Directory.EnumerateFiles(RepositoryRoot(), "*.cs", SearchOption.AllDirectories)
            .Where(IsProductionSource)
            .ToDictionary(RelativePath, File.ReadAllText, StringComparer.Ordinal);

        var stale = NotRoleReferences
            .Where(n => n.File is null
                ? !sources.Values.Any(text => text.Contains(n.Snippet, StringComparison.Ordinal))
                : !sources.TryGetValue(n.File, out var text) || !text.Contains(n.Snippet, StringComparison.Ordinal))
            .Select(n => n.Snippet)
            .ToList();

        Assert.Empty(stale);
    }

    [Fact]
    public void Role_names_live_only_in_the_bundle_configuration()
    {
        var json = File.ReadAllText(Path.Combine(RepositoryRoot(), "libs", "authorization", "src", "Sar.Authorization", "bundles.default.json"));

        Assert.Contains("incident-commander", json, StringComparison.Ordinal);
    }
}
