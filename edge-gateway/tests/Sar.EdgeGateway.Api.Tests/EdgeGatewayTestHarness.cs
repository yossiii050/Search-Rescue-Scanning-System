using System.Net;
using System.Net.WebSockets;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Sar.EdgeGateway.Api.Tests;

internal sealed record EdgeOwnerScenario(string Authority, Guid OwnerUserId, Guid ParticipationId);

internal sealed class OwnerAuthorizationFieldHub(EdgeOwnerScenario scenario) : Hub
{
    public object SubscribeParticipation(Guid participationId)
    {
        if (participationId != scenario.ParticipationId)
        {
            throw new HubException("participation.not-found");
        }

        var subject = Context.User?.FindFirst("sub")?.Value ?? Context.User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        if (!Guid.TryParse(subject, out var caller) || caller != scenario.OwnerUserId)
        {
            throw new HubException("auth.capability-missing");
        }

        return new { serverTime = DateTimeOffset.UtcNow };
    }
}

/// <summary>
/// Starts real loopback Kestrel stub upstreams and a real Kestrel edge-gateway instance on ephemeral ports,
/// so YARP HTTP forwarding, CORS, and WebSocket upgrades are tested end-to-end without mocks.
/// </summary>
internal sealed class EdgeGatewayTestHarness : IAsyncDisposable
{
    public const string AllowedOrigin = "http://c2.local:5173";
    public const string DisallowedOrigin = "https://untrusted.example";

    private readonly List<WebApplication> _apps = [];

    private EdgeGatewayTestHarness(Uri gatewayAddress, IServiceProvider gatewayServices)
    {
        GatewayAddress = gatewayAddress;
        GatewayServices = gatewayServices;
    }

    public Uri GatewayAddress { get; }

    /// <summary>The edge gateway's service provider (for example to read the effective YARP configuration).</summary>
    public IServiceProvider GatewayServices { get; }

    public HttpClient CreateHttpClient() => new() { BaseAddress = GatewayAddress };

