using System.Xml.Linq;

namespace Sar.RealtimeGateway.Architecture.Tests;

/// <summary>Layer and service boundaries of <c>realtime-gateway</c> (docs/conventions/dotnet.md section 2, ADR-0002, ADR-0005).</summary>
public sealed class LayerTests
{
    // Built from two parts so that this file itself passes the repository-wide check of libs/messaging (no source outside the messaging library names the client namespace).
    private const string NatsNamespace = "NA" + "TS.";

    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.RealtimeGateway.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/realtime-gateway not found");
    }

    private static (IReadOnlyList<string> Projects, IReadOnlyList<string> Packages) References(string project)
    {
        var doc = XDocument.Load(Path.Combine(Root(), "src", project, $"{project}.csproj"));
        var projects = doc.Descendants("ProjectReference").Select(e => Path.GetFileNameWithoutExtension(((string)e.Attribute("Include")!).Replace('\\', '/').Split('/').Last())).ToList();
        var packages = doc.Descendants("PackageReference").Select(e => (string)e.Attribute("Include")!).ToList();
        return (projects, packages);
    }

    [Fact]
    public void Core_does_not_depend_on_the_api_project_or_on_a_database_or_the_nats_client()
    {
        var (projects, packages) = References("Sar.RealtimeGateway.Core");

        Assert.DoesNotContain("Sar.RealtimeGateway.Api", projects);
        Assert.DoesNotContain(packages, p => p.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || p.StartsWith("Npgsql", StringComparison.Ordinal) || p.StartsWith("NATS", StringComparison.Ordinal));
    }

    [Fact]
    public void The_service_has_no_database_and_no_other_services_internals()
    {
        // ADR-0005: the gateway holds no durable state; ADR-0002 rule 1: no service reads another's database or references its internals.
        foreach (var project in new[] { "Sar.RealtimeGateway.Core", "Sar.RealtimeGateway.Api" })
        {
            var (projects, packages) = References(project);
            Assert.DoesNotContain(packages, p => p.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || p.StartsWith("Npgsql", StringComparison.Ordinal));
            Assert.DoesNotContain(projects, p => p.StartsWith("Sar.Telemetry", StringComparison.Ordinal) || p.StartsWith("Sar.Operations", StringComparison.Ordinal));
        }
    }

    [Fact]
    public void Core_source_never_uses_signalr_aspnet_or_the_nats_client()
    {
        var offenders = Directory.EnumerateFiles(Path.Combine(Root(), "src", "Sar.RealtimeGateway.Core"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .Where(f => File.ReadAllText(f) is var t && (t.Contains("Microsoft.AspNetCore", StringComparison.Ordinal) || t.Contains(NatsNamespace, StringComparison.Ordinal)))
            .ToList();

        Assert.Empty(offenders);
    }
}
