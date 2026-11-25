namespace Sar.Messaging.Tests;

/// <summary>S2-05 AC 3: no service code references the NATS client directly (ADR-0003 rule 1).</summary>
public sealed class ArchitectureTests
{
    private static string RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("repository root not found");
    }

    private static IEnumerable<string> Files(string pattern) =>
        Directory.EnumerateFiles(RepositoryRoot(), pattern, SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}node_modules{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}spikes{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}libs{Path.DirectorySeparatorChar}messaging{Path.DirectorySeparatorChar}", StringComparison.Ordinal));

    [Fact]
    public void No_project_outside_the_messaging_library_references_the_nats_package()
    {
        var offenders = Files("*.csproj")
            .Where(f => File.ReadAllText(f).Contains("NATS.", StringComparison.Ordinal))
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void No_source_file_outside_the_messaging_library_uses_the_nats_namespaces()
    {
        var offenders = Files("*.cs")
            .Where(f => File.ReadAllText(f).Contains("NATS.", StringComparison.Ordinal))
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void No_props_file_adds_the_nats_package_to_every_project()
    {
        var offenders = Files("Directory.Build.*")
            .Where(f => File.ReadAllText(f).Contains("NATS.", StringComparison.Ordinal))
            .ToList();

        Assert.Empty(offenders);
    }
}
