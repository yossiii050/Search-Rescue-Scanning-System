namespace Sar.Simulator.Core.Tests;

public sealed class SeededRandomSourceTests
{
    [Fact]
    public void Same_seed_produces_identical_doubles_bytes_and_guids()
    {
        var first = new SeededRandomSource(987654321L);
        var second = new SeededRandomSource(987654321L);

        for (var i = 0; i < 50; i++)
        {
            Assert.Equal(first.NextDouble(), second.NextDouble());
            Assert.Equal(first.NextDouble(-10.0, 25.0), second.NextDouble(-10.0, 25.0));
            Assert.Equal(first.NextGuid(), second.NextGuid());
        }
    }

    [Fact]
    public void Different_seeds_produce_different_sequences()
    {
        var first = new SeededRandomSource(1);
        var second = new SeededRandomSource(2);

        var anyDifferent = Enumerable.Range(0, 10).Any(_ => first.NextDouble() != second.NextDouble());

        Assert.True(anyDifferent);
        Assert.NotEqual(first.NextGuid(), second.NextGuid());
    }

    [Fact]
    public void NextGuid_sets_rfc4122_version_4_and_variant_bits()
    {
        var random = new SeededRandomSource(42);

        for (var i = 0; i < 20; i++)
        {
            var guid = random.NextGuid();
            var formatted = guid.ToString("D");

            // Version 4 UUID has '4' at index 14 and variant [89ab] at index 19.
            Assert.Equal('4', formatted[14]);
            Assert.Contains(formatted[19], "89ab");
        }
    }

    [Fact]
    public void Fork_creates_reproducible_independent_streams()
    {
        var parentA = new SeededRandomSource(77);
        var parentB = new SeededRandomSource(77);

        var childA1 = parentA.Fork();
        var childA2 = parentA.Fork();
        var childB1 = parentB.Fork();
        var childB2 = parentB.Fork();

        Assert.Equal(childA1.NextGuid(), childB1.NextGuid());
        Assert.Equal(childA2.NextGuid(), childB2.NextGuid());
        Assert.NotEqual(childA1.NextGuid(), childA2.NextGuid());
    }

    [Fact]
    public void NextDouble_rejects_invalid_ranges()
    {
        var random = new SeededRandomSource(1);

        Assert.Throws<ArgumentOutOfRangeException>(() => random.NextDouble(5.0, 4.0));
        Assert.Throws<ArgumentOutOfRangeException>(() => random.NextDouble(double.NaN, 1.0));
        Assert.Throws<ArgumentOutOfRangeException>(() => random.NextDouble(0.0, double.PositiveInfinity));
    }
}
