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
/// <c>AddSignalR(o =&gt; o.AddFilter&lt;CapabilityHubFilter&gt;())</c>. A denial is a <see cref="HubException"/> whose message is the reason
/// code (no display text) and is logged as a security event. A hub method without the attribute is allowed to
/// authenticated users only if it is explicitly public: unauthenticated callers are always refused.
/// </summary>
public sealed class CapabilityHubFilter(ICapabilityEvaluator evaluator, ILoggerFactory loggers) : IHubFilter
{
    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext invocationContext, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        ArgumentNullException.ThrowIfNull(invocationContext);
        ArgumentNullException.ThrowIfNull(next);

        var principal = invocationContext.Context.User ?? new System.Security.Claims.ClaimsPrincipal();
        foreach (var requirement in invocationContext.HubMethod.GetCustomAttributes(typeof(RequireCapabilityAttribute), inherit: true).Cast<RequireCapabilityAttribute>())
        {
            var decision = evaluator.Evaluate(principal, requirement.Capability, IncidentScope.None);
            if (!decision.Granted)
            {
                SecurityLog.Denied(SecurityLog.Create(loggers), principal.Identity?.Name ?? "anonymous", requirement.Capability, decision.Reason!);
                throw new HubException(decision.Reason);
            }
        }

        return await next(invocationContext).ConfigureAwait(false);
    }
}
