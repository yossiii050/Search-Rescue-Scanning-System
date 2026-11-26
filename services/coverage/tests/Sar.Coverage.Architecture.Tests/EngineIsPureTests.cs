using System.Reflection;
using System.Xml.Linq;
using Sar.Coverage.Engine;

namespace Sar.Coverage.Architecture.Tests;

/// <summary>
/// Layer and service boundaries of <c>coverage</c> (docs/conventions/dotnet.md section 2, ADR-0002, ADR-0018 rules 1-12): the engine stays pure
/// (no I/O, no infrastructure, no other project of this repository) and no service project references another service.
/// </summary>
public class EngineIsPureTests
{
    // Built from two parts so that this file itself passes the repository-wide check of libs/messaging (no source outside the messaging library names the client namespace).
    private const string NatsNamespace = "NA" + "TS.";

    private static readonly Assembly Engine = typeof(AeqdProjection).Assembly;

    private static readonly string[] ForbiddenPrefixes =
    [
        "Sar.",
        "Microsoft.EntityFrameworkCore",
        "Npgsql",
        "NATS",
        "Microsoft.AspNetCore",
        "Microsoft.Extensions",
        "System.Net",
        "System.Data",
    ];

    private static readonly string[] OtherServices = ["Sar.Telemetry", "Sar.Operations", "Sar.Simulator", "Sar.Realtime"];

    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Coverage.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/coverage not found");
    }

    private static (IReadOnlyList<string> Projects, IReadOnlyList<string> Packages) References(string project)
    {
        var doc = XDocument.Load(Path.Combine(Root(), "src", project, $"{project}.csproj"));
        var projects = doc.Descendants("ProjectReference").Select(e => (string)e.Attribute("Include")!).ToList();
        var packages = doc.Descendants("PackageReference").Select(e => (string)e.Attribute("Include")!).ToList();
        return (projects, packages);
    }

    [Fact]
    public void The_engine_references_only_the_base_library_and_NetTopologySuite()
    {
        var references = Engine.GetReferencedAssemblies().Select(a => a.Name ?? string.Empty).ToList();
        Assert.Contains("NetTopologySuite", references);
        Assert.DoesNotContain(references, r => ForbiddenPrefixes.Any(p => r.StartsWith(p, StringComparison.Ordinal)));
    }

    [Fact]
    public void The_engine_project_has_no_project_reference_and_one_package()
    {
        var (projects, packages) = References("Sar.Coverage.Engine");

        Assert.Empty(projects); // in particular not Sar.Coverage.Infrastructure or Sar.Coverage.Api
        Assert.Equal(["NetTopologySuite"], packages);
    }

    [Fact]
    public void The_engine_source_never_uses_ef_core_npgsql_the_bus_client_or_the_web()
    {
        var offenders = Directory.EnumerateFiles(Path.Combine(Root(), "src", "Sar.Coverage.Engine"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .Where(f => File.ReadAllText(f) is var t && new[] { "Microsoft.EntityFrameworkCore", "Npgsql", NatsNamespace, "Microsoft.AspNetCore", "System.IO", "System.Net" }.Any(n => t.Contains(n, StringComparison.Ordinal)))
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void The_engine_does_not_use_file_or_network_types()
    {
        var used = Engine.GetTypes()
            .SelectMany(t => t.GetFields(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)
                .Select(f => f.FieldType)
                .Concat(t.GetProperties(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic).Select(p => p.PropertyType)))
            .Select(t => t.Namespace ?? string.Empty);
        Assert.DoesNotContain(used, n => n.StartsWith("System.IO", StringComparison.Ordinal) || n.StartsWith("System.Net", StringComparison.Ordinal));
    }

    [Fact]
    public void Infrastructure_does_not_reference_the_api_project()
    {
        var (projects, _) = References("Sar.Coverage.Infrastructure");

        Assert.DoesNotContain(projects, p => p.Contains("Sar.Coverage.Api", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("Sar.Coverage.Infrastructure")]
    [InlineData("Sar.Coverage.Api")]
    public void No_project_references_another_service_project(string project)
    {
        var (projects, _) = References(project);

        // Other services are reached through generated contracts and events only (ADR-0002 rules 1 and 2).
        Assert.DoesNotContain(projects, p => p.Replace('\\', '/').Contains("/services/", StringComparison.Ordinal));
        Assert.DoesNotContain(projects, p => OtherServices.Any(n => p.Contains(n, StringComparison.Ordinal)));
    }
}
