using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Contracts;

namespace Sar.Simulator.Api.Tests;

public sealed class RunTests : IClassFixture<SimulatorFactory>
{
    private static readonly Guid Exercise = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private readonly SimulatorFactory _factory;

    public RunTests(SimulatorFactory factory)
    {
        _factory = factory;
        factory.Backend.AddIncident(Exercise, "exercise");
    }

    private static StartRunRequest Request(Guid incident, int count = 3, long seed = 7) => new()
    {
        IncidentId = incident,
        Count = count,
        Seed = seed,
        Area = new RunArea { Lat = 31.77, Lon = 35.21, RadiusM = 500 },
        SamplingIntervalSec = 0.05,
        UploadIntervalSec = 0.1,
    };

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<T>(ContractJson.Options))!;

    private async Task<RunStatus> StartAsync(StartRunRequest request)
    {
        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", request, ContractJson.Options);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ReadAsync<RunStatus>(response);
    }

    private async Task<RunStatus> GetAsync(Guid runId) =>
        await ReadAsync<RunStatus>(await _factory.Controller().GetAsync($"/v1/simulator/runs/{runId:D}"));

    private static async Task WaitAsync(Func<bool> condition, string what)
    {
        for (var i = 0; i < 400; i++)
        {
            if (condition())
            {
                return;
            }

            await Task.Delay(25);
        }

        throw new TimeoutException($"Timed out waiting for {what}.");
    }

    private static Guid NewIncident(SimulatorFactory factory, string mode = "exercise")
    {
        var id = Guid.NewGuid();
        factory.Backend.AddIncident(id, mode);
        return id;
    }

    private Task<HttpResponseMessage> PostAsync(string url) => _factory.Controller().PostAsync(url, content: null);

    [Fact]
    public async Task Starting_a_run_creates_simulated_participations_in_scanning_and_uploads_through_telemetry()
    {
        var incident = NewIncident(_factory);

        var run = await StartAsync(Request(incident, count: 3));

        Assert.Equal((incident, "running", 3), (run.IncidentId, run.State, run.Searchers.Count));
        var participations = _factory.Backend.Participations().Where(p => p.IncidentId == incident).ToList();
        Assert.Equal(3, participations.Count);
        Assert.All(participations, p => Assert.Equal(("scanning", true), (p.State, p.IsSimulated)));
        await WaitAsync(() => run.Searchers.All(s => _factory.Backend.Seqs(s.ParticipationId).Count >= 3), "uploads of all searchers");
        Assert.All(run.Searchers, s => Assert.Equal(Enumerable.Range(0, _factory.Backend.Seqs(s.ParticipationId).Count).Select(i => (long)i), _factory.Backend.Seqs(s.ParticipationId)));
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task Running_the_same_persona_again_uses_a_new_source_so_that_no_report_counts_as_a_duplicate()
    {
        var sources = new List<string>();
        for (var i = 0; i < 2; i++)
        {
            var incident = NewIncident(_factory);
            var request = Request(incident, count: 1) with { Personas = [new PersonaRequest { Name = "Dana", Count = 1 }] };
            var run = await StartAsync(request);
            var participation = run.Searchers[0].ParticipationId;
            await WaitAsync(() => _factory.Backend.Seqs(participation).Count >= 1, "a first upload");
            await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
            sources.Add(_factory.Backend.RawBatches()
                .Select(body => JsonSerializer.Deserialize<LocationBatch>(body, ContractJson.Options)!)
                .First(batch => batch.ParticipationId == participation).SourceId);
        }

        Assert.All(sources, s => Assert.StartsWith("Dana-001-", s, StringComparison.Ordinal));
        Assert.NotEqual(sources[0], sources[1]);
    }

    [Fact]
    public async Task Starting_a_run_on_a_real_incident_is_rejected_and_creates_nothing()
    {
        var real = NewIncident(_factory, mode: "real");

        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", Request(real), ContractJson.Options);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode); // FR-513 AC 1
        Assert.Equal("incident.not-exercise", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reasonCode").GetString());
        Assert.DoesNotContain(_factory.Backend.Participations(), p => p.IncidentId == real);
        var runs = await ReadAsync<List<RunStatus>>(await _factory.Controller().GetAsync("/v1/simulator/runs"));
        Assert.DoesNotContain(runs, r => r.IncidentId == real);
    }

    [Fact]
    public async Task Fifty_searchers_run_in_one_incident_and_upload_in_order()
    {
        var incident = NewIncident(_factory);

        var run = await StartAsync(Request(incident, count: 50));

        Assert.Equal(50, run.Searchers.Count); // FR-513 AC 4
        Assert.Equal(50, run.Searchers.Select(s => s.ParticipationId).Distinct().Count());
        await WaitAsync(() => run.Searchers.All(s => _factory.Backend.Seqs(s.ParticipationId).Count >= 2), "uploads of 50 searchers");
        Assert.All(run.Searchers, s =>
        {
            var seqs = _factory.Backend.Seqs(s.ParticipationId);
            Assert.Equal(Enumerable.Range(0, seqs.Count).Select(i => (long)i), seqs);
        });
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task Pausing_a_searcher_stops_its_uploads_only_and_resuming_uploads_the_buffered_reports_in_order()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 2));
        var (paused, other) = (run.Searchers[0].ParticipationId, run.Searchers[1].ParticipationId);
        await WaitAsync(() => _factory.Backend.Seqs(paused).Count >= 2 && _factory.Backend.Seqs(other).Count >= 2, "first uploads");

        using var pause = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/searchers/{paused:D}/pause");
        Assert.Equal(HttpStatusCode.OK, pause.StatusCode);
        await Task.Delay(300); // an upload that was in flight lands
        var uploadedAtPause = _factory.Backend.Seqs(paused).Count;
        var otherAtPause = _factory.Backend.Seqs(other).Count;
        await WaitAsync(() => _factory.Backend.Seqs(other).Count > otherAtPause + 2, "the other searcher to go on");
        await WaitAsync(() => GetAsync(run.RunId).Result.Searchers.Single(s => s.ParticipationId == paused).BufferedReports >= 4, "reports to buffer");

        Assert.Equal(uploadedAtPause, _factory.Backend.Seqs(paused).Count); // its uploads stopped
        Assert.Equal("paused", (await GetAsync(run.RunId)).Searchers.Single(s => s.ParticipationId == paused).State);

        using var resume = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/searchers/{paused:D}/resume");
        Assert.Equal(HttpStatusCode.OK, resume.StatusCode);
        await WaitAsync(() => _factory.Backend.Seqs(paused).Count > uploadedAtPause + 3, "the buffer to upload");
        var seqs = _factory.Backend.Seqs(paused);
        Assert.Equal(Enumerable.Range(0, seqs.Count).Select(i => (long)i), seqs); // in order, nothing lost during the pause
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task Stopping_the_run_stops_the_uploads_and_checks_out_its_participations()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 4));
        await WaitAsync(() => _factory.Backend.ReportCount() > 0, "an upload");

        using var stop = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");

        Assert.Equal(HttpStatusCode.OK, stop.StatusCode);
        var status = await ReadAsync<RunStatus>(stop);
        Assert.Equal("stopped", status.State);
        Assert.All(status.Searchers, searcher => Assert.Equal("stopped", searcher.State));
        Assert.Null(status.CheckOutFailures);
        Assert.All(_factory.Backend.Participations().Where(p => p.IncidentId == incident), p => Assert.Equal("checked-out", p.State)); // FR-513
        var count = _factory.Backend.Seqs(run.Searchers[0].ParticipationId).Count;
        await Task.Delay(300);
        Assert.Equal(count, _factory.Backend.Seqs(run.Searchers[0].ParticipationId).Count);
        using var again = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
        Assert.Equal(HttpStatusCode.OK, again.StatusCode); // stopping twice changes nothing
    }

    [Fact]
    public async Task A_server_error_keeps_the_batch_buffered_and_it_is_uploaded_later_without_loss_or_reorder()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 1));
        var id = run.Searchers[0].ParticipationId;
        await WaitAsync(() => _factory.Backend.Seqs(id).Count >= 1, "the first upload");
        _factory.Backend.FailNextUploads(id, 2); // ICD-001 section 2.6: 5xx, keep the batch, retry with backoff

        await WaitAsync(() => GetAsync(run.RunId).Result.Searchers[0].ConsecutiveFailures >= 1, "a failure");
        await WaitAsync(() => GetAsync(run.RunId).Result.Searchers[0].ConsecutiveFailures == 0 && _factory.Backend.Seqs(id).Count >= 6, "recovery (backoff from 1 s)");

        var seqs = _factory.Backend.Seqs(id);
        Assert.Equal(Enumerable.Range(0, seqs.Count).Select(i => (long)i), seqs);
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task A_403_stops_collection_for_that_searcher_only()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 2));
        var (ended, other) = (run.Searchers[0].ParticipationId, run.Searchers[1].ParticipationId);
        await WaitAsync(() => _factory.Backend.Seqs(ended).Count >= 1 && _factory.Backend.Seqs(other).Count >= 1, "first uploads");
        // The participation is checked out elsewhere: the server answers participation.ended (403).
        var current = _factory.Backend.Participations().Single(p => p.ParticipationId == ended);
        using var http = new HttpClient(_factory.Backend, disposeHandler: false) { BaseAddress = new Uri("http://operations.test") };
        using var checkout = await http.PostAsJsonAsync($"/v1/participations/{ended:D}/state", new ChangeParticipationStateRequest { TargetState = "checked-out", ExpectedVersion = current.Version }, ContractJson.Options);
        Assert.True(checkout.IsSuccessStatusCode);

        await WaitAsync(() => GetAsync(run.RunId).Result.Searchers.Single(s => s.ParticipationId == ended).State == "stopped", "the searcher to stop");

        var status = await GetAsync(run.RunId);
        Assert.Equal("participation.ended", status.Searchers.Single(s => s.ParticipationId == ended).LastReasonCode);
        Assert.Equal("running", status.Searchers.Single(s => s.ParticipationId == other).State);
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task A_failure_while_creating_participations_checks_out_the_ones_created_and_reports_the_error()
    {
        var incident = NewIncident(_factory);
        _factory.Backend.FailCreateAtCall = _factory.Backend.Participations().Count + 1 + 2; // the third creation of this run fails
        await Task.Yield();

        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", Request(incident, count: 4), ContractJson.Options);
        _factory.Backend.FailCreateAtCall = null;

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.All(_factory.Backend.Participations().Where(p => p.IncidentId == incident), p => Assert.Equal("checked-out", p.State));
    }

    [Fact]
    public async Task The_same_seed_gives_the_same_tracks_and_another_seed_a_different_one()
    {
        async Task<List<(double, double)>> FirstPositionsAsync(long seed)
        {
            var run = await StartAsync(Request(NewIncident(_factory), count: 2, seed));
            await WaitAsync(() => run.Searchers.All(s => _factory.Backend.Seqs(s.ParticipationId).Count >= 3), "uploads");
            await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
            return [.. run.Searchers.OrderBy(s => s.DisplayName[^3..], StringComparer.Ordinal).Select(s => _factory.Backend.Positions(s.ParticipationId)[0])];
        }

        var a = await FirstPositionsAsync(42);
        var b = await FirstPositionsAsync(42); // same seed again: positions are equal, batch ids must not collide (the backend refuses a reused id)
        var c = await FirstPositionsAsync(43);

        Assert.Equal(a, b); // NFR-1105
        Assert.NotEqual(a, c);
    }

    [Fact]
    public async Task A_participation_created_but_not_yet_scanning_when_the_start_fails_is_checked_out_too()
    {
        var incident = NewIncident(_factory);
        _factory.Backend.FailScanningAtCall = _factory.Backend.ScanningCalls + 2; // the second transition of this run to scanning fails after its creation succeeded

        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", Request(incident, count: 3), ContractJson.Options);
        _factory.Backend.FailScanningAtCall = null;

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var created = _factory.Backend.Participations().Where(p => p.IncidentId == incident).ToList();
        Assert.NotEmpty(created);
        Assert.All(created, p => Assert.Equal("checked-out", p.State)); // none is left joined or scanning
    }

    [Fact]
    public async Task A_stop_that_could_not_check_out_everything_reports_it_and_stopping_again_finishes_the_job()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 3));
        _factory.Backend.FailNextCheckOuts(1000);

        using var first = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");

        var status = await ReadAsync<RunStatus>(first);
        Assert.Equal("stopped", status.State);
        Assert.Equal(["dependency.unavailable"], status.CheckOutFailures);
        Assert.All(_factory.Backend.Participations().Where(p => p.IncidentId == incident), p => Assert.Equal("scanning", p.State));

        _factory.Backend.FailNextCheckOuts(0);
        using var second = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");

        Assert.Null((await ReadAsync<RunStatus>(second)).CheckOutFailures);
        Assert.All(_factory.Backend.Participations().Where(p => p.IncidentId == incident), p => Assert.Equal("checked-out", p.State));
    }

    [Fact]
    public async Task A_non_retryable_400_marks_the_searcher_failed_without_retrying_forever()
    {
        _factory.Backend.FailUploadStatus = 400;
        try
        {
            var run = await StartAsync(Request(NewIncident(_factory), count: 1));

            await WaitAsync(() => GetAsync(run.RunId).Result.Searchers[0].State == "failed", "the searcher to fail");

            Assert.Equal("upload.failed", (await GetAsync(run.RunId)).Searchers[0].LastReasonCode);
            await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
        }
        finally
        {
            _factory.Backend.FailUploadStatus = null;
        }
    }

    [Fact]
    public async Task A_404_for_a_participation_telemetry_does_not_know_yet_is_retried_and_the_batch_is_kept()
    {
        _factory.Backend.FailUploadStatus = 404; // OQ-019: the participation event has not reached telemetry yet
        var run = await StartAsync(Request(NewIncident(_factory), count: 1));
        await WaitAsync(() => GetAsync(run.RunId).Result.Searchers[0].ConsecutiveFailures >= 1, "a failed attempt");
        Assert.Equal("running", (await GetAsync(run.RunId)).Searchers[0].State);

        _factory.Backend.FailUploadStatus = null;
        var id = run.Searchers[0].ParticipationId;
        await WaitAsync(() => _factory.Backend.Seqs(id).Count >= 3, "the kept batch to upload (backoff from 1 s)");

        var seqs = _factory.Backend.Seqs(id);
        Assert.Equal(Enumerable.Range(0, seqs.Count).Select(i => (long)i), seqs);
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task A_downlink_stop_ends_the_collection_of_that_searcher()
    {
        _factory.Backend.DownlinkMode = "stop"; // FR-515
        try
        {
            var run = await StartAsync(Request(NewIncident(_factory), count: 1));

            await WaitAsync(() => GetAsync(run.RunId).Result.Searchers[0].State == "stopped", "the searcher to stop");

            using var pause = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/searchers/{run.Searchers[0].ParticipationId:D}/pause");
            Assert.Equal("stopped", (await ReadAsync<RunStatus>(pause)).Searchers[0].State); // a stopped searcher is not paused again
            await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
        }
        finally
        {
            _factory.Backend.DownlinkMode = "scanning";
        }
    }

    [Fact]
    public async Task A_stop_before_telemetry_knows_the_participation_is_scanning_does_not_end_the_searcher()
    {
        _factory.Backend.StopAnswersBeforeScanning = 1; // OQ-019: the first upload meets a closed collection window
        try
        {
            var run = await StartAsync(Request(NewIncident(_factory), count: 2));
            var id = run.Searchers[0].ParticipationId;

            await WaitAsync(() => _factory.Backend.Seqs(id).Count >= 3, "uploads once the window is open");

            Assert.All((await GetAsync(run.RunId)).Searchers, s => Assert.Equal("running", s.State));
            await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
        }
        finally
        {
            _factory.Backend.StopAnswersBeforeScanning = 0;
        }
    }

    [Fact]
    public async Task More_runs_than_the_limit_are_refused()
    {
        var started = new List<Guid>();
        try
        {
            HttpResponseMessage? refused = null;
            for (var i = 0; i < 12 && refused is null; i++)
            {
                var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", Request(NewIncident(_factory), count: 1), ContractJson.Options);
                if (response.StatusCode == HttpStatusCode.Created)
                {
                    started.Add((await ReadAsync<RunStatus>(response)).RunId);
                }
                else
                {
                    refused = response;
                }
            }

            Assert.NotNull(refused);
            Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
            Assert.Equal("simulation.too-many-runs", (await refused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reasonCode").GetString());
        }
        finally
        {
            foreach (var runId in started)
            {
                await PostAsync($"/v1/simulator/runs/{runId:D}/stop");
            }
        }
    }

    [Theory]
    [InlineData(0, 400)]
    [InlineData(-1, 400)]
    [InlineData(61, 422)]
    public async Task A_bad_count_is_refused(int count, int status)
    {
        using var response = await _factory.Controller().PostAsJsonAsync("/v1/simulator/runs", Request(Exercise, count), ContractJson.Options);

        Assert.Equal(status, (int)response.StatusCode);
    }

    [Fact]
    public async Task A_malformed_body_and_unknown_runs_and_searchers_are_refused_with_reason_codes()
    {
        using var malformed = await _factory.Controller().PostAsync("/v1/simulator/runs", new StringContent("{not json", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);

        using var noRun = await _factory.Controller().GetAsync($"/v1/simulator/runs/{Guid.NewGuid():D}");
        Assert.Equal(HttpStatusCode.NotFound, noRun.StatusCode);
        Assert.Equal("simulation.run-not-found", (await noRun.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reasonCode").GetString());

        var run = await StartAsync(Request(NewIncident(_factory), count: 1));
        using var noSearcher = await PostAsync($"/v1/simulator/runs/{run.RunId:D}/searchers/{Guid.NewGuid():D}/pause");
        Assert.Equal("simulation.searcher-not-found", (await noSearcher.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reasonCode").GetString());
        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Theory]
    [InlineData(null, 401)]
    [InlineData("viewer", 403)] // holds c2.view, not simulation.manage
    public async Task The_control_api_needs_simulation_manage(string? principal, int status)
    {
        using var client = principal is null ? _factory.CreateClient() : _factory.Controller(principal);

        using var start = await client.PostAsJsonAsync("/v1/simulator/runs", Request(Exercise), ContractJson.Options);
        using var list = await client.GetAsync("/v1/simulator/runs");
        using var stop = await client.PostAsync($"/v1/simulator/runs/{Guid.NewGuid():D}/stop", content: null);

        Assert.Equal(status, (int)start.StatusCode);
        Assert.Equal(status, (int)list.StatusCode);
        Assert.Equal(status, (int)stop.StatusCode);
    }

    [Fact]
    public async Task Control_api_injections_and_participation_state_changes_work_per_searcher()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(new StartRunRequest
        {
            IncidentId = incident,
            Count = 3,
            Seed = 97,
            Area = new RunArea { Lat = 31.77, Lon = 35.21, RadiusM = 400 },
            Model = MovementModels.LaneSweep,
            LaneSpacingM = 20,
            SamplingIntervalSec = 0.05,
            UploadIntervalSec = 0.08,
        });

        var (s1, s2, s3) = (run.Searchers[0].ParticipationId, run.Searchers[1].ParticipationId, run.Searchers[2].ParticipationId);
        await WaitAsync(() => run.Searchers.All(s => _factory.Backend.Reports(s.ParticipationId).Count >= 2), "initial lane-sweep uploads");

        // 1. Degrade accuracy on searcher 1 to 75 m for 0.35 s
        using var degradeResp = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{s1:D}/degrade-accuracy",
            new DegradeAccuracyRequest { AccuracyM = 75, DurationSec = 0.35 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.OK, degradeResp.StatusCode);

        // 2. Speed burst on searcher 2 at 36 km/h (10 m/s) for 0.35 s
        using var burstResp = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{s2:D}/speed-burst",
            new SpeedBurstRequest { SpeedKmh = 36, DurationSec = 0.35 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.OK, burstResp.StatusCode);

        // 3. Jump on searcher 3 by 400 m
        using var jumpResp = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{s3:D}/jump",
            new JumpRequest { DistanceM = 400 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.OK, jumpResp.StatusCode);

        await WaitAsync(
            () => _factory.Backend.Reports(s1).Any(r => Math.Abs(r.HorizontalAccuracyM - 75.0) < 1e-4)
               && _factory.Backend.Reports(s2).Any(r => r.SpeedMps is > 9.5 and < 10.5)
               && _factory.Backend.Reports(s3).Any(r => r.SpeedMps is > 100.0),
            "injected reports to arrive");

        // Wait for burst and degraded accuracy to expire and return to normal values
        var countS1During = _factory.Backend.Reports(s1).Count;
        var countS2During = _factory.Backend.Reports(s2).Count;
        await WaitAsync(
            () => _factory.Backend.Reports(s1).Skip(countS1During).Any(r => r.HorizontalAccuracyM <= 8.0)
               && _factory.Backend.Reports(s2).Skip(countS2During).Any(r => r.SpeedMps is <= 1.6),
            "injections to expire after duration");

        // 4. Set searcher 1's participation state in operations to Paused, then back to Scanning
        using var pauseStateResp = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{s1:D}/state",
            new SetSearcherStateRequest { TargetState = "paused" },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.OK, pauseStateResp.StatusCode);
        var pausedRunStatus = await ReadAsync<RunStatus>(pauseStateResp);
        Assert.Equal("paused", pausedRunStatus.Searchers.Single(s => s.ParticipationId == s1).ParticipationState);
        Assert.Equal("paused", _factory.Backend.Participations().Single(p => p.ParticipationId == s1).State);

        await Task.Delay(150);
        var reportsWhenPaused = _factory.Backend.Reports(s1).Count;
        await Task.Delay(200);
        Assert.Equal(reportsWhenPaused, _factory.Backend.Reports(s1).Count); // no reports while participation is paused in operations

        using var scanStateResp = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{s1:D}/state",
            new SetSearcherStateRequest { State = "scanning" },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.OK, scanStateResp.StatusCode);
        Assert.Equal("scanning", _factory.Backend.Participations().Single(p => p.ParticipationId == s1).State);

        await WaitAsync(() => _factory.Backend.Reports(s1).Count > reportsWhenPaused + 2, "uploads to resume after setting participation back to scanning");

        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }

    [Fact]
    public async Task Control_api_rejects_invalid_injection_and_state_requests()
    {
        var incident = NewIncident(_factory);
        var run = await StartAsync(Request(incident, count: 1));
        var searcherId = run.Searchers[0].ParticipationId;

        using var badModel = await _factory.Controller().PostAsJsonAsync(
            "/v1/simulator/runs",
            Request(incident, count: 1) with { Model = "teleport" },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badModel.StatusCode);

        using var badSpacing = await _factory.Controller().PostAsJsonAsync(
            "/v1/simulator/runs",
            Request(incident, count: 1) with { LaneSpacingM = -5 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badSpacing.StatusCode);

        using var badBurst = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{searcherId:D}/speed-burst",
            new SpeedBurstRequest { SpeedKmh = -10, DurationSec = 5 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badBurst.StatusCode);

        using var badJump = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{searcherId:D}/jump",
            new JumpRequest { DistanceM = 0 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badJump.StatusCode);

        using var badAccuracy = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{searcherId:D}/degrade-accuracy",
            new DegradeAccuracyRequest { AccuracyM = 30, DurationSec = 0 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badAccuracy.StatusCode);

        using var badState = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{searcherId:D}/state",
            new SetSearcherStateRequest { TargetState = "checked-out" },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.BadRequest, badState.StatusCode);

        using var unknownSearcher = await _factory.Controller().PostAsJsonAsync(
            $"/v1/simulator/runs/{run.RunId:D}/searchers/{Guid.NewGuid():D}/jump",
            new JumpRequest { DistanceM = 100 },
            ContractJson.Options);
        Assert.Equal(HttpStatusCode.NotFound, unknownSearcher.StatusCode);

        await PostAsync($"/v1/simulator/runs/{run.RunId:D}/stop");
    }
}
