using Microsoft.AspNetCore.Mvc;
using Sar.Identity.Application;

namespace Sar.Identity.Api;

/// <summary>Problem Details of the administration endpoints: reason code, optional data, no display text (ADR-0004 rule 7).</summary>
internal static class IdentityProblems
{
    public static IResult Problem(int status, string reasonCode, object? data = null)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        if (data is not null)
        {
            problem.Extensions["data"] = data;
        }

        return Results.Problem(problem);
    }

    public static IResult SchemaInvalid() => Problem(StatusCodes.Status400BadRequest, IdentityReasonCodes.RequestSchemaInvalid);

    /// <summary>The Problem of a failed change, or null when it succeeded.</summary>
    public static IResult? For(ChangeStatus status, VersionConflict? conflict, string? value, string field) => status switch
    {
        ChangeStatus.Ok => null,
        ChangeStatus.NotFound => Problem(StatusCodes.Status404NotFound, IdentityReasonCodes.UserNotFound),
        ChangeStatus.VersionConflict => Problem(StatusCodes.Status409Conflict, IdentityReasonCodes.VersionConflict, conflict is null ? null : new { currentVersion = conflict.CurrentVersion, changedAt = conflict.ChangedAt, changedBy = conflict.ChangedBy }),
        ChangeStatus.LastAdministrator => Problem(StatusCodes.Status409Conflict, IdentityReasonCodes.LastAdministrator),
        ChangeStatus.UnknownRole => Problem(StatusCodes.Status422UnprocessableEntity, IdentityReasonCodes.UnknownRole, new { field, value }),
        ChangeStatus.UnknownQualification => Problem(StatusCodes.Status422UnprocessableEntity, IdentityReasonCodes.UnknownQualification, new { field, value }),
        ChangeStatus.CodeExists => Problem(StatusCodes.Status422UnprocessableEntity, IdentityReasonCodes.QualificationCodeExists, new { field, value }),
        ChangeStatus.KeycloakUnavailable => Problem(StatusCodes.Status503ServiceUnavailable, IdentityReasonCodes.KeycloakUnavailable),
        _ => SchemaInvalid(),
    };
}
