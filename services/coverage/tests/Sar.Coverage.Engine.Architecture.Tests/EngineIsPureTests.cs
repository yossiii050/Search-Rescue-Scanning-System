using System.Reflection;

namespace Sar.Coverage.Engine.Architecture.Tests;

/// <summary>The engine stays pure (ADR-0018 rules 1-12, S3-03 AC 6): no I/O and no infrastructure.</summary>
public class EngineIsPureTests
{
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

    [Fact]
    public void The_engine_references_only_the_base_library_and_NetTopologySuite()
    {
        var references = Engine.GetReferencedAssemblies().Select(a => a.Name ?? string.Empty).ToList();
        Assert.Contains("NetTopologySuite", references);
        Assert.DoesNotContain(references, r => ForbiddenPrefixes.Any(p => r.StartsWith(p, StringComparison.Ordinal)));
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
}
