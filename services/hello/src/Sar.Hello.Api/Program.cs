using Sar.Hello.Api;
using Sar.Hello.Application;
using Sar.Hosting;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("hello");
builder.Services.AddValidatedOptions<HelloOptions>(HelloOptions.Section);
builder.Services.AddSingleton<GreetingService>();

var app = builder.Build();
app.UseServiceDefaults();
app.MapHelloEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
