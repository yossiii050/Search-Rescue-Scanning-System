using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;

namespace Sar.Hosting.Tests;

public sealed class ValidatedOptionsTests
{
    private sealed class SampleOptions
    {
        [Required]
        public string? Greeting { get; set; }

        [Range(1, 100)]
        public int Count { get; set; } = 1;
    }

    [Fact]
    public async Task Missing_required_configuration_fails_startup_and_names_the_key()
    {
        await using var app = TestApp.Create(b => b.Services.AddValidatedOptions<SampleOptions>("Sar:Sample"));

        var error = await Assert.ThrowsAsync<OptionsValidationException>(() => app.StartAsync());

        Assert.Contains("Sar:Sample:Greeting", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Out_of_range_value_fails_startup_and_names_the_key()
    {
        var configuration = new Dictionary<string, string?> { ["Sar:Sample:Greeting"] = "hi", ["Sar:Sample:Count"] = "500" };
        await using var app = TestApp.Create(b => b.Services.AddValidatedOptions<SampleOptions>("Sar:Sample"), configuration: configuration);

        var error = await Assert.ThrowsAsync<OptionsValidationException>(() => app.StartAsync());

        Assert.Contains("Sar:Sample:Count", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Valid_configuration_starts()
    {
        var configuration = new Dictionary<string, string?> { ["Sar:Sample:Greeting"] = "hi" };
        await using var app = TestApp.Create(b => b.Services.AddValidatedOptions<SampleOptions>("Sar:Sample"), configuration: configuration);

        await app.StartAsync();
        await app.StopAsync();
    }
}
