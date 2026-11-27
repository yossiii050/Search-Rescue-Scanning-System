using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Hosting;
using Sar.Simulator.Api;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("simulator");
builder.AddSarAuthorization();
builder.Services.AddValidatedOptions<SimulatorOptions>(SimulatorOptions.Section);
builder.Services.TryAddSingleton(TimeProvider.System);

// The simulator is a client of the public contracts: operations for participations, telemetry for uploads (ADR-0011 section 4).
// Authenticates with OAuth2 client credentials and refreshes tokens before expiry (S4-12, ADR-0007).
builder.Services.AddHttpClient(ClientCredentialsTokenProvider.HttpClientName);
builder.Services.AddSingleton<ClientCredentialsTokenProvider>();
builder.Services.AddTransient<ClientCredentialsHandler>();
builder.Services.AddHttpClient<OperationsClient>((sp, client) => client.BaseAddress = new Uri(sp.GetRequiredService<IOptions<SimulatorOptions>>().Value.OperationsBaseUrl!))
    .AddHttpMessageHandler<ClientCredentialsHandler>();
builder.Services.AddHttpClient<TelemetryClient>((sp, client) => client.BaseAddress = new Uri(sp.GetRequiredService<IOptions<SimulatorOptions>>().Value.TelemetryBaseUrl!))
    .AddHttpMessageHandler<ClientCredentialsHandler>();
builder.Services.AddSingleton<RunManager>();

var app = builder.Build();
app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
app.MapSimulatorEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
