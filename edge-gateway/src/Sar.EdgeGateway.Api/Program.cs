using Sar.EdgeGateway.Api;

var builder = WebApplication.CreateBuilder(args);
builder.AddEdgeGateway();

var app = builder.Build();
app.UseEdgeGateway();

await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the gateway.</summary>
public partial class Program;
