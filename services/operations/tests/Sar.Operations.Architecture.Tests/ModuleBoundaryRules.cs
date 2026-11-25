using System.Reflection;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;

namespace Sar.Operations.Architecture.Tests;

/// <summary>
/// The module boundary rules of <c>operations</c> (ADR-0002 rule 3): modules interact through public interfaces only, and a module never
/// accesses another module's tables. The rules are functions over source, project files, and EF models, so the tests can also prove
/// that each rule catches a violation.
/// </summary>
internal static partial class ModuleBoundaryRules
{
    [GeneratedRegex(@"\bincident\s*\.\s*(incidents|outbox|__ef_migrations)\b|\bFROM\s+incident\b|\bJOIN\s+incident\b|""incident""", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex IncidentTable();

    /// <summary>Project files a project references (file names without extension).</summary>
    public static IReadOnlyList<string> ProjectReferences(string projectFileText) =>
        [.. XDocument.Parse(projectFileText).Descendants("ProjectReference")
            .Select(e => Path.GetFileNameWithoutExtension(((string?)e.Attribute("Include") ?? string.Empty).Replace('\\', '/').Split('/').Last()))];

    /// <summary>Violations in one source text: the Incident module's implementation types, its tables, or its schema.</summary>
    public static IEnumerable<string> SourceViolations(string sourceText)
    {
        if (sourceText.Contains("IncidentDbContext", StringComparison.Ordinal))
        {
            yield return "refers to IncidentDbContext";
        }

        if (sourceText.Contains("IncidentRecord", StringComparison.Ordinal))
        {
            yield return "refers to IncidentRecord";
        }

        if (sourceText.Contains("Sar.Operations.Incident;", StringComparison.Ordinal))
        {
            yield return "imports the namespace of the Incident implementation";
        }

        if (IncidentTable().IsMatch(sourceText))
        {
            yield return "names an Incident table or schema";
        }
    }

    /// <summary>Violations in the EF model of a context: any entity mapped to the schema of another module.</summary>
    public static IEnumerable<string> ModelViolations(DbContext context, string forbiddenSchema)
    {
        foreach (var entity in context.Model.GetEntityTypes())
        {
            if (string.Equals(entity.GetSchema(), forbiddenSchema, StringComparison.Ordinal))
            {
                yield return $"{entity.ClrType.Name} is mapped to schema '{forbiddenSchema}'";
            }
        }
    }

    public static IEnumerable<Type> DbContextTypes(Assembly assembly) =>
        assembly.GetTypes().Where(t => typeof(DbContext).IsAssignableFrom(t) && !t.IsAbstract);

    public static string ServiceRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Sar.Operations.sln")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("services/operations not found");
    }
}
