using Microsoft.EntityFrameworkCore;
using SkiaSharp;

namespace Sar.Operations.Subject;

/// <summary>
/// Decodes an uploaded image and re-encodes it as JPEG, at most <c>maxPixels</c> on the long side with the orientation applied. The output is built from the
/// pixels only, so every metadata block of the input (EXIF with GPS, XMP, ICC) is gone (ADR-0022 rule 12, FR-208 AC 4, K-3).
/// </summary>
internal static class PhotoProcessor
{
    public const int Quality = 85;

    /// <summary>The re-encoded JPEG, or null when the bytes are not a decodable image.</summary>
    public static byte[]? Reencode(byte[] input, int maxPixels)
    {
        try
        {
            using var codec = SKCodec.Create(new SKMemoryStream(input));
            if (codec is null || codec.Info.Width <= 0 || codec.Info.Height <= 0)
            {
                return null;
            }

            var origin = codec.EncodedOrigin;
            using var decoded = SKBitmap.Decode(codec);
            if (decoded is null)
            {
                return null;
            }

            using var oriented = Orient(decoded, origin);
            var scale = Math.Min(1.0, maxPixels / (double)Math.Max(oriented.Width, oriented.Height));
            var width = Math.Max(1, (int)Math.Round(oriented.Width * scale));
            var height = Math.Max(1, (int)Math.Round(oriented.Height * scale));
            using var resized = scale < 1.0 ? oriented.Resize(new SKImageInfo(width, height), new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear)) : oriented.Copy();
            if (resized is null)
            {
                return null;
            }

            // JPEG has no alpha: flatten onto white so a transparent PNG does not turn black.
            using var flat = new SKBitmap(resized.Width, resized.Height, SKColorType.Rgba8888, SKAlphaType.Opaque);
            using (var canvas = new SKCanvas(flat))
            {
                canvas.Clear(SKColors.White);
                canvas.DrawBitmap(resized, 0, 0);
            }

            using var image = SKImage.FromBitmap(flat);
            using var data = image.Encode(SKEncodedImageFormat.Jpeg, Quality);
            return data?.ToArray();
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or NullReferenceException or IOException)
        {
            return null;
        }
    }

    private static SKBitmap Orient(SKBitmap bitmap, SKEncodedOrigin origin)
    {
        if (origin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default)
        {
            return bitmap.Copy();
        }

        var swap = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var result = new SKBitmap(swap ? bitmap.Height : bitmap.Width, swap ? bitmap.Width : bitmap.Height, bitmap.ColorType, bitmap.AlphaType);
        using var canvas = new SKCanvas(result);
        switch (origin)
        {
            case SKEncodedOrigin.TopRight:
                canvas.Translate(bitmap.Width, 0);
                canvas.Scale(-1, 1);
                break;
            case SKEncodedOrigin.BottomRight:
                canvas.Translate(bitmap.Width, bitmap.Height);
                canvas.RotateDegrees(180);
                break;
            case SKEncodedOrigin.BottomLeft:
                canvas.Translate(0, bitmap.Height);
                canvas.Scale(1, -1);
                break;
            case SKEncodedOrigin.LeftTop:
                canvas.Scale(-1, 1);
                canvas.RotateDegrees(90);
                break;
            case SKEncodedOrigin.RightTop:
                canvas.Translate(bitmap.Height, 0);
                canvas.RotateDegrees(90);
                break;
            case SKEncodedOrigin.RightBottom:
                canvas.Translate(bitmap.Height, bitmap.Width);
                canvas.Scale(-1, 1);
                canvas.RotateDegrees(-90);
                break;
            case SKEncodedOrigin.LeftBottom:
                canvas.Translate(0, bitmap.Width);
                canvas.RotateDegrees(-90);
                break;
        }

        canvas.DrawBitmap(bitmap, 0, 0);
        return result;
    }
}

/// <summary>Where photos are kept (ADR-0022 rule 11). The MVP implementation stores them in the <c>operations</c> database; an object store replaces it without contract changes.</summary>
internal interface IPhotoStore
{
    Task SaveAsync(Guid subjectId, byte[] jpeg, CancellationToken cancellationToken);

    Task<byte[]?> GetAsync(Guid subjectId, CancellationToken cancellationToken);

    Task DeleteAsync(Guid subjectId, CancellationToken cancellationToken);
}

/// <summary>Photos in the <c>subject.photos</c> table; written by the unit of work of the subject change (transactional).</summary>
internal sealed class DatabasePhotoStore(SubjectDbContext db) : IPhotoStore
{
    public async Task SaveAsync(Guid subjectId, byte[] jpeg, CancellationToken cancellationToken)
    {
        var existing = await db.Photos.SingleOrDefaultAsync(p => p.SubjectId == subjectId, cancellationToken).ConfigureAwait(false);
        if (existing is null)
        {
            db.Photos.Add(new PhotoRecord { SubjectId = subjectId, Data = jpeg });
        }
        else
        {
            existing.Data = jpeg;
        }
    }

    public async Task<byte[]?> GetAsync(Guid subjectId, CancellationToken cancellationToken) =>
        (await db.Photos.AsNoTracking().Where(p => p.SubjectId == subjectId).Select(p => p.Data).ToListAsync(cancellationToken).ConfigureAwait(false)).FirstOrDefault();

    public async Task DeleteAsync(Guid subjectId, CancellationToken cancellationToken)
    {
        var existing = await db.Photos.SingleOrDefaultAsync(p => p.SubjectId == subjectId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            db.Photos.Remove(existing);
        }
    }
}
