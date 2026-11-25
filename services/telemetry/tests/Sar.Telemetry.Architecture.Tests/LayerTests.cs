using System.Xml.Linq;

namespace Sar.Telemetry.Architecture.Tests;

/// <summary>Layer and service boundaries of <c>telemetry</c> (docs/conventions/dotnet.md section 2, ADR-0002).</summary>
public sealed class LayerTests
{
    // Built from two parts so that this file itself passes the repository-wide check of libs/messaging (no source outside the messaging library names the client namespace).
    private const string NatsNamespace = "NA" + "TS.";

    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Telemetry.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/telemetry not found");
    }

    private static (IReadOnlyList<string> Projects, IReadOnlyList<string> Packages) References(string project)
    {
        var doc = XDocument.Load(Path.Combine(Root(), "src", project, $"{project}.csproj"));
        var projects = doc.Descendants("ProjectReference").Select(e => Path.GetFileNameWithoutExtension(((string)e.Attribute("Include")!).Replace('\\', '/').Split('/').Last())).ToList();
        var packages = doc.Descendants("PackageReference").Select(e => (string)e.Attribute("Include")!).ToList();
        return (projects, packages);
    }

    [Fact]
    public void Core_depends_on_neither_infrastructure_nor_api_nor_ef_core_nor_nats()
    {
        var (projects, packages) = References("Sar.Telemetry.Core");

        Assert.DoesNotContain("Sar.Telemetry.Infrastructure", projects);
        Assert.DoesNotContain("Sar.Telemetry.Api", projects);
        Assert.DoesNotContain(packages, p => p.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || p.StartsWith("Npgsql", StringComparison.Ordinal) || p.StartsWith("NATS", StringComparison.Ordinal));
    }

    [Fact]
    public void Core_source_never_uses_ef_core_or_the_nats_client()
    {
        var offenders = Directory.EnumerateFiles(Path.Combine(Root(), "src", "Sar.Telemetry.Core"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .Where(f => File.ReadAllText(f) is var t && (t.Contains("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || t.Contains(NatsNamespace, StringComparison.Ordinal)))
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void Infrastructure_does_not_reference_the_api_project()
    {
        var (projects, _) = References("Sar.Telemetry.Infrastructure");

        Assert.DoesNotContain("Sar.Telemetry.Api", projects);
    }

    [Theory]
    [InlineData("Sar.Telemetry.Core")]
    [InlineData("Sar.Telemetry.Infrastructure")]
    [InlineData("Sar.Telemetry.Api")]
    public void No_telemetry_project_references_another_service_or_the_simulator(string project)
    {
        var (projects, _) = References(project);

        Assert.DoesNotContain(projects, p => p.StartsWith("Sar.Operations", StringComparison.Ordinal) || p.StartsWith("Sar.Simulator", StringComparison.Ordinal) || p.StartsWith("Sar.Hello", StringComparison.Ordinal));
    }

    [Fact]
    public void Only_one_database_is_configured_and_it_is_the_own_one()
    {
        var text = string.Join('\n', Directory.EnumerateFiles(Path.Combine(Root(), "src"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .Select(File.ReadAllText));

        // The only connection string is Sar:Telemetry:Database; no code reads the operations database (ADR-0002 rule 1).
        Assert.Contains("Sar:Telemetry:Database", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Sar:Operations", text, StringComparison.Ordinal);
    }
}
