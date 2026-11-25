using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;

namespace Sar.Hello.Application.Tests;

public sealed class GreetingServiceTests
{
    [Fact]
    public void Greets_with_the_configured_message_at_the_provider_time()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 25, 8, 0, 0, TimeSpan.Zero));
        var service = new GreetingService(Options.Create(new HelloOptions { Greeting = "hi" }), clock);

        var greeting = service.Greet();

        Assert.Equal("hi", greeting.Message);
        Assert.Equal(clock.GetUtcNow(), greeting.Time);
    }

    [Fact]
    public void Time_follows_the_clock()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 25, 8, 0, 0, TimeSpan.Zero));
        var service = new GreetingService(Options.Create(new HelloOptions { Greeting = "hi" }), clock);

        clock.Advance(TimeSpan.FromSeconds(30));

        Assert.Equal(new DateTimeOffset(2026, 11, 25, 8, 0, 30, TimeSpan.Zero), service.Greet().Time);
    }
}
