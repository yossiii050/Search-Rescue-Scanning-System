using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Messaging.Outbox;

namespace Sar.Operations.Alerts;

/// <summary>Database of the Alerts module: schema <c>alerts</c>, its own outbox and migrations. Used by this module only.</summary>
internal sealed class AlertsDbContext(DbContextOptions<AlertsDbContext> options) : DbContext(options)
{
    public const string Schema = "alerts";

    public DbSet<AlertRecord> Alerts => Set<AlertRecord>();

    public DbSet<ReportTextRecord> ReportTexts => Set<ReportTextRecord>();

    public DbSet<ReportReadRecord> ReportReads => Set<ReportReadRecord>();

    public DbSet<ProcessedEventRecord> ProcessedEvents => Set<ProcessedEventRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<AlertRecord>(e =>
        {
            e.ToTable("alerts");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(64);
            e.Property(x => x.Level).HasColumnName("level").HasMaxLength(32);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(32);
            e.Property(x => x.RaisedAt).HasColumnName("raised_at");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.TaskId).HasColumnName("task_id");
            e.Property(x => x.PositionLat).HasColumnName("position_lat");
            e.Property(x => x.PositionLon).HasColumnName("position_lon");
            e.Property(x => x.PositionAccuracyM).HasColumnName("position_accuracy_m");
            e.Property(x => x.SourceEventId).HasColumnName("source_event_id");
            e.Property(x => x.Text).HasColumnName("text").HasMaxLength(1000);
            e.Property(x => x.HasReportText).HasColumnName("has_report_text");
            e.Property(x => x.DataJson).HasColumnName("data").HasColumnType("text");
            e.Property(x => x.AcknowledgedBy).HasColumnName("acknowledged_by").HasMaxLength(200);
            e.Property(x => x.AcknowledgedAt).HasColumnName("acknowledged_at");
            e.Property(x => x.ResolutionCause).HasColumnName("resolution_cause").HasMaxLength(64);
            e.Property(x => x.ResolvedBy).HasColumnName("resolved_by").HasMaxLength(200);
            e.Property(x => x.ResolvedAt).HasColumnName("resolved_at");
            e.Property(x => x.ResolutionNote).HasColumnName("resolution_note").HasMaxLength(1000);
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.ChangedAt).HasColumnName("changed_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.HasIndex(x => new { x.IncidentId, x.RaisedAt });
            e.HasIndex(x => x.SourceEventId).IsUnique().HasFilter("source_event_id IS NOT NULL"); // ADR-0025 rule 9: idempotent by the priority event
        });
        modelBuilder.Entity<ReportTextRecord>(e =>
        {
            e.ToTable("report_texts");
            e.HasKey(x => x.AlertId);
            e.Property(x => x.AlertId).HasColumnName("alert_id");
            e.Property(x => x.Text).HasColumnName("text").HasMaxLength(2000);
        });
        modelBuilder.Entity<ReportReadRecord>(e =>
        {
            e.ToTable("report_reads");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.AlertId).HasColumnName("alert_id");
            e.Property(x => x.Reader).HasColumnName("reader").HasMaxLength(200);
            e.Property(x => x.At).HasColumnName("at");
            e.HasIndex(x => x.AlertId);
        });
        modelBuilder.Entity<ProcessedEventRecord>(e =>
        {
            e.ToTable("processed_events");
            e.HasKey(x => x.EventId);
            e.Property(x => x.EventId).HasColumnName("event_id");
            e.Property(x => x.At).HasColumnName("at");
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class AlertsDesignTimeFactory : IDesignTimeDbContextFactory<AlertsDbContext>
{
    public AlertsDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<AlertsDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", AlertsDbContext.Schema))
            .Options);
}
