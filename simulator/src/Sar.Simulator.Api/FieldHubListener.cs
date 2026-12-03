using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Logging;
using Sar.Contracts;

namespace Sar.Simulator.Api;

/// <summary>
/// Receives the pushed downlink of the run's simulated participations over <c>/hubs/field</c> (ICD-001 section 4.4, S7-10): it subscribes each participation and puts every
/// pushed message into that searcher's inbox, where a message that also arrives with a batch response or by pull is processed once, by <c>recipientSeq</c>. The hub is a
/// shortcut, not a guarantee (ICD-004 section 2.13): a missed push is recovered by the next pull, so a connection that cannot be made or is lost is not an error of the run.
/// </summary>
internal sealed partial class FieldHubListener(Uri hubUrl, ClientCredentialsTokenProvider tokens, SimulationRun run, ILogger logger)
{
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await using var connection = new HubConnectionBuilder()
            .WithUrl(hubUrl, options => options.AccessTokenProvider = async () => await tokens.GetTokenAsync(CancellationToken.None).ConfigureAwait(false))
            .WithAutomaticReconnect()
            .Build();
        connection.On<Guid, JsonElement>("onDownlink", HandlePush);
        connection.Reconnected += _ => SubscribeAllAsync(connection, cancellationToken);
        try
        {
            await connection.StartAsync(cancellationToken).ConfigureAwait(false);
            await SubscribeAllAsync(connection, cancellationToken).ConfigureAwait(false);
            await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // the run was stopped
        }
        catch (Exception error) when (error is HttpRequestException or HubException or InvalidOperationException or IOException)
        {
            LogUnavailable(error, run.RunId); // the pull and the batch responses still deliver
        }
    }

    /// <summary>One pushed message: kept for the searcher it is for, once. A message that cannot be read or is for another run is dropped (the pull has it).</summary>
    internal void HandlePush(Guid participationId, JsonElement message)
    {
        var worker = run.Worker(participationId);
        if (worker is null)
        {
            return;
        }

        try
        {
            if (message.Deserialize<DownlinkMessage>(ContractJson.Options) is { } parsed)
            {
                worker.Source.Inbox.Accept([parsed]);
            }
        }
        catch (JsonException)
        {
            LogUnreadable(run.RunId, participationId);
        }
    }

    private async Task SubscribeAllAsync(HubConnection connection, CancellationToken cancellationToken)
    {
        foreach (var worker in run.Workers)
        {
            try
            {
                await connection.InvokeAsync<JsonElement>("SubscribeParticipation", worker.ParticipationId, cancellationToken).ConfigureAwait(false);
            }
            catch (HubException error)
            {
                LogRefused(run.RunId, worker.ParticipationId, error.Message);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Run {RunId}: the field hub is not available; the downlink comes by batch responses and pull")]
    private partial void LogUnavailable(Exception error, Guid runId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Run {RunId}: a pushed downlink message for {ParticipationId} could not be read")]
    private partial void LogUnreadable(Guid runId, Guid participationId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Run {RunId}: the field hub refused the subscription of {ParticipationId}: {Reason}")]
    private partial void LogRefused(Guid runId, Guid participationId, string reason);
}
