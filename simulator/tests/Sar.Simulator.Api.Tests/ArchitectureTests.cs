using System.Xml.Linq;

namespace Sar.Simulator.Api.Tests;

/// <summary>ADR-0011, NFR-1101: the simulator service is a pure client of the public contracts.</summary>
public sealed class ArchitectureTests
{
    private static XDocument Project()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Simulator.sln")))
        {
            dir = dir.Parent;
        }

        return XDocument.Load(Path.Combine(dir!.FullName, "src", "Sar.Simulator.Api", "Sar.Simulator.Api.csproj"));
    }

    [Fact]
    public void The_api_references_no_service_project_no_database_and_no_bus()
    {
        var doc = Project();
        var projects = doc.Descendants("ProjectReference").Select(e => Path.GetFileNameWithoutExtension(((string)e.Attribute("Include")!).Replace('\\', '/').Split('/').Last())).ToList();
        var packages = doc.Descendants("PackageReference").Select(e => (string)e.Attribute("Include")!).ToList();

        Assert.DoesNotContain(projects, p => p is "Sar.Messaging" or "Sar.Messaging.Outbox" || p.StartsWith("Sar.Telemetry", StringComparison.Ordinal) || p.StartsWith("Sar.Operations", StringComparison.Ordinal) || p.StartsWith("Sar.RealtimeGateway", StringComparison.Ordinal));
        Assert.DoesNotContain(packages, p => p.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || p.StartsWith("Npgsql", StringComparison.Ordinal) || p.StartsWith("NATS", StringComparison.Ordinal));
    }
}
