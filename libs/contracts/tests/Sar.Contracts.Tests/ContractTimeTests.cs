using System.Text.Json;

namespace Sar.Contracts.Tests;

/// <summary>S2-04 AC 3: lenient input, strict output (OQ-007; reference tests in tools/contract-checks/test/time.test.js).</summary>
public sealed class ContractTimeTests
{
    private sealed record Holder
    {
        [System.Text.Json.Serialization.JsonConverter(typeof(ContractTimeConverter))]
        public required DateTimeOffset At { get; init; }

        [System.Text.Json.Serialization.JsonConverter(typeof(ContractTimeConverter))]
        public DateTimeOffset? Maybe { get; init; }
    }

    private static string RoundTrip(string input) =>
        JsonDocument.Parse(JsonSerializer.Serialize(
            JsonSerializer.Deserialize<Holder>($$"""{"At":"{{input}}"}""", ContractJson.Options), ContractJson.Options))
            .RootElement.GetProperty("at").GetString()!;

    [Theory]
    [InlineData("2026-11-25T08:15:30.1234567+00:00", "2026-11-25T08:15:30.123Z")]
    [InlineData("2026-11-25T10:15:30.1999999+02:00", "2026-11-25T08:15:30.199Z")]
    [InlineData("2026-11-25T08:15:30Z", "2026-11-25T08:15:30.000Z")]
    [InlineData("2026-11-25T08:15:30.5z", "2026-11-25T08:15:30.500Z")]
    [InlineData("2026-11-25T08:15:30.123-05:30", "2026-11-25T13:45:30.123Z")]
    [InlineData("2026-12-31T23:59:60Z", "2027-01-01T00:00:00.000Z")]
    public void Lenient_input_is_normalized_to_utc_milliseconds(string input, string expected) =>
        Assert.Equal(expected, RoundTrip(input));

    [Theory]
    [InlineData("2026-13-25T08:15:30Z")]
    [InlineData("2026-02-30T08:15:30Z")]
    [InlineData("2026-11-25T25:15:30Z")]
    [InlineData("2026-11-25T08:15:30+99:99")]
    [InlineData("2026-11-25T08:15:30")]
    [InlineData("not a time")]
    public void Invalid_input_is_rejected_not_rolled_over(string input) =>
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<Holder>($$"""{"At":"{{input}}"}""", ContractJson.Options));

    [Fact]
    public void Optional_time_is_omitted_when_absent_and_normalized_when_present()
    {
        var model = JsonSerializer.Deserialize<Holder>("""{"At":"2026-11-25T08:15:30Z","Maybe":"2026-11-25T08:15:30.9999999+00:00"}""", ContractJson.Options)!;

        Assert.Equal("2026-11-25T08:15:30.999Z", ContractTimeConverter.Format(model.Maybe!.Value));
    }
}
