using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Rate limit of the login endpoints from one source address (NFR-604 "from a source", S4-11): a fixed window of one minute.
/// Keycloak's own brute-force protection counts failures per user; this limit stops one source from trying many users.
/// </summary>
internal static class EdgeGatewayRateLimitExtensions
{
    public const string LoginPolicy = "login";

    /// <summary>Machine-readable reason of a rejected request (no display text, ADR-0004 rule 7).</summary>
    public const string RateLimitedReason = "auth.rate-limited";

    public static IServiceCollection AddEdgeGatewayRateLimit(this IServiceCollection services)
    {
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(LoginPolicy, context =>
            {
                var limit = context.RequestServices.GetRequiredService<IOptions<EdgeGatewayOptions>>().Value.LoginRateLimitPerMinute;
                return RateLimitPartition.GetFixedWindowLimiter(
                    context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = limit,
                        Window = TimeSpan.FromMinutes(1),
                        QueueLimit = 0,
                    });
            });
            options.OnRejected = async (context, cancellationToken) =>
            {
                context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
                }

                await context.HttpContext.Response.WriteAsJsonAsync(
                    new { type = "about:blank", status = StatusCodes.Status429TooManyRequests, reasonCode = RateLimitedReason },
                    cancellationToken).ConfigureAwait(false);
            };
        });
        return services;
    }
}
