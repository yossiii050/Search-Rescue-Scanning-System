using System.Diagnostics;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using Sar.Messaging.CrashProbe;

namespace Sar.Messaging.Outbox.Tests;

[Collection("infrastructure")]
public sealed class OutboxTests(InfrastructureFixture infra)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(20);

    private sealed record Scope(string Domain, StreamDefinition Stream, Guid Incident)
    {
        public static Scope New()
        {
            var domain = "t" + Guid.NewGuid().ToString("N")[..10];
            return new Scope(domain, new StreamDefinition($"TEST_{domain.ToUpperInvariant()}", $"sar.{domain}.>", TimeSpan.FromHours(1)), Guid.NewGuid());
        }

        public string Type => $"sar.{Domain}.ping.v1";

        public EventConsumerOptions Consumer() => new(Stream.Name, "outbox-test", [$"sar.{Domain}.ping.*"]);

        public EventEnvelope Event(int n) => new()
        {
            Id = Guid.NewGuid(),
            Type = Type,
            Source = "tests",
            Time = DateTimeOffset.UtcNow,
            IncidentId = Incident,
            Data = JsonSerializer.SerializeToElement(new { n }),
        };
    }

    /// <summary>Collects what arrives on the bus, in arrival order.</summary>
    private sealed class Sink : IAsyncDisposable
    {
        private readonly CancellationTokenSource _cts = new();
        private readonly Channel<EventEnvelope> _received = Channel.CreateUnbounded<EventEnvelope>();
        private readonly Task _run;

        public Sink(IEventBus bus, EventConsumerOptions options) =>
            _run = Task.Run(() => bus.ConsumeAsync(options, (e, _) =>
            {
                _received.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            }, _cts.Token));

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
                // stopped
            }

            _cts.Dispose();
        }
    }

    private async Task<(string Db, NatsEventBus Bus, Scope Scope, Sink Sink)> SetupAsync()
    {
        var db = await infra.CreateDatabaseAsync();
        var bus = infra.CreateBus();
        var scope = Scope.New();
        await bus.EnsureStreamsAsync([scope.Stream]);
        return (db, bus, scope, new Sink(bus, scope.Consumer()));
    }

    [Fact]
    public async Task Rolled_back_transaction_publishes_nothing_and_stores_nothing()
    {
        var (db, bus, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = bus;
        await using (var context = InfrastructureFixture.NewContext(db))
        {
            await using var transaction = await context.Database.BeginTransactionAsync();
            context.Widgets.Add(new Widget { Id = Guid.NewGuid(), Name = "w" });
            context.AddToOutbox(scope.Event(1));
            await context.SaveChangesAsync();
            await transaction.RollbackAsync();
        }

        var relay = InfrastructureFixture.CreateRelay(db, bus);
        var result = await relay.RunOnceAsync(CancellationToken.None);

        Assert.Equal(0, result.Published);
        await using var check = InfrastructureFixture.NewContext(db);
        Assert.Equal(0, await check.Set<OutboxMessage>().CountAsync());
        Assert.Equal(0, await check.Widgets.CountAsync());
        Assert.True(await sink.NothingMoreAsync(TimeSpan.FromSeconds(1)), "a rolled-back event was published");
    }

    [Fact]
    public async Task Commit_writes_state_and_event_together_and_the_relay_publishes_and_marks_it()
    {
        var (db, bus, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = bus;
        var e = scope.Event(1);
        await using (var context = InfrastructureFixture.NewContext(db))
        {
            context.Widgets.Add(new Widget { Id = Guid.NewGuid(), Name = "w" });
            context.AddToOutbox(e);
            await context.SaveChangesAsync();
        }

        var result = await InfrastructureFixture.CreateRelay(db, bus).RunOnceAsync(CancellationToken.None);

        Assert.Equal(1, result.Published);
        Assert.Equal(e.Id, (await sink.NextAsync()).Id);
        await using var check = InfrastructureFixture.NewContext(db);
        Assert.NotNull((await check.Set<OutboxMessage>().SingleAsync()).SentAt);
        Assert.Equal(0, (await InfrastructureFixture.CreateRelay(db, bus).RunOnceAsync(CancellationToken.None)).Published);
    }

    [Fact]
    public async Task With_the_bus_down_commits_succeed_and_events_are_published_in_order_after_it_returns()
    {
        var (db, inner, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = inner;
        var bus = new SwitchableBus(inner) { Down = true };
        var relay = InfrastructureFixture.CreateRelay(db, bus);
        var events = Enumerable.Range(0, 5).Select(scope.Event).ToList();

        foreach (var e in events)
        {
            await using var context = InfrastructureFixture.NewContext(db);
            context.Widgets.Add(new Widget { Id = Guid.NewGuid(), Name = "w" });
            context.AddToOutbox(e);
            await context.SaveChangesAsync(); // commits while the bus is down (NFR-803)
        }

        var down = await relay.RunOnceAsync(CancellationToken.None);
        Assert.True(down.Failed);
        Assert.Equal(0, down.Published);
        await using (var check = InfrastructureFixture.NewContext(db))
        {
            Assert.Equal(5, await check.Set<OutboxMessage>().CountAsync(m => m.SentAt == null));
            Assert.True((await check.Set<OutboxMessage>().OrderBy(m => m.Seq).FirstAsync()).Attempts >= 1);
        }

        bus.Down = false;
        var up = await relay.RunOnceAsync(CancellationToken.None);

        Assert.Equal(5, up.Published);
        var order = new List<Guid>();
        for (var i = 0; i < 5; i++)
        {
            order.Add((await sink.NextAsync()).Id);
        }

        Assert.Equal(events.Select(e => e.Id), order);
    }

    [Fact]
    public async Task Order_is_preserved_when_publishing_fails_in_between()
    {
        var (db, inner, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = inner;
        var bus = new SwitchableBus(inner) { FailEvery = 3 };
        var relay = InfrastructureFixture.CreateRelay(db, bus);
        var events = Enumerable.Range(0, 12).Select(scope.Event).ToList();
        await using (var context = InfrastructureFixture.NewContext(db))
        {
            foreach (var e in events)
            {
                context.AddToOutbox(e);
            }

            await context.SaveChangesAsync();
        }

        for (var pass = 0; pass < 40; pass++)
        {
            await relay.RunOnceAsync(CancellationToken.None);
            await using var check = InfrastructureFixture.NewContext(db);
            if (!await check.Set<OutboxMessage>().AnyAsync(m => m.SentAt == null))
            {
                break;
            }
        }

        var order = new List<Guid>();
        for (var i = 0; i < 12; i++)
        {
            order.Add((await sink.NextAsync()).Id);
        }

        Assert.Equal(events.Select(e => e.Id), order);
        Assert.True(await sink.NothingMoreAsync(TimeSpan.FromSeconds(1)), "an event was delivered twice");
    }

    [Fact]
    public async Task Process_killed_between_commit_and_publish_loses_no_event()
    {
        var (db, bus, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = bus;

        var exitCode = await RunProbeAsync(db, scope, count: 3);

        Assert.NotEqual(0, exitCode); // the probe was killed after the commit
        await using (var check = InfrastructureFixture.NewContext(db))
        {
            Assert.Equal(3, await check.Set<OutboxMessage>().CountAsync(m => m.SentAt == null));
            Assert.Equal(1, await check.Widgets.CountAsync());
        }

        // A new process (the relay of the restarted service) publishes what the killed one committed.
        var result = await InfrastructureFixture.CreateRelay(db, bus).RunOnceAsync(CancellationToken.None);

        Assert.Equal(3, result.Published);
        var data = new List<int>();
        for (var i = 0; i < 3; i++)
        {
            data.Add((await sink.NextAsync()).Data.GetProperty("n").GetInt32());
        }

        Assert.Equal([0, 1, 2], data);
    }

    [Fact]
    public async Task Event_published_but_not_marked_sent_is_published_again_without_a_duplicate()
    {
        var (db, bus, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = bus;
        var e = scope.Event(1);
        await using (var context = InfrastructureFixture.NewContext(db))
        {
            context.AddToOutbox(e);
            await context.SaveChangesAsync();
        }

        // The crash happened after the publish and before "mark sent": the event is on the bus, the row is still unsent.
        await bus.PublishAsync(e);
        var result = await InfrastructureFixture.CreateRelay(db, bus).RunOnceAsync(CancellationToken.None);

        Assert.Equal(1, result.Published);
        Assert.Equal(e.Id, (await sink.NextAsync()).Id);
        Assert.True(await sink.NothingMoreAsync(TimeSpan.FromSeconds(1)), "the event was delivered twice");
    }

    [Fact]
    public async Task Background_relay_publishes_without_being_driven_and_recovers_from_a_bus_outage()
    {
        var (db, inner, scope, sink) = await SetupAsync();
        await using var _ = sink;
        await using var __ = inner;
        var bus = new SwitchableBus(inner) { Down = true };
        var relay = InfrastructureFixture.CreateRelay(db, bus, new OutboxRelayOptions
        {
            PollInterval = TimeSpan.FromMilliseconds(50),
            InitialBackoff = TimeSpan.FromMilliseconds(50),
            MaxBackoff = TimeSpan.FromMilliseconds(200),
        });
        await relay.StartAsync(CancellationToken.None);
        try
        {
            var e = scope.Event(1);
            await using (var context = InfrastructureFixture.NewContext(db))
            {
                context.AddToOutbox(e);
                await context.SaveChangesAsync();
            }

            await Task.Delay(400);
            Assert.True(await sink.NothingMoreAsync(TimeSpan.FromMilliseconds(200)));
            bus.Down = false;

            Assert.Equal(e.Id, (await sink.NextAsync()).Id);
        }
        finally
        {
            await relay.StopAsync(CancellationToken.None);
        }
    }

    private static async Task<int> RunProbeAsync(string db, Scope scope, int count)
    {
        var probe = Path.Combine(AppContext.BaseDirectory, "Sar.Messaging.CrashProbe.dll");
        Assert.True(File.Exists(probe), $"crash probe not found at {probe}");
        var info = new ProcessStartInfo("dotnet")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        info.ArgumentList.Add(probe);
        info.ArgumentList.Add(db);
        info.ArgumentList.Add(scope.Incident.ToString("D"));
        info.ArgumentList.Add(scope.Type);
        info.ArgumentList.Add(count.ToString(System.Globalization.CultureInfo.InvariantCulture));
        using var process = Process.Start(info)!;
        var output = await process.StandardOutput.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        await process.WaitForExitAsync(timeout.Token);
        Assert.Contains("COMMITTED", output, StringComparison.Ordinal);
        return process.ExitCode;
    }
}
