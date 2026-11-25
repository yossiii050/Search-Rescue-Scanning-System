using System.Reflection;
using System.Xml.Linq;
using Mono.Cecil;
using Mono.Cecil.Cil;
using NetArchTest.Rules;
using Sar.Simulator.Core;

namespace Sar.Simulator.Architecture.Tests;

/// <summary>
/// Enforces ADR-0011, NFR-1101, NFR-1105, and docs/conventions/dotnet.md section 10 rule 5:
/// the simulator implements the scanner contract only through generated Sar.Contracts clients
/// and never references any service project, database, or message bus.
/// </summary>
public sealed class SimulatorArchitectureTests
{
    private static readonly Assembly CoreAssembly = typeof(SimulatedLocationSource).Assembly;

    private static readonly string[] ForbiddenServicePrefixes =
    [
        "Sar.Telemetry",
        "Sar.Operations",
        "Sar.Coverage",
        "Sar.RealtimeGateway",
        "Sar.Identity",
        "Sar.SubjectVault",
        "Sar.EdgeGateway",
        "Sar.Hello",
    ];

    private static readonly string[] ForbiddenInfrastructurePrefixes =
    [
        "Microsoft.EntityFrameworkCore",
        "Npgsql",
        "Dapper",
        "System.Data",
        "Microsoft.Data",
        "NATS",
        "Sar.Messaging",
    ];

    [Fact]
    public void Simulator_core_does_not_reference_any_service_assembly()
    {
        var result = Types.InAssembly(CoreAssembly)
            .ShouldNot()
            .HaveDependencyOnAny(ForbiddenServicePrefixes)
            .GetResult();

        Assert.True(result.IsSuccessful, FormatFailure("Forbidden service dependency", result));

        var referencedAssemblies = CoreAssembly.GetReferencedAssemblies().Select(a => a.Name ?? string.Empty).ToList();
        var violations = FindForbiddenNames(referencedAssemblies, ForbiddenServicePrefixes);
        Assert.Empty(violations);
    }

    [Fact]
    public void Simulator_core_does_not_reference_any_database_or_messaging_assembly()
    {
        var result = Types.InAssembly(CoreAssembly)
            .ShouldNot()
            .HaveDependencyOnAny(ForbiddenInfrastructurePrefixes)
            .GetResult();

        Assert.True(result.IsSuccessful, FormatFailure("Forbidden database or messaging dependency", result));

        var referencedAssemblies = CoreAssembly.GetReferencedAssemblies().Select(a => a.Name ?? string.Empty).ToList();
        var violations = FindForbiddenNames(referencedAssemblies, ForbiddenInfrastructurePrefixes);
        Assert.Empty(violations);
    }

    [Fact]
    public void Simulator_src_project_files_do_not_reference_services_databases_or_nats()
    {
        var simulatorRoot = FindSimulatorRoot();
        var srcProjects = Directory.GetFiles(Path.Combine(simulatorRoot, "src"), "*.csproj", SearchOption.AllDirectories);

        Assert.NotEmpty(srcProjects);

        foreach (var csproj in srcProjects)
        {
            var violations = InspectProjectFileForForbiddenReferences(XDocument.Load(csproj));
            Assert.True(
                violations.Count == 0,
                $"{Path.GetFileName(csproj)} has forbidden references: {string.Join(", ", violations)}");
        }
    }

    [Fact]
    public void Simulator_core_submits_telemetry_only_through_generated_contracts_not_raw_httpclient()
    {
        var referencedAssemblies = CoreAssembly.GetReferencedAssemblies().Select(a => a.Name).ToList();
        Assert.Contains("Sar.Contracts", referencedAssemblies);

        var httpResult = Types.InAssembly(CoreAssembly)
            .ShouldNot()
            .HaveDependencyOn("System.Net.Http")
            .GetResult();

        Assert.True(httpResult.IsSuccessful, FormatFailure("Simulator core must use generated TelemetryClient, not raw System.Net.Http", httpResult));
    }

