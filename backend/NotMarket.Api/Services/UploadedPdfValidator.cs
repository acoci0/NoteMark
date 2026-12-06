using UglyToad.PdfPig;

namespace NotMarket.Api.Services;

internal static class UploadedPdfValidator
{
    // The callers enforce upload size before invoking the parser.
    public static async Task<bool> IsValidAsync(
        IFormFile file, CancellationToken cancellationToken)
    {
        await using var source = file.OpenReadStream();
        var header = new byte[5];

        try
        {
            await source.ReadExactlyAsync(header, cancellationToken);
        }
        catch (EndOfStreamException)
        {
            return false;
        }

        if (!header.AsSpan().SequenceEqual("%PDF-"u8))
            return false;

        // EOF must be present in the trailing area, not just anywhere in the file.
        // OpenReadStream is seekable for ASP.NET Core's buffered IFormFile.
        var tailLength = (int)Math.Min(source.Length, 1024);
        var tail = new byte[tailLength];
        source.Seek(-tailLength, SeekOrigin.End);
        await source.ReadExactlyAsync(tail, cancellationToken);
        if (tail.AsSpan().LastIndexOf("%%EOF"u8) < 0)
            return false;

        source.Position = 0;
        cancellationToken.ThrowIfCancellationRequested();
        try
        {
            using var pdf = PdfDocument.Open(source, ParsingOptions.LenientParsingOff);
            return !pdf.IsEncrypted && pdf.NumberOfPages > 0;
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not OutOfMemoryException)
        {
            // PdfPig can surface distinct parsing, encryption and stream errors.
            return false;
        }
    }
}
