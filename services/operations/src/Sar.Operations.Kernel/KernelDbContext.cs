using Microsoft.EntityFrameworkCore;

namespace Sar.Operations.Kernel;

/// <summary>Owns the <c>stream</c> schema (the shared per-incident sequence). Other modules reach it only through <see cref="OperationsSequence"/>.</summary>
public sealed class KernelDbContext(DbContextOptions<KernelDbContext> options) : DbContext(options)
{
    public DbSet<StreamSequence> Sequences => Set<StreamSequence>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(OperationsSequence.Schema);
        modelBuilder.Entity<StreamSequence>(e =>
        {
            e.ToTable("operations_seq");
            e.HasKey(x => x.IncidentId);
            e.Property(x => x.IncidentId).HasColumnName("incident_id");
            e.Property(x => x.LastSeq).HasColumnName("last_seq");
        });
    }
}

public sealed class StreamSequence
{
    public Guid IncidentId { get; set; }

    public long LastSeq { get; set; }
}

/// <summary>Source of the participants part of the operations snapshot; the Participation module registers one (S2-09).</summary>
public interface IParticipantSnapshotSource
{
    Task<IReadOnlyList<Sar.Contracts.ParticipantSummary>> GetAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Source of the teams part of the operations snapshot (ICD-002 section 4, v0.7); the Participation module registers one (S6-03).</summary>
public interface ITeamSnapshotSource
{
    Task<IReadOnlyList<Sar.Contracts.Team>> GetTeamsAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Source of the tasks part of the operations snapshot (ICD-002 section 4, v0.7); the Tasking module registers one (S6-04).</summary>
public interface ITaskSnapshotSource
{
    Task<IReadOnlyList<Sar.Contracts.IncidentTask>> GetTasksAsync(Guid incidentId, CancellationToken cancellationToken);
}
