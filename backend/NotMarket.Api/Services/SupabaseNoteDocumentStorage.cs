using Microsoft.Extensions.Options;

namespace NotMarket.Api.Services;

public sealed class SupabaseNoteDocumentStorage(
    SupabaseS3ObjectStore objectStore,
    IOptions<SupabaseStorageOptions> options)
    : INoteDocumentStorage
{
    private readonly string _bucket =
        options.Value.NotesBucket;

    public async Task<string> SaveOriginalAsync(
        string relativePath,
        IFormFile file,
        CancellationToken cancellationToken)
    {
        await using var stream =
            file.OpenReadStream();

        await objectStore.PutAsync(
            _bucket,
            relativePath,
            stream,
            cancellationToken);

        return relativePath;
    }

    public async Task<string> SaveGeneratedAsync(
        string relativePath,
        Stream content,
        CancellationToken cancellationToken)
    {
        if (content.CanSeek)
        {
            content.Position = 0;
        }

        await objectStore.PutAsync(
            _bucket, relativePath, content, cancellationToken);
        return relativePath;
    }

    public Task<Stream?> OpenReadAsync(
        string relativePath,
        CancellationToken cancellationToken)
    {
        return objectStore.OpenReadAsync(
            _bucket,
            relativePath,
            cancellationToken);
    }

    public Task DeleteAsync(
        string relativePath,
        CancellationToken cancellationToken)
    {
        return objectStore.DeleteAsync(
            _bucket,
            relativePath,
            cancellationToken);
    }
}
