using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using Sar.Identity.Application;

namespace Sar.Identity.Infrastructure;

/// <summary>
/// The typed client of the Keycloak admin API (ADR-0007 rule 7). It authenticates as the service account <c>identity-admin</c> with client
/// credentials and keeps the access token until shortly before it expires. Network failures, timeouts, and 5xx answers become
/// <see cref="KeycloakUnavailableException"/>; no credential or token is ever logged or put into an exception message (NFR-602).
/// </summary>
internal sealed class KeycloakAdminClient(HttpClient http, IOptions<KeycloakOptions> options, TimeProvider time, KeycloakTokenCache tokens) : IKeycloakAdmin
{
    private const int PageSize = 100;
    private static readonly TimeSpan TokenMargin = TimeSpan.FromSeconds(30);

    private readonly KeycloakOptions _options = options.Value;

    private string Realm => $"{_options.BaseUrl!.TrimEnd('/')}/admin/realms/{Uri.EscapeDataString(_options.Realm)}";

    public async Task<KeycloakUser?> GetUserAsync(Guid id, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(HttpMethod.Get, $"{Realm}/users/{id:D}", null, cancellationToken).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        return ToUser(await ReadAsync<UserRepresentation>(response, cancellationToken).ConfigureAwait(false));
    }

    public async Task<KeycloakUser?> FindByUsernameAsync(string username, CancellationToken cancellationToken)
    {
        var url = $"{Realm}/users?username={Uri.EscapeDataString(username)}&exact=true&briefRepresentation=false";
        using var response = await SendAsync(HttpMethod.Get, url, null, cancellationToken).ConfigureAwait(false);
        var users = await ReadAsync<List<UserRepresentation>>(response, cancellationToken).ConfigureAwait(false);
        return users.Count == 0 ? null : ToUser(users[0]);
    }

    public async Task<KeycloakUser> CreateUserAsync(NewKeycloakUser user, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(user);
        var body = new UserRepresentation
        {
            Username = user.Username,
            Enabled = true,
            Attributes = new Dictionary<string, string[]> { ["displayName"] = [user.DisplayName], ["phone"] = [user.Phone] },
            Credentials = [new CredentialRepresentation { Type = "password", Value = user.TemporaryPassword, Temporary = true }],
            RequiredActions = ["UPDATE_PASSWORD"],
        };
        using var response = await SendAsync(HttpMethod.Post, $"{Realm}/users", body, cancellationToken).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.Conflict)
        {
            // Another instance created the account between our lookup and our create.
            return await FindByUsernameAsync(user.Username, cancellationToken).ConfigureAwait(false)
                ?? throw new KeycloakUnavailableException("Keycloak reported a conflict but the account is not found.");
        }

