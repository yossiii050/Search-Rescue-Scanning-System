using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Sar.Hosting;
using Sar.Messaging.Outbox;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.Incident;

/// <summary>Registration of the Incident module (its public surface is <c>Sar.Operations.Incident.Contracts</c>).</summary>
public static class IncidentModule
{
    public static IServiceCollection AddIncidentModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddValidatedOptions<IncidentOptions>(IncidentOptions.Section);
        services.AddSingleton<IValidateOptions<IncidentOptions>, IncidentOptionsValidator>();
        services.AddDbContext<IncidentDbContext>(OperationsDatabase.Configure(IncidentDbContext.Schema));
        services.AddScoped<IncidentService>();
        services.AddScoped<IIncidentService>(sp => sp.GetRequiredService<IncidentService>());
        services.AddScoped<IIncidentDirectory>(sp => sp.GetRequiredService<IncidentService>());
        services.AddSingleton<IDatabaseMigration, IncidentMigration>();
        services.AddOutboxRelay<IncidentDbContext>();
        return services;
    }

    private sealed class IncidentMigration : IDatabaseMigration
    {
        public int Order => 10;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<IncidentDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
