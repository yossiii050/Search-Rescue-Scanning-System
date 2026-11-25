using System.Net;
using System.Net.Http.Json;

namespace Sar.Contracts;

/// <summary>A non-success response of a generated client: the status and the RFC 9457 Problem Details (ADR-0004 rule 7).</summary>
public sealed class SarApiException : Exception
{
    public SarApiException(HttpStatusCode status, Problem? problem)
        : base($"Request failed with status {(int)status}, reason code {problem?.ReasonCode ?? "unknown"}.")
    {
        Status = status;
        Problem = problem;
    }

    public HttpStatusCode Status { get; }

    /// <summary>Null when the body was not Problem Details.</summary>
    public Problem? Problem { get; }

    /// <summary>The machine-readable reason code, or null when the body was not Problem Details.</summary>
    public string? ReasonCode => Problem?.ReasonCode;

    internal static async Task ThrowIfFailedAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        Problem? problem = null;
        try
        {
            problem = await response.Content.ReadFromJsonAsync<Problem>(ContractJson.Options, cancellationToken).ConfigureAwait(false);
        }
        catch (System.Text.Json.JsonException)
        {
            // Not Problem Details: report the status only.
        }

        throw new SarApiException(response.StatusCode, problem);
    }
}
