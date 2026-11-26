using Sar.Authorization;
using Sar.Contracts;
using Sar.Identity.Application;

namespace Sar.Identity.Api;

/// <summary>The security event log (ICD-005 section 1.1, NFR-605): read-only; no route changes or deletes an event.</summary>
internal static class SecurityEventEndpoints
{
    public static IEndpointRouteBuilder MapSecurityEventEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/v1/security-events", ListAsync).RequireCapability(Capabilities.AuditView);
        return routes;
    }

    private static async Task<IResult> ListAsync(HttpContext http, IAdministrationQueries queries, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        if (!UserLifecycleEndpoints.TryLimit(q["limit"].FirstOrDefault(), out var limit)
            || !AuditEndpoints.TryTime(q["from"].FirstOrDefault(), out var from)
            || !AuditEndpoints.TryTime(q["to"].FirstOrDefault(), out var to)
            || !AuditEndpoints.TryGuid(q["userId"].FirstOrDefault(), out var user))
        {
            return IdentityProblems.SchemaInvalid();
        }

        Page<SecurityEventRecord> page;
        try
        {
            page = await queries.ListSecurityEventsAsync(new SecurityEventFilter(user, q["kind"].FirstOrDefault(), from, to), q["cursor"].FirstOrDefault(), limit, cancellationToken);
        }
        catch (InvalidCursorException)
        {
            return IdentityProblems.SchemaInvalid();
        }

        return Results.Ok(new SecurityEventPage
        {
            Items = [.. page.Items.Select(e => new SecurityEvent
            {
                EventId = e.EventId,
                Time = e.Time,
                Kind = e.Kind,
                UserId = e.UserId,
                ClientId = e.ClientId,
                SourceAddress = e.SourceAddress,
                ReasonCode = e.ReasonCode,
            })],
            NextCursor = page.NextCursor,
        });
    }
}
