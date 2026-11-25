using Microsoft.Extensions.Options;

namespace Sar.Hello.Application;

/// <summary>The greeting returned by <c>GET /v1/hello</c>. Codes and data only, never display text for the user interface.</summary>
public sealed record Greeting(string Message, DateTimeOffset Time);

/// <summary>Use case of the reference service. Time comes from the injected <see cref="TimeProvider"/>.</summary>
public sealed class GreetingService(IOptions<HelloOptions> options, TimeProvider time)
{
    public Greeting Greet() => new(options.Value.Greeting ?? string.Empty, time.GetUtcNow());
}
