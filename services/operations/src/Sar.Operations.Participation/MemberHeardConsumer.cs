using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Participation;

/// <summary>
/// Keeps the newest position, battery, and communication status of each participation from <c>telemetry</c> events (ADR-0028 rules 1 and 2).
/// Both statements only move forward, so a redelivered or older event changes nothing.
/// </summary>
internal sealed partial class MemberHeardConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<MemberHeardConsumer> logger) : BackgroundService
{
    public const string Durable = "operations-roster";
    private const string ReportsAccepted = "sar.telemetry.reports-accepted.v1";
    private const string CommStatus = "sar.telemetry.comm-status-changed.v1";

    [LoggerMessage(Level = LogLevel.Warning, Message = "The roster consumer stopped; retrying")]
    private static partial void Stopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var options = new EventConsumerOptions("TELEMETRY", Durable, ["sar.telemetry.reports-accepted.*", "sar.telemetry.comm-status-changed.*"]) { MaxDeliver = 100 };
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                Stopped(logger, exception);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }

    internal async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (envelope.Type is not (ReportsAccepted or CommStatus))
        {
            return;
        }

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ParticipationDbContext>();
        try
        {
            if (envelope.Type == ReportsAccepted)
            {
                var data = JsonSerializer.Deserialize<ReportsAcceptedData>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("reports-accepted without data");
                var newest = data.Reports.MaxBy(r => r.DeviceTime) ?? throw new JsonException("reports-accepted without reports");
                // The newest report that carries a level: its charging state belongs to it, so an older one never suppresses the warning.
                var battery = data.Reports.Where(r => r.BatteryPct is not null).MaxBy(r => r.DeviceTime);
                await db.Database.ExecuteSqlAsync(
                    $"""
                    INSERT INTO participation.member_heard AS h (participation_id, lat, lon, accuracy_m, device_time, low_accuracy, battery_pct, is_charging)
                    VALUES ({data.ParticipationId}, {newest.Lat}, {newest.Lon}, {newest.HorizontalAccuracyM}, {newest.DeviceTime.ToUniversalTime()},
                        {newest.LowAccuracy}, {battery?.BatteryPct}, {battery?.IsCharging ?? (battery is null ? newest.IsCharging : null)})
                    ON CONFLICT (participation_id) DO UPDATE SET lat = EXCLUDED.lat, lon = EXCLUDED.lon, accuracy_m = EXCLUDED.accuracy_m, device_time = EXCLUDED.device_time,
                        low_accuracy = EXCLUDED.low_accuracy, battery_pct = COALESCE(EXCLUDED.battery_pct, h.battery_pct),
                        is_charging = CASE WHEN EXCLUDED.battery_pct IS NULL THEN COALESCE(EXCLUDED.is_charging, h.is_charging) ELSE EXCLUDED.is_charging END
                    WHERE h.device_time IS NULL OR h.device_time < EXCLUDED.device_time
                    """,
                    cancellationToken).ConfigureAwait(false);
            }
            else
            {
                var data = JsonSerializer.Deserialize<CommStatusChangedData>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("comm-status-changed without data");
                var seq = envelope.StreamSeq ?? 0;
                await db.Database.ExecuteSqlAsync(
                    $"""
                    INSERT INTO participation.member_heard AS h (participation_id, comm_status, comm_seq)
                    VALUES ({data.ParticipationId}, {data.CommStatus}, {seq})
                    ON CONFLICT (participation_id) DO UPDATE SET comm_status = EXCLUDED.comm_status, comm_seq = EXCLUDED.comm_seq
                    WHERE h.comm_seq < EXCLUDED.comm_seq
                    """,
                    cancellationToken).ConfigureAwait(false);
            }
        }
        catch (JsonException)
        {
            // An event outside the contract can never be applied: do not redeliver it.
        }
    }
}
