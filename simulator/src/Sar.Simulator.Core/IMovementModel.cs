namespace Sar.Simulator.Core;

/// <summary>
/// Pluggable movement model for a simulated location source (ADR-0011 section 4).
/// </summary>
public interface IMovementModel
{
    /// <summary>Current kinematic state of the simulated searcher.</summary>
    MovementSample Current { get; }

    /// <summary>Advances the simulated searcher forward by <paramref name="elapsed"/> and returns the new state.</summary>
    MovementSample Advance(TimeSpan elapsed);
}
