using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;

namespace Sar.Simulator.Api;

/// <summary>
/// Control API of the simulator (S2-14, FR-513): <c>/v1/simulator/runs</c>. Requires <c>simulation.manage</c>; the Exercise-only rule is
/// enforced by <c>operations</c>, which creates the simulated participations with the same scoped capability (FR-513 AC 1).
/// </summary>
internal static class SimulatorEndpoints
{
    public static IEndpointRouteBuilder MapSimulatorEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var runs = endpoints.MapGroup("/v1/simulator/runs");
        runs.MapPost("/", StartAsync).DeclareCapability(Capabilities.SimulationManage);
        runs.MapGet("/", (HttpContext http, RunManager manager) => Guard(http, () => Results.Ok(manager.List()))).DeclareCapability(Capabilities.SimulationManage);
        runs.MapGet("/{runId:guid}", (Guid runId, HttpContext http, RunManager manager) => Guard(http, () => Results.Ok(manager.Get(runId)))).DeclareCapability(Capabilities.SimulationManage);
        runs.MapPost("/{runId:guid}/searchers/{participationId:guid}/pause", (Guid runId, Guid participationId, HttpContext http, RunManager manager) => Guard(http, () => Results.Ok(manager.Pause(runId, participationId)))).DeclareCapability(Capabilities.SimulationManage);
        runs.MapPost("/{runId:guid}/searchers/{participationId:guid}/resume", (Guid runId, Guid participationId, HttpContext http, RunManager manager) => Guard(http, () => Results.Ok(manager.Resume(runId, participationId)))).DeclareCapability(Capabilities.SimulationManage);
        runs.MapPost("/{runId:guid}/stop", StopAsync).DeclareCapability(Capabilities.SimulationManage);
        return endpoints;
    }

    private static async Task<IResult> StartAsync(HttpContext http, RunManager manager, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } denied)
        {
            return denied;
        }

        StartRunRequest? request;
        try
        {
            request = await http.Request.ReadFromJsonAsync<StartRunRequest>(Sar.Contracts.ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is System.Text.Json.JsonException or BadHttpRequestException or InvalidOperationException)
        {
            request = null;
        }

        if (request is null)
        {
            return Problem(400, ControlReasonCodes.SchemaInvalid);
        }

        try
        {
            var status = await manager.StartAsync(request, cancellationToken).ConfigureAwait(false);
            return Results.Created($"/v1/simulator/runs/{status.RunId:D}", status);
        }
        catch (ControlException error)
        {
            return Problem(error.Status, error.ReasonCode);
        }
    }

    private static async Task<IResult> StopAsync(Guid runId, HttpContext http, RunManager manager, CancellationToken cancellationToken)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } denied)
        {
            return denied;
        }

        try
        {
            return Results.Ok(await manager.StopAsync(runId, cancellationToken).ConfigureAwait(false));
        }
        catch (ControlException error)
        {
            return Problem(error.Status, error.ReasonCode);
        }
    }

    private static IResult Guard(HttpContext http, Func<IResult> action)
    {
        if (CapabilityGuard.CheckHeldInAnyScope(http, Capabilities.SimulationManage) is { } denied)
        {
            return denied;
        }

        try
        {
            return action();
        }
        catch (ControlException error)
        {
            return Problem(error.Status, error.ReasonCode);
        }
    }

    private static IResult Problem(int status, string reasonCode) =>
        Results.Problem(statusCode: status, extensions: new Dictionary<string, object?> { ["reasonCode"] = reasonCode });
}
