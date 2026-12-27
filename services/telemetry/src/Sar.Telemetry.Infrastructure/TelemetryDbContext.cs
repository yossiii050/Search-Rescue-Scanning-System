using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Contracts;
using Sar.Messaging.Outbox;

namespace Sar.Telemetry.Infrastructure;

internal sealed class IncidentRow
{
    public Guid Id { get; set; }

    public string Mode { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    public IncidentTelemetrySettings Settings { get; set; } = null!;

    public DateTimeOffset? ClosedAt { get; set; }

    public long Version { get; set; }
}

internal sealed class ParticipationRow
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    public bool IsSimulated { get; set; }

    public Guid? UserId { get; set; }

    public string State { get; set; } = string.Empty;

    public List<CollectionWindow> CollectionWindows { get; set; } = [];

    public DateTimeOffset? EndedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>Event ids already applied (idempotency by event id, ADR-0003 rule 3).</summary>
internal sealed class ProcessedEventRow
{
    public Guid EventId { get; set; }

    public DateTimeOffset ProcessedAt { get; set; }
}

/// <summary>Identity of this database. The consumer name contains it, so a new (empty) database replays the whole stream.</summary>
internal sealed class InstanceRow
{
    public int Id { get; set; }

    public Guid InstanceId { get; set; }
}

/// <summary>The <c>telemetry</c> database: read model of <c>operations</c> events today; reports and the outbox arrive with S2-11.</summary>
internal sealed class TelemetryDbContext(DbContextOptions<TelemetryDbContext> options) : DbContext(options)
{
    public DbSet<IncidentRow> Incidents => Set<IncidentRow>();

    public DbSet<ParticipationRow> Participations => Set<ParticipationRow>();

    public DbSet<ProcessedEventRow> ProcessedEvents => Set<ProcessedEventRow>();

    public DbSet<InstanceRow> Instance => Set<InstanceRow>();

    public DbSet<ReportRow> Reports => Set<ReportRow>();

    public DbSet<BatchRow> Batches => Set<BatchRow>();

    public DbSet<ParticipantStateRow> ParticipantStates => Set<ParticipantStateRow>();

    public DbSet<TelemetrySequenceRow> Sequences => Set<TelemetrySequenceRow>();

    public DbSet<PriorityEventRow> PriorityEvents => Set<PriorityEventRow>();

    public DbSet<DownlinkMessageRow> DownlinkMessages => Set<DownlinkMessageRow>();

