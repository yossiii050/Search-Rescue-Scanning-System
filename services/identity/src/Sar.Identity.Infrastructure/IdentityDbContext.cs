using Microsoft.EntityFrameworkCore;
using Sar.Messaging.Outbox;

namespace Sar.Identity.Infrastructure;

/// <summary>The <c>identity</c> database (ADR-0002 rule 1: no other service reads it). One context; internal to Infrastructure (conventions section 5 rule 1).</summary>
internal sealed class IdentityDbContext(DbContextOptions<IdentityDbContext> options) : DbContext(options)
{
    public DbSet<UserRow> Users => Set<UserRow>();

    public DbSet<AuditRow> AuditEntries => Set<AuditRow>();

    public DbSet<CheckpointRow> Checkpoints => Set<CheckpointRow>();

    public DbSet<TagRow> Tags => Set<TagRow>();

    public DbSet<CatalogStateRow> CatalogState => Set<CatalogStateRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.AddOutbox();

        modelBuilder.Entity<UserRow>(entity =>
        {
            entity.ToTable("users");
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.UserId).HasColumnName("user_id").ValueGeneratedNever();
            entity.Property(e => e.DisplayName).HasColumnName("display_name").HasMaxLength(80);
            entity.Property(e => e.Phone).HasColumnName("phone").HasMaxLength(16);
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(16);
            entity.Property(e => e.RoleCodes).HasColumnName("global_roles").HasColumnType("text[]");
            entity.Property(e => e.QualificationCodes).HasColumnName("qualification_codes").HasColumnType("text[]");
            // The version is the optimistic concurrency token (ADR-0015): a stale writer fails its UPDATE instead of overwriting.
            entity.Property(e => e.Version).HasColumnName("version").IsConcurrencyToken();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at");
            entity.Property(e => e.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            entity.HasIndex(e => e.RoleCodes).HasMethod("gin").HasDatabaseName("ix_users_global_roles");
        });

        modelBuilder.Entity<AuditRow>(entity =>
        {
            entity.ToTable("audit_entries");
            entity.HasKey(e => e.EntryId);
            entity.Property(e => e.EntryId).HasColumnName("entry_id").ValueGeneratedNever();
            entity.Property(e => e.Time).HasColumnName("time");
            entity.Property(e => e.Actor).HasColumnName("actor").HasMaxLength(200);
            entity.Property(e => e.Action).HasColumnName("action").HasMaxLength(64);
            entity.Property(e => e.TargetUserId).HasColumnName("target_user_id");
            entity.Property(e => e.OldValue).HasColumnName("old_value").HasColumnType("jsonb");
            entity.Property(e => e.NewValue).HasColumnName("new_value").HasColumnType("jsonb");
            entity.HasIndex(e => e.Time).HasDatabaseName("ix_audit_entries_time");
            entity.HasIndex(e => e.TargetUserId).HasDatabaseName("ix_audit_entries_target");
        });

        modelBuilder.Entity<TagRow>(entity =>
        {
            entity.ToTable("qualification_tags");
            entity.HasKey(e => e.Code);
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(64);
            entity.Property(e => e.Sensitive).HasColumnName("sensitive");
            // The initial catalog of FR-109 AC 1; Firearm licence is sensitive. More tags are added through the API, never by a code change.
            entity.HasData(
                new TagRow { Code = "trained", Sensitive = false },
                new TagRow { Code = "tl-qualified", Sensitive = false },
                new TagRow { Code = "medical", Sensitive = false },
                new TagRow { Code = "firearm-licence", Sensitive = true });
        });

        modelBuilder.Entity<CatalogStateRow>(entity =>
        {
            entity.ToTable("catalog_state");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            entity.Property(e => e.Version).HasColumnName("version").IsConcurrencyToken();
            entity.HasData(new CatalogStateRow { Id = 1, Version = 1 });
        });

        modelBuilder.Entity<CheckpointRow>(entity =>
        {
            entity.ToTable("checkpoints");
            entity.HasKey(e => e.Name);
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(64);
            entity.Property(e => e.Value).HasColumnName("value");
        });
    }
}

/// <summary>A profile row. Lists are PostgreSQL <c>text[]</c> columns.</summary>
internal sealed class UserRow
{
    public Guid UserId { get; set; }

    public string DisplayName { get; set; } = string.Empty;

    public string Phone { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string[] RoleCodes { get; set; } = [];

    public string[] QualificationCodes { get; set; } = [];

    public long Version { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public string? ChangedBy { get; set; }
}

/// <summary>A tag of the qualification catalog.</summary>
internal sealed class TagRow
{
    public string Code { get; set; } = string.Empty;

    public bool Sensitive { get; set; }
}

/// <summary>The single row that versions the catalog (ICD-005 section 2.3).</summary>
internal sealed class CatalogStateRow
{
    public int Id { get; set; }

    public long Version { get; set; }
}

/// <summary>An administrative audit entry (FR-115). Written in the transaction of the change; never updated or deleted.</summary>
internal sealed class AuditRow
{
    public Guid EntryId { get; set; }

    public DateTimeOffset Time { get; set; }

    public string Actor { get; set; } = string.Empty;

    public string Action { get; set; } = string.Empty;

    public Guid? TargetUserId { get; set; }

    public string? OldValue { get; set; }

    public string? NewValue { get; set; }
}

/// <summary>A named point in time of a background job (the reconciliation checkpoint).</summary>
internal sealed class CheckpointRow
{
    public string Name { get; set; } = string.Empty;

    public DateTimeOffset Value { get; set; }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class IdentityDesignTimeFactory : Microsoft.EntityFrameworkCore.Design.IDesignTimeDbContextFactory<IdentityDbContext>
{
    public IdentityDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<IdentityDbContext>().UseNpgsql("Host=localhost;Database=design").Options);
}
