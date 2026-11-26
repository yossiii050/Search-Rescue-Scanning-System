using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Sar.Authorization;

/// <summary>Requires a capability for a SignalR hub method (ADR-0013; for example <c>c2.view</c> on <c>subscribeIncident</c>, ICD-002 section 2).</summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequireCapabilityAttribute(string capability) : Attribute
{
    public string Capability { get; } = capability;
}

/// <summary>
/// Hub filter that enforces <see cref="RequireCapabilityAttribute"/>. Register with
/// <c>AddSignalR(o =&gt; o.AddFilter&lt;CapabilityHubFilter&gt;())</c>. Deny by default: a hub method needs a capability, or at least an
/// authenticated caller when it has no <see cref="RequireCapabilityAttribute"/>; only a method marked
/// <see cref="Microsoft.AspNetCore.Authorization.AllowAnonymousAttribute"/> is open to anonymous callers. Connecting also needs an
/// authenticated caller. A denial is a <see cref="HubException"/> whose message is the reason code (no display text) and is
/// logged as a security event.
/// </summary>
public sealed class CapabilityHubFilter(ICapabilityEvaluator evaluator, ILoggerFactory loggers) : IHubFilter
{
    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext invocationContext, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        ArgumentNullException.ThrowIfNull(invocationContext);
        ArgumentNullException.ThrowIfNull(next);

        var principal = invocationContext.Context.User ?? new System.Security.Claims.ClaimsPrincipal();
        var requirements = invocationContext.HubMethod.GetCustomAttributes(typeof(RequireCapabilityAttribute), inherit: true).Cast<RequireCapabilityAttribute>().ToList();
        if (requirements.Count == 0)
        {
            var anonymous = invocationContext.HubMethod.GetCustomAttributes(typeof(Microsoft.AspNetCore.Authorization.AllowAnonymousAttribute), inherit: true).Length > 0;
            if (!anonymous && principal.Identity?.IsAuthenticated != true)
            {
                Deny(principal, invocationContext.HubMethod.Name, DenyReasons.Unauthenticated);
            }
        }

        foreach (var requirement in requirements)
        {
            var decision = evaluator.Evaluate(principal, requirement.Capability, IncidentScope.None);
            if (!decision.Granted)
            {
                Deny(principal, requirement.Capability, decision.Reason!);
            }
        }

        return await next(invocationContext).ConfigureAwait(false);
    }

    public Task OnConnectedAsync(HubLifetimeContext context, Func<HubLifetimeContext, Task> next)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(next);

        var principal = context.Context.User ?? new System.Security.Claims.ClaimsPrincipal();
        if (principal.Identity?.IsAuthenticated != true)
        {
            Deny(principal, "connect", DenyReasons.Unauthenticated);
        }

        return next(context);
    }

    private void Deny(System.Security.Claims.ClaimsPrincipal principal, string what, string reason)
    {
        SecurityLog.Denied(SecurityLog.Create(loggers), ActorIdentity.Of(principal) ?? "anonymous", "hub", what, reason);
        throw new HubException(reason);
    }
}
