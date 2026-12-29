using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Contracts;
using Sar.Messaging.Outbox;

namespace Sar.Coverage.Infrastructure;

/// <summary>The <c>coverage</c> database: read models of <c>operations</c> events, the track working copy, and dirty-bucket marks.</summary>
internal sealed class CoverageDbContext(DbContextOptions<CoverageDbContext> options) : DbContext(options)
{
    public DbSet<IncidentRow> Incidents => Set<IncidentRow>();

    public DbSet<ParticipationRow> Participations => Set<ParticipationRow>();

    public DbSet<TaskRow> Tasks => Set<TaskRow>();

    public DbSet<TrackPointRow> TrackPoints => Set<TrackPointRow>();

    public DbSet<DirtyBucketRow> DirtyBuckets => Set<DirtyBucketRow>();

    public DbSet<ItemRow> Items => Set<ItemRow>();

    public DbSet<AggregateRow> Aggregates => Set<AggregateRow>();

    public DbSet<CoverageSequenceRow> Sequences => Set<CoverageSequenceRow>();

    public DbSet<ProcessedEventRow> ProcessedEvents => Set<ProcessedEventRow>();

    public DbSet<InstanceRow> Instance => Set<InstanceRow>();

    private static ValueComparer<List<T>> JsonListComparer<T>() => new(
        (a, b) => JsonSerializer.Serialize(a, ContractJson.Options) == JsonSerializer.Serialize(b, ContractJson.Options),
        v => JsonSerializer.Serialize(v, ContractJson.Options).GetHashCode(StringComparison.Ordinal),
        v => JsonSerializer.Deserialize<List<T>>(JsonSerializer.Serialize(v, ContractJson.Options), ContractJson.Options)!);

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
            e.Property(x => x.OriginLat).HasColumnName("origin_lat");
            e.Property(x => x.OriginLon).HasColumnName("origin_lon");
            e.Property(x => x.ReferenceLat).HasColumnName("reference_lat");
            e.Property(x => x.ReferenceLon).HasColumnName("reference_lon");
            e.Property(x => x.SearchAreaShapeType).HasColumnName("search_area_shape_type").HasMaxLength(64);
            e.Property(x => x.SearchRadiusM).HasColumnName("search_radius_m");
            e.Property(x => x.OpenedAt).HasColumnName("opened_at");
            e.Property(x => x.ClosedAt).HasColumnName("closed_at");
            e.Property(x => x.DisconnectedAt).HasColumnName("disconnected_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken(); // a stale writer cannot overwrite a newer version
            e.Property(x => x.SettingsHistory).HasColumnName("settings_history").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<CoverageSettingsEntry>>(v, ContractJson.Options)!,
                JsonListComparer<CoverageSettingsEntry>());
        });
        modelBuilder.Entity<ParticipationRow>(e =>
        {
            e.ToTable("participations");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.TaskId).HasColumnName("task_id");
            e.Property(x => x.IsSimulated).HasColumnName("is_simulated");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.EndedAt).HasColumnName("ended_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CollectionWindows).HasColumnName("collection_windows").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<CollectionWindow>>(v, ContractJson.Options)!,
                JsonListComparer<CollectionWindow>());
            e.Property(x => x.AttributionHistory).HasColumnName("attribution_history").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<AttributionEntry>>(v, ContractJson.Options)!,
                JsonListComparer<AttributionEntry>()).HasDefaultValueSql("'[]'::jsonb");
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<TaskRow>(e =>
        {
            e.ToTable("tasks");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.GeometryJson).HasColumnName("geometry").HasColumnType("text");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.SweepWidthHistory).HasColumnName("sweep_width_history").HasColumnType("jsonb").HasConversion(
                v => JsonSerializer.Serialize(v, ContractJson.Options),
                v => JsonSerializer.Deserialize<List<SweepWidthEntry>>(v, ContractJson.Options)!,
                JsonListComparer<SweepWidthEntry>());
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<TrackPointRow>(e =>
        {
            e.ToTable("track_points");
            e.HasKey(x => new { x.SourceId, x.Seq }); // idempotent by (sourceId, seq) (ADR-0018 rule 2, FR-506)
            e.Property(x => x.SourceId).HasColumnName("source_id").HasMaxLength(64);
            e.Property(x => x.Seq).HasColumnName("seq");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.SourceType).HasColumnName("source_type").HasMaxLength(64);
            e.Property(x => x.DeviceTime).HasColumnName("device_time");
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.Property(x => x.Lat).HasColumnName("lat");
            e.Property(x => x.Lon).HasColumnName("lon");
            e.Property(x => x.HorizontalAccuracyM).HasColumnName("horizontal_accuracy_m");
            e.Property(x => x.LowAccuracy).HasColumnName("low_accuracy");
            e.HasIndex(x => new { x.ParticipationId, x.DeviceTime, x.Seq });
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<DirtyBucketRow>(e =>
        {
            e.ToTable("dirty_buckets");
            e.HasKey(x => new { x.ParticipationId, x.BucketStart });
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.BucketStart).HasColumnName("bucket_start");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.MarkedAt).HasColumnName("marked_at");
            e.Property(x => x.Generation).HasColumnName("generation");
            e.Property(x => x.ReceivedAt).HasColumnName("received_at");
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.Entity<ItemRow>(e =>
        {
            e.ToTable("items");
            e.HasKey(x => x.ItemId);
            e.Property(x => x.ItemId).HasColumnName("item_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.TaskId).HasColumnName("task_id");
            e.Property(x => x.SourceType).HasColumnName("source_type").HasMaxLength(64);
            e.Property(x => x.Quality).HasColumnName("quality").HasMaxLength(64);
            e.Property(x => x.BucketStart).HasColumnName("bucket_start");
            e.Property(x => x.FromTime).HasColumnName("from_time");
            e.Property(x => x.ToTime).HasColumnName("to_time");
            e.Property(x => x.SweepWidthM).HasColumnName("sweep_width_m");
            // text, not jsonb: jsonb normalizes the document, and the cycle compares the stored text with the new one to find unchanged items.
            e.Property(x => x.GeometryJson).HasColumnName("geometry").HasColumnType("text");
            e.Property(x => x.GeometryPlane).HasColumnName("geometry_plane");
            e.HasIndex(x => x.IncidentId);
            e.HasIndex(x => new { x.ParticipationId, x.BucketStart });
        });
        modelBuilder.Entity<AggregateRow>(e =>
        {
            e.ToTable("aggregates");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.CoveredPct).HasColumnName("covered_pct");
            e.Property(x => x.LowAccuracySharePct).HasColumnName("low_accuracy_share_pct");
            e.Property(x => x.SearchAreaKey).HasColumnName("search_area_key");
            e.Property(x => x.GapsJson).HasColumnName("gaps").HasColumnType("jsonb");
            e.Property(x => x.GapsComputedAt).HasColumnName("gaps_computed_at");
            e.Property(x => x.GapsPublishedAt).HasColumnName("gaps_published_at");
            e.Property(x => x.GapsDirty).HasColumnName("gaps_dirty");
            e.Property(x => x.NeedsRefresh).HasColumnName("needs_refresh");
            e.Property(x => x.TaskStatsJson).HasColumnName("task_stats").HasColumnType("text").HasDefaultValue("[]");
        });
        modelBuilder.Entity<CoverageSequenceRow>(e =>
        {
            e.ToTable("coverage_seq");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.LastSeq).HasColumnName("last_seq");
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
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class CoverageDesignTimeFactory : IDesignTimeDbContextFactory<CoverageDbContext>
{
    public CoverageDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<CoverageDbContext>().UseNpgsql("Host=localhost;Database=design").Options);
}
