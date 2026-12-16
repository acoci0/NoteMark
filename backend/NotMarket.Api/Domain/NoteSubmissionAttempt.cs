namespace NotMarket.Api.Domain;

/// <summary>Durable result or fence for exactly one seller/request/upload attempt.</summary>
public sealed class NoteSubmissionAttempt
{
    public Guid SellerId { get; set; }
    public Guid RequestId { get; set; }
    public Guid Key { get; set; }
    public Guid? SubmissionId { get; set; }
    public NoteSubmission? Submission { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}
