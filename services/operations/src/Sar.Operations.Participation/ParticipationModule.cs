using Microsoft.Extensions.DependencyInjection;

namespace Sar.Operations.Participation;

/// <summary>Registration of the Participation module. The module is filled in by S2-09 (simulated participations); this is its skeleton.</summary>
public static class ParticipationModule
{
    public static IServiceCollection AddParticipationModule(this IServiceCollection services) => services;
}