    [Fact]
    public void Simulator_core_does_not_call_non_deterministic_clock_random_or_guid_apis()
    {
        var bannedCalls = new HashSet<string>(StringComparer.Ordinal)
        {
            "System.DateTime::get_Now",
            "System.DateTime::get_UtcNow",
            "System.DateTimeOffset::get_Now",
            "System.DateTimeOffset::get_UtcNow",
            "System.Random::get_Shared",
            "System.Guid::NewGuid",
        };

        var violations = new List<string>();
        using var module = ModuleDefinition.ReadModule(CoreAssembly.Location);
        foreach (var type in module.GetTypes())
        {
            foreach (var method in type.Methods)
            {
                if (!method.HasBody)
                {
                    continue;
                }

                foreach (var instruction in method.Body.Instructions)
                {
                    if ((instruction.OpCode == OpCodes.Call || instruction.OpCode == OpCodes.Callvirt) &&
                        instruction.Operand is MethodReference called)
                    {
                        var signature = $"{called.DeclaringType.FullName}::{called.Name}";
                        if (bannedCalls.Contains(signature))
                        {
                            violations.Add($"{type.FullName}.{method.Name} calls {signature}");
                        }
                    }
                }
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Every_simulator_production_project_has_a_matching_test_project()
    {
        var simulatorRoot = FindSimulatorRoot();
        var srcNames = Directory.GetFiles(Path.Combine(simulatorRoot, "src"), "*.csproj", SearchOption.AllDirectories)
            .Select(Path.GetFileNameWithoutExtension)
            .ToList();
        var testNames = Directory.GetFiles(Path.Combine(simulatorRoot, "tests"), "*.csproj", SearchOption.AllDirectories)
            .Select(Path.GetFileNameWithoutExtension)
            .ToHashSet(StringComparer.Ordinal);

        Assert.NotEmpty(srcNames);
        foreach (var srcName in srcNames)
        {
            Assert.Contains($"{srcName}.Tests", testNames);
        }
    }

    [Fact]
    public void Forbidden_reference_inspector_catches_service_database_and_nats_references()
    {
        // Construct the forbidden package name dynamically so repo-wide text scans (Sar.Messaging.Tests)
        // do not mistake this negative test fixture for a real client reference.
        var forbiddenMessagingPackage = string.Concat("NATS", ".Net");
        var badProject = XDocument.Parse($"""
            <Project Sdk="Microsoft.NET.Sdk">
              <ItemGroup>
                <ProjectReference Include="..\..\..\services\telemetry\src\Sar.Telemetry.Api\Sar.Telemetry.Api.csproj" />
                <PackageReference Include="Npgsql.EntityFrameworkCore.PostgreSQL" />
                <PackageReference Include="{forbiddenMessagingPackage}" />
              </ItemGroup>
            </Project>
            """);

        var violations = InspectProjectFileForForbiddenReferences(badProject);

        Assert.Equal(3, violations.Count);
    }

    private static List<string> InspectProjectFileForForbiddenReferences(XDocument document)
    {
        var violations = new List<string>();

        foreach (var projectRef in document.Descendants("ProjectReference"))
        {
            var include = (projectRef.Attribute("Include")?.Value ?? string.Empty).Replace('\\', '/');
            if (include.Contains("/services/", StringComparison.OrdinalIgnoreCase) ||
                ForbiddenServicePrefixes.Any(prefix => include.Contains(prefix, StringComparison.OrdinalIgnoreCase)) ||
                ForbiddenInfrastructurePrefixes.Any(prefix => include.Contains(prefix, StringComparison.OrdinalIgnoreCase)))
            {
                violations.Add($"ProjectReference:{include}");
            }
        }

        foreach (var packageRef in document.Descendants("PackageReference"))
        {
            var include = packageRef.Attribute("Include")?.Value ?? string.Empty;
            if (ForbiddenInfrastructurePrefixes.Any(prefix => include.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) ||
                ForbiddenServicePrefixes.Any(prefix => include.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
            {
                violations.Add($"PackageReference:{include}");
            }
        }

        return violations;
    }

    private static List<string> FindForbiddenNames(IEnumerable<string> names, string[] prefixes) =>
        names.Where(name => prefixes.Any(prefix => name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))).ToList();

    private static string FormatFailure(string message, TestResult result)
    {
        var failingTypes = result.FailingTypeNames is null ? "(none)" : string.Join(", ", result.FailingTypeNames);
        return $"{message}. Failing types: {failingTypes}";
    }

    private static string FindSimulatorRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Simulator.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("Could not locate simulator/Sar.Simulator.sln.");
    }
}
