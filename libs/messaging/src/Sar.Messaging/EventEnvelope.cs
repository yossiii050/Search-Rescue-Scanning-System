using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Sar.Messaging;

/// <summary>
/// CloudEvents attribute model of every bus event (ADR-0004 rule 2, ICD-003 section 1). The payload stays
/// raw JSON here; services map it to the generated data types of <c>libs/contracts</c>.
/// </summary>
public sealed record EventEnvelope
{
    /// <summary>Unique event id. Also the <c>Nats-Msg-Id</c> header: JetStream drops a second publish with the same id.</summary>
    [JsonPropertyName("id")]
    public required Guid Id { get; init; }

    /// <summary>For example <c>sar.telemetry.reports-accepted.v1</c>: <c>sar.&lt;domain&gt;.&lt;event-name&gt;.v&lt;major&gt;</c>.</summary>
    [JsonPropertyName("type")]
    public required string Type { get; init; }

    /// <summary>Producing service, for example <c>telemetry</c>.</summary>
    [JsonPropertyName("source")]
    public required string Source { get; init; }

    /// <summary>Production time, UTC.</summary>
    [JsonPropertyName("time")]
    [JsonConverter(typeof(StrictTimeConverter))]
    public required DateTimeOffset Time { get; init; }

    [JsonPropertyName("specversion")]
    public string SpecVersion { get; init; } = "1.0";

    /// <summary>
    /// The incident the event belongs to. <see cref="Guid.Empty"/> (omitted on the wire) only for events that have no incident:
    /// the <c>sar.identity.*</c> events (ICD-005 section 2.1). Every other event requires it (checked when the event is published and consumed).
    /// </summary>
    [JsonPropertyName("incidentid")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public Guid IncidentId { get; init; }

    /// <summary>Per (incident, live stream) sequence of ICD-002, where applicable.</summary>
    [JsonPropertyName("streamseq")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? StreamSeq { get; init; }

    [JsonPropertyName("data")]
    public required JsonElement Data { get; init; }

    /// <summary>Serializer options of the envelope on the bus and in the outbox.</summary>
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class StrictTimeConverter : JsonConverter<DateTimeOffset>
    {
        public override DateTimeOffset Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
            DateTimeOffset.TryParse(reader.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var value)
                ? value
                : throw new JsonException("The event time is not a valid RFC 3339 date-time.");

        public override void Write(Utf8JsonWriter writer, DateTimeOffset value, JsonSerializerOptions options) =>
            writer.WriteStringValue(value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture));
    }
}
