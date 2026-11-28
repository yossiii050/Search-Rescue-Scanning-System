using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Messaging.Outbox;

namespace Sar.Operations.Subject;

/// <summary>A subject as stored (table <c>subject.subjects</c>): non-sensitive fields only; sensitive fields exist only in <c>subject-vault</c> (ADR-0022).</summary>
internal sealed class SubjectRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    public Guid RequestId { get; set; }

    public string DisplayLabel { get; set; } = string.Empty;

    public string? FirstName { get; set; }

    public string? LastName { get; set; }

    public int? Age { get; set; }

    public string? Description { get; set; }

    public string? Clothing { get; set; }

    public string? Equipment { get; set; }

    public string? Circumstances { get; set; }

    public bool HasPhoto { get; set; }

    public long PhotoVersion { get; set; }

    public string? ResolutionOutcome { get; set; }

    public string? ResolutionText { get; set; }

    public DateTimeOffset? ResolvedAt { get; set; }

    public string? ResolvedBy { get; set; }

    public DateTimeOffset ChangedAt { get; set; }

    public string? ChangedBy { get; set; }

    /// <summary>ADR-0015.</summary>
    public long Version { get; set; }
}

/// <summary>The photo of a subject (table <c>subject.photos</c>, behind <see cref="IPhotoStore"/>; ADR-0022 rule 11).</summary>
internal sealed class PhotoRecord
{
    public Guid SubjectId { get; set; }

    public byte[] Data { get; set; } = [];
}

/// <summary>Database of the Subject module: schema <c>subject</c>, its own outbox, its own migrations. Used by this module only.</summary>
internal sealed class SubjectDbContext(DbContextOptions<SubjectDbContext> options) : DbContext(options)
{
    public const string Schema = "subject";

    public DbSet<SubjectRecord> Subjects => Set<SubjectRecord>();

    public DbSet<PhotoRecord> Photos => Set<PhotoRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<SubjectRecord>(e =>
        {
            e.ToTable("subjects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.RequestId).HasColumnName("request_id");
            e.Property(x => x.DisplayLabel).HasColumnName("display_label").HasMaxLength(100);
            e.Property(x => x.FirstName).HasColumnName("first_name").HasMaxLength(100);
            e.Property(x => x.LastName).HasColumnName("last_name").HasMaxLength(100);
            e.Property(x => x.Age).HasColumnName("age");
            e.Property(x => x.Description).HasColumnName("description").HasMaxLength(2000);
            e.Property(x => x.Clothing).HasColumnName("clothing").HasMaxLength(2000);
            e.Property(x => x.Equipment).HasColumnName("equipment").HasMaxLength(2000);
            e.Property(x => x.Circumstances).HasColumnName("circumstances").HasMaxLength(4000);
            e.Property(x => x.HasPhoto).HasColumnName("has_photo");
            e.Property(x => x.PhotoVersion).HasColumnName("photo_version");
            e.Property(x => x.ResolutionOutcome).HasColumnName("resolution_outcome").HasMaxLength(64);
            e.Property(x => x.ResolutionText).HasColumnName("resolution_text").HasMaxLength(1000);
            e.Property(x => x.ResolvedAt).HasColumnName("resolved_at");
            e.Property(x => x.ResolvedBy).HasColumnName("resolved_by").HasMaxLength(200);
            e.Property(x => x.ChangedAt).HasColumnName("changed_at");
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.HasIndex(x => new { x.IncidentId, x.RequestId }).IsUnique().HasDatabaseName("ux_subjects_request");
            e.HasIndex(x => x.IncidentId).HasDatabaseName("ix_subjects_incident");
        });
        modelBuilder.Entity<PhotoRecord>(e =>
        {
            e.ToTable("photos");
            e.HasKey(x => x.SubjectId);
            e.Property(x => x.SubjectId).HasColumnName("subject_id").ValueGeneratedNever();
            e.Property(x => x.Data).HasColumnName("data");
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class SubjectDesignTimeFactory : IDesignTimeDbContextFactory<SubjectDbContext>
{
    public SubjectDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<SubjectDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", SubjectDbContext.Schema))
            .Options);
}
