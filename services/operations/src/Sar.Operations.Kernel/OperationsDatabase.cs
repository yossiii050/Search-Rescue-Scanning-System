using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Hosting;

namespace Sar.Operations.Kernel;

/// <summary>Configuration section <c>Sar:Operations:Database</c>.</summary>
public sealed class OperationsDatabaseOptions
{
    public const string Section = "Sar:Operations:Database";

    /// <summary>PostgreSQL connection string of the <c>operations</c> database (own database, ADR-0002 rule 1).</summary>
    [Required]
    public string? ConnectionString { get; set; }

    /// <summary>Owner connection used only by <c>--migrate</c> (ADR-0023). When absent, <see cref="ConnectionString"/> is used for the migration too.</summary>
    public string? MigrationConnectionString { get; set; }

    /// <summary>Runtime role (ADR-0023) that receives its grants after the migrations; absent or not existing means no grants (tests, a database without roles).</summary>
    public string? RuntimeRole { get; set; }

    /// <summary>Apply migrations when the service starts (development and tests). Deployments run <c>--migrate</c> instead (docs/conventions/dotnet.md section 5).</summary>
    public bool MigrateOnStartup { get; set; }
}

/// <summary>A migration step of one module.</summary>
public interface IDatabaseMigration
{
    /// <summary>Order of execution; the kernel (schema <c>stream</c>) runs first.</summary>
    int Order { get; }

    Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken);
}

public static class OperationsDatabase
{
    /// <summary>Registers the database options, the kernel context, and the migrator.</summary>
    public static IServiceCollection AddOperationsKernel(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddValidatedOptions<OperationsDatabaseOptions>(OperationsDatabaseOptions.Section);
        services.AddDbContext<KernelDbContext>(Configure(OperationsSequence.Schema));
        services.AddSingleton<IDatabaseMigration, KernelMigration>();
        services.AddSingleton<DatabaseMigrator>();
        services.AddHostedService<MigrateOnStartupService>();
        return services;
    }

    /// <summary>Npgsql options for a module context: its own migration history table in its own schema.</summary>
    public static Action<IServiceProvider, DbContextOptionsBuilder> Configure(string schema) =>
        (sp, options) => options.UseNpgsql(
            sp.GetRequiredService<IOptions<OperationsDatabaseOptions>>().Value.ConnectionString,
            npgsql => npgsql.MigrationsHistoryTable("__ef_migrations", schema));

    private sealed class KernelMigration : IDatabaseMigration
    {
        public int Order => 0;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<KernelDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}

/// <summary>Applies the migrations of every module, in order. Used by <c>--migrate</c> and by <see cref="MigrateOnStartupService"/>.</summary>
public sealed partial class DatabaseMigrator(
    IServiceScopeFactory scopes, IEnumerable<IDatabaseMigration> migrations, IOptions<OperationsDatabaseOptions> options, ILogger<DatabaseMigrator> logger)
{
    /// <summary>Schemas of the modules (and <c>public</c>, which holds the identity read model) that the runtime role may use.</summary>
    public static readonly IReadOnlyList<string> Schemas = ["public", OperationsSequence.Schema, "incident", "participation", "eventlog", "subject", "tasking", "alerts"];

    /// <summary>Append-only tables, schema-qualified (ADR-0023 rule 5). The Event Log module owns `eventlog.entries` (ADR-0021 rule 6).</summary>
    public static readonly IReadOnlyList<string> AppendOnlyTables = ["eventlog.entries"];

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        foreach (var migration in migrations.OrderBy(m => m.Order))
        {
            await migration.MigrateAsync(scope.ServiceProvider, cancellationToken).ConfigureAwait(false);
        }

        var count = migrations.Count();
        LogMigrated(count);
        var granted = await RuntimeRoleGrants.ApplyAsync(
            options.Value.MigrationConnectionString ?? options.Value.ConnectionString!, options.Value.RuntimeRole, Schemas, AppendOnlyTables, cancellationToken).ConfigureAwait(false);
        if (granted)
        {
            LogGranted(options.Value.RuntimeRole!);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Database migrations applied ({Count} modules)")]
    private partial void LogMigrated(int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "Runtime role {Role} granted")]
    private partial void LogGranted(string role);
}

internal sealed class MigrateOnStartupService(DatabaseMigrator migrator, IOptions<OperationsDatabaseOptions> options) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (!options.Value.MigrateOnStartup)
        {
            return;
        }

        // The database may start a moment after the service (Compose): retry before failing the start.
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await migrator.RunAsync(cancellationToken).ConfigureAwait(false);
                return;
            }
            catch (Exception) when (attempt < 10 && !cancellationToken.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(3), cancellationToken).ConfigureAwait(false);
            }
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
