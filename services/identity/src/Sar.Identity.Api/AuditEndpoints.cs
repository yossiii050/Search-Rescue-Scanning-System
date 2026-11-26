using System.Globalization;
using System.Text.Json;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Identity.Application;

namespace Sar.Identity.Api;

/// <summary>The audit trail (FR-115): read-only. There is no route that edits or deletes an entry (FR-115 AC 2).</summary>
internal static class AuditEndpoints
{
    public static IEndpointRouteBuilder MapAuditEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/v1/audit", ListAsync).RequireCapability(Capabilities.AuditView);
        return routes;
    }

    private static async Task<IResult> ListAsync(HttpContext http, IAdministrationQueries queries, CancellationToken cancellationToken)
    {
        var q = http.Request.Query;
        if (!UserLifecycleEndpoints.TryLimit(q["limit"].FirstOrDefault(), out var limit)
            || !TryTime(q["from"].FirstOrDefault(), out var from)
            || !TryTime(q["to"].FirstOrDefault(), out var to)
            || !TryGuid(q["targetId"].FirstOrDefault(), out var target))
        {
            return IdentityProblems.SchemaInvalid();
        }

        var page = await queries.ListAuditAsync(new AuditFilter(q["actorId"].FirstOrDefault(), target, from, to), q["cursor"].FirstOrDefault(), limit, cancellationToken);
        return Results.Ok(new AuditPage
        {
            Items = [.. page.Items.Select(e => new AuditEntry
            {
                EntryId = e.EntryId,
                Time = e.Time,
                Actor = e.Actor,
                Action = e.Action,
                TargetUserId = e.TargetUserId,
                OldValue = e.OldValue is null ? null : JsonDocument.Parse(e.OldValue).RootElement.Clone(),
                NewValue = e.NewValue is null ? null : JsonDocument.Parse(e.NewValue).RootElement.Clone(),
            })],
            NextCursor = page.NextCursor,
        });
    }

    private static bool TryTime(string? text, out DateTimeOffset? value)
    {
        value = null;
        if (text is null)
        {
            return true;
        }

        if (!DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed))
        {
            return false;
        }

        value = parsed;
        return true;
    }

    private static bool TryGuid(string? text, out Guid? value)
    {
        value = null;
        if (text is null)
        {
            return true;
        }

        if (!Guid.TryParse(text, out var parsed))
        {
            return false;
        }

        value = parsed;
        return true;
    }
}
