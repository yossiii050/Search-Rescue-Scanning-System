using System.Collections.Concurrent;
using System.Text.Json;
using System.Threading.Channels;

namespace Sar.Messaging.Tests;

[Collection("nats")]
public sealed class EventBusTests(NatsFixture nats)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(15);

    /// <summary>Every test uses its own domain, stream, and durable name, so tests do not see each other's events.</summary>
    private sealed record Scope(string Domain, StreamDefinition Stream)
    {
        public static Scope New()
        {
            var domain = "t" + Guid.NewGuid().ToString("N")[..10];
            return new Scope(domain, new StreamDefinition($"TEST_{domain.ToUpperInvariant()}", $"sar.{domain}.>", TimeSpan.FromHours(1)));
        }

        public EventConsumerOptions Consumer(string durable = "consumer") =>
            new(Stream.Name, durable, [$"sar.{Domain}.ping.*"]) { RetryDelay = TimeSpan.FromMilliseconds(200) };

        public EventEnvelope Event(Guid? id = null, Guid? incident = null, int n = 0) => new()
        {
            Id = id ?? Guid.NewGuid(),
            Type = $"sar.{Domain}.ping.v1",
            Source = "tests",
            Time = DateTimeOffset.UtcNow,
            IncidentId = incident ?? Guid.NewGuid(),
            Data = JsonSerializer.SerializeToElement(new { n }),
        };
    }

    private sealed class Collector : IAsyncDisposable
    {
        private readonly CancellationTokenSource _cts = new();
        private readonly Channel<EventEnvelope> _received = Channel.CreateUnbounded<EventEnvelope>();
        private readonly Task _run;

        public Collector(IEventBus bus, EventConsumerOptions options, Func<EventEnvelope, CancellationToken, ValueTask>? wrap = null)
        {
            ValueTask Handle(EventEnvelope e, CancellationToken ct)
            {
                _received.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            }

            _run = Task.Run(() => bus.ConsumeAsync(options, wrap ?? Handle, _cts.Token));
        }

        public async Task<EventEnvelope> NextAsync()
        {
            using var timeout = new CancellationTokenSource(Timeout);
            return await _received.Reader.ReadAsync(timeout.Token);
        }

        public async Task<bool> NothingMoreAsync(TimeSpan wait)
        {
            using var timeout = new CancellationTokenSource(wait);
            try
            {
                await _received.Reader.ReadAsync(timeout.Token);
                return false;
            }
            catch (OperationCanceledException)
            {
                return true;
            }
        }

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

            _cts.Dispose();
        }
    }

    [Fact]
    public async Task Event_published_twice_with_the_same_id_is_consumed_once()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        await using var collector = new Collector(bus, scope.Consumer());
        var e = scope.Event();

        await bus.PublishAsync(e);
        await bus.PublishAsync(e);

        Assert.Equal(e.Id, (await collector.NextAsync()).Id);
        Assert.True(await collector.NothingMoreAsync(TimeSpan.FromSeconds(1.5)), "the duplicate was delivered");
    }

    [Fact]
    public async Task Envelope_round_trips_over_the_bus()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        await using var collector = new Collector(bus, scope.Consumer());
        var e = scope.Event(n: 7) with { StreamSeq = 12 };

        await bus.PublishAsync(e);
        var received = await collector.NextAsync();

        Assert.Equal(e.Id, received.Id);
        Assert.Equal(e.Type, received.Type);
        Assert.Equal(e.IncidentId, received.IncidentId);
        Assert.Equal(12, received.StreamSeq);
        Assert.Equal(7, received.Data.GetProperty("n").GetInt32());
        Assert.Equal("1.0", received.SpecVersion);
    }

    [Fact]
    public async Task Restarted_consumer_resumes_after_its_last_acknowledged_event()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        var first = new[] { scope.Event(n: 1), scope.Event(n: 2), scope.Event(n: 3) };
        foreach (var e in first)
        {
            await bus.PublishAsync(e);
        }

        await using (var collector = new Collector(bus, scope.Consumer("durable-a")))
        {
            for (var i = 0; i < 3; i++)
            {
                await collector.NextAsync();
            }
        }

        // The consumer is down: two more events arrive.
        var second = new[] { scope.Event(n: 4), scope.Event(n: 5) };
        foreach (var e in second)
        {
            await bus.PublishAsync(e);
        }

        await using var restarted = new Collector(bus, scope.Consumer("durable-a"));
        var ids = new[] { (await restarted.NextAsync()).Id, (await restarted.NextAsync()).Id };

        Assert.Equal(second.Select(e => e.Id), ids);
        Assert.True(await restarted.NothingMoreAsync(TimeSpan.FromSeconds(1)), "acknowledged events were delivered again");
    }

    [Fact]
    public async Task Event_is_redelivered_after_the_handler_fails_and_the_idempotent_helper_processes_it_once()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        var attempts = new ConcurrentQueue<int>();
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var effects = 0;
        var store = new InMemoryProcessedEventStore();
        var handler = IdempotentHandler.Wrap(store, (_, _) =>
        {
            attempts.Enqueue(1);
            if (attempts.Count == 1)
            {
                throw new InvalidOperationException("first attempt fails");
            }

            Interlocked.Increment(ref effects);
            done.TrySetResult();
            return ValueTask.CompletedTask;
        });
        await using var collector = new Collector(bus, scope.Consumer(), handler);

        await bus.PublishAsync(scope.Event());
        await done.Task.WaitAsync(Timeout);

        Assert.Equal(2, attempts.Count);
        Assert.Equal(1, effects);
    }

    [Theory]
    [InlineData("not json at all")]
    [InlineData("{\"id\":\"3f2c0f0e-1b7a-4c53-9d57-0a3b9b1c0001\",\"type\":\"sar.X.ping.v1\",\"source\":\"tests\",\"time\":\"garbage\",\"incidentid\":\"3f2c0f0e-1b7a-4c53-9d57-0a3b9b1c0002\",\"data\":{}}")]
    [InlineData("{\"type\":\"sar.X.ping.v1\"}")]
    public async Task Malformed_event_is_terminated_and_the_next_event_is_still_delivered(string badBody)
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        await using var collector = new Collector(bus, scope.Consumer());
        await using var raw = new NATS.Client.Core.NatsConnection(new NATS.Client.Core.NatsOpts { Url = nats.Url });
        var js = new NATS.Client.JetStream.NatsJSContext(raw);
        _ = await js.PublishAsync($"sar.{scope.Domain}.ping.{Guid.NewGuid():D}", System.Text.Encoding.UTF8.GetBytes(badBody));
        var good = scope.Event();

        await bus.PublishAsync(good);

        Assert.Equal(good.Id, (await collector.NextAsync()).Id);
        Assert.True(await collector.NothingMoreAsync(TimeSpan.FromSeconds(1)), "the malformed event was delivered or redelivered");
    }

    [Fact]
    public async Task Consumer_started_before_its_stream_exists_waits_and_then_delivers()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await using var collector = new Collector(bus, scope.Consumer());
        await Task.Delay(500);

        await bus.EnsureStreamsAsync([scope.Stream]);
        var e = scope.Event();
        await bus.PublishAsync(e);

        Assert.Equal(e.Id, (await collector.NextAsync()).Id);
    }

    [Fact]
    public async Task Consumer_that_delivers_new_events_only_skips_what_was_published_before_it_was_created()
    {
        await using var bus = nats.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        await bus.PublishAsync(scope.Event(n: 1));
        var started = Channel.CreateUnbounded<bool>();
        await using var collector = new Collector(bus, scope.Consumer() with
        {
            DeliverNewOnly = true,
            OnStarted = (restart, _) =>
            {
                started.Writer.TryWrite(restart);
                return ValueTask.CompletedTask;
            },
        });
        using var timeout = new CancellationTokenSource(Timeout);
        Assert.False(await started.Reader.ReadAsync(timeout.Token)); // the first start is not a restart

        var after = scope.Event(n: 2);
        await bus.PublishAsync(after);

        Assert.Equal(after.Id, (await collector.NextAsync()).Id);
        Assert.True(await collector.NothingMoreAsync(TimeSpan.FromSeconds(1)), "the earlier event was delivered");
    }

    [Fact]
    public async Task Publishing_to_an_unreachable_server_throws_so_the_outbox_can_retry()
    {
        await using var bus = new NatsEventBus(
            Microsoft.Extensions.Options.Options.Create(new MessagingOptions { Url = "nats://127.0.0.1:1" }),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<NatsEventBus>.Instance);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        await Assert.ThrowsAnyAsync<Exception>(() => bus.PublishAsync(Scope.New().Event(), cts.Token));
    }
}
