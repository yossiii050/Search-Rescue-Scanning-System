using System.Text.Json;

namespace Sar.Authorization.Tests;

/// <summary>The capability catalog and the default bundles equal SRS Appendix A (ADR-0013 rule 3, S4-04).</summary>
public sealed class AppendixATests
{
    private static readonly string[] Columns =
        ["system-administrator", "incident-commander", "c2-operator", "exercise-controller", "team-leader", "trained", "casual"];

    private static List<(string Capability, string[] Cells)> Matrix()
    {
        var rows = new List<(string, string[])>();
        var inside = false;
        foreach (var line in File.ReadLines(Path.Combine(RepositoryFiles.Root(), "docs", "srs.md")))
        {
            if (line.StartsWith("## Appendix A", StringComparison.Ordinal))
            {
                inside = true;
            }
            else if (line.StartsWith("## Appendix B", StringComparison.Ordinal))
            {
                break;
            }
            else if (inside && line.StartsWith("| `", StringComparison.Ordinal))
            {
                var cells = line.Trim().Trim('|').Split('|').Select(c => c.Trim()).ToArray();
                rows.Add((cells[0].Trim('`'), cells[1..(1 + Columns.Length)]));
            }
        }

        return rows;
    }

    private static Dictionary<string, List<(string Capability, string Scope)>> Bundles()
    {
        using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(
            RepositoryFiles.Root(), "libs", "authorization", "src", "Sar.Authorization", "bundles.default.json")));
        return json.RootElement.GetProperty("Bundles").EnumerateObject().ToDictionary(
            b => b.Name,
            b => b.Value.EnumerateArray()
                .Select(g => (g.GetProperty("Capability").GetString()!, g.TryGetProperty("Scope", out var scope) ? scope.GetString()! : "unrestricted"))
                .ToList());
    }

    [Fact]
    public void The_catalog_lists_every_capability_of_Appendix_A_and_nothing_else()
    {
        var appendix = Matrix().Select(r => r.Capability).Order(StringComparer.Ordinal).ToList();

        Assert.True(appendix.Count > 40);
        Assert.Equal(appendix, Capabilities.All.Order(StringComparer.Ordinal).ToList());
    }

    [Fact]
    public void The_default_bundles_match_the_matrix_cell_by_cell()
    {
        var bundles = Bundles();
        var expectedScopes = new Dictionary<string, string> { ["✔"] = "unrestricted", ["E"] = "exercise", ["T"] = "ownTeam" };

        foreach (var (capability, cells) in Matrix())
        {
            for (var i = 0; i < Columns.Length; i++)
            {
                var grants = bundles[Columns[i]].Where(g => g.Capability == capability).ToList();
                if (cells[i].Length == 0)
                {
                    Assert.True(grants.Count == 0, $"{Columns[i]} must not hold {capability}");
                }
                else
                {
                    Assert.True(grants.Count == 1 && grants[0].Scope == expectedScopes[cells[i]], $"{Columns[i]} holds {capability} as {cells[i]}");
                }
            }
        }
    }
}
