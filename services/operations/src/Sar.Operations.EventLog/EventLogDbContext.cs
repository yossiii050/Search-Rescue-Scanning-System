using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Messaging.Outbox;

namespace Sar.Operations.EventLog;

/// <summary>A stored log entry (table <c>eventlog.entries</c>, append-only: ADR-0021 rule 6, ADR-0023).</summary>
internal sealed class LogEntryRow
{
    public Guid EntryId { get; set; }

    public Guid IncidentId { get; set; }

    public long LogSeq { get; set; }

    public DateTimeOffset ServerTime { get; set; }

    public string Actor { get; set; } = string.Empty;

    public string Type { get; set; } = string.Empty;

    public string RefsJson { get; set; } = "[]";

    public string DataJson { get; set; } = "{}";

    public string? Text { get; set; }

    public double? LocationLat { get; set; }

    public double? LocationLon { get; set; }

    public Guid? CorrectsEntryId { get; set; }
}

/// <summary>Per-incident counter that makes <c>logSeq</c> contiguous; its row lock serializes writers of one incident until commit.</summary>
internal sealed class LogCounterRow
{
    public Guid IncidentId { get; set; }

    public long LastSeq { get; set; }
}

/// <summary>Idempotency key of a manual entry or correction: a repeated request id returns the original entry.</summary>
internal sealed class LogRequestRow
{
    public Guid RequestId { get; set; }

    public Guid EntryId { get; set; }
}

/// <summary>Event ids already turned into entries, so a redelivered bus event creates no second entry (ADR-0003 rule 3, ADR-0021 rule 7).</summary>
internal sealed class ProcessedEventRow
{
    public Guid EventId { get; set; }

    public DateTimeOffset ProcessedAt { get; set; }
}

/// <summary>Database of the Event Log module: schema <c>eventlog</c>, its own outbox, its own migrations. Used by this module only.</summary>
internal sealed class EventLogDbContext(DbContextOptions<EventLogDbContext> options) : DbContext(options)
{
    public const string Schema = "eventlog";

    public DbSet<LogEntryRow> Entries => Set<LogEntryRow>();

    public DbSet<ProcessedEventRow> ProcessedEvents => Set<ProcessedEventRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<LogEntryRow>(e =>
        {
            e.ToTable("entries");
            e.HasKey(x => x.EntryId);
            e.Property(x => x.EntryId).HasColumnName("entry_id").ValueGeneratedNever();
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.LogSeq).HasColumnName("log_seq");
            e.Property(x => x.ServerTime).HasColumnName("server_time");
            e.Property(x => x.Actor).HasColumnName("actor").HasMaxLength(200);
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(100);
            e.Property(x => x.RefsJson).HasColumnName("refs").HasColumnType("jsonb");
            e.Property(x => x.DataJson).HasColumnName("data").HasColumnType("jsonb");
            e.Property(x => x.Text).HasColumnName("text").HasMaxLength(4000);
            e.Property(x => x.LocationLat).HasColumnName("location_lat");
            e.Property(x => x.LocationLon).HasColumnName("location_lon");
            e.Property(x => x.CorrectsEntryId).HasColumnName("corrects_entry_id");
            e.HasIndex(x => new { x.IncidentId, x.LogSeq }).IsUnique().HasDatabaseName("ux_entries_incident_seq");
            e.HasIndex(x => new { x.IncidentId, x.Type, x.LogSeq }).HasDatabaseName("ix_entries_incident_type");
        });
        modelBuilder.Entity<LogCounterRow>(e =>
        {
            e.ToTable("counters");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id").ValueGeneratedNever();
            e.Property(x => x.LastSeq).HasColumnName("last_seq");
        });
        modelBuilder.Entity<LogRequestRow>(e =>
        {
            e.ToTable("requests");
            e.HasKey(x => x.RequestId);
            e.Property(x => x.RequestId).HasColumnName("request_id").ValueGeneratedNever();
            e.Property(x => x.EntryId).HasColumnName("entry_id");
        });
        modelBuilder.Entity<ProcessedEventRow>(e =>
        {
            e.ToTable("processed_events");
            e.HasKey(x => x.EventId);
            e.Property(x => x.EventId).HasColumnName("event_id").ValueGeneratedNever();
            e.Property(x => x.ProcessedAt).HasColumnName("processed_at");
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class EventLogDesignTimeFactory : IDesignTimeDbContextFactory<EventLogDbContext>
{
    public EventLogDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<EventLogDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", EventLogDbContext.Schema))
            .Options);
}
