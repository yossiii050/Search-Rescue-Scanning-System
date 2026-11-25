using Sar.Hello.Application;

namespace Sar.Hello.Api;

internal static class HelloEndpoints
{
    public static IEndpointRouteBuilder MapHelloEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/v1");
        // Reference service: no capability check because it exposes no product data. Real services
        // declare a capability on every endpoint (ADR-0013; S2-07 adds the helper).
        group.MapGet("/hello", (GreetingService greetings) => Results.Ok(greetings.Greet()));
        return endpoints;
    }
}