    public DbSet<DownlinkAckRow> DownlinkAcks => Set<DownlinkAckRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.Entity<IncidentRow>(e =>
        {
            e.ToTable("incidents");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.Mode).HasColumnName("mode").HasMaxLength(64);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.ClosedAt).HasColumnName("closed_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken(); // a stale writer cannot overwrite a newer version
            e.Property(x => x.Settings).HasColumnName("settings").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<IncidentTelemetrySettings>(v, ContractJson.Options)!);
        });
        modelBuilder.Entity<ParticipationRow>(e =>
        {
            e.ToTable("participations");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.IsSimulated).HasColumnName("is_simulated");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.EndedAt).HasColumnName("ended_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken(); // a stale writer cannot overwrite a newer version
            e.Property(x => x.CollectionWindows).HasColumnName("collection_windows").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<CollectionWindow>>(v, ContractJson.Options)!,
                new ValueComparer<List<CollectionWindow>>(
                    (a, b) => JsonSerializer.Serialize(a, ContractJson.Options) == JsonSerializer.Serialize(b, ContractJson.Options),
                    v => JsonSerializer.Serialize(v, ContractJson.Options).GetHashCode(StringComparison.Ordinal),
                    v => JsonSerializer.Deserialize<List<CollectionWindow>>(JsonSerializer.Serialize(v, ContractJson.Options), ContractJson.Options)!));
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<ProcessedEventRow>(e =>
        {
            e.ToTable("processed_events");
            e.HasKey(x => x.EventId);
            e.Property(x => x.EventId).HasColumnName("event_id");
            e.Property(x => x.ProcessedAt).HasColumnName("processed_at");
        });
        modelBuilder.Entity<InstanceRow>(e =>
        {
            e.ToTable("instance");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
            e.Property(x => x.InstanceId).HasColumnName("instance_id");
        });
        modelBuilder.Entity<ReportRow>(e =>
        {
            e.ToTable("reports");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.BatchId).HasColumnName("batch_id");
            e.Property(x => x.SourceId).HasColumnName("source_id").HasMaxLength(64);
            e.Property(x => x.SourceType).HasColumnName("source_type").HasMaxLength(64);
            e.Property(x => x.PrecisionClass).HasColumnName("precision_class").HasMaxLength(64);
            e.Property(x => x.Seq).HasColumnName("seq");
            e.Property(x => x.DeviceTime).HasColumnName("device_time");
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.Property(x => x.Lat).HasColumnName("lat");
            e.Property(x => x.Lon).HasColumnName("lon");
            e.Property(x => x.HorizontalAccuracyM).HasColumnName("horizontal_accuracy_m");
            e.Property(x => x.AltitudeM).HasColumnName("altitude_m");
            e.Property(x => x.AltitudeReference).HasColumnName("altitude_reference").HasMaxLength(64);
            e.Property(x => x.VerticalAccuracyM).HasColumnName("vertical_accuracy_m");
            e.Property(x => x.SpeedMps).HasColumnName("speed_mps");
            e.Property(x => x.HeadingDeg).HasColumnName("heading_deg");
            e.Property(x => x.BatteryPct).HasColumnName("battery_pct");
            e.Property(x => x.IsCharging).HasColumnName("is_charging");
            e.Property(x => x.PositionSource).HasColumnName("position_source").HasMaxLength(64);
            e.Property(x => x.IsMockLocation).HasColumnName("is_mock_location");
            e.Property(x => x.LowAccuracy).HasColumnName("low_accuracy");
            e.HasIndex(x => new { x.SourceId, x.Seq }).IsUnique(); // FR-506: a report delivered twice is stored once
            e.HasIndex(x => new { x.ParticipationId, x.DeviceTime });
        });
        modelBuilder.Entity<BatchRow>(e =>
        {
            e.ToTable("batches");
            e.HasKey(x => x.BatchId);
            e.Property(x => x.BatchId).HasColumnName("batch_id");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.Property(x => x.ResultJson).HasColumnName("result").HasColumnType("jsonb");
        });
        modelBuilder.Entity<ParticipantStateRow>(e =>
        {
            e.ToTable("participant_state");
            e.HasKey(x => x.ParticipationId);
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.LastDataReceivedAt).HasColumnName("last_data_received_at");
            e.Property(x => x.CommStatus).HasColumnName("comm_status").HasMaxLength(64);
            e.Property(x => x.BatteryCriticalActive).HasColumnName("battery_critical_active");
            e.Property(x => x.BatteryCriticalDeviceTime).HasColumnName("battery_critical_device_time");
            e.Property(x => x.ClockSkewActive).HasColumnName("clock_skew_active");
            e.Property(x => x.ClockSkewSeconds).HasColumnName("clock_skew_seconds");
            e.Property(x => x.ClockSkewSourceId).HasColumnName("clock_skew_source_id").HasMaxLength(64);
            e.Property(x => x.PositionSourceType).HasColumnName("position_source_type").HasMaxLength(64);
            e.Property(x => x.PositionDeviceTime).HasColumnName("position_device_time");
            e.Property(x => x.PositionReceivedAt).HasColumnName("position_received_at");
            e.Property(x => x.PositionLat).HasColumnName("position_lat");
            e.Property(x => x.PositionLon).HasColumnName("position_lon");
            e.Property(x => x.PositionAccuracyM).HasColumnName("position_accuracy_m");
            e.Property(x => x.PositionAltitudeM).HasColumnName("position_altitude_m");
            e.Property(x => x.PositionAltitudeReference).HasColumnName("position_altitude_reference").HasMaxLength(64);
            e.Property(x => x.PositionSpeedMps).HasColumnName("position_speed_mps");
            e.Property(x => x.PositionHeadingDeg).HasColumnName("position_heading_deg");
            e.Property(x => x.PositionBatteryPct).HasColumnName("position_battery_pct");
            e.Property(x => x.PositionLowAccuracy).HasColumnName("position_low_accuracy");
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<TelemetrySequenceRow>(e =>
        {
            e.ToTable("telemetry_seq");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.LastSeq).HasColumnName("last_seq");
        });
        modelBuilder.Entity<PriorityEventRow>(e =>
        {
            e.ToTable("priority_events");
            e.HasKey(x => x.EventId);
            e.Property(x => x.EventId).HasColumnName("event_id").ValueGeneratedNever();
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(64);
            e.Property(x => x.DeviceTime).HasColumnName("device_time");
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.Property(x => x.BodyJson).HasColumnName("body").HasColumnType("jsonb");
            e.HasIndex(x => new { x.ParticipationId, x.ReceivedAt });
        });
        modelBuilder.Entity<DownlinkMessageRow>(e =>
        {
            e.ToTable("downlink_messages");
            e.HasKey(x => new { x.ParticipationId, x.RecipientSeq });
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.RecipientSeq).HasColumnName("recipient_seq").ValueGeneratedNever();
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.MessageId).HasColumnName("message_id");
            e.Property(x => x.MessageJson).HasColumnName("message").HasColumnType("jsonb");
            e.Property(x => x.StoredAt).HasColumnName("stored_at");
        });
        modelBuilder.Entity<DownlinkAckRow>(e =>
        {
            e.ToTable("downlink_acks");
            e.HasKey(x => x.ParticipationId);
            e.Property(x => x.ParticipationId).HasColumnName("participation_id").ValueGeneratedNever();
            e.Property(x => x.ThroughSeq).HasColumnName("through_seq");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class TelemetryDesignTimeFactory : IDesignTimeDbContextFactory<TelemetryDbContext>
{
    public TelemetryDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<TelemetryDbContext>().UseNpgsql("Host=localhost;Database=design").Options);
}
