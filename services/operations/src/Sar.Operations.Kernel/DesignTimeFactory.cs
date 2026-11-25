using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Sar.Operations.Kernel;

/// <summary>Used by <c>dotnet ef</c> only.</summary>
internal sealed class KernelDesignTimeFactory : IDesignTimeDbContextFactory<KernelDbContext>
{
    public KernelDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<KernelDbContext>()
            .UseNpgsql("Host=localhost;Database=design", o => o.MigrationsHistoryTable("__ef_migrations", OperationsSequence.Schema))
            .Options);
}
