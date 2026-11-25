using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Sar.Hosting;

/// <summary>RFC 9457 Problem Details with a machine-readable <c>reasonCode</c> and no display text.</summary>
internal static partial class ProblemDetailsExtensions
{
    private const string ReasonCodeKey = "reasonCode";

    public static IServiceCollection AddSarProblemDetails(this IServiceCollection services)
    {
        services.AddProblemDetails(options =>
            options.CustomizeProblemDetails = context =>
            {
                var problem = context.ProblemDetails;
                problem.Title = null; // titles are display text (NFR-1002)
                problem.Detail = null;
                problem.Type = "about:blank";
                if (!problem.Extensions.ContainsKey(ReasonCodeKey))
                {
                    problem.Extensions[ReasonCodeKey] = ReasonCodes.ForStatus(problem.Status ?? context.HttpContext.Response.StatusCode);
                }
            });
        services.AddExceptionHandler<UnhandledExceptionHandler>();
        return services;
    }

    public static IApplicationBuilder UseSarProblemDetails(this IApplicationBuilder app)
    {
        app.UseExceptionHandler();
        app.UseStatusCodePages();
        return app;
    }

    private sealed partial class UnhandledExceptionHandler(ILogger<UnhandledExceptionHandler> logger, IProblemDetailsService problems)
        : IExceptionHandler
    {
        public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
        {
            LogUnhandled(exception, httpContext.Request.Method, httpContext.Request.Path.Value);

            httpContext.Response.StatusCode = StatusCodes.Status500InternalServerError;
            var problem = new ProblemDetails { Status = StatusCodes.Status500InternalServerError };
            problem.Extensions[ReasonCodeKey] = ReasonCodes.InternalUnexpected;

            return await problems.TryWriteAsync(new ProblemDetailsContext { HttpContext = httpContext, ProblemDetails = problem });
        }

        [LoggerMessage(Level = LogLevel.Error, Message = "Unhandled exception for {Method} {Path}")]
        private partial void LogUnhandled(Exception exception, string method, string? path);
    }
}
