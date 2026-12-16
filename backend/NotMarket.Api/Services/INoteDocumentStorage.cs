namespace NotMarket.Api.Services;

public interface INoteDocumentStorage
{
    Task<string> SaveOriginalAsync(
        string relativePath,
        IFormFile file,
        CancellationToken cancellationToken);

    Task<string> SaveGeneratedAsync(
        Guid noteSubmissionId,
        Stream content,
        CancellationToken cancellationToken);

    Task<Stream?> OpenReadAsync(
        string relativePath,
        CancellationToken cancellationToken);

    Task DeleteAsync(
        string relativePath,
        CancellationToken cancellationToken);
}

internal static class NoteOriginalPath
{
    public static string ForAttempt(Guid sellerId, Guid requestId, Guid key) =>
        $"original/{sellerId:D}/{requestId:N}/{key:N}.pdf";
}
