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

        // The scheme is always registered; the handler authenticates only when Sar:Authorization:Development:Enabled is true and the
        // environment is Development, and the default scheme follows the setting when the options are first read. Nothing reads the
        // configuration at registration time, so test hosts and late configuration sources behave like the real one.
        services.AddAuthentication()
            .AddScheme<AuthenticationSchemeOptions, DevelopmentAuthenticationHandler>(DevelopmentAuthenticationHandler.SchemeName, _ => { });
        services.AddOptions<AuthenticationOptions>().Configure<IOptions<DevelopmentAuthenticationOptions>>((authentication, development) =>
        {
            if (development.Value.Enabled)
            {
                authentication.DefaultScheme = DevelopmentAuthenticationHandler.SchemeName;
            }
        });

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
