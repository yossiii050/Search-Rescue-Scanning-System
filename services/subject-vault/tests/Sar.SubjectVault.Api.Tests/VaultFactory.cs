using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Sar.Authorization;
using Sar.Contracts;
using Sar.SubjectVault.Infrastructure;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.SubjectVault.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The service started in memory against its own database. Events reach the read model the way the consumer delivers them: through the projector.</summary>
public sealed class VaultFactory : WebApplicationFactory<Program>
{
    public static readonly Guid Incident = Guid.Parse("0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01");
    public static readonly Guid Subject = Guid.Parse("5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e11");
    private readonly Dictionary<string, string?> _settings;

    private VaultFactory(Dictionary<string, string?> settings) => _settings = settings;

    public string ConnectionString => _settings["Sar:SubjectVault:Database:ConnectionString"]!;

    public static async Task<VaultFactory> CreateAsync(InfrastructureFixture infra, Dictionary<string, string?>? extra = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        var settings = new Dictionary<string, string?>
        {
            ["Sar:SubjectVault:Database:ConnectionString"] = await infra.CreateDatabaseAsync(),
            ["Sar:SubjectVault:Database:MigrateOnStartup"] = "true",
            ["Sar:SubjectVault:CatchUpWaitMs"] = "500",
            ["Sar:Messaging:Url"] = "nats://127.0.0.1:1", // the tests that need the bus pass their own
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:operator:0"] = "c2-operator",
            ["Sar:Authorization:Development:Principals:commander:0"] = "incident-commander",
            ["Sar:Authorization:Development:Principals:controller:0"] = "exercise-controller",
            ["Sar:Authorization:Development:Principals:casual:0"] = "casual",
            // FR-1006 AC 1: a user with every other capability of the C2 but not subjects.sensitive.view.
            ["Sar:Authorization:Development:Principals:limited:0"] = "everything-but-sensitive",
        };
        var index = 0;
        foreach (var capability in typeof(Capabilities).GetFields(BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy)
                     .Where(f => f.IsLiteral && f.FieldType == typeof(string)).Select(f => (string)f.GetRawConstantValue()!)
                     .Where(c => c != Capabilities.SubjectsSensitiveView))
        {
            settings[$"Sar:Authorization:Bundles:everything-but-sensitive:{index++}:Capability"] = capability;
        }

        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new VaultFactory(settings);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
    }

    public HttpClient ClientFor(string? principal)
    {
        var client = CreateClient();
        if (principal is not null)
        {
            client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", $"dev:{principal}");
        }

        return client;
    }

    /// <summary>Delivers an operations event to the projector, as the consumer does.</summary>
    public async Task ProjectAsync(EventEnvelope envelope)
    {
        _ = Server;
        await using var scope = Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, CancellationToken.None);
    }

    public Task IncidentAsync(long version = 1, string mode = "exercise", string state = "open", DateTimeOffset? closedAt = null, Guid? incident = null)
    {
        var data = JsonNode(File.ReadAllText(Path.Combine(ContractSchemas.RepositoryRoot(), "contracts", "examples", "operations.IncidentUpdatedData.example.json")));
        var id = incident ?? Incident;
        data["incident"]!["incidentId"] = id.ToString();
        data["incident"]!["mode"] = mode;
        data["incident"]!["state"] = state;
        data["incident"]!["version"] = version;
        if (closedAt is { } at)
        {
            data["closedAt"] = at.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        }

        return ProjectAsync(Envelope("sar.operations.incident-updated.v1", id, JsonSerializer.SerializeToElement(data, ContractJson.Options)));
    }

    public Task SubjectAsync(long version = 1, Guid? subject = null, Guid? incident = null)
    {
        var id = incident ?? Incident;
        var data = new { subjectId = subject ?? Subject, incidentId = id, displayLabel = "Unknown", hasPhoto = false, version };
        return ProjectAsync(Envelope("sar.operations.subject-upserted.v1", id, JsonSerializer.SerializeToElement(data, ContractJson.Options)));
    }

    public static EventEnvelope Envelope(string type, Guid incident, JsonElement data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "operations",
        Time = DateTimeOffset.UtcNow,
        IncidentId = incident,
        StreamSeq = 1,
        Data = data,
    };

    private static System.Text.Json.Nodes.JsonObject JsonNode(string json) => System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
}
