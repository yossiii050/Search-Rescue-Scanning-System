using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Sar.Authorization.Identity;

namespace Sar.Authorization.Tests;

/// <summary><c>AddSarIdentityReadModel</c> is the one call a service makes to get the read model and its consumer (S4-09).</summary>
public sealed class IdentityReadModelRegistrationTests
{
    private static ServiceProvider Build(Dictionary<string, string?> settings)
    {
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().AddInMemoryCollection(settings).Build());
        services.AddSarIdentityReadModel("telemetry-identity", _ => "Host=localhost;Database=unused");
        return services.BuildServiceProvider();
    }

    [Fact]
    public void The_store_is_the_postgres_read_model_of_the_service_database()
    {
        using var provider = Build([]);

        Assert.IsType<NpgsqlIdentityStore>(provider.GetRequiredService<IIdentityStore>());
    }

    [Fact]
    public void The_durable_name_is_the_service_default_unless_configured()
    {
        using var plain = Build([]);
        using var overridden = Build(new() { ["Sar:Authorization:IdentityConsumer:Durable"] = "custom-1" });

        Assert.Equal("telemetry-identity", plain.GetRequiredService<IdentityConsumerOptions>().Durable);
        Assert.Equal("custom-1", overridden.GetRequiredService<IdentityConsumerOptions>().Durable);
    }
}
