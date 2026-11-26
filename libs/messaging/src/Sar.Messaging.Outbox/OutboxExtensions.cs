using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Sar.Messaging.Outbox;

public static class OutboxExtensions
{
    internal const string TableName = "outbox";

    /// <summary>Adds the outbox table to the model. Call from <c>OnModelCreating</c> of every <see cref="DbContext"/> that publishes events.</summary>
    public static ModelBuilder AddOutbox(this ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.Entity<OutboxMessage>(entity =>
        {
            entity.ToTable(TableName);
            entity.HasKey(e => e.Seq);
            entity.Property(e => e.Seq).HasColumnName("seq").ValueGeneratedOnAdd();
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.AggregateKey).HasColumnName("aggregate_key").HasMaxLength(200);
            entity.Property(e => e.Payload).HasColumnName("payload");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at");
            entity.Property(e => e.SentAt).HasColumnName("sent_at");
            entity.Property(e => e.Attempts).HasColumnName("attempts");
            entity.Property(e => e.LastError).HasColumnName("last_error");
            entity.HasIndex(e => e.Id).IsUnique();
            entity.HasIndex(e => e.Seq).HasFilter("sent_at IS NULL").HasDatabaseName("ix_outbox_unsent");
        });
        return modelBuilder;
    }

    /// <summary>
    /// Adds the event to the outbox of <paramref name="context"/>. It is written by the same <c>SaveChanges</c> (the same
    /// transaction) as the state change: if the transaction rolls back, nothing is published.
    /// </summary>
    public static void AddToOutbox(this DbContext context, EventEnvelope envelope, TimeProvider? time = null, string? aggregateKey = null)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(envelope);
        if (envelope.IncidentId == Guid.Empty && !EventSubjects.IsIncidentless(envelope.Type))
        {
            // Such an event can never be published; refuse it in the transaction of the change instead of blocking the relay forever.
            throw new ArgumentException($"Event '{envelope.Type}' needs an incident id.", nameof(envelope));
        }

        context.Set<OutboxMessage>().Add(new OutboxMessage
        {
            Id = envelope.Id,
            AggregateKey = aggregateKey ?? envelope.IncidentId.ToString("D"),
            Payload = JsonSerializer.Serialize(envelope, EventEnvelope.Json),
            CreatedAt = (time ?? TimeProvider.System).GetUtcNow(),
        });
    }
}
