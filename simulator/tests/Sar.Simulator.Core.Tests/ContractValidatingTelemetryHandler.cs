using System.Net;
using System.Text;
using System.Text.Json;
using Sar.Contracts;

namespace Sar.Simulator.Core.Tests;

/// <summary>
/// In-process contract mock of POST /v1/telemetry/batches (ICD-001 / telemetry.v1.yaml).
/// Validates every uploaded batch against location.schema.json#/$defs/LocationBatch and tracks
/// idempotency (batchId) and per-source deduplication ((sourceId, seq)).
/// </summary>
public sealed class ContractValidatingTelemetryHandler : HttpMessageHandler
{
    private readonly LocationBatchSchemaValidator _validator;
    private readonly TimeProvider _timeProvider;
    private readonly Dictionary<Guid, BatchResult> _resultsByBatchId = [];
    private readonly HashSet<(string SourceId, long Seq)> _seenReports = [];
    private readonly List<RecordedBatch> _recordedBatches = [];
    private readonly List<string> _schemaErrors = [];
    private readonly List<Guid> _attemptedBatchIds = [];
    private readonly Queue<HttpStatusCode> _injectedFailures = [];

    public ContractValidatingTelemetryHandler(LocationBatchSchemaValidator validator, TimeProvider timeProvider)
    {
        _validator = validator;
        _timeProvider = timeProvider;
    }

    public IReadOnlyList<RecordedBatch> RecordedBatches => _recordedBatches;

    public IReadOnlyList<string> SchemaErrors => _schemaErrors;

    public IReadOnlyList<Guid> AttemptedBatchIds => _attemptedBatchIds;

    public Func<LocationBatch, Downlink>? DownlinkFactory { get; set; }

    public void EnqueueFailure(HttpStatusCode statusCode) => _injectedFailures.Enqueue(statusCode);

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        if (request.Method != HttpMethod.Post ||
            !string.Equals(request.RequestUri?.AbsolutePath, "/v1/telemetry/batches", StringComparison.Ordinal))
        {
            return CreateProblemResponse(HttpStatusCode.NotFound, "route.not-found");
        }

        var rawJson = request.Content is null
            ? string.Empty
            : await request.Content.ReadAsStringAsync(cancellationToken);

        var validation = _validator.ValidateLocationBatch(rawJson);
        if (!validation.IsValid)
        {
            _schemaErrors.AddRange(validation.Errors);
            return CreateProblemResponse(HttpStatusCode.BadRequest, "batch.schema-invalid");
        }

        var batch = JsonSerializer.Deserialize<LocationBatch>(rawJson, ContractJson.Options);
        if (batch is null)
        {
            _schemaErrors.Add("Failed to deserialize validated LocationBatch.");
            return CreateProblemResponse(HttpStatusCode.BadRequest, "batch.schema-invalid");
        }

        _attemptedBatchIds.Add(batch.BatchId);

        if (_injectedFailures.Count > 0)
        {
            var status = _injectedFailures.Dequeue();
            return CreateProblemResponse(status, "service.unavailable");
        }

        // ICD-001 section 2.1: reports must have strictly ascending seq within a batch.
        for (var i = 1; i < batch.Reports.Count; i++)
        {
            if (batch.Reports[i].Seq <= batch.Reports[i - 1].Seq)
            {
                _schemaErrors.Add(
                    $"Batch {batch.BatchId} reports are not in strictly ascending seq order: {batch.Reports[i - 1].Seq} -> {batch.Reports[i].Seq}.");
                return CreateProblemResponse(HttpStatusCode.BadRequest, "batch.schema-invalid");
            }
        }

        _recordedBatches.Add(new RecordedBatch(rawJson, batch));

        if (_resultsByBatchId.TryGetValue(batch.BatchId, out var existing))
        {
            return CreateBatchResultResponse(existing);
        }

        var accepted = 0;
        var duplicates = 0;
        foreach (var report in batch.Reports)
        {
            if (_seenReports.Add((batch.SourceId, report.Seq)))
            {
                accepted++;
            }
            else
            {
                duplicates++;
            }
        }

        var downlink = DownlinkFactory?.Invoke(batch) ?? new Downlink
        {
            Messages = [],
            Collection = new DownlinkCollection { Mode = "scanning" },
            ConfigVersion = 1,
        };

        var result = new BatchResult
        {
            BatchId = batch.BatchId,
            AcceptedCount = accepted,
            DuplicateCount = duplicates,
            Rejected = [],
            ServerTime = _timeProvider.GetUtcNow(),
            Downlink = downlink,
        };

        _resultsByBatchId[batch.BatchId] = result;
        return CreateBatchResultResponse(result);
    }

    private HttpResponseMessage CreateBatchResultResponse(BatchResult result)
    {
        var json = JsonSerializer.Serialize(result, ContractJson.Options);
        var responseValidation = _validator.ValidateBatchResult(json);
        if (!responseValidation.IsValid)
        {
            throw new InvalidOperationException(
                $"Mock BatchResult violated schema: {string.Join("; ", responseValidation.Errors)}");
        }

        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
    }

    private static HttpResponseMessage CreateProblemResponse(HttpStatusCode status, string reasonCode)
    {
        var problem = new Problem
        {
            Type = "about:blank",
            Status = (int)status,
            ReasonCode = reasonCode,
        };
        var json = JsonSerializer.Serialize(problem, ContractJson.Options);
        return new HttpResponseMessage(status)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/problem+json"),
        };
    }

    public sealed record RecordedBatch(string RawJson, LocationBatch Batch);
}
