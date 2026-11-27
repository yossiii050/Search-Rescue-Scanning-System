using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Sar.Hosting;

namespace Sar.Authorization;

/// <summary>Marks an endpoint as guarded by a capability. Tests enumerate the route table through it (every endpoint declares one).</summary>
/// <param name="Capability">The capability name, for example <c>incidents.create</c>.</param>
public sealed record CapabilityRequirement(string Capability);

public static class EndpointExtensions
{
    /// <summary>
    /// Requires <paramref name="capability"/> on a minimal-API endpoint (ADR-0013 rule 1). Unauthenticated: <c>401</c>;
    /// authenticated without the capability or outside its scope: <c>403</c> with Problem Details
    /// (<c>auth.capability-missing</c>, with <c>requiredScope</c> when only the scope is missing), and a security event is logged (NFR-605).
    /// </summary>
    /// <param name="builder">The endpoint.</param>
    /// <param name="capability">Capability name (see <see cref="Capabilities"/>).</param>
    /// <param name="scope">
    /// Resolves what the action is about, for scope qualifiers (<c>E</c>): usually the mode of the incident in the route or body.
    /// Without it the scope is unknown and an Exercise-only grant does not apply.
    /// </param>
    public static TBuilder RequireCapability<TBuilder>(
        this TBuilder builder,
        string capability,
        Func<HttpContext, ValueTask<IncidentScope>>? scope = null)
        where TBuilder : IEndpointConventionBuilder
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentException.ThrowIfNullOrWhiteSpace(capability);

        builder.WithMetadata(new CapabilityRequirement(capability));
        builder.Add(endpoint => endpoint.FilterFactories.Add((_, next) => async invocation =>
        {
            var http = invocation.HttpContext;
            var resolved = scope is null ? IncidentScope.None : await scope(http).ConfigureAwait(false);
            return CapabilityGuard.Check(http, capability, resolved) ?? await next(invocation).ConfigureAwait(false);
        }));
        return builder;
    }

    /// <summary>
    /// Declares the capability of an endpoint that checks it itself with <see cref="CapabilityGuard"/> (because the scope comes from
    /// the request body, which is not bound when an endpoint filter resolves the scope). The route-table test still sees the capability.
    /// </summary>
    public static TBuilder DeclareCapability<TBuilder>(this TBuilder builder, string capability)
        where TBuilder : IEndpointConventionBuilder
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentException.ThrowIfNullOrWhiteSpace(capability);
        builder.WithMetadata(new CapabilityRequirement(capability));
        return builder;
    }
}

/// <summary>Imperative capability check for handlers that need the parsed request to know the scope.</summary>
public static class CapabilityGuard
{
    /// <summary>Null when the caller holds the capability in the scope; otherwise the Problem Details result (401 or 403) and a security event.</summary>
    public static IResult? Check(HttpContext http, string capability, IncidentScope scope)
    {
        ArgumentNullException.ThrowIfNull(http);
        var decision = http.RequestServices.GetRequiredService<ICapabilityEvaluator>().Evaluate(http.User, capability, scope);
        if (decision.Granted)
        {
            return null;
        }

        var logger = SecurityLog.Create(http.RequestServices.GetRequiredService<ILoggerFactory>());
        SecurityLog.Denied(logger, SubjectOf(http), SourceOf(http), capability, decision.Reason!);
        var status = decision.Reason == DenyReasons.Unauthenticated ? StatusCodes.Status401Unauthorized : StatusCodes.Status403Forbidden;
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = decision.Reason;
        if (decision.Reason == DenyReasons.CapabilityMissing)
        {
            problem.Extensions["capability"] = capability;
            if (decision.RequiredScope is not null)
            {
                problem.Extensions["requiredScope"] = decision.RequiredScope;
            }
        }

        return Results.Problem(problem);
    }

    /// <summary>
    /// Early check for a handler that learns the scope only after parsing the body: null when the caller holds the capability in at
    /// least one scope (an unrestricted grant or an Exercise-only grant); otherwise the 401 or 403 result and a security event. The
    /// scoped check (<see cref="Check"/>) follows once the scope is known, so an unauthorized caller never has its body parsed.
    /// </summary>
    public static IResult? CheckHeldInAnyScope(HttpContext http, string capability)
    {
        ArgumentNullException.ThrowIfNull(http);
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        var unrestricted = evaluator.Evaluate(http.User, capability, IncidentScope.None);
        if (unrestricted.Granted || evaluator.Evaluate(http.User, capability, IncidentScope.Of("exercise")).Granted)
        {
            return null;
        }

        var logger = SecurityLog.Create(http.RequestServices.GetRequiredService<ILoggerFactory>());
        var reason = unrestricted.Reason!;
        SecurityLog.Denied(logger, SubjectOf(http), SourceOf(http), capability, reason);
        var status = reason == DenyReasons.Unauthenticated ? StatusCodes.Status401Unauthorized : StatusCodes.Status403Forbidden;
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reason;
        if (reason == DenyReasons.CapabilityMissing)
        {
            problem.Extensions["capability"] = capability;
        }
        return Results.Problem(problem);
    }

    private static string SubjectOf(HttpContext http) => ActorIdentity.Of(http.User) ?? (http.User.Identity?.IsAuthenticated == true ? "unknown" : "anonymous");

    private static string SourceOf(HttpContext http) => http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
}
