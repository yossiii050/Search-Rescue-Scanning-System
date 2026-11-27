using System.Diagnostics;
using NetTopologySuite.Operation.Union;
using Xunit.Abstractions;
using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>S5-00 (#172): engine cost of one processing cycle at 50 searchers (NFR-105), run buffering against the previous per-segment capsules.</summary>
public class CycleCostBenchmark(ITestOutputHelper output)
{
    [Fact]
    public void One_cycle_at_50_searchers_recomputes_every_dirty_bucket_well_inside_the_budget()
    {
        const int bucketSeconds = 60;
        var searchers = Enumerable.Range(0, 50).Select(i => (Id: Guid.NewGuid(), Analysis: Analyze(
            Enumerable.Range(0, 60).Select(k => Point(k, k * 1.4, i * 25.0 + (Math.Sin(k / 5.0) * 4), seq: k)).ToList()))).ToList();

        // Warm up the JIT, then measure.
        foreach (var s in searchers.Take(3))
        {
            CoverageItems.Build(s.Id, s.Analysis, bucketSeconds);
        }

        var sequential = Stopwatch.StartNew();
        var items = searchers.Select(s => CoverageItems.Build(s.Id, s.Analysis, bucketSeconds)).ToList();
        sequential.Stop();

        var parallel = Stopwatch.StartNew();
        var results = new IReadOnlyList<EngineItem>[searchers.Count];
        Parallel.For(0, searchers.Count, new ParallelOptions { MaxDegreeOfParallelism = 8 }, i => results[i] = CoverageItems.Build(searchers[i].Id, searchers[i].Analysis, bucketSeconds));
        parallel.Stop();

        var legacy = Stopwatch.StartNew();
        foreach (var s in searchers)
        {
            var capsules = s.Analysis.Segments.Where(x => x.Status == SegmentStatus.Coverage && x.LengthM > 0)
                .Select(x => new NetTopologySuite.Geometries.GeometryFactory()
                    .CreateLineString([new NetTopologySuite.Geometries.Coordinate(x.From.X, x.From.Y), new NetTopologySuite.Geometries.Coordinate(x.To.X, x.To.Y)])
                    .Buffer(x.SweepWidthM / 2.0, CoverageItems.QuadrantSegments)).ToList();
            UnaryUnionOp.Union(capsules);
        }

        legacy.Stop();
        output.WriteLine($"50 searchers x 60 s: per-segment capsules {legacy.ElapsedMilliseconds} ms; runs sequential {sequential.ElapsedMilliseconds} ms; runs parallel {parallel.ElapsedMilliseconds} ms ({Environment.ProcessorCount} cores)");

        Assert.Equal(items.Sum(i => i.Count), results.Sum(i => i.Count));
        Assert.True(sequential.ElapsedMilliseconds < 1000, $"sequential {sequential.ElapsedMilliseconds} ms");
    }
}
