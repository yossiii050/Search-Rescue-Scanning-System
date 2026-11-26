using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Authorization.Identity;

namespace Sar.Testing;

/// <summary>
/// The table-driven authentication check of S4-09 (FR-105 AC 1 to 3): every endpoint of a service is called without a token, with a malformed token, an
/// expired token, a token signed by a stranger, a token of a user the identity read model does not know, and a token of a blocked user. Each call must be
/// rejected with the right status and reason code and must not change any table of the service's database. The list of endpoints is read from the OpenAPI
/// spec, not written by hand, and compared with the route table of the running service.
/// </summary>
public static partial class BearerMatrix
{
    private static readonly string[] Verbs = ["get", "post", "put", "delete", "patch"];

    /// <summary>One endpoint: HTTP method and route template.</summary>
    public sealed record Route(string Method, string Path)
    {
        public override string ToString() => $"{Method} {Path}";
    }

    [GeneratedRegex(@"^  (/v1/\S+):\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex PathLine();

    [GeneratedRegex(@"^    (get|post|put|delete|patch):\s*$", RegexOptions.CultureInvariant)]
    private static partial Regex MethodLine();

    /// <summary>The operations of <c>contracts/openapi/&lt;name&gt;.v1.yaml</c>.</summary>
    public static IReadOnlyList<Route> SpecRoutes(string specName)
    {
        var routes = new List<Route>();
        string? path = null;
        foreach (var line in File.ReadLines(Path.Combine(ContractSchemas.RepositoryRoot(), "contracts", "openapi", $"{specName}.v1.yaml")))
        {
            if (PathLine().Match(line) is { Success: true } p)
            {
                path = p.Groups[1].Value;
            }
            else if (path is not null && MethodLine().Match(line) is { Success: true } m)
            {
                routes.Add(new Route(m.Groups[1].Value.ToUpperInvariant(), path));
            }
        }

        return routes;
    }

    /// <summary>The routes of the running service that are not health endpoints.</summary>
    public static IReadOnlyList<Route> ServiceRoutes(IServiceProvider services) =>
        [.. services.GetServices<EndpointDataSource>().SelectMany(s => s.Endpoints).OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.StartsWith("/health", StringComparison.Ordinal) != true)
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? []).Select(m => new Route(m, e.RoutePattern.RawText!)))];

    private static readonly Regex Parameter = new(@"\{[^}]+\}", RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromSeconds(1));

    /// <summary>The spec route in the OpenAPI form (<c>{incidentId}</c>) and the route template (<c>{incidentId:guid}</c>) name the same endpoint.</summary>
    public static string Normalize(string path) => Parameter.Replace(path, "{}");

    /// <summary>Runs the matrix and returns one line per violation (empty: the service passes).</summary>
    /// <param name="client">A client of the service; no default authorization header.</param>
    /// <param name="services">The service's services (its route table and identity read model).</param>
    /// <param name="tokens">Issues the tokens the service trusts.</param>
    /// <param name="stranger">A second issuer: its tokens must be refused.</param>
    /// <param name="connectionString">The service's database, whose tables must not change.</param>
    /// <param name="specName">The OpenAPI spec file, for example <c>operations</c>.</param>
    /// <param name="writtenByEndpoints">
    /// The tables a request could write (null: every table). A service whose consumers fill other tables in the background, from events other tests left on
    /// the bus, names only the tables its endpoints write; an empty list skips the check for a service whose endpoints only read.
    /// </param>
    /// <param name="notYetServed">Spec operations of a later sprint that the service does not serve yet (for example <c>POST /v1/telemetry/priority-events</c>). The list must stay true: an operation that is served is a violation.</param>
    public static async Task<IReadOnlyList<string>> RunAsync(HttpClient client, IServiceProvider services, TestTokenIssuer tokens, TestTokenIssuer stranger, string connectionString, string specName, IReadOnlyCollection<string>? notYetServed = null, IReadOnlyCollection<string>? writtenByEndpoints = null)
    {
        ArgumentNullException.ThrowIfNull(client);
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(tokens);
        ArgumentNullException.ThrowIfNull(stranger);
        var violations = new List<string>();
        var pending = notYetServed ?? [];
        var served = ServiceRoutes(services);
        foreach (var entry in pending.Where(entry => served.Any(s => $"{s.Method} {Normalize(s.Path)}" == Normalize(entry))))
        {
            violations.Add($"{entry} is listed as not yet served but the service serves it");
        }

        var spec = SpecRoutes(specName).Where(r => !pending.Any(entry => Normalize(entry) == $"{r.Method} {Normalize(r.Path)}")).ToList();
        if (spec.Count == 0)
        {
            violations.Add($"the spec {specName} lists no operation");
        }

        foreach (var route in spec.Where(r => !served.Any(s => s.Method == r.Method && Normalize(s.Path) == Normalize(r.Path))))
        {
            violations.Add($"{route} is in the spec but not in the route table");
        }

        foreach (var route in served.Where(r => !spec.Any(s => s.Method == r.Method && Normalize(s.Path) == Normalize(r.Path))))
        {
            violations.Add($"{route} is served but not in the spec");
        }

        var store = services.GetRequiredService<IIdentityStore>();
        var unknown = Guid.NewGuid();
        var blocked = Guid.NewGuid();
        await store.ApplyAsync(new UserAuthState(blocked, 1, UserStatus.Blocked, [], [], "Blocked"), default);
        var before = await StateAsync(connectionString, writtenByEndpoints);

        foreach (var route in spec)
        {
            await CheckAsync(client, route, null, [HttpStatusCode.Unauthorized], null, "no token", violations);
            await CheckAsync(client, route, "not-a-jwt", [HttpStatusCode.Unauthorized], null, "malformed token", violations);
            await CheckAsync(client, route, tokens.User(unknown, TimeSpan.FromMinutes(-5)), [HttpStatusCode.Unauthorized], null, "expired token", violations);
            await CheckAsync(client, route, stranger.User(unknown), [HttpStatusCode.Unauthorized], null, "token of another issuer", violations);
            await CheckAsync(client, route, tokens.User(unknown), [HttpStatusCode.Forbidden], ["capability.missing", "capability.scope-not-satisfied"], "unknown user", violations);
            await CheckAsync(client, route, tokens.User(blocked), [HttpStatusCode.Forbidden], ["auth.user-blocked"], "blocked user", violations);
        }

        var after = await StateAsync(connectionString, writtenByEndpoints);
        if (before != after)
        {
            violations.Add($"a rejected request changed the database ({before} -> {after})");
        }

        return violations;
    }

    private static async Task CheckAsync(HttpClient client, Route route, string? token, HttpStatusCode[] statuses, string[]? reasons, string label, List<string> violations)
    {
        var path = Parameter.Replace(route.Path, _ => Guid.NewGuid().ToString());
        using var request = new HttpRequestMessage(new HttpMethod(route.Method), path);
        if (route.Method is "POST" or "PUT" or "PATCH")
        {
            request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
        }

        if (token is not null)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        using var response = await client.SendAsync(request);
        if (!statuses.Contains(response.StatusCode))
        {
            violations.Add($"{route} with {label}: {(int)response.StatusCode} instead of {string.Join('/', statuses.Select(s => (int)s))}");
            return;
        }

        if (reasons is not null)
        {
            var body = await response.Content.ReadAsStringAsync();
            var reason = TryReason(body);
            if (reason is null || !reasons.Contains(reason))
            {
                violations.Add($"{route} with {label}: reason code '{reason}' instead of {string.Join('/', reasons)}");
            }
        }
    }

    private static string? TryReason(string body)
    {
        try
        {
            return JsonDocument.Parse(body).RootElement.GetProperty("reasonCode").GetString();
        }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>The total number of rows in every table of the service's database except the identity read model, which the consumer changes by itself.</summary>
    public static async Task<long> StateAsync(string connectionString, IReadOnlyCollection<string>? tablesOnly = null)
    {
        if (tablesOnly is { Count: 0 })
        {
            return 0;
        }

        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        var tables = new List<string>();
        await using (var list = new NpgsqlCommand("SELECT table_schema || '.\"' || table_name || '\"', table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') AND table_name NOT IN ('identity_users', 'instance', '__EFMigrationsHistory')", connection))
        await using (var reader = await list.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                if (tablesOnly is null || tablesOnly.Contains(reader.GetString(1), StringComparer.Ordinal))
                {
                    tables.Add(reader.GetString(0));
                }
            }
        }

        var missing = tablesOnly?.Where(name => !tables.Any(t => t.EndsWith($".\"{name}\"", StringComparison.Ordinal))).ToList() ?? [];
        if (missing.Count > 0)
        {
            throw new InvalidOperationException($"The watched tables do not exist: {string.Join(", ", missing)}. The list is out of date.");
        }

        long total = 0;
        foreach (var table in tables)
        {
            await using var count = new NpgsqlCommand($"SELECT count(*) FROM {table}", connection);
            total += (long)(await count.ExecuteScalarAsync())!;
        }

        return total;
    }

    /// <summary>
    /// A user's roles and status arrive through the <c>IDENTITY</c> stream and decide the next request without a new token: unknown (refused), role
    /// assigned (allowed), blocked (refused with <c>auth.user-blocked</c>), role revoked (refused), role assigned again (allowed). Each change must show
    /// within 10 seconds (NFR-104).
    /// </summary>
    /// <param name="requestPath">A GET endpoint that needs a capability that <paramref name="role"/> grants (the C2 snapshot).</param>
    /// <param name="role">The code of a role that grants the capability of <paramref name="requestPath"/>. Role codes are data, so the caller names it.</param>
    public static async Task<IReadOnlyList<string>> EventFlowAsync(HttpClient client, TestTokenIssuer tokens, string natsUrl, string requestPath, string role)
    {
        ArgumentNullException.ThrowIfNull(client);
        ArgumentNullException.ThrowIfNull(tokens);
        var violations = new List<string>();
        var user = Guid.NewGuid();
        var token = tokens.User(user);

        async Task<(HttpStatusCode Status, string? Reason)> CallAsync()
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, requestPath);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await client.SendAsync(request);
            return (response.StatusCode, response.StatusCode == HttpStatusCode.Forbidden ? TryReason(await response.Content.ReadAsStringAsync()) : null);
        }

        async Task ExpectAsync(string step, Func<(HttpStatusCode Status, string? Reason), bool> accepted)
        {
            var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(10);
            (HttpStatusCode Status, string? Reason) last;
            do
            {
                last = await CallAsync();
                if (accepted(last))
                {
                    return;
                }

                await Task.Delay(100);
            }
            while (DateTime.UtcNow < deadline);
            violations.Add($"{step}: still {(int)last.Status} {last.Reason} after 10 s");
        }

        await ExpectAsync("unknown user", r => r.Status == HttpStatusCode.Forbidden && r.Reason == "capability.missing");
        await IdentityEventPublisher.PublishUserAsync(natsUrl, user, 1, roles: [role]);
        await ExpectAsync("role assigned", r => r.Status != HttpStatusCode.Forbidden && r.Status != HttpStatusCode.Unauthorized);
        await IdentityEventPublisher.PublishUserAsync(natsUrl, user, 2, status: "blocked", roles: [role]);
        await ExpectAsync("blocked", r => r.Status == HttpStatusCode.Forbidden && r.Reason == "auth.user-blocked");
        await IdentityEventPublisher.PublishUserAsync(natsUrl, user, 3, roles: []);
        await ExpectAsync("role revoked", r => r.Status == HttpStatusCode.Forbidden && r.Reason == "capability.missing");
        await IdentityEventPublisher.PublishUserAsync(natsUrl, user, 4, roles: [role]);
        await ExpectAsync("role assigned again", r => r.Status != HttpStatusCode.Forbidden && r.Status != HttpStatusCode.Unauthorized);
        return violations;
    }
}
