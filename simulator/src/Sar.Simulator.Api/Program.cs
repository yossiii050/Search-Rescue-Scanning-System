using System.Net.Http.Headers;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Hosting;
using Sar.Simulator.Api;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("simulator");
builder.AddSarAuthorization();
builder.Services.AddValidatedOptions<SimulatorOptions>(SimulatorOptions.Section);

// The simulator is a client of the public contracts: operations for participations, telemetry for uploads (ADR-0011 section 4).
builder.Services.AddTransient<ServicePrincipalHandler>();
builder.Services.AddHttpClient<OperationsClient>((sp, client) => client.BaseAddress = new Uri(sp.GetRequiredService<IOptions<SimulatorOptions>>().Value.OperationsBaseUrl!))
    .AddHttpMessageHandler<ServicePrincipalHandler>();
builder.Services.AddHttpClient<TelemetryClient>((sp, client) => client.BaseAddress = new Uri(sp.GetRequiredService<IOptions<SimulatorOptions>>().Value.TelemetryBaseUrl!))
    .AddHttpMessageHandler<ServicePrincipalHandler>();
builder.Services.AddSingleton<RunManager>();

var app = builder.Build();
app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
app.MapSimulatorEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;

/// <summary>Adds the development principal header to calls of the simulator (D5); replaced by a client-credentials token in the identity sprint.</summary>
internal sealed class ServicePrincipalHandler(IOptions<SimulatorOptions> options) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        if (!string.IsNullOrEmpty(options.Value.ServicePrincipal))
        {
            request.Headers.Remove("X-Dev-Principal");
            request.Headers.Add("X-Dev-Principal", options.Value.ServicePrincipal);
        }

        return base.SendAsync(request, cancellationToken);
    }
}
