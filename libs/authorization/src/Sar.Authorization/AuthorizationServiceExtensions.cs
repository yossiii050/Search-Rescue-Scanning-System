using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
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
                foreach (var (name, grants) in LoadDefaultBundles())
                {
                    options.Bundles[name] = grants;
                }

                var configured = new AuthorizationOptions();
                configuration.GetSection(AuthorizationOptions.Section).Bind(configured);
                foreach (var (name, grants) in configured.Bundles)
                {
                    options.Bundles[name] = grants;
                }
            });
        services.TryAddSingleton<ICapabilityEvaluator, CapabilityEvaluator>();

        services.AddOptions<DevelopmentAuthenticationOptions>().BindConfiguration(DevelopmentAuthenticationOptions.Section).ValidateOnStart();
        services.AddSingleton<IValidateOptions<DevelopmentAuthenticationOptions>, DevelopmentAuthenticationValidator>();

        // The authentication services are always registered, so a service that calls UseAuthentication() starts with or
        // without the development scheme. The real handler (Keycloak, Sprint 4) is added by the service.
        var authentication = services.AddAuthentication();
        if (builder.Configuration.GetSection(DevelopmentAuthenticationOptions.Section).GetValue<bool>("Enabled"))
        {
            authentication.AddScheme<AuthenticationSchemeOptions, DevelopmentAuthenticationHandler>(DevelopmentAuthenticationHandler.SchemeName, _ => { });
            services.Configure<AuthenticationOptions>(o => o.DefaultScheme = DevelopmentAuthenticationHandler.SchemeName);
        }

        services.AddAuthorization();
        return builder;
    }

    private static readonly JsonSerializerOptions BundleJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private static Dictionary<string, List<CapabilityGrant>> LoadDefaultBundles()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Sar.Authorization.bundles.default.json")
            ?? throw new InvalidOperationException("The default capability bundles are missing from the assembly.");
        var parsed = JsonSerializer.Deserialize<DefaultBundles>(stream, BundleJson);
        return parsed?.Bundles ?? [];
    }

    private sealed class DefaultBundles
    {
        public Dictionary<string, List<CapabilityGrant>> Bundles { get; set; } = [];
    }
}
