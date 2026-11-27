using System.Net;
using System.Net.Http.Headers;

namespace Sar.Simulator.Api;

/// <summary>
/// Attaches a client-credentials bearer token to outgoing <c>operations</c> and <c>telemetry</c> calls,
/// refreshing once if a backend responds with <c>401 Unauthorized</c> (S4-12 AC 1).
/// </summary>
public sealed class ClientCredentialsHandler(ClientCredentialsTokenProvider tokens) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        byte[]? bufferedBody = null;
        MediaTypeHeaderValue? contentType = null;
        if (request.Content is not null)
        {
            bufferedBody = await request.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
            contentType = request.Content.Headers.ContentType;
        }

        var token = await tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (response.StatusCode != HttpStatusCode.Unauthorized)
        {
            return response;
        }

        response.Dispose();
        tokens.Invalidate(token);

        var refreshed = await tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        using var retry = CloneRequest(request, bufferedBody, contentType, refreshed);
        return await base.SendAsync(retry, cancellationToken).ConfigureAwait(false);
    }

    private static HttpRequestMessage CloneRequest(
        HttpRequestMessage original,
        byte[]? bufferedBody,
        MediaTypeHeaderValue? contentType,
        string bearerToken)
    {
        var clone = new HttpRequestMessage(original.Method, original.RequestUri)
        {
            Version = original.Version,
        };

        foreach (var header in original.Headers)
        {
            if (!string.Equals(header.Key, "Authorization", StringComparison.OrdinalIgnoreCase))
            {
                clone.Headers.TryAddWithoutValidation(header.Key, header.Value);
            }
        }

        clone.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);

        if (bufferedBody is not null)
        {
            clone.Content = new ByteArrayContent(bufferedBody);
            if (contentType is not null)
            {
                clone.Content.Headers.ContentType = contentType;
            }
        }

        return clone;
    }
}
