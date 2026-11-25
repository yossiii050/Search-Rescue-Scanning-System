using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Authorization.Tests;

public sealed class HubFilterTests
{
    private sealed class TestHub : Hub
    {
        [RequireCapability(Capabilities.C2View)]
        public static string Guarded() => "ok";
    }

    private sealed class FakeCallerContext(ClaimsPrincipal? user) : HubCallerContext
    {
        public override string ConnectionId => "c1";

        public override string? UserIdentifier => null;

        public override ClaimsPrincipal? User => user;

        public override IDictionary<object, object?> Items { get; } = new Dictionary<object, object?>();

        public override IFeatureCollection Features { get; } = new FeatureCollection();

        public override CancellationToken ConnectionAborted => CancellationToken.None;

        public override void Abort()
        {
        }
    }

    private static (CapabilityHubFilter Filter, CapturingLoggerProvider Logs) Filter()
    {
        var options = new AuthorizationOptions { Bundles = { ["viewer"] = [new() { Capability = Capabilities.C2View }] } };
        var logs = new CapturingLoggerProvider();
        var loggers = LoggerFactory.Create(b => b.AddProvider(logs));
        return (new CapabilityHubFilter(new CapabilityEvaluator(Options.Create(options)), loggers), logs);
    }

    private static HubInvocationContext Invocation(ClaimsPrincipal? user) =>
        new(new FakeCallerContext(user), new ServiceCollection().BuildServiceProvider(), new TestHub(), typeof(TestHub).GetMethod(nameof(TestHub.Guarded))!, []);

    private static ClaimsPrincipal User(string? bundle) =>
        new(new ClaimsIdentity(bundle is null ? [new Claim(ClaimTypes.Name, "u")] : [new Claim(ClaimTypes.Name, "u"), new Claim(SarClaimTypes.Bundle, bundle)], "test"));

    [Fact]
    public async Task Hub_method_with_the_capability_is_invoked()
    {
        var (filter, logs) = Filter();

        var result = await filter.InvokeMethodAsync(Invocation(User("viewer")), _ => ValueTask.FromResult<object?>("invoked"));

        Assert.Equal("invoked", result);
        Assert.Empty(logs.Entries);
    }

    [Fact]
    public async Task Hub_method_without_the_capability_is_rejected_with_the_reason_code_and_logged()
    {
        var (filter, logs) = Filter();
        var invoked = false;

        var error = await Assert.ThrowsAsync<HubException>(async () =>
            await filter.InvokeMethodAsync(Invocation(User(bundle: null)), _ =>
            {
                invoked = true;
                return ValueTask.FromResult<object?>(null);
            }));

        Assert.Equal(DenyReasons.CapabilityMissing, error.Message);
        Assert.False(invoked);
        Assert.Contains(logs.Entries, e => e.Category == SecurityLog.Category && e.EventId == 5001);
    }

    [Fact]
    public async Task Hub_method_for_an_unauthenticated_caller_is_rejected()
    {
        var (filter, _) = Filter();

        var error = await Assert.ThrowsAsync<HubException>(async () =>
            await filter.InvokeMethodAsync(Invocation(user: null), _ => ValueTask.FromResult<object?>(null)));

        Assert.Equal(DenyReasons.Unauthenticated, error.Message);
    }
}
