using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Request size limit of the subject photo upload route (S5-13, ICD-004 section 1.13): a body over <see cref="EdgeGatewayOptions.PhotoUploadMaxBytes"/>
/// is rejected at the gateway with <c>413</c> and the reason code <c>request.too-large</c>, before it reaches <c>operations</c>. Other routes keep the default limit.
/// </summary>
internal static partial class PhotoUploadLimitExtensions
{
    public const string TooLargeReasonCode = "request.too-large";

    [GeneratedRegex("^/v1/subjects/[^/]+/photo/?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PhotoPath();

    public static IApplicationBuilder UsePhotoUploadLimit(this IApplicationBuilder app) =>
        app.Use(async (context, next) =>
        {
            if (HttpMethods.IsPut(context.Request.Method) && PhotoPath().IsMatch(context.Request.Path.Value ?? string.Empty))
            {
                var limit = context.RequestServices.GetRequiredService<IOptions<EdgeGatewayOptions>>().Value.PhotoUploadMaxBytes;
                if (context.Request.ContentLength > limit)
                {
                    context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
                    context.Response.ContentType = "application/problem+json";
                    await context.Response.WriteAsync($$"""{"type":"about:blank","status":413,"reasonCode":"{{TooLargeReasonCode}}"}""", context.RequestAborted).ConfigureAwait(false);
                    return;
                }

                // A chunked body has no length up front: Kestrel stops reading at the limit.
                var feature = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
                if (feature is { IsReadOnly: false })
                {
                    feature.MaxRequestBodySize = limit;
                }
            }

            await next(context).ConfigureAwait(false);
        });
}
