using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.EventLog;

/// <summary>Registration of the Event Log module (its public surface is <c>Sar.Operations.EventLog.Contracts</c>).</summary>
public static class EventLogModule
{
    public static IServiceCollection AddEventLogModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddDbContext<EventLogDbContext>(OperationsDatabase.Configure(EventLogDbContext.Schema));
        services.AddScoped<EventLogService>();
        services.AddScoped<IEventLog, EventLogAppender>();
        services.AddScoped<IEventLogService>(sp => sp.GetRequiredService<EventLogService>());
        services.AddScoped<SensitiveFieldsLogger>();
        services.AddHostedService<SensitiveFieldsConsumer>();
        services.AddSingleton<IDatabaseMigration, EventLogMigration>();
        services.AddOutboxRelay<EventLogDbContext>();
        return services;
    }

    private sealed class EventLogMigration : IDatabaseMigration
    {
        public int Order => 30;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<EventLogDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
