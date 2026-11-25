using System.Net;
using System.Text;

namespace Sar.Contracts.Tests;

public sealed class ClientTests
{
    private sealed class StubHandler(HttpStatusCode status, string contentType, string body) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }

        public string? RequestBody { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Request = request;
            RequestBody = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, contentType) };
        }
    }

    private static HttpClient Http(StubHandler handler) => new(handler) { BaseAddress = new Uri("http://localhost/") };

    [Fact]
    public async Task Post_sends_the_generated_request_model_and_returns_the_generated_response_model()
    {
        var handler = new StubHandler(HttpStatusCode.Created, "application/json", """
            {"participationId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02","incidentId":"0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01","displayName":"Searcher 01","state":"joined","trustLevel":"trained","isSimulated":true,"version":1}
            """);
        var client = new OperationsClient(Http(handler));

        var participation = await client.CreateSimulatedParticipationAsync(
            Guid.Parse("0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01"),
            new CreateSimulatedParticipationRequest { DisplayName = "Searcher 01", RequestId = Guid.Parse("5c1f0a52-7e41-4f0e-9a3b-6d2c8b1e4f10") });

        Assert.Equal("/v1/incidents/0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01/simulated-participations", handler.Request!.RequestUri!.PathAndQuery);
        Assert.Equal(HttpMethod.Post, handler.Request.Method);
        Assert.Contains("\"displayName\":\"Searcher 01\"", handler.RequestBody, StringComparison.Ordinal);
        Assert.Equal("joined", participation.State);
        Assert.True(participation.IsSimulated);
    }

    [Fact]
    public async Task Optional_query_parameter_is_sent_only_when_set()
    {
        var handler = new StubHandler(HttpStatusCode.OK, "application/json", """{"messages":[],"collection":{"mode":"scanning"},"configVersion":2}""");
        var client = new TelemetryClient(Http(handler));
        var id = Guid.Parse("7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02");

        _ = await client.PullDownlinkAsync(id);
        Assert.Equal("/v1/telemetry/downlink?participationId=7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02", handler.Request!.RequestUri!.PathAndQuery);

        _ = await client.PullDownlinkAsync(id, afterSeq: 5);
        Assert.EndsWith("&afterSeq=5", handler.Request.RequestUri!.PathAndQuery, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Problem_details_become_an_exception_with_the_reason_code()
    {
        var handler = new StubHandler(HttpStatusCode.Conflict, "application/problem+json", """
            {"type":"about:blank","status":409,"reasonCode":"concurrency.version-conflict","data":{"currentVersion":3}}
            """);
        var client = new OperationsClient(Http(handler));

        var error = await Assert.ThrowsAsync<SarApiException>(() =>
            client.ChangeParticipationStateAsync(Guid.NewGuid(), new ChangeParticipationStateRequest { TargetState = "scanning", ExpectedVersion = 1 }));

        Assert.Equal(HttpStatusCode.Conflict, error.Status);
        Assert.Equal("concurrency.version-conflict", error.ReasonCode);
    }

    [Fact]
    public async Task Non_problem_error_body_still_throws_with_the_status()
    {
        var client = new OperationsClient(Http(new StubHandler(HttpStatusCode.BadGateway, "text/plain", "bad gateway")));

        var error = await Assert.ThrowsAsync<SarApiException>(() =>
            client.OpenIncidentAsync(new OpenIncidentRequest { Name = "n", PrimaryReferencePoint = new LatLon { Lat = 31, Lon = 34 } }));

        Assert.Equal(HttpStatusCode.BadGateway, error.Status);
        Assert.Null(error.ReasonCode);
    }

    [Fact]
    public async Task No_content_response_returns_without_a_body()
    {
        var client = new TelemetryClient(Http(new StubHandler(HttpStatusCode.NoContent, "application/json", string.Empty)));

        await client.AcknowledgeDownlinkAsync(new DownlinkAck { ParticipationId = Guid.NewGuid(), ThroughSeq = 3 });
    }
}
