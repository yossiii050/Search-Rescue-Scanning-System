using System.Security.Cryptography;
using System.Text;

namespace Sar.Simulator.Core;

/// <summary>
/// Deterministic answers of the simulated field (S6-09, NFR-1105): whether an invitation or an assignment is accepted, and which outcome is reported, are
/// pure functions of the seed and the id of the thing answered, so the same seed gives the same answers whatever the timing or the order of the polls.
/// </summary>
public static class FieldDecisions
{
    /// <summary>A number in [0, 1) derived from the seed, a purpose label, and an id.</summary>
    public static double Unit(long seed, string purpose, Guid id)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{seed}|{purpose}|{id:D}")));
        return (BitConverter.ToUInt64(hash, 0) >> 11) / (double)(1UL << 53);
    }

    /// <summary>True with the given probability (0 never, 1 always).</summary>
    public static bool Accepts(long seed, string purpose, Guid id, double probability) => Unit(seed, purpose, id) < probability;

    /// <summary>The outcome code to report: <c>completed</c>, <c>partially-completed</c>, or <c>not-completed</c>, by the given weights.</summary>
    public static string Outcome(long seed, Guid assignmentId, double completedWeight, double partialWeight, double notCompletedWeight)
    {
        var total = completedWeight + partialWeight + notCompletedWeight;
        if (!(total > 0))
        {
            return "completed";
        }

        var draw = Unit(seed, "outcome", assignmentId) * total;
        return draw < completedWeight ? "completed" : draw < completedWeight + partialWeight ? "partially-completed" : "not-completed";
    }

    /// <summary>A stable event id for a scripted step (NFR-1105): the same seed, participation and step give the same id (an event id belongs to one participation, ICD-001 section 3), so a retry of a priority event is idempotent (NFR-303).</summary>
    public static Guid StepEventId(long seed, Guid participationId, int step)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{seed}|step-event|{participationId:D}|{step}")));
        return new Guid(hash.AsSpan(0, 16));
    }
}
