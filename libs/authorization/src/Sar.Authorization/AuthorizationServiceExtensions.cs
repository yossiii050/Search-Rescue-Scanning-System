using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Sar.Authorization.Identity;
using Sar.Hosting;

namespace Sar.Authorization;

public static class AuthorizationServiceExtensions
{
    /// <summary>
    /// Registers the capability evaluator with the bundles of Appendix A (Sprint 2 subset, overridable in
    /// <c>Sar:Authorization:Bundles</c>) and, when <c>Sar:Authorization:Development:Enabled</c> is true, the development
    /// authentication scheme. Startup fails if the development handler is enabled outside the <c>Development</c> environment.
    /// </summary>
    public static WebApplicationBuilder AddSarAuthorization(this WebApplicationBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        var services = builder.Services;

        services.AddOptions<AuthorizationOptions>()
            .Configure<IConfiguration>((options, configuration) =>
            {
                var defaults = LoadDefaults();
                foreach (var (name, grants) in defaults.Bundles)
                {
                    options.Bundles[name] = grants;
                }

                foreach (var (client, bundles) in defaults.ServiceClients)
                {
                    options.ServiceClients[client] = bundles;
                }

                var configured = new AuthorizationOptions();
                configuration.GetSection(AuthorizationOptions.Section).Bind(configured);
                foreach (var (name, grants) in configured.Bundles)
                {
                    options.Bundles[name] = grants;
                }

                foreach (var (client, bundles) in configured.ServiceClients)
                {
                    options.ServiceClients[client] = bundles;
                }
            });
        services.TryAddSingleton<ICapabilityEvaluator, CapabilityEvaluator>();

        services.AddOptions<DevelopmentAuthenticationOptions>().BindConfiguration(DevelopmentAuthenticationOptions.Section).ValidateOnStart();
        services.AddSingleton<IValidateOptions<DevelopmentAuthenticationOptions>, DevelopmentAuthenticationValidator>();

        // Bearer tokens of the Keycloak realm are the real authentication (D9). The development scheme is registered too and answers only
        // requests that carry a development principal, and only when it is enabled in the Development environment. A policy scheme picks
        // one per request; nothing reads the configuration at registration time, so late configuration sources behave like the real one.
        services.AddOptions<BearerOptions>().BindConfiguration(BearerOptions.Section);
        services.TryAddSingleton<IIdentityStore, InMemoryIdentityStore>();
        services.AddAuthentication(BearerAuthentication.PolicyScheme)
            .AddPolicyScheme(BearerAuthentication.PolicyScheme, "Sar", policy => policy.ForwardDefaultSelector = BearerAuthentication.SelectScheme)
            .AddJwtBearer(BearerAuthentication.BearerScheme, _ => { })
            .AddScheme<AuthenticationSchemeOptions, DevelopmentAuthenticationHandler>(DevelopmentAuthenticationHandler.SchemeName, _ => { });
        services.AddOptions<JwtBearerOptions>(BearerAuthentication.BearerScheme)
            .Configure<IOptions<BearerOptions>>((jwt, bearer) => BearerAuthentication.ConfigureJwtBearer(jwt, bearer.Value));

        services.AddAuthorization();
        return builder;
    }

    /// <summary>
    /// Feeds the identity read model from the <c>IDENTITY</c> stream (ICD-005 section 3): a durable consumer per service that replays from
    /// the start. The service registers its <see cref="IIdentityStore"/> (<see cref="NpgsqlIdentityStore"/> over its own database) and an
    /// <see cref="Sar.Messaging.IEventBus"/> first.
    /// </summary>
    public static IServiceCollection AddSarIdentityConsumer(this IServiceCollection services, string durable)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentException.ThrowIfNullOrWhiteSpace(durable);
        services.AddSingleton<IdentityEventApplier>();
        // Sar:Authorization:IdentityConsumer:Durable overrides the name (read when the consumer starts, so late configuration counts): several
        // instances over one NATS server, as in tests, must not share a durable consumer or they would split the events between them.
        services.AddSingleton(sp => new IdentityConsumerOptions(sp.GetRequiredService<IConfiguration>()["Sar:Authorization:IdentityConsumer:Durable"] is { Length: > 0 } configured ? configured : durable));
        services.AddHostedService<IdentityConsumerService>();
        return services;
    }

    private const string IdentityDataSourceKey = "sar-identity-read-model";

    /// <summary>
    /// Registers the identity read model of the service in its own database (<see cref="NpgsqlIdentityStore"/>, table <c>identity_users</c> created by the
    /// service's migration with <see cref="IdentityReadModelSchema.CreateSql"/>) and the durable consumer of the <c>IDENTITY</c> stream (ICD-005 section 3).
    /// Requires <see cref="Sar.Messaging.IEventBus"/> (<c>AddEventBus</c>). The service also creates the stream
    /// (<see cref="Sar.Messaging.StreamDefinition.Identity"/>) in its stream bootstrap, so start order does not matter.
    /// </summary>
    /// <param name="services">The service collection.</param>
    /// <param name="durable">Durable consumer name, unique per service, for example <c>telemetry-identity</c>.</param>
    /// <param name="connectionString">The connection string of the service's own database.</param>
    public static IServiceCollection AddSarIdentityReadModel(this IServiceCollection services, string durable, Func<IServiceProvider, string> connectionString)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(connectionString);
        // A keyed data source: the container disposes it, and it never collides with a data source the service registers for itself.
        services.AddKeyedSingleton<Npgsql.NpgsqlDataSource>(IdentityDataSourceKey, (sp, _) => Npgsql.NpgsqlDataSource.Create(connectionString(sp)));
        services.Replace(ServiceDescriptor.Singleton<IIdentityStore>(sp => new NpgsqlIdentityStore(sp.GetRequiredKeyedService<Npgsql.NpgsqlDataSource>(IdentityDataSourceKey))));
        return services.AddSarIdentityConsumer(durable);
    }

    private static readonly JsonSerializerOptions BundleJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private static DefaultBundles LoadDefaults()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Sar.Authorization.bundles.default.json")
            ?? throw new InvalidOperationException("The default capability bundles are missing from the assembly.");
        return JsonSerializer.Deserialize<DefaultBundles>(stream, BundleJson) ?? new DefaultBundles();
    }

    private sealed class DefaultBundles
    {
        public Dictionary<string, List<CapabilityGrant>> Bundles { get; set; } = [];

        public Dictionary<string, List<string>> ServiceClients { get; set; } = [];
    }
}