    public static async Task<EdgeGatewayTestHarness> StartAsync(
        string[]? allowedOrigins = null,
        int loginRateLimitPerMinute = 1000,
        bool trustForwardedHeaders = false,
        EdgeOwnerScenario? ownerScenario = null)
    {
        var apps = new List<WebApplication>();
        try
        {
            var telemetryUrl = await StartStubUpstreamAsync(apps, "telemetry", enableWebSockets: false, ownerScenario);
            var operationsUrl = await StartStubUpstreamAsync(apps, "operations", enableWebSockets: false);
            var realtimeUrl = await StartStubUpstreamAsync(apps, "realtime-gateway", enableWebSockets: true, ownerScenario);
            var simulatorUrl = await StartStubUpstreamAsync(apps, "simulator", enableWebSockets: false);
            var coverageUrl = await StartStubUpstreamAsync(apps, "coverage", enableWebSockets: false);
            var identityUrl = await StartStubUpstreamAsync(apps, "identity", enableWebSockets: false);
            var keycloakUrl = await StartStubUpstreamAsync(apps, "keycloak", enableWebSockets: false);
            var subjectVaultUrl = await StartStubUpstreamAsync(apps, "subject-vault", enableWebSockets: false);

            var gatewayBuilder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                EnvironmentName = "Test",
            });
            gatewayBuilder.Logging.ClearProviders();
            gatewayBuilder.WebHost.ConfigureKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, 0));

            var origins = allowedOrigins ?? [AllowedOrigin];
            var settings = new Dictionary<string, string?>
            {
                ["Sar:EdgeGateway:TelemetryBaseUrl"] = telemetryUrl.ToString(),
                ["Sar:EdgeGateway:OperationsBaseUrl"] = operationsUrl.ToString(),
                ["Sar:EdgeGateway:RealtimeGatewayBaseUrl"] = realtimeUrl.ToString(),
                ["Sar:EdgeGateway:SimulatorBaseUrl"] = simulatorUrl.ToString(),
                ["Sar:EdgeGateway:CoverageBaseUrl"] = coverageUrl.ToString(),
                ["Sar:EdgeGateway:IdentityBaseUrl"] = identityUrl.ToString(),
                ["Sar:EdgeGateway:KeycloakBaseUrl"] = keycloakUrl.ToString(),
                ["Sar:EdgeGateway:SubjectVaultBaseUrl"] = subjectVaultUrl.ToString(),
                ["Sar:EdgeGateway:LoginRateLimitPerMinute"] = loginRateLimitPerMinute.ToString(System.Globalization.CultureInfo.InvariantCulture),
            };
            settings["Sar:EdgeGateway:TrustForwardedHeaders"] = trustForwardedHeaders ? "true" : "false";
            for (var i = 0; i < origins.Length; i++)
            {
                settings[$"Sar:EdgeGateway:AllowedOrigins:{i}"] = origins[i];
            }

            gatewayBuilder.Configuration.AddInMemoryCollection(settings);

            gatewayBuilder.AddEdgeGateway();

            var gatewayApp = gatewayBuilder.Build();
            gatewayApp.UseEdgeGateway();

            await gatewayApp.StartAsync();
            apps.Add(gatewayApp);

            var address = GetServerAddress(gatewayApp);
            var harness = new EdgeGatewayTestHarness(address, gatewayApp.Services);
            harness._apps.AddRange(apps);
            return harness;
        }
        catch
        {
            foreach (var app in apps)
            {
                await app.DisposeAsync();
            }

            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        for (var i = _apps.Count - 1; i >= 0; i--)
        {
            await _apps[i].StopAsync();
            await _apps[i].DisposeAsync();
        }
    }

    private static async Task<Uri> StartStubUpstreamAsync(
        List<WebApplication> apps,
        string upstreamName,
        bool enableWebSockets,
        EdgeOwnerScenario? ownerScenario = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Test" });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, 0));

        var ownerAuthorizationEnabled = ownerScenario is not null
            && upstreamName is "telemetry" or "realtime-gateway";
        if (ownerAuthorizationEnabled)
        {
            builder.Services.AddSingleton(ownerScenario!);
            if (upstreamName == "realtime-gateway")
            {
                builder.Services.AddSignalR();
            }

            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
                .AddJwtBearer(options =>
                {
                    options.Authority = ownerScenario!.Authority;
                    options.Audience = "sar-api";
                    options.RequireHttpsMetadata = false;
                    options.MapInboundClaims = false;
                    options.Events = new JwtBearerEvents
                    {
                        OnMessageReceived = context =>
                        {
                            if (context.Request.Path.StartsWithSegments("/hubs/field")
                                && context.Request.Query.TryGetValue("access_token", out var token))
                            {
                                context.Token = token;
                            }

                            return Task.CompletedTask;
                        },
                    };
                });
            builder.Services.AddAuthorization();
        }

        var app = builder.Build();

        if (enableWebSockets)
        {
            app.UseWebSockets();
        }

        if (ownerAuthorizationEnabled)
        {
            app.UseAuthentication();
            app.UseAuthorization();
            if (upstreamName == "telemetry")
            {
                MapTelemetryOwnershipRoutes(app, ownerScenario!);
            }
            else
            {
                app.MapHub<OwnerAuthorizationFieldHub>("/hubs/field").RequireAuthorization();
            }
        }

        app.Map("/{**catchall}", async context =>
        {
            if (enableWebSockets && context.WebSockets.IsWebSocketRequest)
            {
                using var socket = await context.WebSockets.AcceptWebSocketAsync();
                var buffer = new byte[1024];
                while (socket.State == WebSocketState.Open)
                {
                    var result = await socket.ReceiveAsync(buffer, context.RequestAborted);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", context.RequestAborted);
                        break;
                    }

                    var message = Encoding.UTF8.GetString(buffer, 0, result.Count);
                    var reply = Encoding.UTF8.GetBytes($"{upstreamName}:{context.Request.Path}:{message}");
                    await socket.SendAsync(reply, WebSocketMessageType.Text, endOfMessage: true, context.RequestAborted);
                }

                return;
            }

            using var reader = new StreamReader(context.Request.Body, Encoding.UTF8);
            var requestBody = await reader.ReadToEndAsync(context.RequestAborted);

            context.Response.StatusCode = StatusCodes.Status200OK;

            // Keycloak answers cross-origin requests itself (client web origins): the gateway must not add a second header.
            if (upstreamName == "keycloak" && context.Request.Headers.Origin.ToString() is { Length: > 0 } origin)
            {
                context.Response.Headers.AccessControlAllowOrigin = origin;
            }

            await context.Response.WriteAsJsonAsync(new
            {
                upstream = upstreamName,
                method = context.Request.Method,
                path = context.Request.Path.Value,
                query = context.Request.QueryString.Value,
                body = requestBody,
                authorization = context.Request.Headers.Authorization.ToString(),
                forwardedHost = context.Request.Headers["X-Forwarded-Host"].ToString(),
                forwardedProto = context.Request.Headers["X-Forwarded-Proto"].ToString(),
            });
        });

        await app.StartAsync();
        apps.Add(app);
        return GetServerAddress(app);
    }

    private static void MapTelemetryOwnershipRoutes(WebApplication app, EdgeOwnerScenario scenario)
    {
        app.MapPost("/v1/telemetry/batches", async context =>
                await HandleOwnershipRequestAsync(context, scenario, StatusCodes.Status200OK))
            .RequireAuthorization();
        app.MapPost("/v1/telemetry/priority-events", async context =>
                await HandleOwnershipRequestAsync(context, scenario, StatusCodes.Status202Accepted))
            .RequireAuthorization();
        app.MapGet("/v1/telemetry/downlink", async context =>
                await HandleOwnershipRequestAsync(context, scenario, StatusCodes.Status200OK))
            .RequireAuthorization();
        app.MapPost("/v1/telemetry/downlink/ack", async context =>
                await HandleOwnershipRequestAsync(context, scenario, StatusCodes.Status204NoContent))
            .RequireAuthorization();
    }

    private static async Task HandleOwnershipRequestAsync(HttpContext context, EdgeOwnerScenario scenario, int successStatus)
    {
        Guid? participationId;
        Guid? eventId = null;
        if (HttpMethods.IsGet(context.Request.Method))
        {
            participationId = Guid.TryParse(context.Request.Query["participationId"], out var queryId) ? queryId : null;
        }
        else
        {
            using var document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted);
            participationId = document.RootElement.TryGetProperty("participationId", out var value)
                && value.ValueKind == JsonValueKind.String
                && Guid.TryParse(value.GetString(), out var bodyId)
                    ? bodyId
                    : null;
            if (successStatus == StatusCodes.Status202Accepted
                && document.RootElement.TryGetProperty("eventId", out var eventValue)
                && eventValue.ValueKind == JsonValueKind.String
                && Guid.TryParse(eventValue.GetString(), out var requestEventId))
            {
                eventId = requestEventId;
            }
        }

        if (participationId != scenario.ParticipationId)
        {
            await WriteOwnershipProblemAsync(context, StatusCodes.Status404NotFound, "participation.not-found");
            return;
        }

        var subject = context.User.FindFirst("sub")?.Value ?? context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        if (!Guid.TryParse(subject, out var caller) || caller != scenario.OwnerUserId)
        {
            await WriteOwnershipProblemAsync(context, StatusCodes.Status403Forbidden, "participation.not-owned");
            return;
        }

        context.Response.StatusCode = successStatus;
        if (successStatus == StatusCodes.Status204NoContent)
        {
            return;
        }

        if (HttpMethods.IsGet(context.Request.Method))
        {
            await context.Response.WriteAsJsonAsync(new { messages = Array.Empty<object>(), collection = new { mode = "scanning" }, configVersion = 1 }, context.RequestAborted);
        }
        else if (successStatus == StatusCodes.Status202Accepted)
        {
            await context.Response.WriteAsJsonAsync(new { eventId, receivedAt = DateTimeOffset.UtcNow, status = "received" }, context.RequestAborted);
        }
        else
        {
            await context.Response.WriteAsJsonAsync(new { acceptedCount = 1, duplicateCount = 0, rejected = Array.Empty<object>(), serverTime = DateTimeOffset.UtcNow }, context.RequestAborted);
        }
    }

    private static async Task WriteOwnershipProblemAsync(HttpContext context, int status, string reasonCode)
    {
        context.Response.StatusCode = status;
        await context.Response.WriteAsJsonAsync(new { reasonCode }, context.RequestAborted);
    }

    private static Uri GetServerAddress(WebApplication app)
    {
        var server = app.Services.GetRequiredService<IServer>();
        var addresses = server.Features.Get<IServerAddressesFeature>()
            ?? throw new InvalidOperationException("Server addresses feature is missing.");
        return new Uri(addresses.Addresses.Single());
    }
}
