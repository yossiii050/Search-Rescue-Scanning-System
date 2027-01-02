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


    public DbSet<PendingTextRecord> PendingTexts => Set<PendingTextRecord>();

    public DbSet<ReportReadRecord> ReportReads => Set<ReportReadRecord>();

    public DbSet<ProcessedEventRecord> ProcessedEvents => Set<ProcessedEventRecord>();

    public DbSet<DownlinkMessageRecord> DownlinkMessages => Set<DownlinkMessageRecord>();

    public DbSet<DownlinkCounterRecord> DownlinkCounters => Set<DownlinkCounterRecord>();

    public DbSet<BroadcastRecord> Broadcasts => Set<BroadcastRecord>();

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
            e.Property(x => x.AddedTextsJson).HasColumnName("added_texts").HasColumnType("text");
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
            e.Property(x => x.AddedTextsJson).HasColumnName("added_texts").HasColumnType("text");
        });
        modelBuilder.Entity<PendingTextRecord>(e =>
        {
            e.ToTable("pending_texts");
            e.HasKey(x => x.EventId);
            e.Property(x => x.EventId).HasColumnName("event_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.SourceEventId).HasColumnName("source_event_id");
            e.Property(x => x.Text).HasColumnName("text").HasMaxLength(2000);
            e.Property(x => x.At).HasColumnName("at");
            e.HasIndex(x => x.SourceEventId);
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
        modelBuilder.Entity<DownlinkMessageRecord>(e =>
        {
            e.ToTable("downlink_messages");
            e.HasKey(x => x.MessageId);
            e.Property(x => x.MessageId).HasColumnName("message_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.RecipientSeq).HasColumnName("recipient_seq");
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(64);
            e.Property(x => x.RequiresAck).HasColumnName("requires_ack");
            e.Property(x => x.MessageJson).HasColumnName("message").HasColumnType("text");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.DeliveredAt).HasColumnName("delivered_at");
            e.Property(x => x.AcknowledgedAt).HasColumnName("acknowledged_at");
            e.Property(x => x.BroadcastId).HasColumnName("broadcast_id");
            e.HasIndex(x => new { x.ParticipationId, x.RecipientSeq }).IsUnique().HasDatabaseName("ux_downlink_participation_seq");
            e.HasIndex(x => x.BroadcastId).HasDatabaseName("ix_downlink_broadcast");
        });
        modelBuilder.Entity<DownlinkCounterRecord>(e =>
        {
            e.ToTable("downlink_counters");
            e.HasKey(x => x.ParticipationId);
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.LastSeq).HasColumnName("last_seq");
        });
        modelBuilder.Entity<BroadcastRecord>(e =>
        {
            e.ToTable("broadcasts");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.ScopeKind).HasColumnName("scope_kind").HasMaxLength(16);
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.TemplateCode).HasColumnName("template_code").HasMaxLength(64);
            e.Property(x => x.Text).HasColumnName("text").HasMaxLength(500);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").HasMaxLength(200);
            e.Property(x => x.RequestId).HasColumnName("request_id");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.HasIndex(x => new { x.IncidentId, x.RequestId }).IsUnique().HasFilter("request_id IS NOT NULL").HasDatabaseName("ux_broadcasts_request");
            e.HasIndex(x => new { x.IncidentId, x.CreatedAt }).HasDatabaseName("ix_broadcasts_incident");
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
