namespace NotMarket.Api.Domain;

public enum PdfGenerationAttemptStatus
{
    Queued = 1,
    Running = 2,
    Completed = 3,
    Failed = 4
}

public sealed class NotePdfGenerationAttempt
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid SubmissionId { get; set; }

    public NoteSubmission Submission { get; set; } = null!;

    public Guid IdempotencyKey { get; set; }

    public PdfGenerationAttemptStatus Status { get; set; }
        = PdfGenerationAttemptStatus.Queued;

    public Guid? LeaseToken { get; set; }

    public DateTimeOffset? LeaseExpiresAt { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
        = DateTimeOffset.UtcNow;

    public DateTimeOffset? StartedAt { get; set; }

    public DateTimeOffset? CompletedAt { get; set; }

    public string? ResultBlobPath { get; set; }

    public string? ErrorCode { get; set; }

    public Guid? ConflictingAttemptId { get; set; }

    // Null for retries, server-generated background attempts and legacy rows.
    public string? ApprovalPayloadHash { get; set; }
}
