using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Messaging.Outbox;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Tasking.Contracts;

namespace Sar.Operations.Tasking;

/// <summary>Registration of the Tasking module (its public surface is <c>Sar.Operations.Tasking.Contracts</c>).</summary>
public static class TaskingModule
{
    public static IServiceCollection AddTaskingModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddDbContext<TaskingDbContext>(OperationsDatabase.Configure(TaskingDbContext.Schema));
        services.AddScoped<TaskService>();
        services.AddScoped<ITaskService>(sp => sp.GetRequiredService<TaskService>());
        services.AddScoped<ITaskSnapshotSource>(sp => sp.GetRequiredService<TaskService>());
        services.AddScoped<IParticipationObserver, TaskingParticipationObserver>();
        services.AddScoped<IIncidentEndSearchHook, TaskingEndSearchHook>();
        services.AddHostedService<CoverageStatsConsumer>();
        services.AddSingleton<IDatabaseMigration, TaskingMigration>();
        services.AddOutboxRelay<TaskingDbContext>();
        return services;
    }

    private sealed class TaskingMigration : IDatabaseMigration
    {
        public int Order => 50;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<TaskingDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
