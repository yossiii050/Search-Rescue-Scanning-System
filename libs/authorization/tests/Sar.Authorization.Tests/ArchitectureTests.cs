using System.Text.RegularExpressions;

namespace Sar.Authorization.Tests;

/// <summary>
/// S2-07 AC 2: code never checks role names (ADR-0013 rule 1). Role and bundle names are configuration data. <c>\bRoles =</c> is the ASP.NET
/// role argument of an attribute; a member that merely ends in the word, such as <c>GlobalRoles</c> of the identity contract models, is data
/// and not a role check (narrowed in S4-05 with the Product Owner's approval).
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

    [Fact]
    public void No_production_source_file_refers_to_a_role_name_or_checks_roles()
    {
        var offenders = Directory.EnumerateFiles(RepositoryRoot(), "*.cs", SearchOption.AllDirectories)
            .Where(IsProductionSource)
            .Where(f => RoleReference().IsMatch(File.ReadAllText(f)))
            .Select(f => Path.GetRelativePath(RepositoryRoot(), f))
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void Role_names_live_only_in_the_bundle_configuration()
    {
        var json = File.ReadAllText(Path.Combine(RepositoryRoot(), "libs", "authorization", "src", "Sar.Authorization", "bundles.default.json"));

        Assert.Contains("incident-commander", json, StringComparison.Ordinal);
    }
}
