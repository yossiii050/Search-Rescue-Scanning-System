using Sar.Authorization;
using Sar.Hosting;
using Sar.Identity.Api;
using Sar.Identity.Infrastructure;
using Sar.Messaging;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("identity");
builder.AddSarAuthorization();
builder.Services.AddEventBus();
builder.Services.AddIdentityInfrastructure();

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
app.MapMeEndpoints();
app.MapUserAdministrationEndpoints();
app.MapQualificationEndpoints();
app.MapUserLifecycleEndpoints();
app.MapAuditEndpoints();
app.MapSecurityEventEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
