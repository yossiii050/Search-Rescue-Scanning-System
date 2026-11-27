using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace Sar.Simulator.Api;

/// <summary>
/// Obtains and caches OAuth2 client-credentials access tokens for the simulator (S4-12, ADR-0007).
/// Refreshes proactively before expiry so long runs never fail on an expired token (AC 1).
/// Never logs or embeds secret or token values in error messages (NFR-602).
/// </summary>
public sealed class ClientCredentialsTokenProvider(
    IHttpClientFactory httpClientFactory,
    IOptions<SimulatorOptions> options,
    TimeProvider timeProvider) : IDisposable
{
    public const string HttpClientName = "simulator-token";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _accessToken;
    private DateTimeOffset _refreshAt = DateTimeOffset.MinValue;

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        if (_accessToken is { Length: > 0 } cached && now < _refreshAt)
        {
            return cached;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            now = timeProvider.GetUtcNow();
            if (_accessToken is { Length: > 0 } current && now < _refreshAt)
            {
                return current;
            }

            var (token, expiresInSec) = await FetchTokenAsync(cancellationToken).ConfigureAwait(false);
            var refreshAheadSec = Math.Min(options.Value.TokenRefreshAheadSec, Math.Max(1, expiresInSec / 5));
            _accessToken = token;
            _refreshAt = timeProvider.GetUtcNow().AddSeconds(Math.Max(1, expiresInSec - refreshAheadSec));
            return token;
        }
        finally
        {
            _gate.Release();
        }
    }

    public void Invalidate(string failedToken)
    {
        if (string.Equals(_accessToken, failedToken, StringComparison.Ordinal))
        {
            _accessToken = null;
            _refreshAt = DateTimeOffset.MinValue;
        }
    }

    public void Dispose() => _gate.Dispose();

    private async Task<(string Token, int ExpiresInSec)> FetchTokenAsync(CancellationToken cancellationToken)
    {
        var cfg = options.Value;
        using var request = new HttpRequestMessage(HttpMethod.Post, cfg.TokenEndpoint)
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "client_credentials",
                ["client_id"] = cfg.ClientId!,
                ["client_secret"] = cfg.ClientSecret!,
            }),
        };

        if (!string.IsNullOrWhiteSpace(cfg.TokenPublicOrigin))
        {
            var origin = new Uri(cfg.TokenPublicOrigin);
            request.Headers.TryAddWithoutValidation("X-Forwarded-Proto", origin.Scheme);
            request.Headers.TryAddWithoutValidation(
                "X-Forwarded-Host",
                origin.IsDefaultPort ? origin.Host : $"{origin.Host}:{origin.Port}");
        }

        var client = httpClientFactory.CreateClient(HttpClientName);
        using var response = await client.SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            throw new InvalidOperationException(
                $"Token endpoint rejected client-credentials grant for client '{cfg.ClientId}' with HTTP {(int)response.StatusCode}.");
        }

        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        var payload = await JsonSerializer.DeserializeAsync<TokenResponse>(stream, cancellationToken: cancellationToken).ConfigureAwait(false);
        if (payload is null || string.IsNullOrWhiteSpace(payload.AccessToken))
        {
            throw new InvalidOperationException("Token endpoint returned a response without an access_token.");
        }

        var expiresIn = payload.ExpiresIn > 0 ? payload.ExpiresIn : 300;
        return (payload.AccessToken, expiresIn);
    }

    private sealed class TokenResponse
    {
        [JsonPropertyName("access_token")]
        public string? AccessToken { get; set; }

        [JsonPropertyName("expires_in")]
        public int ExpiresIn { get; set; }
    }
}
