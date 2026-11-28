using System.Xml.Linq;

namespace Sar.SubjectVault.Architecture.Tests;

/// <summary>Boundaries of <c>subject-vault</c> (docs/conventions/dotnet.md section 2, ADR-0002, ADR-0022): own database, no other service's code, no operations internals.</summary>
public sealed class LayerTests
{
    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.SubjectVault.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/subject-vault not found");
    }

    private static IEnumerable<string> Sources() =>
        Directory.EnumerateFiles(Path.Combine(Root(), "src"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}Migrations{Path.DirectorySeparatorChar}", StringComparison.Ordinal));

    private static IReadOnlyList<string> ProjectReferences(string project) =>
        [.. XDocument.Load(Path.Combine(Root(), "src", project, $"{project}.csproj")).Descendants("ProjectReference")
            .Select(e => Path.GetFileNameWithoutExtension(((string)e.Attribute("Include")!).Replace('\\', '/').Split('/').Last()))];

    [Theory]
    [InlineData("Sar.SubjectVault.Infrastructure")]
    [InlineData("Sar.SubjectVault.Api")]
    public void No_vault_project_references_another_service(string project) =>
        Assert.DoesNotContain(ProjectReferences(project), p =>
            p.StartsWith("Sar.Operations", StringComparison.Ordinal) || p.StartsWith("Sar.Telemetry", StringComparison.Ordinal) || p.StartsWith("Sar.Coverage", StringComparison.Ordinal)
            || p.StartsWith("Sar.Identity", StringComparison.Ordinal) || p.StartsWith("Sar.Simulator", StringComparison.Ordinal) || p.StartsWith("Sar.RealtimeGateway", StringComparison.Ordinal));

    [Fact]
    public void Infrastructure_does_not_reference_the_api_project() =>
        Assert.DoesNotContain("Sar.SubjectVault.Api", ProjectReferences("Sar.SubjectVault.Infrastructure"));

    [Fact]
    public void Only_the_own_database_is_configured_and_no_code_reads_the_operations_database()
    {
        var text = string.Join('\n', Sources().Select(File.ReadAllText));

        Assert.Contains("Sar:SubjectVault:Database", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Sar:Operations", text, StringComparison.Ordinal);
        Assert.DoesNotContain("incident.incidents", text, StringComparison.Ordinal);
    }

    [Fact]
    public void The_vault_stores_no_subject_field_other_than_the_sensitive_ones()
    {
        // ADR-0022 rule 4: the read model has ids and versions; the non-sensitive fields stay in operations.
        var text = string.Join('\n', Sources().Select(File.ReadAllText));

        foreach (var forbidden in new[] { "DisplayLabel", "FirstName", "LastName", "Clothing", "Circumstances", "Equipment" })
        {
            Assert.DoesNotContain(forbidden, text, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void The_event_publisher_never_puts_a_sensitive_value_in_an_event()
    {
        // The only event type of the vault is built from SensitiveFieldsChangedData, whose schema has no value property (a contract check rejects a Sensitive one).
        var service = File.ReadAllText(Path.Combine(Root(), "src", "Sar.SubjectVault.Infrastructure", "SensitiveService.cs"));

        Assert.Contains("SensitiveFieldsChangedData", service, StringComparison.Ordinal);
        Assert.DoesNotContain("SensitiveSubjectData", service[service.IndexOf("AddToOutbox", StringComparison.Ordinal)..], StringComparison.Ordinal);
    }
}
