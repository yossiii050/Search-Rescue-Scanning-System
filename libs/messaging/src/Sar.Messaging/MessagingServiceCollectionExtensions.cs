using Microsoft.Extensions.DependencyInjection;
using Sar.Hosting;

namespace Sar.Messaging;

public static class MessagingServiceCollectionExtensions
{
    /// <summary>
    /// Registers <see cref="IEventBus"/> over NATS JetStream. Requires <c>Sar:Messaging:Url</c>; startup fails naming the key
    /// when it is missing. The connection is made lazily and reconnects, so a service starts while NATS is down (NFR-803).
    /// </summary>
    public static IServiceCollection AddEventBus(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddValidatedOptions<MessagingOptions>(MessagingOptions.Section);
        services.AddSingleton<NatsEventBus>();
        services.AddSingleton<IEventBus>(sp => sp.GetRequiredService<NatsEventBus>());
        return services;
    }
}
