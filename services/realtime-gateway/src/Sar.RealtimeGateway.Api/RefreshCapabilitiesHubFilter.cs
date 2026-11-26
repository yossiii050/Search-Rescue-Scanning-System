using Microsoft.AspNetCore.SignalR;
using Sar.Authorization;

namespace Sar.RealtimeGateway.Api;

/// <summary>
/// Before every hub method, re-reads the user's roles and status from the identity read model, so that a role assigned or revoked while the
/// connection is open applies to the next call (FR-108 AC 1, NFR-104). Without it the claims of the moment of connecting would decide. It runs
/// before the capability filter.
/// </summary>
internal sealed class RefreshCapabilitiesHubFilter : IHubFilter
{
    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext invocationContext, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        ArgumentNullException.ThrowIfNull(invocationContext);
        ArgumentNullException.ThrowIfNull(next);
        await PrincipalRefresh.RefreshAsync(invocationContext.Context.User!, invocationContext.ServiceProvider, invocationContext.Context.ConnectionAborted).ConfigureAwait(false);
        return await next(invocationContext).ConfigureAwait(false);
    }
}
