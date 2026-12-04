using Microsoft.EntityFrameworkCore;

namespace Sar.Operations.Architecture.Tests;

/// <summary>S2-08 AC 4: an architecture test fails if the Participation module accesses Incident tables (ADR-0002 rule 3).</summary>
public sealed class ModuleBoundaryTests
{
    private static readonly string[] AllowedForParticipation =
        ["Sar.Operations.Alerts.Contracts", "Sar.Operations.Incident.Contracts", "Sar.Operations.EventLog.Contracts", "Sar.Operations.Participation.Contracts", "Sar.Operations.Kernel", "Sar.Contracts", "Sar.Hosting", "Sar.Messaging", "Sar.Messaging.Outbox", "Sar.Authorization"];

    private static string Src(string project) => Path.Combine(ModuleBoundaryRules.ServiceRoot(), "src", project);

    private static IEnumerable<string> SourceFiles(string project) =>
        Directory.EnumerateFiles(Src(project), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal));

    [Fact]
    public void Participation_project_references_only_the_public_contracts_of_the_incident_module()
    {
        var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src("Sar.Operations.Participation"), "Sar.Operations.Participation.csproj")));

        Assert.DoesNotContain("Sar.Operations.Incident", references);
        Assert.DoesNotContain("Sar.Operations.Api", references);
        Assert.All(references, r => Assert.Contains(r, AllowedForParticipation));
    }

    [Fact]
    public void Participation_assembly_does_not_reference_the_incident_implementation()
    {
        var participation = typeof(Sar.Operations.Participation.ParticipationModule).Assembly;

        var referenced = participation.GetReferencedAssemblies().Select(a => a.Name).ToList();

        Assert.DoesNotContain("Sar.Operations.Incident", referenced);
    }

    [Fact]
    public void Participation_source_never_names_incident_types_or_tables()
    {
        var violations = SourceFiles("Sar.Operations.Participation")
            .SelectMany(f => ModuleBoundaryRules.SourceViolations(File.ReadAllText(f)).Select(v => $"{Path.GetFileName(f)}: {v}"))
            .ToList();

        Assert.Empty(violations);
    }

    [Fact]
    public void Participation_database_models_map_no_table_of_the_incident_schema()
    {
        var participation = typeof(Sar.Operations.Participation.ParticipationModule).Assembly;
        var violations = new List<string>();
        var contexts = ModuleBoundaryRules.DbContextTypes(participation).ToList();
        Assert.NotEmpty(contexts); // since S2-09 the module has its own context, so this check is no longer vacuous

        foreach (var type in contexts)
        {
            var builder = (DbContextOptionsBuilder)Activator.CreateInstance(typeof(DbContextOptionsBuilder<>).MakeGenericType(type))!;
            builder.UseNpgsql("Host=none");
            using var context = (DbContext)Activator.CreateInstance(type, builder.Options)!;
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "incident"));
            Assert.All(context.Model.GetEntityTypes(), e => Assert.Equal("participation", e.GetSchema()));
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Incident_and_kernel_projects_do_not_reference_the_participation_module()
    {
        foreach (var project in new[] { "Sar.Operations.Incident", "Sar.Operations.Incident.Contracts", "Sar.Operations.Kernel", "Sar.Operations.Participation.Contracts" })
        {
            var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src(project), $"{project}.csproj")));

            Assert.DoesNotContain("Sar.Operations.Participation", references);
            Assert.DoesNotContain("Sar.Operations.Api", references);
        }
    }

    [Fact]
    public void Kernel_references_no_module()
    {
        var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src("Sar.Operations.Kernel"), "Sar.Operations.Kernel.csproj")));

        Assert.DoesNotContain(references, r => r.StartsWith("Sar.Operations.", StringComparison.Ordinal));
    }

    [Fact]
    public void Only_the_api_project_references_both_modules()
    {
        var both = Directory.EnumerateFiles(Path.Combine(ModuleBoundaryRules.ServiceRoot(), "src"), "*.csproj", SearchOption.AllDirectories)
            .Select(f => (Name: Path.GetFileNameWithoutExtension(f), References: ModuleBoundaryRules.ProjectReferences(File.ReadAllText(f))))
            .Where(p => p.References.Contains("Sar.Operations.Incident") && p.References.Contains("Sar.Operations.Participation"))
            .Select(p => p.Name)
            .ToList();

        Assert.Equal(["Sar.Operations.Api"], both);
    }

    // ADR-0021 rule 1: other modules write the log only through IEventLog (the Event Log contracts), never its tables or types.
    [Fact]
    public void Only_the_event_log_module_touches_its_tables_and_implementation()
    {
        var violations = new List<string>();
        foreach (var project in Directory.EnumerateDirectories(Path.Combine(ModuleBoundaryRules.ServiceRoot(), "src")).Where(d => !Path.GetFileName(d).StartsWith("Sar.Operations.EventLog", StringComparison.Ordinal)))
        {
            foreach (var file in Directory.EnumerateFiles(project, "*.*", SearchOption.AllDirectories).Where(f => (f.EndsWith(".cs", StringComparison.Ordinal) || f.EndsWith(".csproj", StringComparison.Ordinal)) && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal) && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal)))
            {
                var text = File.ReadAllText(file);
                if (text.Contains("EventLogDbContext", StringComparison.Ordinal) || text.Contains("LogEntryRow", StringComparison.Ordinal) || text.Contains("eventlog.", StringComparison.Ordinal) && !file.EndsWith("OperationsDatabase.cs", StringComparison.Ordinal) && !file.Contains("Tests", StringComparison.Ordinal))
                {
                    violations.Add(Path.GetRelativePath(ModuleBoundaryRules.ServiceRoot(), file));
                }

                if (file.EndsWith(".csproj", StringComparison.Ordinal) && Path.GetFileName(project) != "Sar.Operations.Api"
                    && ModuleBoundaryRules.ProjectReferences(text).Contains("Sar.Operations.EventLog"))
                {
                    violations.Add($"{Path.GetFileName(file)} references the Event Log implementation");
                }
            }
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void The_event_log_module_references_other_modules_only_through_their_contracts()
    {
        var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src("Sar.Operations.EventLog"), "Sar.Operations.EventLog.csproj")));

        Assert.DoesNotContain("Sar.Operations.Incident", references);
        Assert.DoesNotContain("Sar.Operations.Participation", references);
        Assert.DoesNotContain("Sar.Operations.Api", references);
    }

    // ---- S6-04 AC 6: the Tasking module (ADR-0024 rule 1, ADR-0002 rule 3) ----

    private static readonly string[] AllowedForTasking =
        ["Sar.Operations.Alerts.Contracts", "Sar.Operations.Incident.Contracts", "Sar.Operations.EventLog.Contracts", "Sar.Operations.Participation.Contracts", "Sar.Operations.Tasking.Contracts", "Sar.Operations.Kernel", "Sar.Contracts", "Sar.Hosting", "Sar.Messaging", "Sar.Messaging.Outbox", "Sar.Authorization"];

    [Fact]
    public void Tasking_project_references_only_the_public_contracts_of_the_other_modules()
    {
        var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src("Sar.Operations.Tasking"), "Sar.Operations.Tasking.csproj")));

        Assert.DoesNotContain("Sar.Operations.Incident", references);
        Assert.DoesNotContain("Sar.Operations.Participation", references);
        Assert.DoesNotContain("Sar.Operations.Api", references);
        Assert.All(references, r => Assert.Contains(r, AllowedForTasking));
    }

    [Fact]
    public void Tasking_assembly_references_neither_the_incident_nor_the_participation_implementation()
    {
        var referenced = typeof(Sar.Operations.Tasking.TaskingModule).Assembly.GetReferencedAssemblies().Select(a => a.Name).ToList();

        Assert.DoesNotContain("Sar.Operations.Incident", referenced);
        Assert.DoesNotContain("Sar.Operations.Participation", referenced);
    }

    private static readonly string[] ForbiddenInTasking = ["ParticipationDbContext", "ParticipationRecord", "TeamRecord", "using Sar.Operations.Participation;", "\"participation.", "FROM participation", "JOIN participation"];

    [Fact]
    public void Tasking_source_never_names_the_incident_or_participation_types_or_tables()
    {
        // Migrations are generated and name the module's own schema only; everything else is checked.
        var violations = SourceFiles("Sar.Operations.Tasking")
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}Migrations{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .SelectMany(f => ModuleBoundaryRules.SourceViolations(File.ReadAllText(f)).Select(v => $"{Path.GetFileName(f)}: {v}")
                .Concat(ForbiddenInTasking
                    .Where(forbidden => File.ReadAllText(f).Contains(forbidden, StringComparison.Ordinal))
                    .Select(forbidden => $"{Path.GetFileName(f)}: names '{forbidden}'")))
            .ToList();

        Assert.Empty(violations);
    }

    [Fact]
    public void Tasking_database_models_map_only_their_own_schema()
    {
        var contexts = ModuleBoundaryRules.DbContextTypes(typeof(Sar.Operations.Tasking.TaskingModule).Assembly).ToList();
        Assert.NotEmpty(contexts);
        var violations = new List<string>();
        foreach (var type in contexts)
        {
            var builder = (DbContextOptionsBuilder)Activator.CreateInstance(typeof(DbContextOptionsBuilder<>).MakeGenericType(type))!;
            builder.UseNpgsql("Host=none");
            using var context = (DbContext)Activator.CreateInstance(type, builder.Options)!;
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "incident"));
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "participation"));
            Assert.All(context.Model.GetEntityTypes(), e => Assert.Equal("tasking", e.GetSchema()));
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Other_modules_and_the_kernel_do_not_reference_the_tasking_module()
    {
        foreach (var project in new[] { "Sar.Operations.Incident", "Sar.Operations.Incident.Contracts", "Sar.Operations.Kernel", "Sar.Operations.Participation", "Sar.Operations.Participation.Contracts", "Sar.Operations.EventLog", "Sar.Operations.Subject" })
        {
            var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src(project), $"{project}.csproj")));

            Assert.DoesNotContain("Sar.Operations.Tasking", references);
        }
    }

    // ---- S7-03 AC 6: the Alerts module (ADR-0025 rule 1, ADR-0002 rule 3) ----

    private static readonly string[] AllowedForAlerts =
        ["Sar.Operations.Participation.Contracts", "Sar.Operations.Tasking.Contracts", "Sar.Operations.Incident.Contracts", "Sar.Operations.EventLog.Contracts", "Sar.Operations.Alerts.Contracts", "Sar.Operations.Kernel", "Sar.Contracts", "Sar.Hosting", "Sar.Messaging", "Sar.Messaging.Outbox", "Sar.Authorization"];

    [Fact]
    public void Alerts_project_references_only_the_public_contracts_of_the_other_modules()
    {
        var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src("Sar.Operations.Alerts"), "Sar.Operations.Alerts.csproj")));

        Assert.All(references, r => Assert.Contains(r, AllowedForAlerts));
        Assert.DoesNotContain("Sar.Operations.Api", references);
    }

    [Fact]
    public void Alerts_assembly_references_no_other_module_implementation()
    {
        var referenced = typeof(Sar.Operations.Alerts.AlertsModule).Assembly.GetReferencedAssemblies().Select(a => a.Name).ToList();

        foreach (var module in new[] { "Incident", "Participation", "Tasking", "Subject", "EventLog" })
        {
            Assert.DoesNotContain($"Sar.Operations.{module}", referenced);
        }
    }

    private static readonly string[] ForbiddenInAlerts = ["ParticipationDbContext", "TaskingDbContext", "TeamRecord", "TaskRecord", "\"participation.", "FROM participation", "FROM tasking", "JOIN participation", "JOIN tasking"];

    [Fact]
    public void Alerts_source_never_names_another_modules_types_or_tables()
    {
        var violations = SourceFiles("Sar.Operations.Alerts")
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}Migrations{Path.DirectorySeparatorChar}", StringComparison.Ordinal))
            .SelectMany(f => ModuleBoundaryRules.SourceViolations(File.ReadAllText(f)).Select(v => $"{Path.GetFileName(f)}: {v}")
                .Concat(ForbiddenInAlerts
                    .Where(forbidden => File.ReadAllText(f).Contains(forbidden, StringComparison.Ordinal))
                    .Select(forbidden => $"{Path.GetFileName(f)}: names '{forbidden}'")))
            .ToList();

        Assert.Empty(violations);
    }

    [Fact]
    public void Alerts_database_models_map_only_their_own_schema()
    {
        var contexts = ModuleBoundaryRules.DbContextTypes(typeof(Sar.Operations.Alerts.AlertsModule).Assembly).ToList();
        Assert.NotEmpty(contexts);
        var violations = new List<string>();
        foreach (var type in contexts)
        {
            var builder = (DbContextOptionsBuilder)Activator.CreateInstance(typeof(DbContextOptionsBuilder<>).MakeGenericType(type))!;
            builder.UseNpgsql("Host=none");
            using var context = (DbContext)Activator.CreateInstance(type, builder.Options)!;
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "incident"));
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "participation"));
            violations.AddRange(ModuleBoundaryRules.ModelViolations(context, "tasking"));
            Assert.All(context.Model.GetEntityTypes(), e => Assert.Equal("alerts", e.GetSchema()));
        }

        Assert.Empty(violations);
    }

    [Fact]
    public void Other_modules_and_the_kernel_reach_alerts_only_through_its_public_contracts()
    {
        foreach (var project in new[] { "Sar.Operations.Incident", "Sar.Operations.Incident.Contracts", "Sar.Operations.Kernel", "Sar.Operations.Participation", "Sar.Operations.Participation.Contracts", "Sar.Operations.EventLog", "Sar.Operations.Subject", "Sar.Operations.Tasking" })
        {
            var references = ModuleBoundaryRules.ProjectReferences(File.ReadAllText(Path.Combine(Src(project), $"{project}.csproj")));

            Assert.DoesNotContain("Sar.Operations.Alerts", references);
        }
    }

    // ---- the rules catch violations (so a green test means something) ----

    [Fact]
    public void Rule_flags_a_participation_source_that_reads_the_incident_table()
    {
        const string bad = """
            using Sar.Operations.Incident;
            var rows = db.Database.SqlQueryRaw<long>("SELECT count(*) FROM incident.incidents");
            """;

        var violations = ModuleBoundaryRules.SourceViolations(bad).ToList();

        Assert.Contains(violations, v => v.Contains("namespace", StringComparison.Ordinal));
        Assert.Contains(violations, v => v.Contains("table", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("db.Set<IncidentRecord>()")]
    [InlineData("new IncidentDbContext(options)")]
    [InlineData("""SELECT * FROM incident.outbox""")]
    [InlineData("""JOIN incident.incidents i ON i.id = p.incident_id""")]
    public void Rule_flags_each_kind_of_access(string source) =>
        Assert.NotEmpty(ModuleBoundaryRules.SourceViolations(source));

    [Theory]
    [InlineData("var incidentId = ctx.Incident.IncidentId;")]
    [InlineData("""SELECT * FROM participation.participations WHERE incident_id = {0}""")]
    [InlineData("IIncidentDirectory directory")]
    public void Rule_accepts_legitimate_use_of_the_incident_contracts(string source) =>
        Assert.Empty(ModuleBoundaryRules.SourceViolations(source));

    [Fact]
    public void Rule_flags_a_project_that_references_the_incident_implementation()
    {
        const string csproj = """
            <Project Sdk="Microsoft.NET.Sdk">
              <ItemGroup>
                <ProjectReference Include="..\Sar.Operations.Incident\Sar.Operations.Incident.csproj" />
                <ProjectReference Include="..\Sar.Operations.Incident.Contracts\Sar.Operations.Incident.Contracts.csproj" />
              </ItemGroup>
            </Project>
            """;

        var references = ModuleBoundaryRules.ProjectReferences(csproj);

        Assert.Contains("Sar.Operations.Incident", references);
        Assert.Contains("Sar.Operations.Incident.Contracts", references);
    }

    [Fact]
    public void Rule_flags_a_model_that_maps_a_table_of_the_incident_schema()
    {
        using var violating = new ViolatingContext();
        using var clean = new CleanContext();

        Assert.Single(ModuleBoundaryRules.ModelViolations(violating, "incident"));
        Assert.Empty(ModuleBoundaryRules.ModelViolations(clean, "incident"));
    }

    private sealed class Row
    {
        public int Id { get; set; }
    }

    private sealed class ViolatingContext : DbContext
    {
        protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder) => optionsBuilder.UseNpgsql("Host=none");

        protected override void OnModelCreating(ModelBuilder modelBuilder) =>
            modelBuilder.Entity<Row>().ToTable("incidents", "incident");
    }

    private sealed class CleanContext : DbContext
    {
        protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder) => optionsBuilder.UseNpgsql("Host=none");

        protected override void OnModelCreating(ModelBuilder modelBuilder) =>
            modelBuilder.Entity<Row>().ToTable("participations", "participation");
    }
}
