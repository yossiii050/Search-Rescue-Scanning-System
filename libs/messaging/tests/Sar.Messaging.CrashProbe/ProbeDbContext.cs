using Microsoft.EntityFrameworkCore;
using Sar.Messaging.Outbox;

namespace Sar.Messaging.CrashProbe;

/// <summary>A state row, the outbox, and nothing else: the smallest service database (shared by the crash probe and the outbox tests).</summary>
public sealed class ProbeDbContext(DbContextOptions<ProbeDbContext> options) : DbContext(options)
{
    public DbSet<Widget> Widgets => Set<Widget>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Widget>(e =>
        {
            e.ToTable("widgets");
            e.HasKey(w => w.Id);
            e.Property(w => w.Id).HasColumnName("id");
            e.Property(w => w.Name).HasColumnName("name");
        });
        modelBuilder.AddOutbox();
    }
}

public sealed class Widget
{
    public Guid Id { get; set; }

    public string Name { get; set; } = string.Empty;
}
