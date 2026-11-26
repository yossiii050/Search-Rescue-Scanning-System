using System.Collections.Concurrent;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Sar.Authorization.Tests;

internal sealed record LogEntry(string Category, int EventId, LogLevel Level, string Message);

internal sealed class CapturingLoggerProvider : ILoggerProvider
{
    public ConcurrentQueue<LogEntry> Entries { get; } = new();

    public ILogger CreateLogger(string categoryName) => new CapturingLogger(categoryName, Entries);

    public void Dispose()
    {
    }

    private sealed class CapturingLogger(string category, ConcurrentQueue<LogEntry> entries) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            entries.Enqueue(new LogEntry(category, eventId.Id, logLevel, formatter(state, exception)));
    }
}

/// <summary>An in-memory service with authorization, three development principals, and capability-guarded endpoints.</summary>
internal static class TestApp
{
    public static Dictionary<string, string?> Config(bool developmentEnabled = true) => new()
    {
        ["Sar:Authorization:Development:Enabled"] = developmentEnabled ? "true" : "false",
        ["Sar:Authorization:Development:Principals:ic:0"] = "incident-commander",
        ["Sar:Authorization:Development:Principals:controller:0"] = "exercise-controller",
        ["Sar:Authorization:Development:Principals:casual:0"] = "casual",
    };

    public static WebApplication Create(string environment, CapturingLoggerProvider? logs = null, Dictionary<string, string?>? configuration = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = environment });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(configuration ?? Config());
        if (logs is not null)
        {
            builder.Logging.ClearProviders();
            builder.Logging.AddProvider(logs);
        }

        builder.AddSarAuthorization();
        var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();

        app.MapGet("/c2", () => "c2").RequireCapability(Capabilities.C2View);
        app.MapPost("/incidents", (HttpContext http) => "created")
            .RequireCapability(Capabilities.IncidentsCreate, http => ValueTask.FromResult(IncidentScope.Of(http.Request.Headers["X-Incident-Mode"].FirstOrDefault())));
        app.MapGet("/hubs/probe", () => "hub").RequireCapability(Capabilities.C2View);
        app.MapGet("/health", () => "ok").AllowAnonymous();
        return app;
    }
}
