using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;

namespace Sar.Operations.Participation;

/// <summary>Database of the Participation module: schema <c>participation</c>, its own outbox and migrations. Used by this module only.</summary>
internal sealed class ParticipationDbContext(DbContextOptions<ParticipationDbContext> options) : DbContext(options)
{
    public const string Schema = "participation";

    /// <summary>Field notifications of the unit of work in progress (ICD-004 section 1.20); queued in the same transaction when it commits, then cleared.</summary>
    public List<FieldNotification> PendingNotifications { get; } = [];

    public List<(Guid IncidentId, Guid ParticipationId, Guid EventId)> PendingCheckOutConfirmations { get; } = [];

    public DbSet<ParticipationRecord> Participations => Set<ParticipationRecord>();

    public DbSet<TeamRecord> Teams => Set<TeamRecord>();

    public DbSet<TeamInvitationRecord> TeamInvitations => Set<TeamInvitationRecord>();

    public DbSet<UserContactRecord> UserContacts => Set<UserContactRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<ParticipationRecord>(e =>
        {
            e.ToTable("participations");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.DataNoticeAcceptedAt).HasColumnName("data_notice_accepted_at");
            e.Property(x => x.RequestId).HasColumnName("request_id");
            e.Property(x => x.DisplayName).HasColumnName("display_name").HasMaxLength(200);
            e.Property(x => x.State).HasColumnName("state").HasMaxLength(64);
            e.Property(x => x.StateChangedAt).HasColumnName("state_changed_at");
            e.Property(x => x.TrustLevel).HasColumnName("trust_level").HasMaxLength(64);
            e.Property(x => x.IsSimulated).HasColumnName("is_simulated");
            e.Property(x => x.EndedAt).HasColumnName("ended_at");
            e.Property(x => x.EndReason).HasColumnName("end_reason").HasMaxLength(64);
            e.Property(x => x.Qualifications).HasColumnName("qualifications").HasColumnType("text[]").HasDefaultValueSql("'{}'");
            e.Property(x => x.Appointments).HasColumnName("appointments").HasColumnType("text[]").HasDefaultValueSql("'{}'");
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.TaskId).HasColumnName("task_id");
            e.Property(x => x.AccountedForNote).HasColumnName("accounted_for_note").HasMaxLength(1000);
            e.Property(x => x.AccountedForBy).HasColumnName("accounted_for_by").HasMaxLength(200);
            e.Property(x => x.AccountedForAt).HasColumnName("accounted_for_at");
            e.Property(x => x.AccountedForUserVersion).HasColumnName("accounted_for_user_version");
            e.Property(x => x.CreatedBy).HasColumnName("created_by").HasMaxLength(200);
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.Property(x => x.CollectionWindows).HasColumnName("collection_windows").HasColumnType("jsonb")
                .HasConversion(
                    v => JsonSerializer.Serialize(v, ContractJson.Options),
                    v => JsonSerializer.Deserialize<List<CollectionWindow>>(v, ContractJson.Options)!,
                    new ValueComparer<List<CollectionWindow>>(
                        (a, b) => JsonSerializer.Serialize(a, ContractJson.Options) == JsonSerializer.Serialize(b, ContractJson.Options),
                        v => JsonSerializer.Serialize(v, ContractJson.Options).GetHashCode(StringComparison.Ordinal),
                        v => JsonSerializer.Deserialize<List<CollectionWindow>>(JsonSerializer.Serialize(v, ContractJson.Options), ContractJson.Options)!));
            e.HasIndex(x => new { x.IncidentId, x.RequestId }).IsUnique(); // the idempotency key is per incident
            e.HasIndex(x => new { x.UserId, x.RequestId }, "ux_participations_user_request").IsUnique()
                .HasFilter("user_id IS NOT NULL"); // user join idempotency spans incident retries
            e.HasIndex(x => x.IncidentId);
            // ADR-0025 rule 19: at most one live holder of the Incident Commander appointment per incident.
            // The filter lists the terminal states of ParticipationStates (a new terminal state needs a new migration).
            e.HasIndex(x => x.IncidentId, "ux_participations_incident_commander").IsUnique()
                .HasFilter("'incident-commander' = ANY(appointments) AND state NOT IN ('checked-out','rejected','removed')");
        });
        modelBuilder.Entity<TeamRecord>(e =>
        {
            e.ToTable("teams");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.RequestId).HasColumnName("request_id");
            e.Property(x => x.Name).HasColumnName("name").HasMaxLength(60);
            e.Property(x => x.NameKey).HasColumnName("name_key").HasMaxLength(240);
            e.Property(x => x.LeaderParticipationId).HasColumnName("leader_participation_id");
            e.Property(x => x.SupervisionMode).HasColumnName("supervision_mode").HasMaxLength(64);
            e.Property(x => x.LeaderMissingSince).HasColumnName("leader_missing_since");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ChangedBy).HasColumnName("changed_by").HasMaxLength(200);
            e.Property(x => x.ChangedAt).HasColumnName("changed_at");
            e.Property(x => x.Version).HasColumnName("version").IsConcurrencyToken();
            e.HasIndex(x => new { x.IncidentId, x.NameKey }).IsUnique(); // FR-309: a name is unique per incident
            e.HasIndex(x => new { x.IncidentId, x.RequestId }).IsUnique();
        });
        modelBuilder.Entity<TeamInvitationRecord>(e =>
        {
            e.ToTable("team_invitations");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.TeamId).HasColumnName("team_id");
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.ParticipationId).HasColumnName("participation_id");
            e.Property(x => x.InvitedBy).HasColumnName("invited_by").HasMaxLength(200);
            e.Property(x => x.InvitedByParticipationId).HasColumnName("invited_by_participation_id");
            e.Property(x => x.InvitedAt).HasColumnName("invited_at");
            e.HasIndex(x => new { x.TeamId, x.ParticipationId }).IsUnique();
            e.HasIndex(x => x.ParticipationId);
        });
        modelBuilder.Entity<UserContactRecord>(e =>
        {
            e.ToTable("user_contacts");
            e.HasKey(x => x.UserId);
            e.Property(x => x.UserId).HasColumnName("user_id").ValueGeneratedNever();
            e.Property(x => x.Version).HasColumnName("version");
            e.Property(x => x.Phone).HasColumnName("phone").HasMaxLength(32);
        });
        modelBuilder.AddOutbox();
    }
}

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class ParticipationDesignTimeFactory : IDesignTimeDbContextFactory<ParticipationDbContext>
{
    public ParticipationDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<ParticipationDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", ParticipationDbContext.Schema))
            .Options);
}