        Ensure(response);
        var id = response.Headers.Location?.Segments[^1] is { } segment && Guid.TryParse(segment, out var parsed)
            ? parsed
            : throw new KeycloakUnavailableException("Keycloak did not return the id of the created account.");
        return await GetUserAsync(id, cancellationToken).ConfigureAwait(false)
            ?? throw new KeycloakUnavailableException("The created account is not found.");
    }

    private static readonly string[] LoginEventTypes =
    [
        "LOGIN", "LOGIN_ERROR", "CLIENT_LOGIN", "CLIENT_LOGIN_ERROR", "REFRESH_TOKEN_ERROR", "USER_DISABLED_BY_TEMPORARY_LOCKOUT", "USER_DISABLED_BY_PERMANENT_LOCKOUT",
    ];

    public async IAsyncEnumerable<KeycloakEvent> ListEventsAsync(DateTimeOffset since, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        // The admin API filters by day only, in the time zone of the Keycloak host: the day before is asked for and the exact cut is made here. Events come newest first, so reading stops at the first one before <since>.
        var types = string.Concat(LoginEventTypes.Select(t => $"&type={t}"));
        var day = since.UtcDateTime.Date.AddDays(-1).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        for (var first = 0; ; first += PageSize)
        {
            using var response = await SendAsync(HttpMethod.Get, $"{Realm}/events?first={first}&max={PageSize}&dateFrom={day}{types}", null, cancellationToken).ConfigureAwait(false);
            var page = await ReadAsync<List<EventRepresentation>>(response, cancellationToken).ConfigureAwait(false);
            foreach (var item in page)
            {
                var time = DateTimeOffset.FromUnixTimeMilliseconds(item.Time);
                if (time < since)
                {
                    yield break;
                }

                yield return new KeycloakEvent(item.Id, time, item.Type ?? string.Empty, Guid.TryParse(item.UserId, out var user) ? user : null, item.ClientId, item.IpAddress, item.Error);
            }

            if (page.Count < PageSize)
            {
                yield break;
            }
        }
    }

    public async Task<bool> SetEnabledAsync(Guid id, bool enabled, CancellationToken cancellationToken)
    {
        // The whole representation is sent back: a partial update could drop the user-profile attributes.
        using var read = await SendAsync(HttpMethod.Get, $"{Realm}/users/{id:D}", null, cancellationToken).ConfigureAwait(false);
        if (read.StatusCode == HttpStatusCode.NotFound)
        {
            return false;
        }

        var representation = JsonNode.Parse(await read.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false))?.AsObject()
            ?? throw new KeycloakUnavailableException("Keycloak returned an empty answer.");
        representation["enabled"] = enabled;
        using var update = await SendAsync(HttpMethod.Put, $"{Realm}/users/{id:D}", representation, cancellationToken).ConfigureAwait(false);
        Ensure(update);
        return true;
    }

    public async Task<bool> RevokeSessionsAsync(Guid id, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(HttpMethod.Post, $"{Realm}/users/{id:D}/logout", null, cancellationToken).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return false;
        }

        Ensure(response);
        return true;
    }

    public async Task<bool> SetTemporaryPasswordAsync(Guid id, string password, CancellationToken cancellationToken)
    {
        // temporary = true makes Keycloak add the update-password required action: the user must choose a new password at the next login.
        using var response = await SendAsync(HttpMethod.Put, $"{Realm}/users/{id:D}/reset-password", new CredentialRepresentation { Type = "password", Value = password, Temporary = true }, cancellationToken).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return false;
        }

        Ensure(response);
        return true;
    }

    public async IAsyncEnumerable<KeycloakUser> ListUsersAsync([EnumeratorCancellation] CancellationToken cancellationToken)
    {
        for (var first = 0; ; first += PageSize)
        {
            using var response = await SendAsync(HttpMethod.Get, $"{Realm}/users?first={first}&max={PageSize}&briefRepresentation=false", null, cancellationToken).ConfigureAwait(false);
            var page = await ReadAsync<List<UserRepresentation>>(response, cancellationToken).ConfigureAwait(false);
            foreach (var user in page)
            {
                yield return ToUser(user);
            }

            if (page.Count < PageSize)
            {
                yield break;
            }
        }
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, object? body, CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            var token = await TokenAsync(cancellationToken).ConfigureAwait(false);
            using var request = new HttpRequestMessage(method, url);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            if (body is not null)
            {
                request.Content = JsonContent.Create(body, options: Json);
            }

            var response = await CallAsync(request, cancellationToken).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized && attempt == 0)
            {
                // The token was revoked or the realm keys rotated: fetch a new one once.
                response.Dispose();
                Forget();
                continue;
            }

            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden || (int)response.StatusCode >= 500)
            {
                var status = response.StatusCode;
                response.Dispose();
                throw new KeycloakUnavailableException(status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                    ? $"The Keycloak admin API refused the service account ({(int)status}); check the client secret and the realm-management roles of identity-admin."
                    : $"The Keycloak admin API answered {(int)status}.");
            }

            return response;
        }
    }

    private async Task<HttpResponseMessage> CallAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(_options.Timeout);
        try
        {
            return await http.SendAsync(request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new KeycloakUnavailableException("Keycloak does not answer.", error);
        }
    }

    private async Task<string> TokenAsync(CancellationToken cancellationToken)
    {
        await tokens.Lock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (tokens.Token is not null && time.GetUtcNow() < tokens.Expires - TokenMargin)
            {
                return tokens.Token;
            }

            using var request = new HttpRequestMessage(HttpMethod.Post, $"{_options.BaseUrl!.TrimEnd('/')}/realms/{Uri.EscapeDataString(_options.Realm)}/protocol/openid-connect/token")
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = _options.ClientId,
                    ["client_secret"] = _options.ClientSecret!,
                }),
            };
            using var response = await CallAsync(request, cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                throw new KeycloakUnavailableException($"Keycloak refused the token request of the service account ({(int)response.StatusCode}).");
            }

            var token = await ReadAsync<TokenResponse>(response, cancellationToken).ConfigureAwait(false);
            tokens.Token = token.AccessToken ?? throw new KeycloakUnavailableException("Keycloak returned no access token.");
            tokens.Expires = time.GetUtcNow().AddSeconds(token.ExpiresIn);
            return tokens.Token;
        }
        finally
        {
            tokens.Lock.Release();
        }
    }

    private void Forget() => tokens.Token = null;

    private static void Ensure(HttpResponseMessage response)
    {
        if (!response.IsSuccessStatusCode)
        {
            throw new KeycloakUnavailableException($"The Keycloak admin API answered {(int)response.StatusCode}.");
        }
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        Ensure(response);
        try
        {
            return await response.Content.ReadFromJsonAsync<T>(Json, cancellationToken).ConfigureAwait(false)
                ?? throw new KeycloakUnavailableException("Keycloak returned an empty answer.");
        }
        catch (JsonException error)
        {
            throw new KeycloakUnavailableException("Keycloak returned an unreadable answer.", error);
        }
    }

    private static KeycloakUser ToUser(UserRepresentation user) => new(
        user.Id ?? throw new KeycloakUnavailableException("A Keycloak account has no id."),
        user.Username ?? string.Empty,
        user.Enabled,
        First(user.Attributes, "displayName"),
        First(user.Attributes, "phone"),
        DateTimeOffset.FromUnixTimeMilliseconds(user.CreatedTimestamp));

    private static string? First(Dictionary<string, string[]>? attributes, string name) =>
        attributes is not null && attributes.TryGetValue(name, out var values) ? values.FirstOrDefault() : null;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private sealed class TokenResponse
    {
        [JsonPropertyName("access_token")]
        public string? AccessToken { get; set; }

        [JsonPropertyName("expires_in")]
        public int ExpiresIn { get; set; }
    }

    private sealed class UserRepresentation
    {
        public Guid? Id { get; set; }

        public string? Username { get; set; }

        public bool Enabled { get; set; }

        public long CreatedTimestamp { get; set; }

        public Dictionary<string, string[]>? Attributes { get; set; }

        public CredentialRepresentation[]? Credentials { get; set; }

        public string[]? RequiredActions { get; set; }
    }

    /// <summary>Only the fields the log keeps; <c>details</c> (which can hold a login name) is not mapped at all.</summary>
    private sealed class EventRepresentation
    {
        public string? Id { get; set; }

        public long Time { get; set; }

        public string? Type { get; set; }

        public string? UserId { get; set; }

        public string? ClientId { get; set; }

        public string? IpAddress { get; set; }

        public string? Error { get; set; }
    }

    private sealed class CredentialRepresentation
    {
        public string Type { get; set; } = string.Empty;

        public string Value { get; set; } = string.Empty;

        public bool Temporary { get; set; }
    }
}

/// <summary>The access token of the service account, shared by every client instance (typed HTTP clients are short-lived). Never logged.</summary>
internal sealed class KeycloakTokenCache : IDisposable
{
    public SemaphoreSlim Lock { get; } = new(1, 1);

    public string? Token { get; set; }

    public DateTimeOffset Expires { get; set; }

    public void Dispose() => Lock.Dispose();
}
