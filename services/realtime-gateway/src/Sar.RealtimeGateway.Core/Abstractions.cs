using Sar.Contracts;

namespace Sar.RealtimeGateway.Core;

/// <summary>Where finished live messages go: the C2 group of the incident (ICD-002 section 2). Implemented by the hub adapter.</summary>
public interface ILiveMessageSink
{
    /// <summary>Delivers <paramref name="message"/> to every C2 connection subscribed to the incident of the message.</summary>
    ValueTask SendAsync(AnyLiveMessage message, CancellationToken cancellationToken);
}

/// <summary>The incidents that have at least one subscribed C2 connection. The gateway keeps no other state about clients (ADR-0005).</summary>
public interface ISubscriptionRegistry
{
    IReadOnlyCollection<Guid> SubscribedIncidents();
}

/// <summary>Names of the live streams (ICD-002 section 1).</summary>
public static class LiveStreams
{
    public const string Telemetry = "telemetry";
    public const string Coverage = "coverage";
    public const string Operations = "operations";
    public const string Control = "control";
}

/// <summary>Reason codes of <c>stream.resync-required.v1</c>.</summary>
public static class ResyncReasons
{
    /// <summary>A producer sequence was skipped, or the gateway's consumer was (re)started and events may have been missed.</summary>
    public const string GapDetected = "stream.gap-detected";
}
