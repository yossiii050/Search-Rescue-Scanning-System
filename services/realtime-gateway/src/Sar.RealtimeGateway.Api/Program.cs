using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Hosting;
using Sar.Messaging;
using Sar.RealtimeGateway.Api;
using Sar.RealtimeGateway.Core;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("realtime-gateway");
builder.AddSarAuthorization();
builder.Services.AddEventBus();

builder.Services.AddSignalR(options =>
    {
        options.AddFilter<RefreshCapabilitiesHubFilter>(); // before the capability check
        options.AddFilter<CapabilityHubFilter>();
    })
    .AddJsonProtocol(options => options.PayloadSerializerOptions = new System.Text.Json.JsonSerializerOptions(ContractJson.Options));
builder.Services.AddSingleton<SubscriptionRegistry>();

// Hub connections are tracked by user so that a block or the loss of c2.view closes them (ICD-002 section 2.2).
builder.Services.AddSingleton<RevocableLifetimeManager<C2Hub>>();
builder.Services.AddSingleton<HubLifetimeManager<C2Hub>>(sp => sp.GetRequiredService<RevocableLifetimeManager<C2Hub>>());
builder.Services.AddSingleton<RevocableLifetimeManager<FieldHub>>();
builder.Services.AddSingleton<HubLifetimeManager<FieldHub>>(sp => sp.GetRequiredService<RevocableLifetimeManager<FieldHub>>());
builder.Services.AddSingleton<IConnectionRevoker, CompositeConnectionRevoker>();
builder.Services.AddSingleton<KnownIncidents>();
builder.Services.AddSingleton<KnownParticipations>();
builder.Services.AddOptions<IncidentLookupOptions>().BindConfiguration(IncidentLookupOptions.Section); // optional section: without it the lookup is unavailable
builder.Services.AddHttpClient(OperationsIncidentLookup.ClientName);
builder.Services.AddSingleton<IIncidentLookup, OperationsIncidentLookup>();
builder.Services.AddSingleton<IdentityEventApplier>();
builder.Services.AddSingleton<ISubscriptionRegistry>(sp => sp.GetRequiredService<SubscriptionRegistry>());
builder.Services.AddSingleton<ILiveMessageSink, HubLiveMessageSink>();
builder.Services.AddValidatedOptions<GatewayOptions>(GatewayOptions.Section);
builder.Services.AddSingleton(sp =>
{
    var gateway = sp.GetRequiredService<IOptions<GatewayOptions>>().Value;
    return new LiveFeedOptions { PositionBatchWindow = TimeSpan.FromMilliseconds(gateway.PositionBatchWindowMs), ReorderWindow = TimeSpan.FromMilliseconds(gateway.ReorderWindowMs) };
});
builder.Services.AddSingleton<LiveFeedPipeline>();

// Three consumers of one type: AddHostedService would register the type only once.
var instance = Guid.NewGuid();
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Telemetry, StreamDefinition.Telemetry, ConsumedEvents.TelemetrySubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Operations, StreamDefinition.Operations, ConsumedEvents.OperationsSubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Coverage, StreamDefinition.Coverage, ConsumedEvents.CoverageSubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));

builder.Services.AddSingleton<IHostedService>(sp => new IdentityRevocation(
    sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<IdentityEventApplier>(), sp.GetRequiredService<IIdentityStore>(), sp.GetRequiredService<IConnectionRevoker>(),
    sp.GetRequiredService<IOptions<AuthorizationOptions>>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new IncidentCatalog(sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<KnownIncidents>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new ParticipationCatalog(sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<KnownParticipations>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new FieldDownlinkConsumer(
    sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<IHubContext<FieldHub>>(), sp.GetRequiredService<ILogger<FieldDownlinkConsumer>>(), instance));
builder.Services.AddHostedService<StreamBootstrap>();

var app = builder.Build();
app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
// A connection needs a valid token (ICD-002 section 2.2 rule 1), and a blocked user is refused when negotiating.
app.MapHub<C2Hub>("/hubs/c2").RequireAuthorization(policy => policy.RequireAuthenticatedUser().RequireAssertion(context => !context.User.HasClaim(SarClaimTypes.Blocked, "true")));
app.MapHub<FieldHub>("/hubs/field").RequireAuthorization(policy => policy.RequireAuthenticatedUser().RequireAssertion(context => !context.User.HasClaim(SarClaimTypes.Blocked, "true")));
await app.RunAsync();

/// <summary>Entry point type, public so that tests can start the service.</summary>
public partial class Program;
