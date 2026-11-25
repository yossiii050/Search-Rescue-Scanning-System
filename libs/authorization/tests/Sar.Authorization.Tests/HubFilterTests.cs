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

        public static string Unmarked() => "ok";

        [Microsoft.AspNetCore.Authorization.AllowAnonymous]
        public static string Open() => "ok";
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

    private static HubInvocationContext Invocation(ClaimsPrincipal? user, string method = nameof(TestHub.Guarded)) =>
        new(new FakeCallerContext(user), new ServiceCollection().BuildServiceProvider(), new TestHub(), typeof(TestHub).GetMethod(method)!, []);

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

    [Fact]
    public async Task Hub_method_without_a_capability_attribute_needs_an_authenticated_caller()
    {
        var (filter, logs) = Filter();

        var denied = await Assert.ThrowsAsync<HubException>(async () =>
            await filter.InvokeMethodAsync(Invocation(user: null, nameof(TestHub.Unmarked)), _ => ValueTask.FromResult<object?>(null)));
        var allowed = await filter.InvokeMethodAsync(Invocation(User(bundle: null), nameof(TestHub.Unmarked)), _ => ValueTask.FromResult<object?>("ok"));

        Assert.Equal(DenyReasons.Unauthenticated, denied.Message);
        Assert.Equal("ok", allowed);
        Assert.Contains(logs.Entries, e => e.Category == SecurityLog.Category && e.EventId == 5001);
    }

    [Fact]
    public async Task Hub_method_marked_allow_anonymous_is_open_to_anonymous_callers()
    {
        var (filter, _) = Filter();

        var result = await filter.InvokeMethodAsync(Invocation(user: null, nameof(TestHub.Open)), _ => ValueTask.FromResult<object?>("open"));

        Assert.Equal("open", result);
    }

    [Fact]
    public async Task Anonymous_connection_is_refused()
    {
        var (filter, _) = Filter();
        var context = new HubLifetimeContext(new FakeCallerContext(user: null), new ServiceCollection().BuildServiceProvider(), new TestHub());

        var error = await Assert.ThrowsAsync<HubException>(() => filter.OnConnectedAsync(context, _ => Task.CompletedTask));

        Assert.Equal(DenyReasons.Unauthenticated, error.Message);
    }
}
