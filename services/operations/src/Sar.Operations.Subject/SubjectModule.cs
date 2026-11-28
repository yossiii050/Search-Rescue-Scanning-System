using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Hosting;
using Sar.Messaging.Outbox;
using Sar.Operations.Kernel;
using Sar.Operations.Subject.Contracts;

namespace Sar.Operations.Subject;

/// <summary>Registration of the Subject module (its public surface is <c>Sar.Operations.Subject.Contracts</c>).</summary>
public static class SubjectModule
{
    public static IServiceCollection AddSubjectModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddValidatedOptions<SubjectOptions>(SubjectOptions.Section);
        services.AddDbContext<SubjectDbContext>(OperationsDatabase.Configure(SubjectDbContext.Schema));
        services.AddScoped<IPhotoStore, DatabasePhotoStore>();
        services.AddScoped<ISubjectService, SubjectService>();
        services.AddSingleton<IDatabaseMigration, SubjectMigration>();
        services.AddOutboxRelay<SubjectDbContext>();
        return services;
    }

    private sealed class SubjectMigration : IDatabaseMigration
    {
        public int Order => 40;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<SubjectDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
