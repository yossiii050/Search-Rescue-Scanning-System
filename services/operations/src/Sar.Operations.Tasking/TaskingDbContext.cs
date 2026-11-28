using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Messaging.Outbox;

namespace Sar.Operations.Tasking;

/// <summary>Database of the Tasking module: schema <c>tasking</c>, its own outbox and migrations. Used by this module only.</summary>
internal sealed class TaskingDbContext(DbContextOptions<TaskingDbContext> options) : DbContext(options)
{
    public const string Schema = "tasking";

    public DbSet<TaskRecord> Tasks => Set<TaskRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<TaskRecord>(e =>
        {
            e.ToTable("tasks");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.RequestId).HasColumnName("request_id");
            e.Property(x => x.Name).HasColumnName("name").HasMaxLength(100);
            e.Property(x => x.Type).HasColumnName("type").HasMaxLength(64);
            e.Property(x => x.GeometryJson).HasColumnName("geometry").HasColumnType("text");
            e.Property(x => x.SweepWidthM).HasColumnName("sweep_width_m");
            e.Property(x => x.Instructions).HasColumnName("instructions").HasMaxLength(2000);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.ExtendsBeyondSearchArea).HasColumnName("extends_beyond_search_area");
            e.Property(x => x.QueueReason).HasColumnName("queue_reason").HasMaxLength(64);
            e.Property(x => x.QueueSince).HasColumnName("queue_since");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").HasMaxLength(200);
            e.Property(x => x.ClosedAt).HasColumnName("closed_at");
            e.Property(x => x.SuspendedAt).HasColumnName("suspended_at");
            e.Property(x => x.SuspendReason).HasColumnName("suspend_reason").HasMaxLength(500);
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.ChangedAt).HasColumnName("changed_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.HasIndex(x => new { x.IncidentId, x.RequestId }).IsUnique();
            e.HasIndex(x => x.IncidentId);
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class TaskingDesignTimeFactory : IDesignTimeDbContextFactory<TaskingDbContext>
{
    public TaskingDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<TaskingDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", TaskingDbContext.Schema))
            .Options);
}
