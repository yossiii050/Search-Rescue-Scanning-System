using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Contracts;
using Sar.SubjectVault.Infrastructure;

namespace Sar.SubjectVault.Api;

/// <summary>
/// The vault API (ICD-006 section 1): read and replace the sensitive fields of a subject. The capability scope (qualifier E) is the mode of the subject's
/// incident, known from the read model, so the handlers check it after the lookup. A response with sensitive fields is never cached (ADR-0022 rule 9).
/// </summary>
internal static class VaultEndpoints
{
    public static IEndpointRouteBuilder MapVaultEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/v1/subjects/{subjectId:guid}/sensitive", GetAsync).DeclareCapability(Capabilities.SubjectsSensitiveView);
        endpoints.MapGet("/v1/subjects/{subjectId:guid}/sensitive-access", ListAccessAsync).DeclareCapability(Capabilities.SubjectsSensitiveAudit);
        endpoints.MapPut("/v1/subjects/{subjectId:guid}/sensitive", PutAsync).DeclareCapability(Capabilities.SubjectsManage);
        return endpoints;
    }

    private static async Task<IResult> GetAsync(Guid subjectId, HttpContext http, SensitiveService service, CancellationToken cancellationToken)
    {
        // 401 or 403 first, without touching the data: a user without the capability in any scope learns nothing about the subject (FR-1006 AC 1).
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsSensitiveView) is { } early)
        {
            return early;
        }

        var subject = await service.FindAsync(subjectId, cancellationToken).ConfigureAwait(false);
        if (subject is null)
        {
            return Problem(404, "subject.not-found");
        }

        if (CapabilityGuard.Check(http, Capabilities.SubjectsSensitiveView, IncidentScope.Of(subject.Mode)) is { } denied)
        {
            return denied;
        }

        var data = await service.ReadAsync(subject, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false);
        http.Response.Headers.CacheControl = "no-store";
        return Results.Json(data, ContractJson.Options);
    }

    private static async Task<IResult> ListAccessAsync(Guid subjectId, HttpContext http, SensitiveService service, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsSensitiveAudit) is { } early)
        {
            return early;
        }

        var limitText = http.Request.Query["limit"].FirstOrDefault();
        var limit = 50;
        if (limitText is not null && (!int.TryParse(limitText, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 200))
        {
            return Problem(400, "request.schema-invalid");
        }

        var subject = await service.FindAsync(subjectId, cancellationToken).ConfigureAwait(false);
        if (subject is null)
        {
            return Problem(404, "subject.not-found");
        }

        if (CapabilityGuard.Check(http, Capabilities.SubjectsSensitiveAudit, IncidentScope.Of(subject.Mode)) is { } denied)
        {
            return denied;
        }

        var page = await service.ListAccessAsync(subjectId, http.Request.Query["cursor"].FirstOrDefault(), limit, cancellationToken).ConfigureAwait(false);
        return page is null ? Problem(400, "request.schema-invalid") : Results.Json(page, ContractJson.Options);
    }

    private static async Task<IResult> PutAsync(Guid subjectId, HttpContext http, SensitiveService service, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SubjectsManage) is { } early)
        {
            return early;
        }

        PutSensitiveRequest? request;
        try
        {
            request = await http.Request.ReadFromJsonAsync<PutSensitiveRequest>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            request = null;
        }

        var subject = await service.FindAsync(subjectId, cancellationToken).ConfigureAwait(false);
        if (subject is null)
        {
            return Problem(404, "subject.not-found");
        }

        if (CapabilityGuard.Check(http, Capabilities.SubjectsManage, IncidentScope.Of(subject.Mode)) is { } denied)
        {
            return denied;
        }

        if (request is null)
        {
            return Problem(400, "request.schema-invalid");
        }

        var result = await service.WriteAsync(subject, request, ActorIdentity.Of(http.User) ?? "unknown", cancellationToken).ConfigureAwait(false);
        http.Response.Headers.CacheControl = "no-store";
        return result.Value is not null
            ? Results.Json(result.Value, ContractJson.Options)
            : result.Conflict is not null
                ? Problem(result.Status, result.ReasonCode!, ("data", result.Conflict))
                : Problem(result.Status, result.ReasonCode!);
    }

    private static IResult Problem(int status, string reasonCode, params (string Key, object Value)[] extensions)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        foreach (var (key, value) in extensions)
        {
            problem.Extensions[key] = value;
        }

        return Results.Problem(problem);
    }
}
