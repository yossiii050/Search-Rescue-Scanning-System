using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace Sar.RealtimeGateway.Api;

/// <summary>Result of looking an incident up in <c>operations</c> (ICD-002 section 2.2 rule 3).</summary>
public enum IncidentLookupResult
{
    Found,
    NotFound,

    /// <summary>No lookup is configured: the replay of the stream is the only source, as before Sprint 5 (an unknown incident is <c>incident.not-found</c>).</summary>
    NotConfigured,

    /// <summary><c>operations</c> did not answer in time or refused: the hub answers <c>incident.lookup-unavailable</c> (ICD-002 section 2.2 rule 3).</summary>
    Unavailable,
}

/// <summary>Asks <c>operations</c> whether an incident exists, when the gateway's cache (rebuilt from the stream) does not know it (OQ-035, D10).</summary>
public interface IIncidentLookup
{
    Task<IncidentLookupResult> FindAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Configuration section <c>Sar:RealtimeGateway:Lookup</c>: the <c>realtime-gateway</c> client credentials and the address of <c>operations</c>.</summary>
public sealed class IncidentLookupOptions
{
    public const string Section = "Sar:RealtimeGateway:Lookup";

    /// <summary>Base URL of <c>operations</c>. Absent: no lookup, the replay of the stream is the only source (the behavior before Sprint 5).</summary>
    public string? OperationsBaseUrl { get; set; }

    public string? TokenEndpoint { get; set; }

    public string ClientId { get; set; } = "realtime-gateway";

    public string? ClientSecret { get; set; }

    /// <summary>Public origin of the realm, sent as forwarded headers so that the token carries the public issuer (as the simulator does).</summary>
    public string? TokenPublicOrigin { get; set; }

    /// <summary>The longest wait for <c>operations</c> in milliseconds (ICD-004 section 1.1: 2 s).</summary>
    public int TimeoutMs { get; set; } = 2000;
}

/// <summary>The lookup over HTTP with an OAuth2 client-credentials token, cached until shortly before it expires. Never logs the secret or a token (NFR-602).</summary>
internal sealed partial class OperationsIncidentLookup(IHttpClientFactory clients, IOptions<IncidentLookupOptions> options, TimeProvider time, ILogger<OperationsIncidentLookup> logger) : IIncidentLookup, IDisposable
{
    public const string ClientName = "incident-lookup";
    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _token;
    private DateTimeOffset _refreshAt = DateTimeOffset.MinValue;

    public async Task<IncidentLookupResult> FindAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var cfg = options.Value;
        if (string.IsNullOrWhiteSpace(cfg.OperationsBaseUrl) || string.IsNullOrWhiteSpace(cfg.TokenEndpoint) || string.IsNullOrWhiteSpace(cfg.ClientSecret))
        {
            return IncidentLookupResult.NotConfigured;
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromMilliseconds(cfg.TimeoutMs));
        try
        {
            var token = await TokenAsync(cfg, timeout.Token).ConfigureAwait(false);
            using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(new Uri(cfg.OperationsBaseUrl), $"/v1/incidents/{incidentId:D}"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await clients.CreateClient(ClientName).SendAsync(request, timeout.Token).ConfigureAwait(false);
            switch (response.StatusCode)
            {
                case HttpStatusCode.OK:
                    return IncidentLookupResult.Found;
                case HttpStatusCode.NotFound:
                    return IncidentLookupResult.NotFound;
                case HttpStatusCode.Unauthorized:
                    Invalidate(token);
                    break;
            }

            LogRejected((int)response.StatusCode);
            return IncidentLookupResult.Unavailable;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or OperationCanceledException or InvalidOperationException or JsonException)
        {
            if (cancellationToken.IsCancellationRequested)
            {
                throw;
            }

            LogFailed(error.GetType().Name);
            return IncidentLookupResult.Unavailable;
        }
    }

    public void Dispose() => _gate.Dispose();

    private async Task<string> TokenAsync(IncidentLookupOptions cfg, CancellationToken cancellationToken)
    {
        if (_token is { } cached && time.GetUtcNow() < _refreshAt)
        {
            return cached;
        }

        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_token is { } current && time.GetUtcNow() < _refreshAt)
            {
                return current;
            }

            using var request = new HttpRequestMessage(HttpMethod.Post, cfg.TokenEndpoint)
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = cfg.ClientId,
                    ["client_secret"] = cfg.ClientSecret!,
                }),
            };
            if (!string.IsNullOrWhiteSpace(cfg.TokenPublicOrigin))
            {
                var origin = new Uri(cfg.TokenPublicOrigin);
                request.Headers.TryAddWithoutValidation("X-Forwarded-Proto", origin.Scheme);
                request.Headers.TryAddWithoutValidation("X-Forwarded-Host", origin.IsDefaultPort ? origin.Host : $"{origin.Host}:{origin.Port}");
            }

            using var response = await clients.CreateClient(ClientName).SendAsync(request, cancellationToken).ConfigureAwait(false);
            response.EnsureSuccessStatusCode();
            var payload = await response.Content.ReadFromJsonAsync<TokenResponse>(cancellationToken).ConfigureAwait(false);
            if (payload is null || string.IsNullOrWhiteSpace(payload.AccessToken))
            {
                throw new InvalidOperationException("The token endpoint returned no access token.");
            }

            var lifetime = payload.ExpiresIn > 0 ? payload.ExpiresIn : 300;
            _token = payload.AccessToken;
            _refreshAt = time.GetUtcNow().AddSeconds(Math.Max(1, lifetime - Math.Min(30, lifetime / 5)));
            return _token;
        }
        finally
        {
            _gate.Release();
        }
    }

    private void Invalidate(string failed)
    {
        if (string.Equals(_token, failed, StringComparison.Ordinal))
        {
            _token = null;
            _refreshAt = DateTimeOffset.MinValue;
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Incident lookup in operations was refused with HTTP {Status}")]
    private partial void LogRejected(int status);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Incident lookup in operations failed ({Error})")]
    private partial void LogFailed(string error);

    private sealed class TokenResponse
    {
        [JsonPropertyName("access_token")]
        public string? AccessToken { get; set; }

        [JsonPropertyName("expires_in")]
        public int ExpiresIn { get; set; }
    }
}
