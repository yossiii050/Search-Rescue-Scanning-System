using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Hosting;
using Sar.Messaging;
using Sar.SubjectVault.Api;
using Sar.SubjectVault.Infrastructure;

var builder = WebApplication.CreateBuilder(args);
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    // Migrations run as the owner role (ADR-0023); the service itself runs as the runtime role.
    builder.Configuration.UseOwnerConnectionForMigration("Sar:SubjectVault:Database:ConnectionString", "Sar:SubjectVault:Database:MigrationConnectionString");
}

builder.AddServiceDefaults("subject-vault");
builder.AddSarAuthorization();
builder.Services.AddEventBus();
builder.Services.AddVaultInfrastructure();
builder.Services.AddSarIdentityReadModel("subject-vault-identity", sp => sp.GetRequiredService<IOptions<VaultDatabaseOptions>>().Value.ConnectionString!);

var app = builder.Build();

// Deployments apply the migrations with `--migrate` (an init step), then start the service normally.
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().RunAsync(CancellationToken.None);
    return;
}

app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
app.MapVaultEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
