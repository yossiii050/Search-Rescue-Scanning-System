namespace Sar.Simulator.Core.Tests;

public sealed class LocationBatchSchemaValidatorTests
{
    private readonly LocationBatchSchemaValidator _validator = new();

    public static IEnumerable<object[]> ValidLocationBatchExamples() =>
        Directory.GetFiles(LocationBatchSchemaValidator.FindContractsDirectory("examples"), "location.LocationBatch.*.json")
            .Where(f => !f.EndsWith(".invalid.json", StringComparison.Ordinal))
            .Select(f => new object[] { Path.GetFileName(f) });

    public static IEnumerable<object[]> InvalidLocationBatchExamples() =>
        Directory.GetFiles(LocationBatchSchemaValidator.FindContractsDirectory("examples"), "location.LocationBatch.*.invalid.json")
            .Select(f => new object[] { Path.GetFileName(f) });

    [Theory]
    [MemberData(nameof(ValidLocationBatchExamples))]
    public void Accepts_valid_location_batch_contract_examples(string fileName)
    {
        var json = File.ReadAllText(Path.Combine(LocationBatchSchemaValidator.FindContractsDirectory("examples"), fileName));

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.True(outcome.IsValid, $"{fileName} failed validation: {string.Join("; ", outcome.Errors)}");
    }

    [Theory]
    [MemberData(nameof(InvalidLocationBatchExamples))]
    public void Rejects_invalid_location_batch_contract_examples(string fileName)
    {
        var json = File.ReadAllText(Path.Combine(LocationBatchSchemaValidator.FindContractsDirectory("examples"), fileName));

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.False(outcome.IsValid, $"{fileName} was expected to fail validation but passed.");
        Assert.NotEmpty(outcome.Errors);
    }

    [Fact]
    public void Rejects_batch_with_empty_reports_array()
    {
        const string json = """
            {
              "batchId": "3c9a1b7e-6d2f-4a8c-9e10-5b6c7d8e9f04",
              "participationId": "7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02",
              "sourceId": "sim-0001",
              "sourceType": "simulator",
              "precisionClass": "simulated",
              "sentAt": "2026-11-25T08:15:40.000Z",
              "reports": []
            }
            """;

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.False(outcome.IsValid);
    }

    [Fact]
    public void Rejects_batch_with_out_of_range_latitude_or_non_positive_accuracy()
    {
        const string json = """
            {
              "batchId": "3c9a1b7e-6d2f-4a8c-9e10-5b6c7d8e9f04",
              "participationId": "7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02",
              "sourceId": "sim-0001",
              "sourceType": "simulator",
              "precisionClass": "simulated",
              "sentAt": "2026-11-25T08:15:40.000Z",
              "reports": [
                {
                  "seq": 0,
                  "deviceTime": "2026-11-25T08:15:30.000Z",
                  "lat": 91.0,
                  "lon": 34.9506,
                  "horizontalAccuracyM": 0
                }
              ]
            }
            """;

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.False(outcome.IsValid);
    }

    [Fact]
    public void Rejects_batch_with_invalid_uuid_format()
    {
        const string json = """
            {
              "batchId": "not-a-uuid",
              "participationId": "7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02",
              "sourceId": "sim-0001",
              "sourceType": "simulator",
              "precisionClass": "simulated",
              "sentAt": "2026-11-25T08:15:40.000Z",
              "reports": [
                {
                  "seq": 0,
                  "deviceTime": "2026-11-25T08:15:30.000Z",
                  "lat": 31.0107,
                  "lon": 34.9506,
                  "horizontalAccuracyM": 5.0
                }
              ]
            }
            """;

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.False(outcome.IsValid);
    }

    [Fact]
    public void Rejects_batch_with_invalid_timestamp_format()
    {
        const string json = """
            {
              "batchId": "3c9a1b7e-6d2f-4a8c-9e10-5b6c7d8e9f04",
              "participationId": "7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02",
              "sourceId": "sim-0001",
              "sourceType": "simulator",
              "precisionClass": "simulated",
              "sentAt": "not-a-timestamp",
              "reports": [
                {
                  "seq": 0,
                  "deviceTime": "2026-11-25T08:15:30.000Z",
                  "lat": 31.0107,
                  "lon": 34.9506,
                  "horizontalAccuracyM": 5.0
                }
              ]
            }
            """;

        var outcome = _validator.ValidateLocationBatch(json);

        Assert.False(outcome.IsValid);
    }
}
