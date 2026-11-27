using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Contracts;
using Sar.Messaging.Outbox;

namespace Sar.Operations.Incident;

/// <summary>Database of the Incident module: schema <c>incident</c>, its own outbox, its own migrations. Used by this module only.</summary>
internal sealed class IncidentDbContext(DbContextOptions<IncidentDbContext> options) : DbContext(options)
{
    public const string Schema = "incident";

    public DbSet<IncidentRecord> Incidents => Set<IncidentRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<IncidentRecord>(e =>
        {
            e.ToTable("incidents");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.Name).HasColumnName("name").HasMaxLength(200);
            e.Property(x => x.Mode).HasColumnName("mode").HasMaxLength(64);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.ReferenceLat).HasColumnName("reference_lat");
            e.Property(x => x.ReferenceLon).HasColumnName("reference_lon");
            e.Property(x => x.SearchRadiusM).HasColumnName("search_radius_m");
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(64).HasDefaultValue("other");
            e.Property(x => x.Sensitivity).HasColumnName("sensitivity").HasMaxLength(64).HasDefaultValue("standard");
            e.Property(x => x.OpenedAt).HasColumnName("opened_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.ChangedAt).HasColumnName("changed_at");
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.CoverageSettingsHistory).HasColumnName("coverage_settings_history").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<CoverageSettingsEntry>>(v, ContractJson.Options)!,
                new ValueComparer<List<CoverageSettingsEntry>>(
                    (a, b) => JsonSerializer.Serialize(a, ContractJson.Options) == JsonSerializer.Serialize(b, ContractJson.Options),
                    v => JsonSerializer.Serialize(v, ContractJson.Options).GetHashCode(StringComparison.Ordinal),
                    v => JsonSerializer.Deserialize<List<CoverageSettingsEntry>>(JsonSerializer.Serialize(v, ContractJson.Options), ContractJson.Options)!));
            e.Property(x => x.Settings).HasColumnName("settings").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<IncidentTelemetrySettings>(v, ContractJson.Options)!);
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class IncidentDesignTimeFactory : IDesignTimeDbContextFactory<IncidentDbContext>
{
    public IncidentDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<IncidentDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", IncidentDbContext.Schema))
            .Options);
}
