using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Contracts;

namespace Sar.Simulator.Api.Tests;

/// <summary>
/// The <c>operations</c> and <c>telemetry</c> APIs as the simulator sees them (ICD-004, ICD-001), in memory: participations with
/// optimistic concurrency, incident modes, and uploads checked against the participation state. Failure injection for the retry rules.
/// </summary>
public sealed class FakeBackend : HttpMessageHandler
{
    private static readonly JsonElement AreaElement = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { new[] { 35.2, 31.7 }, new[] { 35.3, 31.7 }, new[] { 35.3, 31.8 }, new[] { 35.2, 31.7 } } } });
    private readonly Lock _gate = new();
    private readonly Dictionary<Guid, string> _incidentModes = [];
    private readonly Dictionary<Guid, Participation> _participations = [];
    private readonly Dictionary<Guid, Guid> _byRequest = [];
    private readonly List<(Guid Participation, long Seq, double Lat, double Lon)> _reports = [];
    private readonly List<(Guid Participation, LocationReport Report)> _fullReports = [];
    private readonly List<string> _rawBatches = [];
    private readonly Dictionary<Guid, int> _failuresToInject = [];
    private readonly Dictionary<Guid, Guid> _batchOwners = [];
    private int _createCalls;
    private readonly List<JsonElement> _priorityEvents = [];
    private readonly List<DownlinkAck> _acks = [];
    private readonly Dictionary<Guid, List<DownlinkMessage>> _downlink = [];
    private readonly Dictionary<Guid, CreateSimulatedParticipationRequest> _createRequests = [];
    private int _downlinkPulls;
    private int _priorityFailures;

    // ---- S7-10: priority events and the downlink of a participation ----

    /// <summary>The priority events received, as sent (JSON).</summary>
    public IReadOnlyList<JsonElement> PriorityEvents() { lock (_gate) { return [.. _priorityEvents]; } }

    public IReadOnlyList<DownlinkAck> Acks() { lock (_gate) { return [.. _acks]; } }

    public int DownlinkPulls { get { lock (_gate) { return _downlinkPulls; } } }

    /// <summary>The create request of a participation (battery at join, appointments).</summary>
    public CreateSimulatedParticipationRequest? CreateRequestOf(Guid participation) { lock (_gate) { return _createRequests.GetValueOrDefault(participation); } }

    /// <summary>The next <paramref name="count"/> priority events answer 503.</summary>
    public void FailNextPriorityEvents(int count) { lock (_gate) { _priorityFailures = count; } }

    /// <summary>Puts a field notification into the participation's downlink; it is delivered with the next batch response and by pull, until acknowledged.</summary>
    public void EnqueueDownlink(Guid participation, long recipientSeq, Guid messageId, bool requiresAck)
    {
        lock (_gate)
        {
            if (!_downlink.TryGetValue(participation, out var list))
            {
                _downlink[participation] = list = [];
            }

            list.Add(new DownlinkFieldNotification
            {
                RecipientSeq = recipientSeq,
                MessageId = messageId,
                CreatedAt = DateTimeOffset.UtcNow,
                RequiresAck = requiresAck,
                Payload = new FieldNotificationPayload { Code = "task.assigned", Refs = new FieldNotificationRefs() },
            });
        }
    }

    private List<DownlinkMessage> PendingDownlink(Guid participation, long after) =>
        [.. _downlink.GetValueOrDefault(participation, []).Where(m => DownlinkSeq(m) > after).OrderBy(DownlinkSeq)];

    private static long DownlinkSeq(DownlinkMessage message) => message is DownlinkFieldNotification n ? n.RecipientSeq : 0;

    public int? FailCreateAtCall { get; set; }

    public int? FailUploadStatus { get; set; }

    /// <summary>Which transition to <c>scanning</c> (counted over all participations) answers 503.</summary>
    public int? FailScanningAtCall { get; set; }

    /// <summary>The downlink <c>collection.mode</c> the server answers with.</summary>
    public string DownlinkMode { get; set; } = "scanning";

    /// <summary>The first <c>stop</c> answers of every participation (telemetry has not seen the scanning state yet); then <see cref="DownlinkMode"/>.</summary>
    public int StopAnswersBeforeScanning { get; set; }

    private readonly Dictionary<Guid, int> _stopAnswers = [];

    private int _scanningCalls;

    public int ScanningCalls { get { lock (_gate) { return _scanningCalls; } } }
    private int _checkOutsToFail;

    /// <summary>The next <paramref name="count"/> check-outs answer 503.</summary>
    public void FailNextCheckOuts(int count) { lock (_gate) { _checkOutsToFail = count; } }

    public void AddIncident(Guid id, string mode) { lock (_gate) { _incidentModes[id] = mode; } }

    /// <summary>The next <paramref name="count"/> uploads of the participation answer 503.</summary>
    public void FailNextUploads(Guid participation, int count) { lock (_gate) { _failuresToInject[participation] = count; } }

    // ---- S6-09: teams, tasks, and the answers of the simulated field ----

    private readonly List<Team> _teams = [];
    private readonly List<IncidentTask> _tasks = [];
    private readonly List<string> _answers = [];
    private readonly Dictionary<Guid, Guid> _taskOf = [];

    /// <summary>The teams and tasks the operations snapshot shows.</summary>
    public void SetWorld(IEnumerable<Team> teams, IEnumerable<IncidentTask> tasks)
    {
        lock (_gate)
        {
            _teams.Clear();
            _teams.AddRange(teams);
            _tasks.Clear();
            _tasks.AddRange(tasks);
        }
    }

    /// <summary>The participation works on the task (what <c>operations</c> sets when an assignment is accepted).</summary>
    public void SetTask(Guid participation, Guid? task)
    {
        lock (_gate)
        {
            if (task is { } id)
            {
                _taskOf[participation] = id;
            }
            else
            {
                _taskOf.Remove(participation);
            }

            _participations[participation] = _participations[participation] with { Version = _participations[participation].Version + 1 };
        }
    }

    /// <summary>The answers received, as <c>kind:id:detail</c> lines (invitation, assignment, outcome).</summary>
    public IReadOnlyList<string> Answers() { lock (_gate) { return [.. _answers]; } }

    public void SetState(Guid participation, string state)
    {
        lock (_gate)
        {
            _participations[participation] = _participations[participation] with { State = state, Version = _participations[participation].Version + 1 };
        }
    }

    private HttpResponseMessage Snapshot(Guid incident)
    {
        var participants = _participations.Values.Where(p => p.IncidentId == incident).Select(p => new ParticipantSummary
        {
            ParticipationId = p.ParticipationId,
            DisplayName = p.DisplayName,
            State = p.State,
            TrustLevel = p.TrustLevel,
            IsSimulated = true,
            TeamId = p.TeamId,
            TaskId = _taskOf.TryGetValue(p.ParticipationId, out var task) ? task : null,
            Version = p.Version,
        }).ToList();
        return Json(HttpStatusCode.OK, new OperationsSnapshot
        {
            AsOfSeq = 1,
            Incident = new IncidentSummary
            {
                IncidentId = incident,
                Name = "Exercise",
                Mode = "exercise",
                State = "open",
                PrimaryReferencePoint = new LatLon { Lat = 31.77, Lon = 35.21 },
                SearchArea = AreaElement,
                SearchAreaShape = new SearchAreaShape { Type = "circle", RadiusM = 500 },
                Version = 1,
            },
            Participants = participants,
            Teams = [.. _teams],
            Tasks = [.. _tasks],
        });
    }

    public IReadOnlyList<Participation> Participations() { lock (_gate) { return [.. _participations.Values]; } }

    public IReadOnlyList<long> Seqs(Guid participation) { lock (_gate) { return [.. _reports.Where(r => r.Participation == participation).Select(r => r.Seq)]; } }

    public IReadOnlyList<(double Lat, double Lon)> Positions(Guid participation) { lock (_gate) { return [.. _reports.Where(r => r.Participation == participation).Select(r => (r.Lat, r.Lon))]; } }

    public IReadOnlyList<LocationReport> Reports(Guid participation) { lock (_gate) { return [.. _fullReports.Where(r => r.Participation == participation).Select(r => r.Report)]; } }

    public IReadOnlyList<string> RawBatches() { lock (_gate) { return [.. _rawBatches]; } }

    public int ReportCount() { lock (_gate) { return _reports.Count; } }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var path = request.RequestUri!.AbsolutePath;
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
        var segments = path.Trim('/').Split('/');
        lock (_gate)
        {
            if (request.Method == HttpMethod.Post && segments is ["v1", "incidents", var incident, "simulated-participations"])
            {
                return CreateParticipation(Guid.Parse(incident), JsonSerializer.Deserialize<CreateSimulatedParticipationRequest>(body!, ContractJson.Options)!);
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "participations", var participation, "state"])
            {
                return ChangeState(Guid.Parse(participation), JsonSerializer.Deserialize<ChangeParticipationStateRequest>(body!, ContractJson.Options)!);
            }

            if (request.Method == HttpMethod.Get && segments is ["v1", "c2", "incidents", var snapshotIncident, "operations-snapshot"])
            {
                return Snapshot(Guid.Parse(snapshotIncident));
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "team-invitations", var invitation, "response"])
            {
                var answer = JsonSerializer.Deserialize<RespondToInvitationRequest>(body!, ContractJson.Options)!;
                _answers.Add($"invitation:{invitation}:{(answer.Accept ? "accept" : "decline")}");
                return Json(HttpStatusCode.OK, _teams.First(team => team.Invitations.Any(i => i.InvitationId == Guid.Parse(invitation))));
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "assignments", var assignment, var action] && action is "response" or "outcome")
            {
                var task = _tasks.First(x => x.Assignments.Any(a => a.AssignmentId == Guid.Parse(assignment)));
                _answers.Add(action == "response"
                    ? $"assignment:{assignment}:{(JsonSerializer.Deserialize<RespondToAssignmentRequest>(body!, ContractJson.Options)!.Accept ? "accept" : "reject")}"
                    : $"outcome:{assignment}:{JsonSerializer.Deserialize<ReportOutcomeRequest>(body!, ContractJson.Options)!.Outcome}");
                return Json(HttpStatusCode.OK, task);
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "telemetry", "priority-events"])
            {
                if (_priorityFailures > 0)
                {
                    _priorityFailures--;
                    return Problem(HttpStatusCode.ServiceUnavailable, "dependency.unavailable");
                }

                var element = JsonDocument.Parse(body!).RootElement.Clone();
                var eventId = element.GetProperty("eventId").GetGuid();
                if (!_priorityEvents.Any(e => e.GetProperty("eventId").GetGuid() == eventId))
                {
                    _priorityEvents.Add(element); // an event id is idempotent (NFR-303)
                }

                return Json(HttpStatusCode.Accepted, new PriorityEventResult { EventId = eventId, ReceivedAt = DateTimeOffset.UtcNow, Status = "accepted" });
            }

            if (request.Method == HttpMethod.Get && segments is ["v1", "telemetry", "downlink"])
            {
                _downlinkPulls++;
                var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
                var id = Guid.Parse(query["participationId"]!);
                var after = long.TryParse(query["afterSeq"], out var parsed) ? parsed : 0;
                return Json(HttpStatusCode.OK, new Downlink { Messages = PendingDownlink(id, after), Collection = new DownlinkCollection { Mode = "scanning" }, ConfigVersion = 1 });
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "telemetry", "downlink", "ack"])
            {
                _acks.Add(JsonSerializer.Deserialize<DownlinkAck>(body!, ContractJson.Options)!);
                return new HttpResponseMessage(HttpStatusCode.NoContent);
            }

            if (request.Method == HttpMethod.Post && segments is ["v1", "telemetry", "batches"])
            {
                _rawBatches.Add(body!);
                return Upload(JsonSerializer.Deserialize<LocationBatch>(body!, ContractJson.Options)!);
            }
        }

        return Problem(HttpStatusCode.NotFound, "request.not-found");
    }

    private HttpResponseMessage CreateParticipation(Guid incident, CreateSimulatedParticipationRequest request)
    {
        _createCalls++;
        if (FailCreateAtCall == _createCalls)
        {
            return Problem(HttpStatusCode.ServiceUnavailable, "dependency.unavailable");
        }

        if (!_incidentModes.TryGetValue(incident, out var mode))
        {
            return Problem(HttpStatusCode.NotFound, "incident.not-found");
        }

        if (mode != "exercise")
        {
            return Problem(HttpStatusCode.UnprocessableEntity, "incident.not-exercise");
        }

        if (_byRequest.TryGetValue(request.RequestId, out var existing))
        {
            return Json(HttpStatusCode.Created, _participations[existing]);
        }

        var participation = new Participation
        {
            ParticipationId = Guid.NewGuid(),
            IncidentId = incident,
            DisplayName = request.DisplayName,
            State = request.TrustLevel == "casual" ? "pending-approval" : "joined",
            TrustLevel = request.TrustLevel ?? "trained",
            Qualifications = request.Qualifications,
            IsSimulated = true,
            Version = 1,
        };
        _participations[participation.ParticipationId] = participation;
        _createRequests[participation.ParticipationId] = request;
        _byRequest[request.RequestId] = participation.ParticipationId;
        return Json(HttpStatusCode.Created, participation);
    }

    private HttpResponseMessage ChangeState(Guid id, ChangeParticipationStateRequest request)
    {
        if (!_participations.TryGetValue(id, out var current))
        {
            return Problem(HttpStatusCode.NotFound, "participation.not-found");
        }

        if (request.TargetState == "scanning" && FailScanningAtCall == ++_scanningCalls)
        {
            return Problem(HttpStatusCode.ServiceUnavailable, "dependency.unavailable");
        }

        if (request.TargetState == "checked-out" && _checkOutsToFail > 0)
        {
            _checkOutsToFail--;
            return Problem(HttpStatusCode.ServiceUnavailable, "dependency.unavailable");
        }

        if (current.Version != request.ExpectedVersion)
        {
            return Problem(HttpStatusCode.Conflict, "concurrency.version-conflict", new { currentVersion = current.Version });
        }

        if (current.State == "checked-out")
        {
            return Problem(HttpStatusCode.UnprocessableEntity, "state.transition-not-allowed");
        }

        var updated = current with { State = request.TargetState, Version = current.Version + 1 };
        _participations[id] = updated;
        return Json(HttpStatusCode.OK, updated);
    }

    private HttpResponseMessage Upload(LocationBatch batch)
    {
        if (FailUploadStatus is { } status)
        {
            return Problem((HttpStatusCode)status, "upload.failed");
        }

        if (_failuresToInject.TryGetValue(batch.ParticipationId, out var left) && left > 0)
        {
            _failuresToInject[batch.ParticipationId] = left - 1;
            return Problem(HttpStatusCode.ServiceUnavailable, "dependency.unavailable");
        }

        if (!_participations.TryGetValue(batch.ParticipationId, out var participation))
        {
            return Problem(HttpStatusCode.NotFound, "participation.not-found");
        }

        // ICD-001: a batch id belongs to one participation; reusing it for another is refused.
        if (_batchOwners.TryGetValue(batch.BatchId, out var owner) && owner != batch.ParticipationId)
        {
            return Problem(HttpStatusCode.Conflict, "batch.id-conflict");
        }

        _batchOwners[batch.BatchId] = batch.ParticipationId;

        if (participation.State == "checked-out")
        {
            return Problem(HttpStatusCode.Forbidden, "participation.ended");
        }

        if (participation.State != "scanning")
        {
            return Json(HttpStatusCode.OK, new BatchResult
            {
                BatchId = batch.BatchId,
                AcceptedCount = 0,
                DuplicateCount = 0,
                Rejected = [.. batch.Reports.Select(r => new RejectedReport { Seq = r.Seq, ReasonCode = "report.outside-collection-window" })],
                ServerTime = DateTimeOffset.UtcNow,
                Downlink = new Downlink { Messages = [], Collection = new DownlinkCollection { Mode = "stop" }, ConfigVersion = 1 },
            });
        }

        if (StopAnswersBeforeScanning > 0 && _stopAnswers.GetValueOrDefault(batch.ParticipationId) < StopAnswersBeforeScanning)
        {
            _stopAnswers[batch.ParticipationId] = _stopAnswers.GetValueOrDefault(batch.ParticipationId) + 1;
            return Json(HttpStatusCode.OK, new BatchResult
            {
                BatchId = batch.BatchId,
                AcceptedCount = 0, // the window is closed: nothing is stored
                DuplicateCount = 0,
                Rejected = [],
                ServerTime = DateTimeOffset.UtcNow,
                Downlink = new Downlink { Messages = [], Collection = new DownlinkCollection { Mode = "stop" }, ConfigVersion = 1 },
            });
        }

        foreach (var report in batch.Reports)
        {
            _reports.Add((batch.ParticipationId, report.Seq, report.Lat, report.Lon));
            _fullReports.Add((batch.ParticipationId, report));
        }

        return Json(HttpStatusCode.OK, new BatchResult
        {
            BatchId = batch.BatchId,
            AcceptedCount = batch.Reports.Count,
            DuplicateCount = 0,
            Rejected = [],
            ServerTime = DateTimeOffset.UtcNow,
            Downlink = new Downlink { Messages = PendingDownlink(batch.ParticipationId, _acks.Where(a => a.ParticipationId == batch.ParticipationId).Select(a => a.ThroughSeq).DefaultIfEmpty(0).Max()), Collection = new DownlinkCollection { Mode = DownlinkMode }, ConfigVersion = 1 },
        });
    }

    private static HttpResponseMessage Json<T>(HttpStatusCode status, T value) =>
        new(status) { Content = JsonContent.Create(value, options: ContractJson.Options) };

    private static HttpResponseMessage Problem(HttpStatusCode status, string reasonCode, object? data = null) =>
        new(status)
        {
            Content = new StringContent(
                JsonSerializer.Serialize(new { type = "about:blank", status = (int)status, reasonCode, data }, ContractJson.Options),
                System.Text.Encoding.UTF8,
                "application/problem+json"),
        };
}
