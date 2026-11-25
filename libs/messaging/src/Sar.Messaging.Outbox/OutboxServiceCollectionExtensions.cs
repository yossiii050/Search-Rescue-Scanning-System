using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Sar.Messaging.Outbox;

public static class OutboxServiceCollectionExtensions
{
    /// <summary>Registers the background relay for <typeparamref name="TContext"/>. Requires <see cref="IEventBus"/> (<c>AddEventBus</c>).</summary>
    public static IServiceCollection AddOutboxRelay<TContext>(this IServiceCollection services, Action<OutboxRelayOptions>? configure = null)
        where TContext : DbContext
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddOptions<OutboxRelayOptions>();
        if (configure is not null)
        {
            services.Configure(configure);
        }

        services.AddSingleton<OutboxRelay<TContext>>();
        services.AddHostedService(sp => sp.GetRequiredService<OutboxRelay<TContext>>());
        return services;
    }
}
