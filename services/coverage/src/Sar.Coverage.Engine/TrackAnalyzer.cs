namespace Sar.Coverage.Engine;

/// <summary>
/// Assigns point statuses and segment statuses to the points of one participation (ADR-0018 rules 2 to 5).
/// The result is a pure function of the set of points, the collection windows, and the settings history:
/// the arrival order never matters (rule 9, FR-607).
/// </summary>
public static class TrackAnalyzer
{
    public static TrackAnalysis Analyze(
        IEnumerable<TrackPointInput> points,
        IReadOnlyList<CollectionWindow> windows,
        CoverageSettingsHistory history,
        IProjection projection,
        Func<DateTimeOffset, Attribution>? attribution = null)
    {
        ArgumentNullException.ThrowIfNull(points);
        ArgumentNullException.ThrowIfNull(windows);
        ArgumentNullException.ThrowIfNull(history);
        ArgumentNullException.ThrowIfNull(projection);

        // Device-time order, ties by sequence (then source, so the order is total).
        var ordered = points
            .OrderBy(p => p.DeviceTime)
            .ThenBy(p => p.Seq)
            .ThenBy(p => p.SourceId, StringComparer.Ordinal)
            .ToArray();

        var n = ordered.Length;
        var xy = new (double X, double Y)[n];
        var parameters = new CoverageParameters[n];
        var attributions = new Attribution[n];
        var status = new string[n];
        var windowIndex = new int[n];
        var candidates = new List<int>(n);

        for (var i = 0; i < n; i++)
        {
            var p = ordered[i];
            xy[i] = projection.Forward(p.Latitude, p.Longitude);
            parameters[i] = history.At(p.DeviceTime);
            attributions[i] = attribution?.Invoke(p.DeviceTime) ?? Attribution.None;
            if (attributions[i].SweepWidthM is { } taskWidth)
            {
                // ADR-0024 rule 17: the sweep width of the task in effect at the start of a segment replaces the incident default.
                parameters[i] = parameters[i] with { SweepWidthM = taskWidth };
            }

            windowIndex[i] = FindWindow(windows, p.DeviceTime);
            if (windowIndex[i] < 0)
            {
                status[i] = PointStatus.OutsideWindow;
            }
            else if (p.HorizontalAccuracyM > parameters[i].RejectionAccuracyM)
            {
                status[i] = PointStatus.ExcludedAccuracy;
            }
            else
            {
                status[i] = p.LowAccuracy ? PointStatus.LowAccuracy : PointStatus.Used;
                candidates.Add(i);
            }
        }

        // Rule 3: a point is an impossible jump when the speed from the previous kept point and the speed
        // to the next candidate both exceed the maximum plausible speed (no next candidate: only the first).
        var previousKept = -1;
        for (var c = 0; c < candidates.Count; c++)
        {
            var i = candidates[c];
            if (previousKept >= 0)
            {
                var max = parameters[i].MaxPlausibleSpeedMps;
                var fromPrevious = Speed(ordered, xy, previousKept, i) > max;
                var toNext = c + 1 >= candidates.Count || Speed(ordered, xy, i, candidates[c + 1]) > max;
                if (fromPrevious && toNext)
                {
                    status[i] = PointStatus.ExcludedJump;
                    continue;
                }
            }

            previousKept = i;
        }

        // Rule 4: segments join consecutive kept points.
        var kept = Enumerable.Range(0, n).Where(i => PointStatus.IsKept(status[i])).ToArray();
        var segmentStatus = new string?[n];
        var segments = new List<(int From, int To, string Status, double Length)>();
        for (var k = 1; k < kept.Length; k++)
        {
            var from = kept[k - 1];
            var to = kept[k];
            var length = Distance(xy, from, to);
            var seconds = (ordered[to].DeviceTime - ordered[from].DeviceTime).TotalSeconds;
            var parameter = parameters[from];

            string segment;
            if (seconds > parameter.GapTimeSec
                || length > parameter.GapDistanceM
                || CrossesWindows(status, windowIndex, from, to))
            {
                segment = SegmentStatus.Gap;
            }
            else if (Speed(ordered, xy, from, to) > parameter.OnFootSpeedMps)
            {
                segment = SegmentStatus.OverFootSpeed;
            }
            else
            {
                segment = SegmentStatus.Coverage;
            }

            segmentStatus[to] = segment;
            segments.Add((from, to, segment, length));
        }

        var analyzedPoints = new AnalyzedPoint[n];
        for (var i = 0; i < n; i++)
        {
            analyzedPoints[i] = new AnalyzedPoint(
                ordered[i], xy[i].X, xy[i].Y, status[i], segmentStatus[i], parameters[i].SweepWidthM, attributions[i].TeamId, attributions[i].TaskId);
        }

        var analyzedSegments = segments
            .Select(s => new AnalyzedSegment(
                analyzedPoints[s.From],
                analyzedPoints[s.To],
                s.Status,
                status[s.From] == PointStatus.LowAccuracy || status[s.To] == PointStatus.LowAccuracy
                    ? CoverageQuality.LowAccuracy
                    : CoverageQuality.Normal,
                s.Length,
                parameters[s.From].SweepWidthM,
                attributions[s.From].TeamId,
                attributions[s.From].TaskId))
            .ToArray();

        return new TrackAnalysis(analyzedPoints, analyzedSegments);
    }

    private static int FindWindow(IReadOnlyList<CollectionWindow> windows, DateTimeOffset time)
    {
        for (var w = 0; w < windows.Count; w++)
        {
            if (windows[w].Contains(time))
            {
                return w;
            }
        }

        return -1;
    }

    /// <summary>
    /// ADR-0020 rule 2: the two ends lie in different collection windows, or a point outside every window
    /// lies between them. Such a segment covers a period that must not count (FR-601 AC 2).
    /// </summary>
    private static bool CrossesWindows(string[] status, int[] windowIndex, int from, int to)
    {
        if (windowIndex[from] != windowIndex[to])
        {
            return true;
        }

        for (var i = from + 1; i < to; i++)
        {
            if (status[i] == PointStatus.OutsideWindow)
            {
                return true;
            }
        }

        return false;
    }

    private static double Distance((double X, double Y)[] xy, int a, int b)
    {
        var dx = xy[b].X - xy[a].X;
        var dy = xy[b].Y - xy[a].Y;
        return Math.Sqrt((dx * dx) + (dy * dy));
    }

    /// <summary>Implied speed in m/s. Two reports at the same time and place are speed 0; at the same time and different places, infinite.</summary>
    private static double Speed(TrackPointInput[] points, (double X, double Y)[] xy, int a, int b)
    {
        var distance = Distance(xy, a, b);
        var seconds = (points[b].DeviceTime - points[a].DeviceTime).TotalSeconds;
        if (seconds <= 0)
        {
            return distance > 0 ? double.PositiveInfinity : 0;
        }

        return distance / seconds;
    }
}
