using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Messaging.Outbox;

namespace Sar.SubjectVault.Infrastructure;

/// <summary>Read model of an incident from <c>sar.operations.incident-updated.v1</c>: mode (scope E), state, and <c>closedAt</c> (ADR-0022 rule 4).</summary>
internal sealed class IncidentRow
{
    public Guid IncidentId { get; set; }

    public string Mode { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    public DateTimeOffset? ClosedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>Read model of a subject from <c>sar.operations.subject-upserted.v1</c>: only the id, its incident, and the version (the vault stores no other subject field).</summary>
internal sealed class SubjectRow
{
    public Guid SubjectId { get; set; }

    public Guid IncidentId { get; set; }

    public long Version { get; set; }
}

/// <summary>The sensitive fields of a subject (FR-208 AC 1): the only place in the system that stores them (FR-1006).</summary>
internal sealed class SensitiveRow
{
    public Guid SubjectId { get; set; }

    public Guid IncidentId { get; set; }

    public string? SensitiveBackground { get; set; }

    /// <summary>JSON array of contacts.</summary>
    public string ContactsJson { get; set; } = "[]";

    public long Version { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public string UpdatedBy { get; set; } = string.Empty;
}

/// <summary>One read of sensitive fields (FR-1007): who, which subject, when. Append-only (triggers and the runtime role, ADR-0023).</summary>
internal sealed class AccessRow
{
    public long Seq { get; set; }

    public Guid RecordId { get; set; }

    public Guid SubjectId { get; set; }

    public Guid IncidentId { get; set; }

    public string Actor { get; set; } = string.Empty;

    public DateTimeOffset Time { get; set; }
}

internal sealed class InstanceRow
{
    public int Id { get; set; }

    public Guid InstanceId { get; set; }
}

/// <summary>Database of <c>subject-vault</c> (own database, ADR-0002 rule 1).</summary>
internal sealed class VaultDbContext(DbContextOptions<VaultDbContext> options) : DbContext(options)
{
    public DbSet<IncidentRow> Incidents => Set<IncidentRow>();

    public DbSet<SubjectRow> Subjects => Set<SubjectRow>();

    public DbSet<SensitiveRow> Sensitive => Set<SensitiveRow>();

    public DbSet<AccessRow> Access => Set<AccessRow>();

    public DbSet<InstanceRow> Instance => Set<InstanceRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.Entity<IncidentRow>(e =>
        {
            e.ToTable("incidents");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id").ValueGeneratedNever();
            e.Property(x => x.Mode).HasColumnName("mode").HasMaxLength(64);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.ClosedAt).HasColumnName("closed_at");
            e.Property(x => x.Version).HasColumnName("version");
        });
        modelBuilder.Entity<SubjectRow>(e =>
        {
            e.ToTable("subjects");
            e.HasKey(x => x.SubjectId);
            e.Property(x => x.SubjectId).HasColumnName("subject_id").ValueGeneratedNever();
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.Version).HasColumnName("version");
            e.HasIndex(x => x.IncidentId).HasDatabaseName("ix_subjects_incident");
        });
        modelBuilder.Entity<SensitiveRow>(e =>
        {
            e.ToTable("sensitive_data");
            e.HasKey(x => x.SubjectId);
            e.Property(x => x.SubjectId).HasColumnName("subject_id").ValueGeneratedNever();
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.SensitiveBackground).HasColumnName("sensitive_background").HasMaxLength(4000);
            e.Property(x => x.ContactsJson).HasColumnName("contacts").HasColumnType("jsonb");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.Property(x => x.UpdatedBy).HasColumnName("updated_by").HasMaxLength(200);
        });
        modelBuilder.Entity<AccessRow>(e =>
        {
            e.ToTable("sensitive_access");
            e.HasKey(x => x.Seq);
            e.Property(x => x.Seq).HasColumnName("seq").ValueGeneratedOnAdd();
            e.Property(x => x.RecordId).HasColumnName("record_id");
            e.Property(x => x.SubjectId).HasColumnName("subject_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.Actor).HasColumnName("actor").HasMaxLength(200);
            e.Property(x => x.Time).HasColumnName("time");
            e.HasIndex(x => x.RecordId).IsUnique().HasDatabaseName("ux_sensitive_access_record");
            e.HasIndex(x => new { x.SubjectId, x.Seq }).HasDatabaseName("ix_sensitive_access_subject");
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
internal sealed class VaultDesignTimeFactory : IDesignTimeDbContextFactory<VaultDbContext>
{
    public VaultDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<VaultDbContext>().UseNpgsql("Host=localhost;Database=design").Options);
}
