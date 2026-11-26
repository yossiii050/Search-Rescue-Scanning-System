using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Hosting;
using Sar.Messaging;
using Sar.RealtimeGateway.Api;
using Sar.RealtimeGateway.Core;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("realtime-gateway");
builder.AddSarAuthorization();
builder.Services.AddEventBus();

builder.Services.AddSignalR(options => options.AddFilter<CapabilityHubFilter>())
    .AddJsonProtocol(options => options.PayloadSerializerOptions = new System.Text.Json.JsonSerializerOptions(ContractJson.Options));
builder.Services.AddSingleton<SubscriptionRegistry>();
builder.Services.AddSingleton<ISubscriptionRegistry>(sp => sp.GetRequiredService<SubscriptionRegistry>());
builder.Services.AddSingleton<ILiveMessageSink, HubLiveMessageSink>();
builder.Services.AddValidatedOptions<GatewayOptions>(GatewayOptions.Section);
builder.Services.AddSingleton(sp => new LiveFeedOptions { PositionBatchWindow = TimeSpan.FromMilliseconds(sp.GetRequiredService<IOptions<GatewayOptions>>().Value.PositionBatchWindowMs) });
builder.Services.AddSingleton<LiveFeedPipeline>();

// Three consumers of one type: AddHostedService would register the type only once.
var instance = Guid.NewGuid();
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Telemetry, StreamDefinition.Telemetry, ConsumedEvents.TelemetrySubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Operations, StreamDefinition.Operations, ConsumedEvents.OperationsSubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));
builder.Services.AddSingleton<IHostedService>(sp => new BusConsumer(
    LiveStreams.Coverage, StreamDefinition.Coverage, ConsumedEvents.CoverageSubjects, sp.GetRequiredService<IEventBus>(), sp.GetRequiredService<LiveFeedPipeline>(), instance));

var app = builder.Build();
app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
app.MapHub<C2Hub>("/hubs/c2");
await app.RunAsync();

/// <summary>Entry point type, public so that tests can start the service.</summary>
public partial class Program;
