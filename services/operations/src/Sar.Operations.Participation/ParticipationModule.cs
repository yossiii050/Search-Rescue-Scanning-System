using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Messaging.Outbox;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;

namespace Sar.Operations.Participation;

/// <summary>Registration of the Participation module (its public surface is <c>Sar.Operations.Participation.Contracts</c>).</summary>
public static class ParticipationModule
{
    public static IServiceCollection AddParticipationModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddDbContext<ParticipationDbContext>(OperationsDatabase.Configure(ParticipationDbContext.Schema));
        services.AddScoped<ParticipationService>();
        services.AddScoped<IParticipationService>(sp => sp.GetRequiredService<ParticipationService>());
        services.AddScoped<IParticipantSnapshotSource>(sp => sp.GetRequiredService<ParticipationService>());
        services.AddScoped<IParticipationTasking, ParticipationTaskingService>();
        services.AddScoped<TeamService>();
        services.AddScoped<ITeamService>(sp => sp.GetRequiredService<TeamService>());
        services.AddScoped<ILastHeard>(sp => sp.GetRequiredService<TeamService>());
        services.AddScoped<ITeamDirectory>(sp => sp.GetRequiredService<TeamService>());
        services.AddScoped<ITeamSnapshotSource>(sp => sp.GetRequiredService<TeamService>());
        services.AddScoped<IParticipationAccountability, ParticipationAccountability>();
        services.AddScoped<IIncidentEndSearchHook, SafetyTrackingHook>();
        services.AddScoped<IIncidentDisconnectHook, SafetyTrackingHook>();
        services.AddScoped<IParticipationCounts>(sp => sp.GetRequiredService<ParticipationService>());
        services.AddSingleton<IDatabaseMigration, ParticipationMigration>();
        services.AddOutboxRelay<ParticipationDbContext>();
        services.AddHostedService<MemberHeardConsumer>();
        services.AddScoped<IParticipationContacts, ParticipationContacts>();
        services.AddHostedService<UserContactConsumer>();
        services.AddHostedService<UserBlockConsumer>();
        return services;
    }

    private sealed class ParticipationMigration : IDatabaseMigration
    {
        public int Order => 20;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<ParticipationDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
