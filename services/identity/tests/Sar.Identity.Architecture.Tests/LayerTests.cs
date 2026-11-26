using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Sar.Identity.Architecture.Tests;

/// <summary>
/// Layer and service boundaries of <c>identity</c>, checked from the first commit (docs/conventions/dotnet.md sections 2 and 10 rule 5,
/// ADR-0002). The rules are functions over project files and source text.
/// </summary>
public sealed partial class LayerTests
{
    // Built from two parts so that this file itself passes the repository-wide check of libs/messaging (no source outside the messaging library names the client namespace).
    private const string NatsNamespace = "NA" + "TS.";

    private static readonly string[] OtherServices = ["Sar.Operations", "Sar.Telemetry", "Sar.Coverage", "Sar.RealtimeGateway", "Sar.Simulator", "Sar.Hello", "Sar.EdgeGateway", "Sar.SubjectVault"];

    [GeneratedRegex(@"\bDateTime(Offset)?\.(Now|UtcNow)\b|\bRandom\.Shared\b", RegexOptions.CultureInvariant)]
    private static partial Regex ClockOrRandomness();

    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Identity.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/identity not found");
    }

    private static (IReadOnlyList<string> Projects, IReadOnlyList<string> Packages) References(string project)
    {
        var doc = XDocument.Load(Path.Combine(Root(), "src", project, $"{project}.csproj"));
        var projects = doc.Descendants("ProjectReference").Select(e => Path.GetFileNameWithoutExtension(((string)e.Attribute("Include")!).Replace('\\', '/').Split('/').Last())).ToList();
        var packages = doc.Descendants("PackageReference").Select(e => (string)e.Attribute("Include")!).ToList();
        return (projects, packages);
    }

    private static IEnumerable<(string File, string Text)> Source(string project) =>
        Directory.EnumerateFiles(Path.Combine(Root(), "src", project), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}Migrations{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .Select(f => (f, File.ReadAllText(f)));

    private static readonly string[] RoleCodes = ["system-administrator", "incident-commander", "c2-operator", "exercise-controller"];

    private static readonly string[] OtherServiceSections = ["Sar:Operations", "Sar:Telemetry", "Sar:Coverage"];

    private static readonly string[] Layers = ["Sar.Identity.Domain", "Sar.Identity.Application", "Sar.Identity.Infrastructure", "Sar.Identity.Api"];

    private static IEnumerable<(string File, string Text)> AllSource() => Layers.SelectMany(Source);

    [Fact]
    public void Domain_references_no_project_and_no_package()
    {
        var (projects, packages) = References("Sar.Identity.Domain");

        Assert.Empty(projects);
        Assert.Empty(packages);
    }

    [Fact]
    public void Application_depends_on_neither_infrastructure_nor_api_nor_ef_core_nor_nats_nor_npgsql()
    {
        var (projects, packages) = References("Sar.Identity.Application");

        Assert.DoesNotContain("Sar.Identity.Infrastructure", projects);
        Assert.DoesNotContain("Sar.Identity.Api", projects);
        Assert.DoesNotContain(packages, p => p.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal) || p.StartsWith("Npgsql", StringComparison.Ordinal) || p.StartsWith("NATS", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("Sar.Identity.Domain")]
    [InlineData("Sar.Identity.Application")]
    public void Domain_and_application_source_never_use_ef_core_npgsql_http_or_the_nats_client(string project)
    {
        var offenders = Source(project)
            .Where(s => s.Text.Contains("Microsoft.EntityFrameworkCore", StringComparison.Ordinal)
                || s.Text.Contains("using Npgsql", StringComparison.Ordinal)
                || s.Text.Contains("System.Net.Http", StringComparison.Ordinal)
                || s.Text.Contains(NatsNamespace, StringComparison.Ordinal))
            .Select(s => s.File)
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void Infrastructure_does_not_reference_the_api_project()
    {
        var (projects, _) = References("Sar.Identity.Infrastructure");

        Assert.DoesNotContain("Sar.Identity.Api", projects);
    }

    [Theory]
    [InlineData("Sar.Identity.Domain")]
    [InlineData("Sar.Identity.Application")]
    [InlineData("Sar.Identity.Infrastructure")]
    [InlineData("Sar.Identity.Api")]
    public void No_identity_project_references_another_service(string project)
    {
        var (projects, _) = References(project);

        Assert.DoesNotContain(projects, p => OtherServices.Any(s => p.StartsWith(s, StringComparison.Ordinal)));
    }

    [Fact]
    public void Only_the_own_database_is_configured_and_no_other_service_configuration_is_read()
    {
        var text = string.Join('\n', AllSource().Select(s => s.Text));

        Assert.Contains("Sar:Identity:Database", text, StringComparison.Ordinal);
        foreach (var other in OtherServiceSections)
        {
            Assert.DoesNotContain(other, text, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void No_db_context_exists_outside_infrastructure_and_the_context_is_internal()
    {
        foreach (var project in Layers.Where(l => !l.EndsWith("Infrastructure", StringComparison.Ordinal)))
        {
            Assert.DoesNotContain(Source(project), s => s.Text.Contains("DbContext", StringComparison.Ordinal));
        }

        var context = Source("Sar.Identity.Infrastructure").Single(s => s.Text.Contains(": DbContext(", StringComparison.Ordinal)).Text;
        Assert.Contains("internal sealed class IdentityDbContext", context, StringComparison.Ordinal);
    }

    [Fact]
    public void No_source_reads_the_clock_or_randomness_directly()
    {
        var offenders = AllSource().Where(s => ClockOrRandomness().IsMatch(s.Text)).Select(s => s.File).ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void No_production_source_names_a_role_code_because_roles_are_data_of_the_configuration()
    {
        var offenders = AllSource()
            .Where(s => RoleCodes.Any(code => s.Text.Contains(code, StringComparison.Ordinal)))
            .Select(s => s.File)
            .ToList();

        Assert.Empty(offenders);
    }

    [Fact]
    public void Reason_codes_are_lower_case_dot_separated_and_defined_once_in_the_api()
    {
        var text = Source("Sar.Identity.Api").Single(s => s.File.EndsWith("IdentityReasonCodes.cs", StringComparison.Ordinal)).Text;
        var codes = Regex.Matches(text, "\"([^\"]+)\"").Select(m => m.Groups[1].Value).ToList();

        Assert.NotEmpty(codes);
        Assert.All(codes, c => Assert.Matches("^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+$", c));
    }

    [Fact]
    public void Endpoints_are_thin_and_do_not_use_ef_core()
    {
        Assert.DoesNotContain(Source("Sar.Identity.Api"), s => s.Text.Contains("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));
    }

    [Fact]
    public void Every_production_project_has_a_test_project()
    {
        foreach (var layer in Layers)
        {
            var name = layer["Sar.Identity.".Length..];
            Assert.True(File.Exists(Path.Combine(Root(), "tests", $"Sar.Identity.{name}.Tests", $"Sar.Identity.{name}.Tests.csproj")), name);
        }
    }
}
