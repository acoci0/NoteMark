using System.Security.Cryptography;

namespace NotMarket.Api.Services;

public sealed class LocalNoteDocumentStorage(
    IWebHostEnvironment environment)
    : INoteDocumentStorage
{
    private readonly string _rootPath =
        Path.Combine(
            environment.ContentRootPath,
            "App_Data",
            "notes");

    public async Task<string> SaveOriginalAsync(
        string relativePath,
        IFormFile file,
        CancellationToken cancellationToken)
    {
        if (!TryResolvePath(relativePath, out var fullPath))
            throw new ArgumentException("Geçersiz dosya yolu.", nameof(relativePath));

        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
        await using var target = new FileStream(fullPath, FileMode.Create, FileAccess.Write,
            FileShare.None, 81920, useAsync: true);
        await file.CopyToAsync(target, cancellationToken);
        return ToRelativePath(fullPath);
    }

    public async Task<string> SaveGeneratedAsync(
        string relativePath, Stream content, CancellationToken cancellationToken)
    {
        if (!TryResolvePath(relativePath, out var fullPath))
            throw new ArgumentException("Geçersiz dosya yolu.", nameof(relativePath));

        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
        // While this object is incomplete the durable staging row, not the
        // public submission, owns it. Only one writer opens this exact path;
        // retries never truncate a byte-identical, already published object.
        if (!content.CanSeek)
            throw new ArgumentException("Generated PDF staging must be seekable.", nameof(content));
        content.Position = 0;
        await using var target = new FileStream(fullPath, FileMode.OpenOrCreate,
            FileAccess.ReadWrite, FileShare.None, 81920, useAsync: true);
        if (target.Length == content.Length)
        {
            var stagedHash = await SHA256.HashDataAsync(content, cancellationToken);
            var savedHash = await SHA256.HashDataAsync(target, cancellationToken);
            if (CryptographicOperations.FixedTimeEquals(stagedHash, savedHash))
                return relativePath;
        }

        content.Position = 0;
        target.Position = 0;
        target.SetLength(0);
        await content.CopyToAsync(target, cancellationToken);
        target.Flush(flushToDisk: true);
        return relativePath;
    }

    public Task<Stream?> OpenReadAsync(
        string relativePath,
        CancellationToken cancellationToken)
    {
        cancellationToken
            .ThrowIfCancellationRequested();

        if (!TryResolvePath(
                relativePath,
                out var fullPath))
        {
            return Task.FromResult<Stream?>(
                null);
        }

        if (!File.Exists(fullPath))
        {
            return Task.FromResult<Stream?>(
                null);
        }

        Stream stream =
            new FileStream(
                fullPath,
                FileMode.Open,
                FileAccess.Read,
                FileShare.Read,
                81920,
                useAsync: true);

        return Task.FromResult<Stream?>(
            stream);
    }

    public Task DeleteAsync(
        string relativePath,
        CancellationToken cancellationToken)
    {
        cancellationToken
            .ThrowIfCancellationRequested();

        if (string.IsNullOrWhiteSpace(
                relativePath))
        {
            return Task.CompletedTask;
        }

        if (!TryResolvePath(
                relativePath,
                out var fullPath))
        {
            throw new InvalidOperationException(
                "Geçersiz not dosyası yolu.");
        }

        if (File.Exists(fullPath))
        {
            File.Delete(fullPath);
        }

        return Task.CompletedTask;
    }

    private string ToRelativePath(
        string fullPath)
    {
        return Path.GetRelativePath(
                _rootPath,
                fullPath)
            .Replace(
                '\\',
                '/');
    }

    private bool TryResolvePath(
        string relativePath,
        out string fullPath)
    {
        fullPath =
            string.Empty;

        if (string.IsNullOrWhiteSpace(
                relativePath))
        {
            return false;
        }

        var root =
            Path.GetFullPath(
                _rootPath);

        var candidate =
            Path.GetFullPath(
                Path.Combine(
                    root,
                    relativePath));

        var rootWithSeparator =
            root.EndsWith(
                Path.DirectorySeparatorChar)
                ? root
                : root +
                    Path.DirectorySeparatorChar;

        if (!candidate.StartsWith(
                rootWithSeparator,
                StringComparison.Ordinal))
        {
            return false;
        }

        fullPath =
            candidate;

        return true;
    }
}
