using System.Collections.Concurrent;
using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Protocol;
using Microsoft.Extensions.Logging;

namespace Sar.RealtimeGateway.Api;

/// <summary>Closes the connections of one user (ICD-002 section 2.2 rule 4, FR-113 AC 1).</summary>
public interface IConnectionRevoker
{
    /// <summary>Closes every connection of the user with a SignalR close error whose message is <c>session.revoked</c>. Other users are not affected. Returns how many were closed.</summary>
    Task<int> RevokeAsync(Guid userId);

    /// <summary>Removes the user's connections from the log groups of their incidents, after the loss of <c>log.view</c> (ICD-002 section 2.2 rule 6). The connections stay open.</summary>
    Task<int> LeaveLogGroupsAsync(Guid userId);

    /// <summary>Removes the user's connections from the subject-found groups of their incidents, after the loss of <c>alerts.subjectfound.receive</c> (ICD-002 section 2.2 rule 6). The connections stay open.</summary>
    Task<int> LeaveSubjectFoundGroupsAsync(Guid userId);
}

/// <summary>
/// The hub lifetime manager of the gateway: it delegates to the default manager and keeps the connections by user, so that a block or the loss
/// of <c>c2.view</c> can close them. A connection is closed by writing a close message that carries the code and then aborting it; the client
/// sees <c>session.revoked</c> as the reason and does not reconnect automatically.
/// </summary>
public sealed class RevocableLifetimeManager<THub>(ILoggerFactory loggers, SubscriptionRegistry registry) : HubLifetimeManager<THub>, IConnectionRevoker
    where THub : Hub
{
    /// <summary>The code of the close error (open catalog, ICD-002 section 2.2).</summary>
    public const string SessionRevoked = "session.revoked";

    private readonly DefaultHubLifetimeManager<THub> _inner = new(loggers.CreateLogger<DefaultHubLifetimeManager<THub>>());
    private readonly ConcurrentDictionary<string, HubConnectionContext> _connections = new(StringComparer.Ordinal);

    public override async Task OnConnectedAsync(HubConnectionContext connection)
    {
        ArgumentNullException.ThrowIfNull(connection);
        _connections[connection.ConnectionId] = connection;
        await _inner.OnConnectedAsync(connection).ConfigureAwait(false);
    }

    public override Task OnDisconnectedAsync(HubConnectionContext connection)
    {
        ArgumentNullException.ThrowIfNull(connection);
        _connections.TryRemove(connection.ConnectionId, out _);
        return _inner.OnDisconnectedAsync(connection);
    }

    public async Task<int> RevokeAsync(Guid userId)
    {
        var closed = 0;
        foreach (var connection in _connections.Values.Where(c => SubjectOf(c.User) == userId).ToList())
        {
            try
            {
                await connection.WriteAsync(new CloseMessage(SessionRevoked)).AsTask().ConfigureAwait(false);
            }
            catch (Exception error) when (error is OperationCanceledException or InvalidOperationException or ObjectDisposedException)
            {
                // The connection is going away by itself.
            }

            connection.Abort();
            closed++;
        }

        return closed;
    }

    public async Task<int> LeaveLogGroupsAsync(Guid userId)
    {
        var left = 0;
        foreach (var connection in _connections.Values.Where(c => SubjectOf(c.User) == userId).ToList())
        {
            foreach (var incident in registry.IncidentsOf(connection.ConnectionId))
            {
                await _inner.RemoveFromGroupAsync(connection.ConnectionId, C2Hub.LogGroupOf(incident)).ConfigureAwait(false);
                left++;
            }
        }

        return left;
    }

    public async Task<int> LeaveSubjectFoundGroupsAsync(Guid userId)
    {
        var left = 0;
        foreach (var connection in _connections.Values.Where(c => SubjectOf(c.User) == userId).ToList())
        {
            foreach (var incident in registry.IncidentsOf(connection.ConnectionId))
            {
                await _inner.RemoveFromGroupAsync(connection.ConnectionId, C2Hub.SubjectFoundGroupOf(incident)).ConfigureAwait(false);
                left++;
            }
        }

        return left;
    }

    internal static Guid? SubjectOf(ClaimsPrincipal? user) => Guid.TryParse(user?.FindFirst("sub")?.Value, out var id) ? id : null;

    public override Task SendAllAsync(string methodName, object?[] args, CancellationToken cancellationToken = default) => _inner.SendAllAsync(methodName, args, cancellationToken);

    public override Task SendAllExceptAsync(string methodName, object?[] args, IReadOnlyList<string> excludedConnectionIds, CancellationToken cancellationToken = default) =>
        _inner.SendAllExceptAsync(methodName, args, excludedConnectionIds, cancellationToken);

    public override Task SendConnectionAsync(string connectionId, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendConnectionAsync(connectionId, methodName, args, cancellationToken);

    public override Task SendConnectionsAsync(IReadOnlyList<string> connectionIds, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendConnectionsAsync(connectionIds, methodName, args, cancellationToken);

    public override Task SendGroupAsync(string groupName, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendGroupAsync(groupName, methodName, args, cancellationToken);

    public override Task SendGroupsAsync(IReadOnlyList<string> groupNames, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendGroupsAsync(groupNames, methodName, args, cancellationToken);

    public override Task SendGroupExceptAsync(string groupName, string methodName, object?[] args, IReadOnlyList<string> excludedConnectionIds, CancellationToken cancellationToken = default) =>
        _inner.SendGroupExceptAsync(groupName, methodName, args, excludedConnectionIds, cancellationToken);

    public override Task SendUserAsync(string userId, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendUserAsync(userId, methodName, args, cancellationToken);

    public override Task SendUsersAsync(IReadOnlyList<string> userIds, string methodName, object?[] args, CancellationToken cancellationToken = default) =>
        _inner.SendUsersAsync(userIds, methodName, args, cancellationToken);

    public override Task AddToGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default) =>
        _inner.AddToGroupAsync(connectionId, groupName, cancellationToken);

    public override Task RemoveFromGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default) =>
        _inner.RemoveFromGroupAsync(connectionId, groupName, cancellationToken);
}

/// <summary>Applies a revocation to the connections of every hub (<c>/hubs/c2</c> and <c>/hubs/field</c>); only a block or the loss of <c>c2.view</c> reaches the field hub (OQ-059).</summary>
public sealed class CompositeConnectionRevoker(RevocableLifetimeManager<C2Hub> c2, RevocableLifetimeManager<FieldHub> field) : IConnectionRevoker
{
    public async Task<int> RevokeAsync(Guid userId) => await c2.RevokeAsync(userId).ConfigureAwait(false) + await field.RevokeAsync(userId).ConfigureAwait(false);

    public Task<int> LeaveLogGroupsAsync(Guid userId) => c2.LeaveLogGroupsAsync(userId);

    public Task<int> LeaveSubjectFoundGroupsAsync(Guid userId) => c2.LeaveSubjectFoundGroupsAsync(userId);
}
