using System.Collections.Concurrent;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Messaging;

namespace Sar.Identity.Api.Tests;

/// <summary>Reads the <c>IDENTITY</c> stream from its beginning, like the identity consumer of every other service.</summary>
public sealed class EventTap : IAsyncDisposable
{
    private readonly NatsEventBus _bus;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _run;

    public EventTap(string natsUrl)
    {
        _bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = natsUrl }), NullLogger<NatsEventBus>.Instance);
        var options = new EventConsumerOptions("IDENTITY", "tap-" + Guid.NewGuid().ToString("N")[..10], ["sar.identity.>"]) { RetryDelay = TimeSpan.FromMilliseconds(200) };
        _run = Task.Run(async () =>
        {
            await _bus.EnsureStreamsAsync([StreamDefinition.Identity]);
            await _bus.ConsumeAsync(options, (e, _) =>
            {
                Events.Enqueue(e);
                return ValueTask.CompletedTask;
            }, _cts.Token);
        });
    }

    public ConcurrentQueue<EventEnvelope> Events { get; } = new();

    /// <summary>Waits until an event of the user with the given type has arrived.</summary>
    public async Task<EventEnvelope> WaitAsync(Guid userId, string type, TimeSpan? timeout = null)
    {
        var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(30));
        while (DateTime.UtcNow < deadline)
        {
            var found = Events.FirstOrDefault(e => e.Type == type && e.Data.TryGetProperty("userId", out var id) && id.GetGuid() == userId);
            if (found is not null)
            {
                return found;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"No {type} event of user {userId} arrived.");
    }

    /// <summary>Waits for the catalog event with this version.</summary>
    public async Task<EventEnvelope> WaitForCatalogAsync(long version)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        while (DateTime.UtcNow < deadline)
        {
            var found = Events.FirstOrDefault(e => e.Type == "sar.identity.qualification-catalog-changed.v1" && e.Data.GetProperty("version").GetInt64() == version);
            if (found is not null)
            {
                return found;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"No catalog event of version {version} arrived.");
    }

    public IReadOnlyList<EventEnvelope> Of(Guid userId) => [.. Events.Where(e => e.Data.TryGetProperty("userId", out var id) && id.GetGuid() == userId)];

    public async ValueTask DisposeAsync()
    {
        await _cts.CancelAsync();
        try
        {
            await _run;
        }
        catch (OperationCanceledException)
        {
            // expected on stop
        }

        await _bus.DisposeAsync();
        _cts.Dispose();
    }
}
